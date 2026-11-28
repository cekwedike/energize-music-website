/**
 * The card step of /energizers: photo, style, format, preview playback, export and sharing.
 * Call startCard(data) once the form has been submitted.
 */
import { END, INTRO, LOOP, SIZES, STYLES, clamp, clearCache, ctx2d, defaultFrame, draw, joinLink, state, type CardData, type Format, type Style, type Tilt } from './core';
import { DRAW } from './styles';
import { analyse } from './vision';
import { canMakeVideo, makeVideo } from './video';

const PREVIEW_SCALE = 0.5;
const MAX_UPSCALE = 1.15;
const SAMPLE = '/next/greatman.webp';
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const $$ = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(document.querySelectorAll<T>(sel));
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const ui = {
  kind: 'photo' as 'photo' | 'video',
  userPhoto: false,
  previewT: { stage: END, pass: END, cover: END } as Record<Style, number>,
  tilt: null as Tilt | null,
  adjusting: false,
  lowRes: false,
  revealPending: false,
};

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.decoding = 'async';
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });
}
/** Keeps up to 4096 px and 16 MP (the iPhone canvas limit): enough for Full HD cards without huge memory. */
function downscale(img: HTMLImageElement) {
  const s = Math.min(1, 4096 / Math.max(img.width, img.height), Math.sqrt(16e6 / (img.width * img.height)));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * s);
  c.height = Math.round(img.height * s);
  draw(ctx2d(c), img, 0, 0, c.width, c.height);
  return c;
}

/* ---------------- rendering ---------------- */

function render(target: HTMLCanvasElement, style: Style, scale = 1, t = END, tilt: Tilt | null = null) {
  const [W, H] = SIZES[state.format].map((n) => Math.round(n * scale));
  if (target.width !== W) target.width = W;
  if (target.height !== H) target.height = H;
  const ctx = ctx2d(target);
  ctx.clearRect(0, 0, W, H);
  DRAW[style](ctx, W, H, state.data, t, tilt ? { tilt } : {});
}
const cardCanvas = (style: Style) => document.querySelector<HTMLCanvasElement>(`.ezc-card[data-style=${style}] canvas`)!;
const renderOne = (style: Style) => render(cardCanvas(style), style, PREVIEW_SCALE, ui.previewT[style], style === 'pass' ? ui.tilt : null);
let queued = false;
function renderAll() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    STYLES.forEach(renderOne);
  });
}

let playRaf = 0;
/** Plays films in the preview. The finishing moment plays just the intros; the Video preview plays the whole loop. */
function play(styles: Style[], stagger = 0.05, full = false) {
  if (reduceMotion()) return;
  cancelAnimationFrame(playRaf);
  const length = (s: Style) => (full ? LOOP : INTRO[s] + 0.3);
  const t0 = performance.now();
  styles.forEach((s) => (ui.previewT[s] = 0));
  const step = (now: number) => {
    const el = (now - t0) / 1000;
    let running = false;
    styles.forEach((s, i) => {
      const t = Math.max(0, el - i * stagger);
      ui.previewT[s] = t >= length(s) ? END : t;
      if (t < length(s)) running = true;
      renderOne(s);
    });
    if (running) playRaf = requestAnimationFrame(step);
  };
  playRaf = requestAnimationFrame(step);
}

/* ---------------- framing ---------------- */

const TARGETS: Record<Style, Record<Format, { x: number; y: number; h: number }>> = {
  stage: { story: { x: 0.5, y: 0.36, h: 0.11 }, post: { x: 0.5, y: 0.33, h: 0.14 } },
  cover: { story: { x: 0.5, y: 0.22, h: 0.12 }, post: { x: 0.5, y: 0.255, h: 0.15 } }, // head top meets the masthead
  pass: { story: { x: 0.5, y: 0.45, h: 0.32 }, post: { x: 0.5, y: 0.45, h: 0.36 } },
};
function photoArea(style: Style): [number, number] {
  if (style === 'pass') return [664, state.format === 'story' ? 520 : 380];
  return SIZES[state.format];
}
function frameFor(style: Style) {
  const sb = state.subject, img = state.img;
  if (!sb || !img) return defaultFrame();
  const [W, H] = photoArea(style), tg = TARGETS[style][state.format];
  const s0 = Math.max(W / img.width, H / img.height);
  const maxZoom = Math.max(1, Math.min(2.2, MAX_UPSCALE / s0)); // keep the face sharp: no big upscales
  const zoom = clamp((tg.h * H) / (sb.h * s0), 1, maxZoom);
  const s = s0 * zoom, dw = img.width * s, dh = img.height * s;
  const ox = dw > W + 0.5 ? clamp((tg.x * W - sb.cx * s - (W - dw) / 2) / ((dw - W) / 2), -1, 1) : 0;
  const oy = dh > H + 0.5 ? clamp((tg.y * H - sb.cy * s - (H - dh) / 2) / ((dh - H) / 2), -1, 1) : 0;
  return { zoom, ox, oy };
}
function autoFrame() {
  STYLES.forEach((st) => {
    if (!state.manual[st]) state.frames[st] = frameFor(st);
  });
  $<HTMLInputElement>('ezc-zoom').value = String(state.frames[state.style].zoom);
  renderAll();
}

const SMALL = ' This photo is small, so the card may look soft. The original from your camera roll works best.';
function status(msg: string) {
  $('ezc-status').textContent = msg + (ui.lowRes && ui.userPhoto ? SMALL : '');
}

/* ---------------- selection ---------------- */

const isCarousel = () => matchMedia('(max-width: 860px)').matches;
function selectStyle(style: Style, scroll: boolean) {
  const changed = style !== state.style;
  state.style = style;
  $$('.ezc-card').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.style === style)));
  $$('.ezc-style-switch button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.style === style)));
  $<HTMLInputElement>('ezc-zoom').value = String(state.frames[style].zoom);
  const cards = $('ezc-cards');
  if (scroll && isCarousel()) {
    const card = cards.querySelector<HTMLElement>(`.ezc-card[data-style=${style}]`)!;
    cards.scrollTo({ left: card.offsetLeft - (cards.clientWidth - card.offsetWidth) / 2, behavior: reduceMotion() ? 'auto' : 'smooth' });
  }
  if (changed && ui.kind === 'video') play([style], 0, true);
}

/* ---------------- export and share ---------------- */

let exportCache: { key: string; blob: Blob | null } = { key: '', blob: null };
const exportKey = () => JSON.stringify([ui.kind, state.style, state.format, state.frames[state.style], state.imgId, state.cutout, !!state.mask]);
let busy = false;
function setBusy(b: boolean, label?: string) {
  busy = b;
  $$<HTMLButtonElement>('#ezc-share, #ezc-download, .ezc-social').forEach((el) => (el.disabled = b || !ui.userPhoto));
  $('ezc-share-text').textContent = label ?? 'Share card';
}
async function exportBlob(): Promise<Blob> {
  const key = exportKey();
  if (exportCache.key === key && exportCache.blob) return exportCache.blob;
  let blob: Blob;
  if (ui.kind === 'video') {
    setBusy(true, 'Making video 0%');
    try {
      blob = await makeVideo(state.style, (p) => ($('ezc-share-text').textContent = `Making video ${Math.round(p * 100)}%`));
    } finally {
      setBusy(false);
    }
  } else {
    const c = document.createElement('canvas');
    render(c, state.style, 1, END);
    blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('export'))), 'image/png'));
  }
  exportCache = { key, blob };
  return blob;
}
const ext = (blob: Blob) => (blob.type.includes('mp4') ? 'mp4' : blob.type.includes('webm') ? 'webm' : 'png');
const fileName = (blob: Blob) => `energizer-${state.data.first.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${state.style}.${ext(blob)}`;
const caption = () => `I'm an Energizer. ${state.data.crew}, since ${state.data.since}. Become one: https://${joinLink()}`;

let toastTimer = 0;
function toast(msg: string) {
  window.clearTimeout(toastTimer);
  $('ezc-toast').textContent = msg;
  toastTimer = window.setTimeout(() => ($('ezc-toast').textContent = ''), 6000);
}
function saveFile(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
async function copyCaption() {
  try {
    await navigator.clipboard.writeText(caption());
    return true;
  } catch {
    return false;
  }
}
async function shareFile(blob: Blob): Promise<'shared' | 'cancelled' | 'unsupported'> {
  const file = new File([blob], fileName(blob), { type: blob.type });
  if (!(navigator.canShare && navigator.canShare({ files: [file] }))) return 'unsupported';
  try {
    await navigator.share({ files: [file], text: caption() });
    return 'shared';
  } catch (e) {
    return (e as DOMException).name === 'AbortError' ? 'cancelled' : 'unsupported';
  }
}
async function guard(fn: () => Promise<void>) {
  if (busy || !ui.userPhoto) return;
  try {
    await fn();
  } catch (e) {
    console.error(e);
    toast((e as Error).message === 'novideo' ? 'This browser cannot make videos. Choose Photo instead.' : 'Something went wrong. Please try again.');
  }
}

// A website cannot attach a file to a post directly. On phones each button opens the share menu with the card
// attached, one tap from the app. On computers we save the card, copy the caption and open the app's composer.
const COMPOSE: Partial<Record<string, () => string>> = {
  x: () => `https://twitter.com/intent/tweet?text=${encodeURIComponent(caption())}`,
  facebook: () => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent('https://' + joinLink())}`,
  whatsapp: () => `https://wa.me/?text=${encodeURIComponent(caption())}`,
};
const NAMES: Record<string, string> = { instagram: 'Instagram', tiktok: 'TikTok', whatsapp: 'WhatsApp', x: 'X', facebook: 'Facebook' };
const mobileShare = () => !!navigator.canShare && matchMedia('(pointer: coarse)').matches;

/* ---------------- wiring ---------------- */

let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  const cards = $('ezc-cards');

  $$('.ezc-style-switch button').forEach((b) => b.addEventListener('click', () => selectStyle(b.dataset.style as Style, true)));
  let scrollTimer = 0;
  cards.addEventListener(
    'scroll',
    () => {
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        if (!isCarousel()) return;
        const mid = cards.scrollLeft + cards.clientWidth / 2;
        let best: HTMLElement | null = null, dist = Infinity;
        cards.querySelectorAll<HTMLElement>('.ezc-card').forEach((c) => {
          const dd = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid);
          if (dd < dist) {
            dist = dd;
            best = c;
          }
        });
        const style = (best as HTMLElement | null)?.dataset.style as Style | undefined;
        if (style && style !== state.style) selectStyle(style, false);
      }, 80);
    },
    { passive: true },
  );

  // Pass tilt with a sheen, mouse only. It follows the pointer and eases back on leave; nothing loops.
  const passCv = cardCanvas('pass');
  let passDragging = false, tiltRaf = 0;
  passCv.addEventListener('pointermove', (e) => {
    if (passDragging || e.pointerType !== 'mouse' || reduceMotion() || ui.previewT.pass !== END) return;
    cancelAnimationFrame(tiltRaf);
    const r = passCv.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width - 0.5) * 2;
    ui.tilt = { sway: x * 2.6, shine: 1, x };
    renderOne('pass');
  });
  passCv.addEventListener('pointerleave', () => {
    if (!ui.tilt) return;
    const from = ui.tilt, t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / 320), e = 1 - Math.pow(1 - p, 3);
      ui.tilt = p < 1 ? { sway: from.sway * (1 - e), shine: from.shine * (1 - e), x: from.x } : null;
      renderOne('pass');
      if (p < 1) tiltRaf = requestAnimationFrame(step);
    };
    tiltRaf = requestAnimationFrame(step);
  });

  // Dragging moves the photo (mouse always; on phones only in "Move photo" mode, so swiping still changes style).
  const canDrag = (card: HTMLElement) => matchMedia('(pointer: fine)').matches || (ui.adjusting && card.dataset.style === state.style);
  $$('.ezc-card').forEach((card) => {
    const style = card.dataset.style as Style;
    card.addEventListener('click', () => {
      if (!ui.adjusting) selectStyle(style, true);
    });
    const cv = card.querySelector('canvas')!;
    let drag: { x: number; y: number } | null = null;
    cv.addEventListener('pointerdown', (e) => {
      if (!canDrag(card)) return;
      drag = { x: e.clientX, y: e.clientY };
      cv.setPointerCapture(e.pointerId);
      if (style === 'pass') {
        passDragging = true;
        ui.tilt = null;
      }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const r = cv.getBoundingClientRect(), f = state.frames[style];
      f.ox = clamp(f.ox - ((e.clientX - drag.x) / r.width) * 2.4, -1, 1);
      f.oy = clamp(f.oy - ((e.clientY - drag.y) / r.height) * 2.4, -1, 1);
      state.manual[style] = true;
      ui.previewT[style] = END;
      drag = { x: e.clientX, y: e.clientY };
      renderOne(style);
    });
    const end = () => {
      drag = null;
      passDragging = false;
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
  });
  $('ezc-adjust').addEventListener('click', () => {
    ui.adjusting = !ui.adjusting;
    cards.classList.toggle('is-adjusting', ui.adjusting);
    $('ezc-adjust').textContent = ui.adjusting ? 'Done' : 'Move photo';
  });

  $('ezc-zoom').addEventListener('input', (e) => {
    state.frames[state.style].zoom = +(e.target as HTMLInputElement).value;
    state.manual[state.style] = true;
    renderOne(state.style);
  });
  $('ezc-cutout').addEventListener('change', (e) => {
    state.cutout = (e.target as HTMLInputElement).checked;
    clearCache();
    renderAll();
  });
  $$('.ezc-kind button').forEach((b) =>
    b.addEventListener('click', () => {
      ui.kind = b.dataset.kind as 'photo' | 'video';
      $$('.ezc-kind button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      if (ui.kind === 'video') {
        if (!canMakeVideo()) toast('This browser cannot make videos. Photo still works.');
        play([state.style], 0, true);
      }
    }),
  );
  $$('.ezc-format-switch button').forEach((b) =>
    b.addEventListener('click', () => {
      state.format = b.dataset.format as Format;
      cards.dataset.format = state.format;
      cards.style.setProperty('--ratio', state.format === 'story' ? '9/16' : '4/5');
      $$('.ezc-format-switch button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      autoFrame();
      requestAnimationFrame(() => selectStyle(state.style, true));
    }),
  );

  $('ezc-file').addEventListener('change', async (e) => {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    try {
      const img = downscale(await loadImage(url));
      ui.revealPending = !ui.userPhoto;
      state.img = img;
      state.imgId++;
      ui.userPhoto = true;
      state.subject = null;
      state.mask = null;
      STYLES.forEach((s) => {
        state.frames[s] = defaultFrame();
        state.manual[s] = false;
      });
      ($('ezc-zoom') as HTMLInputElement).value = '1';
      $('ezc-cutout-row').hidden = true;
      $('ezc-upload-text').textContent = 'Change photo';
      $('ezc-upload').classList.add('has-photo');
      const [W, H] = SIZES[state.format];
      ui.lowRes = Math.max(W / img.width, H / img.height) > 1.35;
      setBusy(false);
      toast('');
      status('Finding you in the photo…');
      clearCache();
      renderAll();
      const id = state.imgId;
      const found = await analyse(id);
      if (id !== state.imgId) return;
      clearCache();
      $('ezc-cutout-row').hidden = !state.mask;
      autoFrame();
      status(found && state.subject ? 'Framed around you. Drag a card to adjust.' : 'Drag a card to frame your photo.');
      // The finishing moment: each card plays its intro once.
      if (ui.revealPending) {
        ui.revealPending = false;
        play(STYLES, 0.12);
      }
    } catch (err) {
      console.error(err);
      status('That photo could not be opened. Try a JPG or PNG.');
    } finally {
      URL.revokeObjectURL(url);
      input.value = '';
    }
  });

  $('ezc-download').addEventListener('click', () =>
    guard(async () => {
      saveFile(await exportBlob());
      toast('Saved to your device.');
    }),
  );
  $('ezc-share').addEventListener('click', () =>
    guard(async () => {
      const blob = await exportBlob();
      const r = await shareFile(blob);
      if (r === 'unsupported') {
        saveFile(blob);
        toast((await copyCaption()) ? 'Saved, and the caption is copied. Post it anywhere.' : 'Saved to your device.');
      }
    }),
  );
  $$('.ezc-social').forEach((b) =>
    b.addEventListener('click', () =>
      guard(async () => {
        const net = b.dataset.net ?? '', name = NAMES[net] ?? net, compose = COMPOSE[net];
        // Open the tab inside the click, before any await, or the browser blocks it as a popup.
        const popup = !mobileShare() && compose ? window.open('about:blank', '_blank') : null;
        try {
          const blob = await exportBlob();
          const copied = await copyCaption();
          if (mobileShare()) {
            const r = await shareFile(blob);
            if (r === 'shared') return toast(copied ? `Caption copied. Paste it in ${name}.` : 'Shared.');
            if (r === 'cancelled') return;
          }
          saveFile(blob);
          if (popup && compose) {
            popup.location.href = compose();
            toast(`Card saved and caption copied. Attach the card in ${name}.`);
          } else toast(`Card saved and caption copied. Post it from the ${name} app on your phone.`);
        } catch (e) {
          popup?.close();
          throw e;
        }
      }),
    ),
  );
}

/** Shows the card step for a submitted Energizer. Safe to call again (for example after editing details). */
export async function startCard(data: CardData) {
  state.data = data;
  exportCache = { key: '', blob: null };
  wire();
  if (!state.logo) {
    const [img, logo, wordmark] = await Promise.all([loadImage(SAMPLE), loadImage('/brand/logo.svg'), loadImage('/brand/energizer-wordmark.svg')]);
    if (!state.img) state.img = downscale(img);
    state.logo = logo;
    state.wordmark = wordmark;
    await Promise.all(
      ['900 100px Inter', '800 100px Inter', '700 100px Inter', '600 100px Inter', 'italic 400 100px "Instrument Serif"', 'italic 800 100px "Barlow Condensed"'].map((f) =>
        document.fonts.load(f),
      ),
    );
  }
  renderAll();
  // The sample photo gets the same treatment, so the effect shows before people add their own.
  if (!ui.userPhoto) {
    const id = state.imgId;
    analyse(id).then(() => {
      if (id !== state.imgId || ui.userPhoto) return;
      clearCache();
      autoFrame();
    });
  }
}
