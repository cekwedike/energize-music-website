#!/usr/bin/env node
/**
 * Gives every contact in one list a private update code, for the personal link in the "Update your details"
 * campaign:  https://www.energize-music.com/energizers?t={{ contact.EM_UPDATE_CODE }}
 *
 * The code is stored twice: as the contact's ext_id (how /api/energizers finds the contact) and as the EM_UPDATE_CODE
 * attribute (so campaigns can print it). Contacts that already have a code are skipped. Contacts whose ext_id is
 * already used for something else are skipped and listed, never overwritten.
 *
 * Only the list you name is touched, never the rest of the account (it is shared with other websites).
 *
 *   BREVO_API_KEY=xkeysib-... node scripts/brevo-energizers-codes.mjs --list 14           # preview
 *   BREVO_API_KEY=xkeysib-... node scripts/brevo-energizers-codes.mjs --list 14 --apply   # write
 *
 * Run scripts/brevo-energizers-setup.mjs --apply first (it creates EM_UPDATE_CODE).
 */
import { randomBytes } from 'node:crypto';

const KEY = process.env.BREVO_API_KEY;
const APPLY = process.argv.includes('--apply');
const listArg = process.argv.indexOf('--list');
const LIST = listArg > -1 ? Number(process.argv[listArg + 1]) : null;
if (!KEY) {
  console.error('Set BREVO_API_KEY first.');
  process.exit(1);
}
if (!LIST) {
  console.error('Name the list with --list <id>, for example the "Energize: Energizers" list. This script never runs on the whole account.');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, path, body) => {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`https://api.brevo.com/v3${path}`, {
      method,
      headers: { 'api-key': KEY, accept: 'application/json', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429) {
      await sleep(2000 * (attempt + 1));
      continue;
    }
    const text = await res.text();
    return { ok: res.ok, status: res.status, body: text ? JSON.parse(text) : null };
  }
  return { ok: false, status: 429, body: 'rate limited' };
};

// Same format as api/_lib/contacts.ts: 20 base62 characters.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function newCode() {
  let code = '';
  while (code.length < 20) for (const b of randomBytes(32)) if (b < 248 && code.length < 20) code += ALPHABET[b % 62];
  return code;
}
const CODE = /^[A-Za-z0-9]{20}$/;

let offset = 0, seen = 0, added = 0, skipped = 0;
const conflicts = [];
for (;;) {
  const path = `/contacts/lists/${LIST}/contacts?limit=500&offset=${offset}`;
  const page = await api('GET', path);
  if (!page.ok) {
    console.error('Could not read contacts:', page.status, page.body);
    process.exit(1);
  }
  const contacts = page.body.contacts ?? [];
  if (!contacts.length) break;
  for (const c of contacts) {
    seen++;
    if (CODE.test(c.attributes?.EM_UPDATE_CODE ?? '')) {
      skipped++;
      continue;
    }
    if (c.ext_id && !CODE.test(c.ext_id)) {
      conflicts.push(`${c.id} ${c.email ?? ''} (ext_id is already "${c.ext_id}")`);
      continue;
    }
    const code = newCode();
    if (APPLY) {
      const r = await api('PUT', `/contacts/${c.id}?identifierType=contact_id`, { ext_id: code, attributes: { EM_UPDATE_CODE: code } });
      if (!r.ok) {
        console.error(`! ${c.id} failed: ${r.status} ${JSON.stringify(r.body)}`);
        continue;
      }
      await sleep(120);
    }
    added++;
  }
  offset += contacts.length;
}

console.log(`${seen} contacts read. ${skipped} already had a code. ${APPLY ? 'Added' : 'Would add'} ${added}.`);
if (conflicts.length) console.log(`\nSkipped ${conflicts.length} whose ext_id is used for something else:\n${conflicts.join('\n')}`);
if (!APPLY) console.log('\nPreview only. Run again with --apply to write the codes.');
