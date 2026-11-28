#!/usr/bin/env node
/**
 * One-time Brevo setup for the Energizers form (/energizers).
 * Creates the contact attributes POST /api/energizers writes (all start with EM_, so they never mix with fields from
 * other websites in the same Brevo account), and an "Energize Music Website" folder with the three Energize lists.
 *
 *   BREVO_API_KEY=xkeysib-... node scripts/brevo-energizers-setup.mjs           # preview
 *   BREVO_API_KEY=xkeysib-... node scripts/brevo-energizers-setup.mjs --apply   # create
 *
 * Safe to run again: attributes and lists that already exist are left alone.
 */
const KEY = process.env.BREVO_API_KEY;
const APPLY = process.argv.includes('--apply');
if (!KEY) {
  console.error('Set BREVO_API_KEY first.');
  process.exit(1);
}

const api = async (method, path, body) => {
  const res = await fetch(`https://api.brevo.com/v3${path}`, {
    method,
    headers: { 'api-key': KEY, accept: 'application/json', 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, body: text ? JSON.parse(text) : null };
};

// FIRSTNAME, LASTNAME, SMS and WHATSAPP are built into Brevo.
const ATTRIBUTES = {
  EM_CITY: 'text',
  EM_COUNTRY: 'text',
  EM_COUNTRY_CODE: 'text',
  EM_BIRTHDAY_DAY: 'float',
  EM_BIRTHDAY_MONTH: 'float',
  EM_SINCE: 'float',
  EM_CREW: 'text',
  EM_CREW_KEY: 'text',
  EM_CHANNELS: 'text',
  EM_FOUND_VIA: 'text',
  EM_REFERRED_BY: 'float',
  EM_UPDATE_CODE: 'text',
  EM_POSSIBLE_DUPLICATE: 'text',
  EM_NEWS_OPT_IN: 'boolean',
  EM_CONSENT_AT: 'date',
  EM_UPDATED_AT: 'date',
  EM_COMMUNITY_STATUS: 'text',
  EM_COMMUNITY_ADDED_AT: 'date',
  EM_INSTAGRAM: 'text',
  EM_TIKTOK: 'text',
  EM_X: 'text',
  EM_YOUTUBE: 'text',
  EM_FACEBOOK: 'text',
};

const existing = await api('GET', '/contacts/attributes');
if (!existing.ok) {
  console.error('Could not read attributes:', existing.status, existing.body);
  process.exit(1);
}
const have = new Set(existing.body.attributes.map((a) => a.name));
for (const name of ['WHATSAPP', 'SMS', 'FIRSTNAME', 'LASTNAME']) {
  if (!have.has(name)) console.warn(`Note: built-in attribute ${name} is missing in this account. Add it in Brevo > Contacts > Settings.`);
}
for (const [name, type] of Object.entries(ATTRIBUTES)) {
  if (have.has(name)) {
    console.log(`= ${name} already exists`);
    continue;
  }
  if (!APPLY) {
    console.log(`+ would create ${name} (${type})`);
    continue;
  }
  const r = await api('POST', `/contacts/attributes/normal/${name}`, { type });
  console.log(r.ok ? `+ created ${name} (${type})` : `! ${name} failed: ${r.status} ${JSON.stringify(r.body)}`);
}

// Everything Energize lives in its own folder, apart from the other websites that share this Brevo account,
// and every list name starts with "Energize:" so it stands out even where folders are not shown.
const FOLDER = 'Energize Music Website';
const LISTS = [
  ['Energize: Energizers', 'BREVO_ENERGIZERS_LIST_ID'],
  ['Energize: Be the first to know', 'BREVO_NEWSLETTER_LIST_ID'],
  ['Energize: Website enquiries', 'BREVO_CONTACT_LIST_ID'],
];
const folders = await api('GET', '/contacts/folders?limit=50');
let folderId = folders.body?.folders?.find((f) => f.name.toLowerCase() === FOLDER.toLowerCase())?.id;
if (folderId) console.log(`= folder "${FOLDER}" exists`);
else if (!APPLY) console.log(`+ would create the folder "${FOLDER}"`);
else {
  const r = await api('POST', '/contacts/folders', { name: FOLDER });
  if (!r.ok) {
    console.error(`! folder failed: ${r.status} ${JSON.stringify(r.body)}`);
    process.exit(1);
  }
  folderId = r.body.id;
  console.log(`+ created the folder "${FOLDER}"`);
}
const lists = await api('GET', '/contacts/lists?limit=50');
const env = [];
for (const [name, variable] of LISTS) {
  const found = lists.body?.lists?.find((l) => l.name.toLowerCase() === name.toLowerCase());
  if (found) {
    console.log(`= list "${name}" exists`);
    env.push(`${variable}=${found.id}`);
  } else if (!APPLY) console.log(`+ would create the list "${name}" in "${FOLDER}"`);
  else {
    const r = await api('POST', '/contacts/lists', { name, folderId });
    if (r.ok) {
      console.log(`+ created the list "${name}"`);
      env.push(`${variable}=${r.body.id}`);
    } else console.log(`! list "${name}" failed: ${r.status} ${JSON.stringify(r.body)}`);
  }
}
if (env.length) console.log(`\nSet these in Vercel:\n${env.join('\n')}`);
if (!APPLY) console.log('\nPreview only. Run again with --apply to make these changes.');
