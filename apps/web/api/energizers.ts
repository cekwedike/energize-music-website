/**
 * /api/energizers: the Energizers community form.
 *
 * GET  /api/energizers?t=<code>  Pre-fill for a personal update link (contact details masked).
 * POST /api/energizers           Join, or update your details. Returns the member number for the card.
 *
 * De-duplication, in order:
 *   1. A personal update code (Brevo ext_id) names the exact contact, even if the email or phone changed.
 *   2. Without a code, an email that is already in Brevo changes nothing: the owner of that inbox is emailed their
 *      personal link to confirm the changes (an email anyone could type is not proof of who you are).
 *   3. A phone, WhatsApp or email that already belongs to a different contact is never merged automatically
 *      (anyone could type someone else's number). It is left off and the contact is marked EM_POSSIBLE_DUPLICATE
 *      for the team to merge in Brevo.
 *
 * Env: BREVO_API_KEY, BREVO_ENERGIZERS_LIST_ID
 * Optional: BREVO_NEWSLETTER_LIST_ID (people who opt in to news), WELFARE_TO_EMAIL (welfare notes; falls back to
 * CONTACT_TO_EMAIL), BREVO_SENDER_EMAIL and BREVO_SENDER_NAME (for the welfare and backup emails).
 * Run scripts/brevo-energizers-setup.mjs once to create the contact attributes this endpoint writes.
 */
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import type { CountryCode } from 'libphonenumber-js/max';
import { CHANNELS, cleanHandle, crewByKey, FOUND_VIA, MONTHS, parseChannels, SOCIALS, socialAttribute, submissionSchema, UPDATE_CODE_PATTERN, type Profile, type Socials, type Submission } from '../src/lib/energizers/options.js';
import { markAddedUrl } from './_lib/admin-link.js';
import { newMemberEmail } from './_lib/community-email.js';
import { FormError, assertAllowedOrigin, brevo, env, escapeHtml, handleForm, json, numberEnv, preflight, rateLimit, requireNumberEnv } from './_lib/brevo.js';
import { createContact, findContact, maskEmail, maskPhone, newUpdateCode, updateContact, type BrevoContact } from './_lib/contacts.js';

export function OPTIONS(request: Request): Response {
  return preflight(request);
}

/* ---------------- GET: pre-fill for a personal link ---------------- */

export async function GET(request: Request): Promise<Response> {
  try {
    assertAllowedOrigin(request);
    rateLimit(request, 'energizers-profile');
    const code = new URL(request.url).searchParams.get('t') ?? '';
    if (!UPDATE_CODE_PATTERN.test(code)) return json(request, 404, { ok: false, error: 'This link is not valid.' });

    const contact = await findContact(code, 'ext_id');
    if (!contact) return json(request, 404, { ok: false, error: 'This link has expired. You can still fill in the form.' });

    const a = contact.attributes;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    const profile: Profile = {
      firstName: str(a.FIRSTNAME),
      lastName: str(a.LASTNAME),
      emailMasked: maskEmail(contact.email),
      // Brevo sometimes files a number as WhatsApp or landline instead of SMS (it did for a Rwandan mobile).
      phoneMasked: maskPhone(a.SMS || a.WHATSAPP || a.LANDLINE_NUMBER),
      countryCode: str(a.EM_COUNTRY_CODE) || 'NG',
      city: str(a.EM_CITY),
      birthDay: num(a.EM_BIRTHDAY_DAY),
      birthMonth: num(a.EM_BIRTHDAY_MONTH),
      since: num(a.EM_SINCE),
      crew: crewByKey(str(a.EM_CREW_KEY))?.key,
      channels: parseChannels(a.EM_CHANNELS),
      socials: Object.fromEntries(
        SOCIALS.map((n) => [n.key, typeof a[socialAttribute(n.key)] === 'string' ? cleanHandle(a[socialAttribute(n.key)] as string) : '']).filter(([, h]) => h),
      ) as Socials,
    };
    return json(request, 200, { ok: true, profile });
  } catch (error) {
    if (error instanceof FormError) return json(request, error.status, { ok: false, error: error.message });
    console.error('[energizers] Unexpected error', error);
    return json(request, 500, { ok: false, error: 'Something went wrong on our side. Please try again in a moment.' });
  }
}

/* ---------------- POST: join or update ---------------- */

/** E.164 (+2348031234567), or a FormError the visitor can act on. */
function toE164(input: string | undefined, country: string, label: string): string | undefined {
  if (!input) return undefined;
  const parsed = parsePhoneNumberFromString(input, country as CountryCode);
  if (!parsed || !parsed.isValid()) throw new FormError(`Please check your ${label}. Include the country code if it is not a ${country} number.`);
  return parsed.number;
}

/** Brevo stores numbers with or without the plus, depending on how they were imported. Try both. */
async function findByPhone(e164: string, type: 'phone_id' | 'whatsapp_id'): Promise<BrevoContact | null> {
  return (await findContact(e164, type)) ?? (await findContact(e164.replace(/^\+/, ''), type));
}

const today = () => new Date().toISOString().slice(0, 10);
const countryName = (code: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};

async function sendEmail(to: string, subject: string, html: string, text: string, tags: string[]): Promise<void> {
  const sender = env('BREVO_SENDER_EMAIL');
  if (!sender) throw new Error('BREVO_SENDER_EMAIL is not set');
  await brevo('/smtp/email', {
    sender: { email: sender, name: env('BREVO_SENDER_NAME') ?? 'Energize Music Website' },
    to: to.split(',').map((address) => ({ email: address.trim() })).filter((r) => r.email),
    subject,
    htmlContent: html,
    textContent: text,
    tags,
  });
}

/** The welfare note is emailed privately and never stored on the contact. */
/** Several inboxes, comma separated. */
const welfareTo = () => env('WELFARE_TO_EMAIL') ?? env('CONTACT_TO_EMAIL');
const communityTo = () => env('COMMUNITY_TO_EMAIL') ?? env('WELFARE_TO_EMAIL') ?? env('CONTACT_TO_EMAIL');
const sameInboxes = (a?: string, b?: string) => !!a && !!b && a.split(',').map((x) => x.trim().toLowerCase()).sort().join() === b.split(',').map((x) => x.trim().toLowerCase()).sort().join();

/** Tells the community managers a new Energizer joined, with one-tap ways to reach them and "Mark as added". */
async function sendNewMemberEmail(d: Submission, memberNo: number, email: string | undefined, phone: string | undefined, whatsapp: string | undefined, flags: string[]) {
  const to = communityTo();
  if (!to) return;
  const crew = crewByKey(d.crew);
  const msg = newMemberEmail({
    memberNo,
    firstName: d.firstName,
    lastName: d.lastName,
    email,
    phone,
    whatsapp,
    place: `${d.city}, ${countryName(d.countryCode)}`,
    birthday: d.birthDay && d.birthMonth ? `${d.birthDay} ${MONTHS[d.birthMonth - 1]}` : undefined,
    since: d.since,
    thing: crew?.label ?? d.crew,
    crew: crew?.crew ?? '',
    channels: d.channels.map((k) => CHANNELS.find((c) => c.key === k)?.label ?? k),
    socials: SOCIALS.filter((n) => d.socials?.[n.key]).map((n) => ({ label: n.label, handle: d.socials![n.key]!, url: n.url(d.socials![n.key]!) })),
    foundVia: d.foundVia ? `${FOUND_VIA.find((f) => f.key === d.foundVia)?.label ?? d.foundVia}${d.foundViaOther ? `: ${d.foundViaOther}` : ''}` : undefined,
    alreadyMember: d.foundVia === 'member',
    referredBy: d.ref,
    // The welfare note rides along when the same people read both.
    welfare: d.welfare && sameInboxes(welfareTo(), to) ? d.welfare : undefined,
    flags,
    markUrl: markAddedUrl(memberNo),
    inviteUrl: env('COMMUNITY_INVITE_URL'),
    site: (env('PUBLIC_SITE_URL') ?? 'https://www.energize-music.com').replace(/\/$/, ''),
  });
  await sendEmail(to, msg.subject, msg.html, msg.text, ['energizers-new-member']);
}

async function sendWelfareNote(d: Submission, email: string | undefined, phone: string | undefined): Promise<void> {
  if (!d.welfare) return;
  const to = welfareTo();
  if (!to) {
    console.error('[energizers] A welfare note arrived but neither WELFARE_TO_EMAIL nor CONTACT_TO_EMAIL is set');
    return;
  }
  const name = `${d.firstName} ${d.lastName}`;
  const rows = [
    ['Name', name],
    ['Email', email ?? '(kept on file)'],
    ['Phone', phone ?? '(kept on file)'],
    ['City', `${d.city}, ${countryName(d.countryCode)}`],
  ];
  const html = `
    <h2 style="margin:0 0 12px;font-family:Arial,sans-serif">A welfare note from an Energizer</h2>
    <table style="font-family:Arial,sans-serif;font-size:14px;border-collapse:collapse">
      ${rows.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#666">${k}</td><td>${escapeHtml(v)}</td></tr>`).join('')}
    </table>
    <p style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;white-space:pre-wrap;margin-top:16px">${escapeHtml(d.welfare)}</p>
    <p style="font-family:Arial,sans-serif;font-size:12px;color:#888;margin-top:24px">Private. Shared from the Energizers form at energize-music.com/energizers. Please keep it within the care team.</p>`;
  const text = `${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${d.welfare}`;
  await sendEmail(to, `Welfare note from ${name}`, html, text, ['energizers-welfare']);
}

/** If saving to Brevo fails, the submission is emailed to the team so it is never lost. */
async function sendBackup(d: Submission, email: string | undefined, phone: string | undefined): Promise<boolean> {
  const to = env('CONTACT_TO_EMAIL');
  if (!to) return false;
  const fields: [string, string][] = [
    ['Name', `${d.firstName} ${d.lastName}`],
    ['Email', email ?? '(update link, kept on file)'],
    ['Phone', phone ?? '(update link, kept on file)'],
    ['WhatsApp', d.whatsappSame ? 'Same as phone' : d.whatsapp ?? ''],
    ['City', `${d.city}, ${countryName(d.countryCode)}`],
    ['Birthday', d.birthDay && d.birthMonth ? `${d.birthDay}/${d.birthMonth}` : ''],
    ['Energizer since', String(d.since)],
    ['Crew', crewByKey(d.crew)?.crew ?? d.crew],
    ['Reach by', d.channels.map((k) => CHANNELS.find((c) => c.key === k)?.label ?? k).join(', ')],
    ['Found via', d.foundVia ? `${d.foundVia}${d.foundViaOther ? `: ${d.foundViaOther}` : ''}` : ''],
    ['News opt-in', d.consentNews ? 'Yes' : 'No'],
    ['Update code', d.code ?? ''],
  ];
  try {
    await sendEmail(
      to,
      `Energizers form: please add ${d.firstName} ${d.lastName} to Brevo by hand`,
      `<p style="font-family:Arial,sans-serif">Brevo did not accept this submission. Please add it by hand.</p><table style="font-family:Arial,sans-serif;font-size:14px">${fields.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#666">${k}</td><td>${escapeHtml(v)}</td></tr>`).join('')}</table>`,
      fields.map(([k, v]) => `${k}: ${v}`).join('\n'),
      ['energizers-backup'],
    );
    return true;
  } catch (error) {
    console.error('[energizers] Backup email failed too', error);
    return false;
  }
}

/**
 * Emails an existing contact their personal update link. Gives them a code first if they have none (that only
 * touches the code, never their details). The page shows the same neutral message whoever typed the email.
 */
async function sendUpdateLink(contact: BrevoContact): Promise<void> {
  let code = typeof contact.attributes.EM_UPDATE_CODE === 'string' && UPDATE_CODE_PATTERN.test(contact.attributes.EM_UPDATE_CODE) ? contact.attributes.EM_UPDATE_CODE : '';
  if (!code) {
    code = newUpdateCode();
    await updateContact(contact.id, { attributes: { EM_UPDATE_CODE: code }, ext_id: code });
  }
  if (!contact.email) throw new Error('Contact has no email');
  const site = (env('PUBLIC_SITE_URL') ?? 'https://www.energize-music.com').replace(/\/$/, '');
  const link = `${site}/energizers?t=${code}`;
  const name = typeof contact.attributes.FIRSTNAME === 'string' && contact.attributes.FIRSTNAME ? contact.attributes.FIRSTNAME : 'there';
  await sendEmail(
    contact.email,
    'Confirm your Energizer details',
    `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#0b0b0d">
      <p>Hi ${escapeHtml(name)},</p>
      <p>Someone, hopefully you, asked to update your Energizer details on energize-music.com. You're already one of us, so to keep your details safe, changes go through your own link:</p>
      <p><a href="${link}" style="display:inline-block;background:#0b0b0d;color:#fff;padding:12px 20px;border-radius:4px;text-decoration:none;font-weight:bold">Update my details</a></p>
      <p style="color:#5c5c63;font-size:13px">If this wasn't you, ignore this email. Nothing has changed.</p>
    </div>`,
    `Hi ${name},\n\nSomeone, hopefully you, asked to update your Energizer details. Use your own link to make the changes:\n${link}\n\nIf this wasn't you, ignore this email. Nothing has changed.`,
    ['energizers-update-link'],
  );
}

async function save(d: Submission, email: string | undefined, phone: string | undefined, whatsapp: string | undefined): Promise<{ memberNo?: number; updated: boolean; linkSent?: boolean; created?: boolean; flags?: string[] }> {
  const listId = requireNumberEnv('BREVO_ENERGIZERS_LIST_ID');
  const newsListId = numberEnv('BREVO_NEWSLETTER_LIST_ID');
  const listIds = [listId, ...(d.consentNews && newsListId ? [newsListId] : [])];

  // 1. Who is this? Only a personal update code proves it. An email anyone could type is not enough to change
  // someone's record: the owner of that inbox gets their personal link to confirm the changes instead.
  // The Brevo account is shared with other websites, so "already an Energizer" means "in the Energizers list", not
  // just "somewhere in Brevo". Someone from another list joins like a new person, without touching their other details.
  let target: BrevoContact | null = null;
  let joiningFromElsewhere: BrevoContact | null = null;
  if (d.code) {
    target = await findContact(d.code, 'ext_id');
    if (!target) throw new FormError('This update link has expired. Please fill in the form from the start.', 410);
  } else if (email) {
    const existing = await findContact(email, 'email_id');
    if (existing && (existing.listIds ?? []).includes(listId)) {
      await sendUpdateLink(existing);
      return { updated: false, linkSent: true };
    }
    joiningFromElsewhere = existing;
  }

  // 2. Never merge on details that belong to someone else.
  const flags: string[] = [];
  const attributes: Record<string, unknown> = {};
  if (target && email && email !== target.email) {
    const owner = await findContact(email, 'email_id');
    if (owner && owner.id !== target.id) flags.push(`new email ${email} is already on contact ${owner.id}`);
    else attributes.EMAIL = email;
  }
  const self = target ?? joiningFromElsewhere;
  if (phone) {
    const owner = await findByPhone(phone, 'phone_id');
    if (owner && owner.id !== self?.id) flags.push(`phone ${phone} is already on contact ${owner.id}`);
    else attributes.SMS = phone;
  }
  if (whatsapp) {
    const owner = await findByPhone(whatsapp, 'whatsapp_id');
    if (owner && owner.id !== self?.id) flags.push(`WhatsApp ${whatsapp} is already on contact ${owner.id}`);
    else attributes.WHATSAPP = whatsapp;
  }

  const crew = crewByKey(d.crew);
  Object.assign(attributes, {
    FIRSTNAME: d.firstName,
    LASTNAME: d.lastName,
    EM_CITY: d.city,
    EM_COUNTRY: countryName(d.countryCode),
    EM_COUNTRY_CODE: d.countryCode,
    EM_SINCE: d.since,
    EM_CREW: crew?.crew ?? '',
    EM_CREW_KEY: d.crew,
    EM_CHANNELS: [...new Set(d.channels)].join(','),
    EM_NEWS_OPT_IN: d.consentNews,
    EM_CONSENT_AT: today(),
    EM_UPDATED_AT: today(),
    ...(d.birthDay && d.birthMonth ? { EM_BIRTHDAY_DAY: d.birthDay, EM_BIRTHDAY_MONTH: d.birthMonth } : {}),
    ...(d.foundVia ? { EM_FOUND_VIA: `${FOUND_VIA.find((f) => f.key === d.foundVia)?.label ?? d.foundVia}${d.foundViaOther ? `: ${d.foundViaOther}` : ''}` } : {}),
    ...(flags.length ? { EM_POSSIBLE_DUPLICATE: flags.join('; ') } : {}),
    ...Object.fromEntries(SOCIALS.filter((n) => d.socials?.[n.key]).map((n) => [socialAttribute(n.key), n.url(d.socials![n.key]!)])),
  });

  // 3. Update or create.
  if (target) {
    const hasCode = typeof target.attributes.EM_UPDATE_CODE === 'string' && UPDATE_CODE_PATTERN.test(target.attributes.EM_UPDATE_CODE);
    const code = hasCode ? undefined : newUpdateCode();
    await updateContact(target.id, { attributes: { ...attributes, ...(code ? { EM_UPDATE_CODE: code } : {}) }, listIds, ...(code ? { ext_id: code } : {}) });
    return { memberNo: target.id, updated: true };
  }
  if (!email) throw new FormError('Please add your email address.');
  const code = newUpdateCode();
  if (d.ref) attributes.EM_REFERRED_BY = d.ref;
  // New to our records: community managers see them until someone marks them as added.
  attributes.EM_COMMUNITY_STATUS = 'new';
  if (joiningFromElsewhere) {
    // Already in Brevo through another website. Add the Energize details, but only fill shared fields (name,
    // phone, WhatsApp) where they are empty: an email alone is not proof enough to change what is already there.
    const have = joiningFromElsewhere.attributes;
    for (const key of ['FIRSTNAME', 'LASTNAME', 'SMS', 'WHATSAPP']) if (have[key]) delete attributes[key];
    const ownCode = typeof have.EM_UPDATE_CODE === 'string' && UPDATE_CODE_PATTERN.test(have.EM_UPDATE_CODE);
    const extTaken = typeof joiningFromElsewhere.ext_id === 'string' && !UPDATE_CODE_PATTERN.test(joiningFromElsewhere.ext_id);
    await updateContact(joiningFromElsewhere.id, {
      attributes: { ...attributes, ...(ownCode ? {} : { EM_UPDATE_CODE: code }) },
      listIds,
      ...(ownCode || extTaken ? {} : { ext_id: code }),
    });
    return { memberNo: joiningFromElsewhere.id, updated: false, created: true, flags };
  }
  const id = await createContact({ email, ext_id: code, attributes: { ...attributes, EM_UPDATE_CODE: code }, listIds });
  return { memberNo: id, updated: false, created: true, flags };
}

export function POST(request: Request): Promise<Response> {
  return handleForm(request, 'energizers', async (payload) => {
    // Bots that fill the honeypot get a quiet success so they learn nothing.
    if (typeof payload.company === 'string' && payload.company.length > 0) return { message: "You're in." };

    const parsed = submissionSchema.safeParse(payload);
    if (!parsed.success) throw new FormError(parsed.error.issues[0]?.message ?? 'Please check the form and try again.');
    const d = parsed.data;

    const email = d.keepEmail ? undefined : d.email;
    const phone = d.keepPhone ? undefined : toE164(d.phone, d.countryCode, 'phone number');
    const whatsapp = d.whatsappSame ? phone : toE164(d.whatsapp, d.countryCode, 'WhatsApp number');

    let result: { memberNo?: number; updated: boolean; linkSent?: boolean; created?: boolean; flags?: string[] };
    try {
      result = await save(d, email, phone, whatsapp);
    } catch (error) {
      // Mistakes the visitor can fix (and expired links) go back to them. Anything else is kept by email.
      if (error instanceof FormError && error.status < 500) throw error;
      console.error('[energizers] Saving failed, sending the backup email', error);
      if (!(await sendBackup(d, email, phone))) throw error;
      result = { updated: false };
    }

    let welfareSent = false;
    if (result.created && result.memberNo) {
      await sendNewMemberEmail(d, result.memberNo, email, phone, whatsapp, result.flags ?? []).catch((error) => console.error('[energizers] Community email failed', error));
      welfareSent = !!d.welfare && sameInboxes(welfareTo(), communityTo());
    }
    if (!welfareSent) await sendWelfareNote(d, email, phone).catch((error) => console.error('[energizers] Welfare email failed', error));

    if (result.linkSent) {
      // No member number and no hint about the existing record: the inbox owner confirms by email.
      return { message: "You're already an Energizer. We've emailed you a link to confirm these changes.", firstName: d.firstName, updated: false, linkSent: true };
    }
    return {
      message: result.updated ? 'Your details are up to date.' : "You're in.",
      memberNo: result.memberNo,
      firstName: d.firstName,
      updated: result.updated,
    };
  });
}
