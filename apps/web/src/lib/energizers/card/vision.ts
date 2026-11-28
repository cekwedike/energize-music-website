/**
 * On-device vision with MediaPipe: finds the face and cuts the main person out of the photo.
 * Runs in the browser. Files are self-hosted under /vendor/mediapipe (scripts/copy-mediapipe.mjs).
 * The engine (about 15 MB) only loads when someone reaches the card, and the browser keeps it afterwards.
 */
import { canvas, clamp, ctx2d, draw, state } from './core';

const BASE = '/vendor/mediapipe';
type Detector = { detect: (img: HTMLCanvasElement) => { detections?: { boundingBox?: { originX: number; originY: number; width: number; height: number } }[] } };
type Segmenter = {
  segment: (img: HTMLCanvasElement) => { confidenceMasks?: { width: number; height: number; getAsFloat32Array: () => Float32Array; close?: () => void }[] };
};

let loading: Promise<{ face: Detector; segm: Segmenter }> | null = null;
function load() {
  loading ??= (async () => {
    const vision = await import('@mediapipe/tasks-vision');
    const files = await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`);
    const [face, segm] = await Promise.all([
      vision.FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${BASE}/models/blaze_face_short_range.tflite` },
        runningMode: 'IMAGE',
        minDetectionConfidence: 0.45,
      }),
      vision.ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${BASE}/models/selfie_segmenter.tflite` },
        runningMode: 'IMAGE',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      }),
    ]);
    return { face: face as unknown as Detector, segm: segm as unknown as Segmenter };
  })();
  loading.catch(() => {
    loading = null; // let a later photo try again
  });
  return loading;
}

/** Keeps only the connected blob of person pixels that contains (sx, sy), or the biggest one. Drops crowd heads. */
function mainBlob(conf: Float32Array, w: number, h: number, sx: number | null, sy: number | null) {
  const lab = new Int32Array(w * h).fill(-1), sizes: number[] = [], stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (lab[i] !== -1 || conf[i] < 0.35) continue;
    const id = sizes.length;
    let n = 0;
    stack.push(i);
    lab[i] = id;
    while (stack.length) {
      const j = stack.pop()!;
      n++;
      const x = j % w, y = (j / w) | 0;
      const nb = [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1];
      for (const k of nb) if (k >= 0 && lab[k] === -1 && conf[k] >= 0.35) {
        lab[k] = id;
        stack.push(k);
      }
    }
    sizes.push(n);
  }
  if (!sizes.length) return null;
  let keep = -1;
  if (sx != null && sy != null) {
    for (let dy = -6; dy <= 6 && keep < 0; dy++) for (let dx = -6; dx <= 6; dx++) {
      const x = Math.round(sx) + dx, y = Math.round(sy) + dy;
      if (x >= 0 && y >= 0 && x < w && y < h && lab[y * w + x] >= 0) {
        keep = lab[y * w + x];
        break;
      }
    }
  }
  if (keep < 0) keep = sizes.indexOf(Math.max(...sizes));
  return { lab, keep, size: sizes[keep] };
}

/**
 * Finds the face and the person in the current photo, and stores them on state.
 * Resolves to false when vision is unavailable (old browser, blocked download); the card still works without it.
 */
export async function analyse(id: number): Promise<boolean> {
  let ml;
  try {
    ml = await load();
  } catch (error) {
    console.warn('[card] on-device vision unavailable', error);
    return false;
  }
  const img = state.img;
  if (!img || id !== state.imgId) return false;
  const k = Math.min(1, 640 / Math.max(img.width, img.height));
  const small = canvas(img.width * k, img.height * k);
  draw(ctx2d(small), img, 0, 0, small.width, small.height);

  // Face first: it picks which person is "you" when several are in the mask.
  let face: { cx: number; cy: number; h: number } | null = null;
  const det = ml.face.detect(small).detections ?? [];
  const boxes = det.map((d) => d.boundingBox).filter((b): b is NonNullable<typeof b> => !!b);
  if (boxes.length) {
    const bb = boxes.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));
    face = { cx: bb.originX + bb.width / 2, cy: bb.originY + bb.height / 2, h: bb.height * 1.3 };
  }

  const masks = ml.segm.segment(small).confidenceMasks ?? [];
  const mk = masks[masks.length > 1 ? 1 : 0];
  let box: { cx: number; cy: number; h: number } | null = null;
  let maskCanvas: HTMLCanvasElement | null = null;
  if (mk) {
    const conf = mk.getAsFloat32Array(), mw = mk.width, mh = mk.height;
    const blob = mainBlob(conf, mw, mh, face ? (face.cx * mw) / small.width : null, face ? (face.cy * mh) / small.height : null);
    if (blob && blob.size > mw * mh * 0.015) {
      const mc = canvas(mw, mh), mx = ctx2d(mc), data = mx.createImageData(mw, mh);
      let top = -1, bottom = -1;
      for (let i = 0; i < mw * mh; i++) {
        if (blob.lab[i] !== blob.keep) continue;
        const a = clamp((conf[i] - 0.35) / 0.3, 0, 1);
        data.data[i * 4 + 3] = Math.round(a * a * (3 - 2 * a) * 255);
        if (conf[i] > 0.5) {
          const y = (i / mw) | 0;
          if (top < 0) top = y;
          bottom = y;
        }
      }
      mx.putImageData(data, 0, 0);
      const up = canvas(img.width, img.height), ux = ctx2d(up);
      ux.filter = 'blur(1.5px)';
      draw(ux, mc, 0, 0, up.width, up.height);
      maskCanvas = up;
      if (top >= 0) {
        // Estimate the head from the top of the body: its widest row in the first tenth.
        const bh = bottom - top, rows = Math.max(2, Math.round(bh * 0.1));
        let wMax = 0, sumX = 0, n = 0;
        for (let y = top; y < top + rows; y++) {
          let l = -1, r = -1;
          for (let x = 0; x < mw; x++) if (blob.lab[y * mw + x] === blob.keep && conf[y * mw + x] > 0.5) {
            if (l < 0) l = x;
            r = x;
          }
          if (l >= 0) {
            wMax = Math.max(wMax, r - l);
            sumX += (l + r) / 2;
            n++;
          }
        }
        const fh = clamp(wMax * 1.35, bh * 0.08, bh * 0.45);
        box = { cx: (sumX / Math.max(1, n) / mw) * img.width, cy: ((top + fh * 0.6) / mh) * img.height, h: (fh / mh) * img.height };
      }
    }
    masks.forEach((m) => m.close?.());
  }
  if (face) box = { cx: face.cx / k, cy: face.cy / k, h: face.h / k };
  if (id !== state.imgId) return false;
  state.subject = box;
  state.mask = maskCanvas;
  return true;
}
