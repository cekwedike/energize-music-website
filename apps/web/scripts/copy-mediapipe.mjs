/**
 * Copies the MediaPipe vision engine (WebAssembly) from node_modules into public/vendor/mediapipe/wasm, so the
 * Energizer card loads it from our own domain. Runs before dev and build. The models live in
 * public/vendor/mediapipe/models and are committed (they are small).
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { fileURLToPath } from 'node:url';


const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = join(here, '..', 'node_modules', '@mediapipe', 'tasks-vision');
const out = join(here, '..', 'public', 'vendor', 'mediapipe', 'wasm');
mkdirSync(out, { recursive: true });

for (const name of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  const from = join(pkgDir, 'wasm', name);
  const to = join(out, name);
  if (existsSync(to) && statSync(to).size === statSync(from).size) continue;
  copyFileSync(from, to);
}
