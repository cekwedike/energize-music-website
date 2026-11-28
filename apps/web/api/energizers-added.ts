/**
 * /api/energizers-added: the "Mark as added to the community" button in the community-manager email.
 *
 * GET shows a confirm page; POST makes the change. Email security scanners open links on their own, so a GET must
 * never change anything. The link is signed (api/_lib/admin-link.ts) and expires after 60 days.
 * Sets EM_COMMUNITY_STATUS=added and EM_COMMUNITY_ADDED_AT on the contact.
 *
 * Env: BREVO_API_KEY, ENERGIZERS_ADMIN_SECRET
 */
import { FormError, assertAllowedOrigin, escapeHtml, rateLimit } from './_lib/brevo.js';
import { verifyMarkAdded } from './_lib/admin-link.js';
import { findContact, updateContact } from './_lib/contacts.js';

function page(status: number, title: string, body: string): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fafaf8;color:#0b0b0d;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif}
  main{width:min(92vw,30rem);padding:2rem 0}
  h1{margin:0 0 .75rem;font:600 2rem/1.1 Georgia,serif}
  p{margin:0 0 1.25rem;color:#5c5c63}
  button{width:100%;min-height:3.5rem;border:0;border-radius:.25rem;background:#0b0b0d;color:#fff;font:700 1rem system-ui,sans-serif;cursor:pointer}
  button:hover{background:#2563eb}
</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', // same-origin, not no-referrer: with no-referrer browsers send "Origin: null" on the confirm form and the
      // origin check rejects it. same-origin still never sends the signed link to other sites.
      'referrer-policy': 'same-origin' },
  });
}

const expired = () => page(410, 'Link expired', '<h1>This link has expired</h1><p>Set EM_COMMUNITY_STATUS to added on their contact in Brevo instead.</p>');
const nameOf = (a: Record<string, unknown>) => [a.FIRSTNAME, a.LASTNAME].filter((v) => typeof v === 'string' && v).join(' ') || 'this Energizer';

export async function GET(request: Request): Promise<Response> {
  try {
    rateLimit(request, 'energizers-added');
    const url = new URL(request.url);
    const [c, e, s] = ['c', 'e', 's'].map((k) => url.searchParams.get(k));
    const id = verifyMarkAdded(c, e, s);
    if (!id) return expired();
    const contact = await findContact(String(id), 'contact_id');
    if (!contact) return expired();
    const name = escapeHtml(nameOf(contact.attributes));
    if (contact.attributes.EM_COMMUNITY_STATUS === 'added') {
      return page(200, 'Already added', `<h1>${name} is already marked as added</h1><p>Nothing more to do.</p>`);
    }
    return page(
      200,
      'Mark as added',
      `<h1>Is ${name} in the community?</h1><p>Confirm once they're in the group, so the team knows they've been welcomed.</p>
       <form method="post"><input type="hidden" name="c" value="${escapeHtml(c ?? '')}"><input type="hidden" name="e" value="${escapeHtml(e ?? '')}"><input type="hidden" name="s" value="${escapeHtml(s ?? '')}">
       <button type="submit">Yes, mark ${name} as added</button></form>`,
    );
  } catch (error) {
    if (!(error instanceof FormError)) console.error('[energizers-added] Unexpected error', error);
    return page(500, 'Something went wrong', '<h1>Something went wrong</h1><p>Please try again in a moment.</p>');
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertAllowedOrigin(request);
    rateLimit(request, 'energizers-added');
    const form = await request.formData();
    const get = (k: string) => (typeof form.get(k) === 'string' ? (form.get(k) as string) : null);
    const id = verifyMarkAdded(get('c'), get('e'), get('s'));
    if (!id) return expired();
    const contact = await findContact(String(id), 'contact_id');
    if (!contact) return expired();
    await updateContact(id, { attributes: { EM_COMMUNITY_STATUS: 'added', EM_COMMUNITY_ADDED_AT: new Date().toISOString().slice(0, 10) } });
    const name = escapeHtml(nameOf(contact.attributes));
    return page(200, 'Marked as added', `<h1>Done. ${name} is marked as added.</h1><p>Thank you for welcoming them.</p>`);
  } catch (error) {
    if (!(error instanceof FormError)) console.error('[energizers-added] Unexpected error', error);
    return page(500, 'Something went wrong', '<h1>Something went wrong</h1><p>Please try again in a moment.</p>');
  }
}
