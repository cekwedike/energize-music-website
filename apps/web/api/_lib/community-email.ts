/**
 * The email community managers get when a new Energizer joins: who they are, one tap to reach them, and a button
 * to mark them as added to the community. Email-safe HTML: tables, inline styles, no web fonts, PNG images only.
 */
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { escapeHtml } from './brevo.js';

/** +2348031234567 to +234 803 123 4567 */
const pretty = (e164?: string) => (e164 ? parsePhoneNumberFromString(e164)?.formatInternational() ?? e164 : '');

export interface NewMember {
  memberNo?: number;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string; // E.164
  whatsapp?: string; // E.164
  place: string;
  birthday?: string;
  since: number;
  thing: string;
  crew: string;
  channels: string[];
  socials: { label: string; handle: string; url: string }[];
  foundVia?: string;
  alreadyMember: boolean; // said "I'm already an Energizer" but was not in the database
  referredBy?: number;
  welfare?: string;
  flags: string[];
  markUrl: string | null;
  /** The private community invite (Telegram). Kept in an env var because the repo is public. */
  inviteUrl?: string;
  site: string;
}

const pad = (n?: number) => (n ? String(n).padStart(4, '0') : '');
const e = escapeHtml;

function button(href: string, label: string, primary = false) {
  const bg = primary ? '#0b0b0d' : '#ffffff';
  const fg = primary ? '#ffffff' : '#0b0b0d';
  const border = primary ? '#0b0b0d' : '#d9d7d1';
  return `<a href="${e(href)}" style="display:block;padding:14px 18px;border:1px solid ${border};border-radius:4px;background:${bg};color:${fg};font:bold 15px/1.2 Arial,Helvetica,sans-serif;text-align:center;text-decoration:none">${e(label)}</a>`;
}

export function newMemberEmail(m: NewMember): { subject: string; html: string; text: string } {
  const name = `${m.firstName} ${m.lastName}`;
  const no = pad(m.memberNo);
  const headline = m.alreadyMember ? `${name} is on our records now` : `${name} just joined`;
  const intro = m.alreadyMember
    ? `Says they're already an Energizer, but wasn't in our database until now. Check they're in the community.`
    : `New to Energize. Give them a warm welcome and add them to the community.`;
  const waDigits = (m.whatsapp ?? '').replace(/\D/g, '');
  // The WhatsApp button opens a chat with this message ready to send, including the community invite.
  const welcome = m.inviteUrl
    ? `Hi ${m.firstName}, welcome to the Energizers! I'm from the Energize Music community team. Here's your link to join the community on Telegram: ${m.inviteUrl}`
    : `Hi ${m.firstName}, welcome to the Energizers! I'm from the Energize Music community team.`;

  const actions = [
    waDigits ? button(`https://wa.me/${waDigits}?text=${encodeURIComponent(welcome)}`, 'WhatsApp') : '',
    m.phone ? button(`tel:${m.phone}`, 'Call') : '',
    m.email ? button(`mailto:${m.email}?subject=${encodeURIComponent('Welcome to the Energizers')}`, 'Email') : '',
  ].filter(Boolean);

  const rows: [string, string][] = [
    ['Phone', pretty(m.phone)],
    ['WhatsApp', m.whatsapp ? (m.whatsapp === m.phone ? 'Same number' : pretty(m.whatsapp)) : 'Not on WhatsApp'],
    ['Email', m.email ?? ''],
    ['Based in', m.place],
    ['Birthday', m.birthday ?? 'Not shared'],
    ['Energizer since', String(m.since)],
    ['Their thing', `${m.thing} (${m.crew})`],
    ['Reach them on', m.channels.join(', ')],
    ['Found us', m.foundVia ?? 'Not shared'],
    ...(m.referredBy ? ([['Invited by', `Energizer No. ${pad(m.referredBy)}`]] as [string, string][]) : []),
    ...(no ? ([['Energizer No.', no]] as [string, string][]) : []),
  ];
  const inviteRow = m.inviteUrl
    ? `<tr><td style="padding:9px 12px;color:#5c5c63;vertical-align:top">Community invite</td><td style="padding:9px 12px;font-weight:bold"><a href="${e(m.inviteUrl)}" style="color:#2563eb;text-decoration:underline">Telegram link</a><br><span style="font-weight:normal;color:#5c5c63;font-size:13px">Already in the WhatsApp message above.</span></td></tr>`
    : '';
  const socialHtml = m.socials.length
    ? m.socials.map((s) => `<a href="${e(s.url)}" style="color:#2563eb;text-decoration:underline">${e(s.label)} @${e(s.handle)}</a>`).join('<br>')
    : '';

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(headline)}</title></head>
<body style="margin:0;padding:0;background:#f2f1ee">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${e(`${m.firstName} from ${m.place}. ${intro}`)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f1ee"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden">

  <tr><td style="background:#0b0b0d;padding:26px 32px">
    <img src="${e(m.site)}/brand/energizer-wordmark-white.png" width="170" height="36" alt="Energizer" style="display:block;border:0;width:170px;height:auto">
  </td></tr>

  <tr><td style="padding:32px 32px 8px">
    <h1 style="margin:0;font:bold 28px/1.15 Georgia,'Times New Roman',serif;color:#0b0b0d">${e(headline)}</h1>
    <p style="margin:12px 0 0;font:15px/1.55 Arial,Helvetica,sans-serif;color:#5c5c63">${e(intro)}</p>
  </td></tr>

  ${
    actions.length
      ? `<tr><td style="padding:20px 32px 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${actions
          .map((a, i) => `<td width="${Math.floor(100 / actions.length)}%" style="padding:${i ? '0 0 0 8px' : '0'}">${a}</td>`)
          .join('')}</tr></table></td></tr>`
      : ''
  }

  <tr><td style="padding:20px 32px 8px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font:15px/1.45 Arial,Helvetica,sans-serif">
      ${rows
        .map(
          ([k, v], i) =>
            `<tr style="background:${i % 2 ? '#ffffff' : '#f7f6f3'}"><td style="padding:9px 12px;color:#5c5c63;width:38%;vertical-align:top">${e(k)}</td><td style="padding:9px 12px;color:#0b0b0d;font-weight:bold;word-break:break-word">${e(v)}</td></tr>`,
        )
        .join('')}
      ${socialHtml ? `<tr><td style="padding:9px 12px;color:#5c5c63;vertical-align:top">Socials</td><td style="padding:9px 12px;font-weight:bold">${socialHtml}</td></tr>` : ''}
      ${inviteRow}
    </table>
  </td></tr>

  ${
    m.welfare
      ? `<tr><td style="padding:16px 32px 4px"><div style="background:#eef3fd;border-radius:6px;padding:16px 18px">
          <p style="margin:0 0 6px;font:bold 14px/1.3 Arial,Helvetica,sans-serif;color:#1d4ed8">A private note from ${e(m.firstName)}</p>
          <p style="margin:0;font:15px/1.6 Arial,Helvetica,sans-serif;color:#0b0b0d;white-space:pre-wrap">${e(m.welfare)}</p>
          <p style="margin:10px 0 0;font:12px/1.4 Arial,Helvetica,sans-serif;color:#5c5c63">Shared in confidence. Please keep it within the care team.</p>
        </div></td></tr>`
      : ''
  }

  ${
    m.flags.length
      ? `<tr><td style="padding:16px 32px 4px"><div style="background:#fef3f2;border-radius:6px;padding:14px 18px;font:14px/1.5 Arial,Helvetica,sans-serif;color:#b42318">
          <strong>Check before adding.</strong> Some details already belong to another contact, so they were not saved on this one: ${e(m.flags.join('; '))}. Merge the two in Brevo if it's the same person.
        </div></td></tr>`
      : ''
  }

  <tr><td style="padding:24px 32px 8px">
    ${
      m.markUrl
        ? `${button(m.markUrl, 'Mark as added to the community', true)}
           <p style="margin:10px 0 0;font:13px/1.5 Arial,Helvetica,sans-serif;color:#5c5c63;text-align:center">Press it once ${e(m.firstName)} is in the community group, so the team knows who still needs a welcome.</p>`
        : `<p style="margin:0;font:14px/1.5 Arial,Helvetica,sans-serif;color:#5c5c63">Once ${e(m.firstName)} is in the community group, set <strong>EM_COMMUNITY_STATUS</strong> to <strong>added</strong> on their contact in Brevo.</p>`
    }
  </td></tr>

  <tr><td style="padding:20px 32px 30px">
    <p style="margin:0;font:13px/1.55 Arial,Helvetica,sans-serif;color:#8a8a90">Everyone still waiting for a welcome: Brevo, Contacts, filter <strong>EM_COMMUNITY_STATUS</strong> is <strong>new</strong>.${
      m.memberNo ? ` <a href="https://app.brevo.com/contact/index/${m.memberNo}" style="color:#5c5c63">Open ${e(m.firstName)} in Brevo</a>.` : ''
    }</p>
  </td></tr>

</table>
<p style="margin:16px 0 0;font:12px/1.4 Arial,Helvetica,sans-serif;color:#8a8a90">Sent by the Energizers form on energize-music.com</p>
</td></tr></table>
</body></html>`;

  const text = [
    headline,
    intro,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(m.socials.length ? [`Socials: ${m.socials.map((s) => `${s.label} ${s.url}`).join(', ')}`] : []),
    ...(m.welfare ? ['', `Private note: ${m.welfare}`] : []),
    ...(m.flags.length ? ['', `Check before adding: ${m.flags.join('; ')}`] : []),
    '',
    waDigits ? `WhatsApp: https://wa.me/${waDigits}` : '',
    m.inviteUrl ? `Community invite (Telegram): ${m.inviteUrl}` : '',
    m.markUrl ? `Mark as added to the community: ${m.markUrl}` : 'When they are in, set EM_COMMUNITY_STATUS to added in Brevo.',
  ]
    .filter((l) => l !== undefined)
    .join('\n');

  return { subject: m.alreadyMember ? `Energizer on our records: ${name}` : `New Energizer: ${name}${no ? ` (No. ${no})` : ''}`, html, text };
}
