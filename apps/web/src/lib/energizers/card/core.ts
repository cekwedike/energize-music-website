/**
 * Energizer card engine: shared state, timing, layers and text helpers.
 * Everything is drawn on <canvas> in the browser. The photo never leaves the device.
 */

export type Ctx = CanvasRenderingContext2D;
export type Style = 'stage' | 'pass' | 'cover';
export type Format = 'story' | 'post';
export type Frame = { zoom: number; ox: number; oy: number };
export type Cam = { z: number; cx: number; cy: number; tx: number; ty: number };
export type Tilt = { sway: number; shine: number; x: number };
export type Fx = { seed?: number; grain?: number; grainSize?: number; tilt?: Tilt | null; /** Stage without the light beams (special cards). */ noBeams?: boolean };
type Src = CanvasImageSource & { width: number; height: number };

export interface CardData {
  first: string;
  since: number;
  city: string;
  country: string;
  crew: string;
  /** Brevo contact id. Absent when the submission was saved by the backup email. */
  memberNo?: number;
  /** A printed number that is not a contact id, for special cards (founders: "001"). Uses the general link. */
  memberLabel?: string;
}

export const STYLES: Style[] = ['stage', 'pass', 'cover'];
export const SIZES: Record<Format, [number, number]> = { story: [1080, 1920], post: [1080, 1350] };
export const BLUE = '#2563eb';
export const FPS = 30;
export const END = 99; // any time past every timeline: the finished card

// Every film is a 15-second loop: intro, a living middle, then the intro rewinds so the last frame matches the first.
export const LOOP = 15;
const REWIND = 2;
export const INTRO: Record<Style, number> = { stage: 3.0, pass: 4.6, cover: 3.7 };

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a), 0, 1);
export const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
export const ease = {
  out3: (p: number) => 1 - Math.pow(1 - p, 3),
  inOut3: (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
  outBack: (p: number) => {
    const c1 = 1.4, c3 = c1 + 1;
    return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
  },
};
export const wave = (lt: number, period: number, offset = 0) => Math.sin((lt / period + offset) * Math.PI * 2);
/** A 120 BPM kick: 1 on each beat, decaying fast. */
export const beat = (lt: number) => Math.exp(-((lt * 2) % 1) * 7);

/**
 * Maps clip time to: ti (intro time: forward, hold, then rewind to 0 in the last seconds), amp (strength of the
 * living motion, eased at both ends so the loop never jumps) and lt (clip time, for the living rhythm).
 */
export function phase(style: Style, t: number) {
  if (t >= END) return { ti: END, amp: 0, lt: 0 };
  const intro = INTRO[style], rewindAt = LOOP - REWIND;
  const r = seg(t, rewindAt, LOOP);
  const ti = t < rewindAt ? t : intro * (1 - (r < 0.5 ? 2 * r * r : 1 - Math.pow(-2 * r + 2, 2) / 2));
  const s = (p: number) => p * p * (3 - 2 * p);
  const amp = s(seg(t, intro, intro + 1.2)) * (1 - s(seg(t, rewindAt - 1.2, rewindAt)));
  return { ti, amp, lt: t };
}

export const defaultFrame = (): Frame => ({ zoom: 1, ox: 0, oy: -0.1 });

export const state = {
  format: 'story' as Format,
  style: 'stage' as Style,
  img: null as Src | null,
  imgId: 0,
  logo: null as HTMLImageElement | null,
  wordmark: null as HTMLImageElement | null,
  frames: { stage: defaultFrame(), pass: defaultFrame(), cover: defaultFrame() } as Record<Style, Frame>,
  manual: { stage: false, pass: false, cover: false } as Record<Style, boolean>,
  subject: null as { cx: number; cy: number; h: number } | null, // the face, in image pixels
  mask: null as HTMLCanvasElement | null, // the main person, alpha, the size of the image
  cutout: true,
  data: { first: 'Energizer', since: new Date().getFullYear(), city: '', country: '', crew: '' } as CardData,
};

export const memberNo = () => state.data.memberLabel ?? (state.data.memberNo ? String(state.data.memberNo).padStart(4, '0') : '');
/** Personal short link. /join/:no redirects to /energizers?ref=:no (vercel.json) so referrals are counted. */
export const joinLink = () => (state.data.memberNo && !state.data.memberLabel ? `energize-music.com/join/${memberNo()}` : 'energize-music.com/energizers');
export const cta = () => `Become an Energizer: ${joinLink()}`;
export const place = (d: CardData) => [d.city, d.country].filter(Boolean).join(', ');

// Chrome's default image smoothing is 'low' (jagged photo edges when scaled) and resizing a canvas resets it, so
// every scaled draw goes through this helper.
export function draw(ctx: Ctx, src: CanvasImageSource, x: number, y: number, w?: number, h?: number) {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (w === undefined || h === undefined) ctx.drawImage(src, x, y);
  else ctx.drawImage(src, x, y, w, h);
}
export const ctx2d = (c: HTMLCanvasElement, opts?: CanvasRenderingContext2DSettings) => c.getContext('2d', opts) as Ctx;
export function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/* ---------------- caches ---------------- */

const cache = new Map<string, HTMLCanvasElement>();
export function cached(key: string, make: () => HTMLCanvasElement) {
  const hit = cache.get(key);
  if (hit) return hit;
  if (cache.size > 64) cache.clear();
  const v = make();
  cache.set(key, v);
  return v;
}
export const clearCache = () => cache.clear();
const pool = new Map<string, HTMLCanvasElement>();
export function scratch(name: string, w: number, h: number) {
  w = Math.round(w);
  h = Math.round(h);
  let c = pool.get(name);
  if (!c) {
    c = document.createElement('canvas');
    pool.set(name, c);
  }
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  } else ctx2d(c).clearRect(0, 0, w, h);
  return c;
}
const fkey = (f: Frame) => `${f.zoom.toFixed(3)},${f.ox.toFixed(3)},${f.oy.toFixed(3)}`;

export function coverRect(img: Src, w: number, h: number, f: Frame) {
  const s = Math.max(w / img.width, h / img.height) * f.zoom;
  const dw = img.width * s, dh = img.height * s;
  return { dx: (w - dw) / 2 + (f.ox * (dw - w)) / 2, dy: (h - dh) / 2 + (f.oy * (dh - h)) / 2, dw, dh, s };
}

/** The photo cropped to w x h. 'color' natural, 'cover' a little punchier, 'duotone' the site blue. */
export function photo(w: number, h: number, mode: 'color' | 'cover' | 'duotone', f: Frame) {
  w = Math.max(1, Math.round(w));
  h = Math.max(1, Math.round(h));
  return cached(`p|${state.imgId}|${w}x${h}|${mode}|${fkey(f)}`, () => {
    const img = state.img!;
    const c = canvas(w, h), x = ctx2d(c, { willReadFrequently: mode === 'duotone' });
    const r = coverRect(img, w, h, f);
    if (mode === 'cover') x.filter = 'contrast(1.08) saturate(1.1)';
    if (mode === 'color') x.filter = 'contrast(1.04) saturate(1.06)';
    draw(x, img, r.dx, r.dy, r.dw, r.dh);
    if (mode === 'duotone') {
      const d = x.getImageData(0, 0, w, h), p = d.data;
      const R = [9, 37, 237], G = [9, 79, 242], B = [15, 235, 255];
      for (let i = 0; i < p.length; i += 4) {
        let l = (0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2]) / 255;
        l = Math.pow(clamp((l - 0.03) * 1.15, 0, 1), 0.72);
        const t = l * 2, k = t < 1 ? 0 : 1, fr = t - k;
        p[i] = R[k] + (R[k + 1] - R[k]) * fr;
        p[i + 1] = G[k] + (G[k + 1] - G[k]) * fr;
        p[i + 2] = B[k] + (B[k + 1] - B[k]) * fr;
      }
      x.putImageData(d, 0, 0);
    }
    return c;
  });
}

/** The person mask cropped like photo(). Null when no person was found or the cut-out is off. */
export function mask(w: number, h: number, f: Frame) {
  const m = state.mask;
  if (!m || !state.cutout || !state.img) return null;
  w = Math.round(w);
  h = Math.round(h);
  return cached(`m|${state.imgId}|${w}x${h}|${fkey(f)}`, () => {
    const c = canvas(w, h);
    const r = coverRect(state.img!, w, h, f);
    draw(ctx2d(c), m, r.dx, r.dy, r.dw, r.dh);
    return c;
  });
}

export const still = (W: number, H: number): Cam => ({ z: 1, cx: W / 2, cy: H / 2, tx: 0, ty: 0 });
/** A camera move: scale z about (cx, cy), then shift by (tx, ty). */
export function camDraw(ctx: Ctx, src: Src, cam: Cam, w = src.width, h = src.height) {
  ctx.save();
  ctx.translate(cam.cx + cam.tx, cam.cy + cam.ty);
  ctx.scale(cam.z, cam.z);
  ctx.translate(-cam.cx, -cam.cy);
  draw(ctx, src, 0, 0, w, h);
  ctx.restore();
}

/** The person in natural colour, cut out, with a soft blue glow so they sit in the scene. */
export function drawPerson(ctx: Ctx, w: number, h: number, f: Frame, cam: Cam, alpha: number, u: number) {
  const m = mask(w, h, f);
  if (!m || alpha <= 0) return;
  const p = scratch('person', w, h), x = ctx2d(p);
  camDraw(x, photo(w, h, 'color', f), cam);
  x.globalCompositeOperation = 'destination-in';
  camDraw(x, m, cam);
  x.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = 'rgba(37,99,235,.6)';
  ctx.shadowBlur = 70 * u;
  draw(ctx, p, 0, 0);
  ctx.restore();
}

/** Copies the person out of a finished scene and puts them back on top inside clip, in front of the type. */
export function personOnTop(ctx: Ctx, scene: HTMLCanvasElement, w: number, h: number, f: Frame, cam: Cam, clip: { x: number; y: number; w: number; h: number }) {
  const m = mask(w, h, f);
  if (!m) return;
  const p = scratch('top', w, h), x = ctx2d(p);
  draw(x, scene, 0, 0);
  x.globalCompositeOperation = 'destination-in';
  camDraw(x, m, cam);
  x.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.beginPath();
  ctx.rect(clip.x, clip.y, clip.w, clip.h);
  ctx.clip();
  draw(ctx, p, 0, 0);
  ctx.restore();
}

/** The head on the card after the camera move, padded for hair. Null when no face is known. */
export function headBox(W: number, H: number, f: Frame, cam: Cam) {
  const sb = state.subject;
  if (!sb || !state.img) return null;
  const r = coverRect(state.img, W, H, f);
  const map = (x: number, y: number) => ({ x: cam.cx + cam.tx + (x - cam.cx) * cam.z, y: cam.cy + cam.ty + (y - cam.cy) * cam.z });
  const c = map(r.dx + sb.cx * r.s, r.dy + sb.cy * r.s), hh = sb.h * r.s * cam.z;
  return { x: c.x - hh * 0.9, y: c.y - hh * 0.9, w: hh * 1.8, h: hh * 1.55 };
}

let grainTile: HTMLCanvasElement | null = null;
/** Film grain. size 2 in video so it survives compression (ours and the social apps'). */
export function grain(ctx: Ctx, w: number, h: number, a: number, seed?: number, size = 1) {
  if (!grainTile) {
    grainTile = canvas(256, 256);
    const g = ctx2d(grainTile), d = g.createImageData(256, 256);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = Math.random() * 255;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
      d.data[i + 3] = 255;
    }
    g.putImageData(d, 0, 0);
  }
  const pat = ctx.createPattern(grainTile, 'repeat');
  if (!pat) return;
  if (seed || size !== 1) pat.setTransform(new DOMMatrix().translate(((seed || 0) * 97) % 256, ((seed || 0) * 61) % 256).scale(size));
  ctx.save();
  ctx.globalAlpha = a;
  ctx.globalCompositeOperation = 'overlay';
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

export function tinted(img: HTMLImageElement, color: string, width: number) {
  return cached(`t|${img === state.wordmark ? 'wm' : 'logo'}|${color}|${Math.round(width)}`, () => {
    const h = (width * img.height) / img.width;
    const c = canvas(Math.ceil(width), Math.ceil(h)), x = ctx2d(c);
    draw(x, img, 0, 0, width, h);
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = color;
    x.fillRect(0, 0, c.width, c.height);
    return c;
  });
}
export const wordmarkByHeight = (color: string, h: number) => {
  const wm = state.wordmark!;
  return tinted(wm, color, (h * wm.width) / wm.height);
};

/* ---------------- text ---------------- */

export function font(ctx: Ctx, weight: number, size: number, family: string, style = '') {
  ctx.font = `${style} ${weight} ${size}px ${family}`.trim();
}
export function spacing(ctx: Ctx, px: number) {
  if ('letterSpacing' in ctx) (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${px}px`;
}
export function fitSize(ctx: Ctx, text: string, weight: number, family: string, maxW: number, maxSize: number, style = '', sp = 0) {
  let s = maxSize;
  for (let i = 0; i < 80; i++) {
    font(ctx, weight, s, family, style);
    spacing(ctx, sp * s);
    if (ctx.measureText(text).width <= maxW || s <= 8) break;
    s = Math.max(8, s * 0.95);
  }
  return s;
}
export function rrect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}
export function hash(str: string) {
  let h = 2166136261;
  for (const ch of str) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* Whole-line text moves. Type is never animated letter by letter. */
export function riseIn(ctx: Ctx, p: number, baseline: number, height: number, paint: () => void) {
  if (p <= 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(-4000, baseline - height * 1.25, 12000, height * 1.6);
  ctx.clip();
  ctx.translate(0, (1 - ease.out3(p)) * height * 1.3);
  paint();
  ctx.restore();
}
export function wipeIn(ctx: Ctx, p: number, x: number, y: number, w: number, h: number, paint: () => void) {
  if (p <= 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x - 10, y, (w + 20) * ease.inOut3(p), h);
  ctx.clip();
  paint();
  ctx.restore();
}
export function fadeUp(ctx: Ctx, p: number, dist: number, paint: () => void) {
  if (p <= 0) return;
  const e = ease.out3(p);
  ctx.save();
  ctx.globalAlpha *= e;
  ctx.translate(0, (1 - e) * dist);
  paint();
  ctx.restore();
}

/**
 * The ENERGIZER wordmark followed by SINCE 2019 on one baseline. The logo is drawn lettering with no digits, so
 * the year is set in Barlow Condensed ExtraBold Italic, scaled until its capitals match the wordmark's height.
 */
export function wordmarkSince(ctx: Ctx, x: number, baseline: number, h: number, color: string, d: CardData) {
  const wm = wordmarkByHeight(color, h);
  draw(ctx, wm, x, baseline - wm.height);
  font(ctx, 800, 100, 'Barlow Condensed', 'italic');
  spacing(ctx, 0);
  const cap = ctx.measureText('E').actualBoundingBoxAscent || 70;
  const size = (100 * (wm.height * 0.985)) / cap;
  font(ctx, 800, size, 'Barlow Condensed', 'italic');
  spacing(ctx, size * 0.01);
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.fillText(`SINCE ${d.since}`, x + wm.width + h * 0.3, baseline);
  spacing(ctx, 0);
}
