/**
 * Brevo Contacts API helpers for /api/energizers: look up, create and update contacts.
 * Files under api/_lib are not exposed as routes by Vercel.
 */
import { randomBytes } from 'node:crypto';
import { FormError, requireEnv } from './brevo.js';

const BREVO_API = 'https://api.brevo.com/v3';

export interface BrevoContact {
  id: number;
  email?: string;
  ext_id?: string;
  attributes: Record<string, unknown>;
  listIds?: number[];
}

/** How Brevo can find a contact. ext_id holds the private update code from the personal link. */
export type IdentifierType = 'email_id' | 'phone_id' | 'whatsapp_id' | 'ext_id' | 'contact_id';

async function call(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<Response> {
  const response = await fetch(`${BREVO_API}${path}`, {
    method,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': requireEnv('BREVO_API_KEY'),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response;
}

async function fail(response: Response, what: string): Promise<never> {
  const detail = await response.text().catch(() => '');
  // The reason goes to the logs only. Visitors get a generic message.
  console.error(`[energizers] Brevo ${what} failed with ${response.status}: ${detail}`);
  throw new FormError('Something went wrong on our side. Please try again in a moment.', 502);
}

/** Finds a contact, or returns null when Brevo has none for that identifier. */
export async function findContact(identifier: string, type: IdentifierType): Promise<BrevoContact | null> {
  const response = await call('GET', `/contacts/${encodeURIComponent(identifier)}?identifierType=${type}`);
  if (response.status === 404) return null;
  // Brevo answers 400 for identifiers it cannot parse (for example an odd phone format): treat as not found.
  if (response.status === 400) return null;
  if (!response.ok) return fail(response, `lookup (${type})`);
  return (await response.json()) as BrevoContact;
}

/** Creates a contact and returns its Brevo id. */
export async function createContact(body: {
  email: string;
  ext_id: string;
  attributes: Record<string, unknown>;
  listIds: number[];
}): Promise<number> {
  const response = await call('POST', '/contacts', { ...body, updateEnabled: false });
  if (!response.ok) return fail(response, 'create');
  const created = (await response.json().catch(() => ({}))) as { id?: number };
  if (created.id) return created.id;
  // Some accounts answer 204 with no body; read the contact back to get its id.
  const found = await findContact(body.email, 'email_id');
  if (!found) throw new FormError('Something went wrong on our side. Please try again in a moment.', 502);
  return found.id;
}

/** Updates a contact by its Brevo id. */
export async function updateContact(
  id: number,
  body: { attributes: Record<string, unknown>; listIds?: number[]; ext_id?: string },
): Promise<void> {
  const response = await call('PUT', `/contacts/${id}?identifierType=contact_id`, body);
  if (!response.ok) await fail(response, 'update');
}

/** A new private update code: 20 base62 characters, about 119 bits. */
export function newUpdateCode(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = randomBytes(40);
  let code = '';
  for (const byte of bytes) {
    // Rejection sampling keeps every character equally likely.
    if (byte < 248) code += alphabet[byte % 62];
    if (code.length === 20) break;
  }
  return code.length === 20 ? code : newUpdateCode();
}

/** t***@gmail.com */
export function maskEmail(email: string | undefined): string {
  if (!email || !email.includes('@')) return '';
  const [user, domain] = email.split('@');
  return `${user.slice(0, 1)}***@${domain}`;
}

/** +234 *** *** *567 */
export function maskPhone(phone: unknown): string {
  if (typeof phone !== 'string' || phone.length < 6) return '';
  const digits = phone.replace(/[^\d+]/g, '');
  return `${digits.slice(0, digits.length > 10 ? 4 : 2)} *** *** *${digits.slice(-3)}`;
}
