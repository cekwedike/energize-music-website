/**
 * Video export: renders every frame at an exact timestamp and encodes it (WebCodecs H.264 + MP4), so the clip is a
 * smooth 30 fps on any phone; slower phones just take longer. Falls back to real-time recording without WebCodecs.
 */
import { FPS, LOOP, SIZES, canvas, ctx2d, state, type Fx, type Style } from './core';
import { DRAW } from './styles';

/**
 * Film grain is fine random noise that encoders (ours, then Instagram's and WhatsApp's) smooth away. In video the
 * grains are 2 px, which survives compression and reads as film grain on a phone, and it changes 10 times a second.
 */
export const videoFx = (i: number): Fx => ({ seed: 1 + Math.floor(i / 3), grain: 0.9, grainSize: 2 });
const BITRATE = 10_000_000; // H.264 High, about 19 MB for 15 s

export function canMakeVideo() {
  return 'VideoEncoder' in window || ('MediaRecorder' in window && 'captureStream' in HTMLCanvasElement.prototype);
}

export async function makeVideo(style: Style, onProgress: (p: number) => void): Promise<Blob> {
  const [W, H] = SIZES[state.format];
  const c = canvas(W, H), ctx = ctx2d(c), d = { ...state.data };
  const frames = Math.round(LOOP * FPS);
  const paint = (i: number) => {
    ctx.clearRect(0, 0, W, H);
    DRAW[style](ctx, W, H, d, i / FPS, videoFx(i));
  };

  if ('VideoEncoder' in window) {
    const configs: VideoEncoderConfig[] = ['avc1.640028', 'avc1.4d0028', 'avc1.420028'].map((codec) => ({
      codec,
      width: W,
      height: H,
      bitrate: BITRATE,
      bitrateMode: 'variable',
      latencyMode: 'quality',
      framerate: FPS,
    }));
    let config: VideoEncoderConfig | null = null;
    for (const cfg of configs) {
      try {
        if ((await VideoEncoder.isConfigSupported(cfg)).supported) {
          config = cfg;
          break;
        }
      } catch {
        /* try the next profile */
      }
    }
    if (config) {
      const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
      const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H, frameRate: FPS }, fastStart: 'in-memory' });
      let failure: unknown = null;
      const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { failure = e; } });
      enc.configure(config);
      for (let i = 0; i < frames; i++) {
        if (failure) throw failure;
        paint(i);
        const vf = new VideoFrame(c, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
        enc.encode(vf, { keyFrame: i % (FPS * 2) === 0 });
        vf.close();
        onProgress((i + 1) / frames);
        if (enc.encodeQueueSize > 6 || i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
      }
      await enc.flush();
      enc.close();
      muxer.finalize();
      return new Blob([muxer.target.buffer], { type: 'video/mp4' });
    }
  }

  // Fallback: real-time recording.
  const type = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => 'MediaRecorder' in window && MediaRecorder.isTypeSupported(t));
  if (!type || !c.captureStream) throw new Error('novideo');
  paint(0);
  const rec = new MediaRecorder(c.captureStream(FPS), { mimeType: type, videoBitsPerSecond: BITRATE });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise((r) => {
    rec.onstop = r;
  });
  rec.start(250);
  const t0 = performance.now();
  await new Promise<void>((done) => {
    const tick = (now: number) => {
      const i = Math.min(frames - 1, Math.floor(((now - t0) / 1000) * FPS));
      paint(i);
      onProgress((i + 1) / frames);
      if (i < frames - 1) requestAnimationFrame(tick);
      else done();
    };
    requestAnimationFrame(tick);
  });
  rec.stop();
  await stopped;
  return new Blob(chunks, { type: type.split(';')[0] });
}
