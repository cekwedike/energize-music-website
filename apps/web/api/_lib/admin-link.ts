/**
 * Signed links for community managers ("Mark as added to the community").
 * The link carries the contact id and an expiry, signed with ENERGIZERS_ADMIN_SECRET, so only someone holding the
 * email can use it, and it stops working after 60 days.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from './brevo.js';

const TTL_DAYS = 60;

const sign = (secret: string, id: number, exp: number) => createHmac('sha256', secret).update(`energizer-added.${id}.${exp}`).digest('base64url');

/** The page URL, or null when ENERGIZERS_ADMIN_SECRET is not set (the email then explains the Brevo way instead). */
export function markAddedUrl(id: number): string | null {
  const secret = env('ENERGIZERS_ADMIN_SECRET');
  if (!secret || secret.length < 24) return null;
  const exp = Math.floor(Date.now() / 1000) + TTL_DAYS * 86400;
  const site = (env('PUBLIC_SITE_URL') ?? 'https://www.energize-music.com').replace(/\/$/, '');
  return `${site}/api/energizers-added?c=${id}&e=${exp}&s=${sign(secret, id, exp)}`;
}

/** Checks a link's id, expiry and signature. Returns the contact id, or null. */
export function verifyMarkAdded(c: string | null, e: string | null, s: string | null): number | null {
  const secret = env('ENERGIZERS_ADMIN_SECRET');
  if (!secret || !c || !e || !s || !/^\d{1,12}$/.test(c) || !/^\d{1,12}$/.test(e)) return null;
  const id = Number(c), exp = Number(e);
  if (exp < Date.now() / 1000) return null;
  const expected = Buffer.from(sign(secret, id, exp));
  const given = Buffer.from(s);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return id;
}
