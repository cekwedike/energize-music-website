#!/usr/bin/env node
/**
 * One-time Brevo setup for the Energizers form (/energizers).
 * Creates the contact attributes POST /api/energizers writes, and an "Energizers" list.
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
  CITY: 'text',
  COUNTRY: 'text',
  COUNTRY_CODE: 'text',
  BIRTHDAY_DAY: 'float',
  BIRTHDAY_MONTH: 'float',
  ENERGIZER_SINCE: 'float',
  CREW: 'text',
  CREW_KEY: 'text',
  PREFERRED_CHANNEL: 'text',
  FOUND_VIA: 'text',
  REFERRED_BY: 'float',
  UPDATE_CODE: 'text',
  POSSIBLE_DUPLICATE: 'text',
  MARKETING_OPT_IN: 'boolean',
  CONSENT_AT: 'date',
  ENERGIZER_UPDATED_AT: 'date',
  COMMUNITY_STATUS: 'text',
  COMMUNITY_ADDED_AT: 'date',
  SOCIAL_INSTAGRAM: 'text',
  SOCIAL_TIKTOK: 'text',
  SOCIAL_X: 'text',
  SOCIAL_YOUTUBE: 'text',
  SOCIAL_FACEBOOK: 'text',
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

const lists = await api('GET', '/contacts/lists?limit=50');
const found = lists.body?.lists?.find((l) => l.name.toLowerCase() === 'energizers');
if (found) console.log(`= list "Energizers" exists. Set BREVO_ENERGIZERS_LIST_ID=${found.id}`);
else if (!APPLY) console.log('+ would create the list "Energizers"');
else {
  const folders = await api('GET', '/contacts/folders?limit=10');
  const folderId = folders.body?.folders?.[0]?.id;
  const r = await api('POST', '/contacts/lists', { name: 'Energizers', folderId });
  console.log(r.ok ? `+ created list "Energizers". Set BREVO_ENERGIZERS_LIST_ID=${r.body.id}` : `! list failed: ${r.status} ${JSON.stringify(r.body)}`);
}
if (!APPLY) console.log('\nPreview only. Run again with --apply to make these changes.');
