/**
 * Shared by the /energizers page and POST /api/energizers.
 * Keys are stored in Brevo, so never rename a key; change the label instead.
 */
import { z } from 'zod';

/** What people pick ("Your thing") and the crew name printed on their card. */
export const CREWS = [
  { key: 'singing', label: 'Singing', crew: 'Vocal Maestros' },
  { key: 'instrument', label: 'Playing an instrument', crew: 'Groove Engineers' },
  { key: 'producing', label: 'Producing music', crew: 'Beat Scientists' },
  { key: 'songwriting', label: 'Writing songs', crew: 'Pen Gang' },
  { key: 'djing', label: 'DJing', crew: 'Deck Commanders' },
  { key: 'dancing', label: 'Dancing', crew: 'Move Makers' },
  { key: 'photo-video', label: 'Photo and video', crew: 'Lens Crew' },
  { key: 'design', label: 'Design and content', crew: 'Pixel Gang' },
  { key: 'hosting', label: 'Hosting and MC', crew: 'Mic Controllers' },
  { key: 'production', label: 'Sound, lights and stage', crew: 'Backstage Wizards' },
  { key: 'events', label: 'Running events', crew: 'Show Runners' },
  { key: 'promotion', label: 'Spreading the word', crew: 'Street Team' },
  { key: 'listening', label: 'Just here for the music', crew: 'Good Energy Gees' },
] as const;
export type CrewKey = (typeof CREWS)[number]['key'];
const crewKeys = CREWS.map((c) => c.key) as [CrewKey, ...CrewKey[]];
export const crewByKey = (key: string) => CREWS.find((c) => c.key === key);

export const CHANNELS = [
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'email', label: 'Email' },
  { key: 'sms', label: 'Text message' },
  { key: 'call', label: 'Phone call' },
] as const;
export type ChannelKey = (typeof CHANNELS)[number]['key'];
const channelKeys = CHANNELS.map((c) => c.key) as [ChannelKey, ...ChannelKey[]];
/** Brevo keeps the picked channels as one text attribute: "whatsapp,email". */
export const parseChannels = (v: unknown): ChannelKey[] =>
  typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter((s): s is ChannelKey => (channelKeys as string[]).includes(s)) : [];

export const FOUND_VIA = [
  { key: 'event', label: 'At an Energize event' },
  { key: 'friend', label: 'A friend told me' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'tiktok', label: 'TikTok' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'x', label: 'X' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'artist', label: 'Through one of the artistes' },
  { key: 'member', label: "I'm already an Energizer" },
  { key: 'other', label: 'Somewhere else' },
] as const;
export type FoundViaKey = (typeof FOUND_VIA)[number]['key'];
const foundViaKeys = FOUND_VIA.map((f) => f.key) as [FoundViaKey, ...FoundViaKey[]];

/**
 * Optional socials. People type a username; the full link is built here and stored on the contact.
 * Pasted links and leading @ are cleaned up, so "https://instagram.com/ada.obi/" and "@ada.obi" both give "ada.obi".
 */
export const SOCIALS = [
  { key: 'instagram', label: 'Instagram', prefix: 'instagram.com/', url: (h: string) => `https://www.instagram.com/${h}` },
  { key: 'tiktok', label: 'TikTok', prefix: 'tiktok.com/@', url: (h: string) => `https://www.tiktok.com/@${h}` },
  { key: 'x', label: 'X', prefix: 'x.com/', url: (h: string) => `https://x.com/${h}` },
  { key: 'youtube', label: 'YouTube', prefix: 'youtube.com/@', url: (h: string) => `https://www.youtube.com/@${h}` },
  { key: 'facebook', label: 'Facebook', prefix: 'facebook.com/', url: (h: string) => `https://www.facebook.com/${h}` },
] as const;
export type SocialKey = (typeof SOCIALS)[number]['key'];
export type Socials = Partial<Record<SocialKey, string>>;
export const HANDLE_PATTERN = /^[A-Za-z0-9._-]{1,60}$/;
/** "https://www.instagram.com/ada.obi/?hl=en" or "@ada.obi" to "ada.obi". Empty when nothing usable is left. */
export function cleanHandle(raw: string): string {
  let v = raw.trim();
  if (/[/:]/.test(v)) v = v.split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? '';
  return v.replace(/^@+/, '').trim();
}
/** The Brevo attribute for each network, for example SOCIAL_INSTAGRAM. */
export const socialAttribute = (key: SocialKey) => `SOCIAL_${key.toUpperCase()}`;


export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** Earliest year offered for "Energizer since". */
export const FIRST_YEAR = 2012;

/** Update codes are random base62 strings (about 119 bits), stored on the Brevo contact as ext_id and UPDATE_CODE. */
export const UPDATE_CODE_PATTERN = /^[A-Za-z0-9]{20}$/;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

export const submissionSchema = z
  .object({
    code: z.string().regex(UPDATE_CODE_PATTERN).optional(),
    ref: z.coerce.number().int().positive().max(1_000_000_000).optional(),
    firstName: z.string().trim().min(1, 'Please add your first name.').max(60),
    lastName: z.string().trim().min(1, 'Please add your last name.').max(60),
    // With an update code, people may keep the email and phone on file without seeing them.
    keepEmail: z.boolean().optional().default(false),
    email: z.string().trim().toLowerCase().email('Please check your email address.').max(254).optional(),
    keepPhone: z.boolean().optional().default(false),
    phone: z.string().trim().max(24).optional(),
    whatsappSame: z.boolean().default(true),
    whatsapp: z.string().trim().max(24).optional(),
    countryCode: z.string().trim().length(2).toUpperCase(),
    city: z.string().trim().min(1, 'Please add your city.').max(80),
    birthDay: z.number().int().min(1).max(31).optional(),
    birthMonth: z.number().int().min(1).max(12).optional(),
    since: z.number().int().min(FIRST_YEAR - 1).max(2100),
    crew: z.enum(crewKeys),
    channels: z.array(z.enum(channelKeys)).min(1, 'Please pick at least one way to reach you.').max(CHANNELS.length),
    socials: z
      .record(z.string(), z.string().max(120))
      .optional()
      .transform((v, ctx) => {
        const out: Socials = {};
        for (const [key, raw] of Object.entries(v ?? {})) {
          const net = SOCIALS.find((n) => n.key === key);
          const handle = cleanHandle(raw);
          if (!net || !handle) continue;
          if (!HANDLE_PATTERN.test(handle)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Please check your ${net.label} username.` });
            return z.NEVER;
          }
          out[net.key] = handle;
        }
        return out;
      }),
    foundVia: z.enum(foundViaKeys).optional(),
    foundViaOther: optionalText(120),
    welfare: optionalText(2000),
    consentData: z.literal(true, { errorMap: () => ({ message: 'Please agree to us keeping your details.' }) }),
    consentNews: z.boolean().default(false),
    // Honeypot: real visitors never see or fill this field.
    company: z.string().max(0).optional().default(''),
  })
  .refine((v) => v.keepEmail || !!v.email, { message: 'Please add your email address.', path: ['email'] })
  .refine((v) => v.keepPhone || !!v.phone, { message: 'Please add your phone number.', path: ['phone'] })
  .refine((v) => (v.keepEmail || v.keepPhone ? !!v.code : true), { message: 'Please add your email and phone number.', path: ['email'] });

export type Submission = z.infer<typeof submissionSchema>;

/** What GET /api/energizers?t=<code> returns: enough to pre-fill the form, with contact details masked. */
export interface Profile {
  firstName: string;
  lastName: string;
  emailMasked: string;
  phoneMasked: string;
  countryCode: string;
  city: string;
  birthDay?: number;
  birthMonth?: number;
  since?: number;
  crew?: CrewKey;
  channels?: ChannelKey[];
  socials?: Socials;
}

export interface SubmitResult {
  ok: boolean;
  memberNo?: number;
  firstName?: string;
  updated?: boolean;
  /** The email is already an Energizer: nothing was changed, and their personal link was emailed to them. */
  linkSent?: boolean;
  error?: string;
  message?: string;
}
