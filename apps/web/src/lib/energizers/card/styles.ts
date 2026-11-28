/**
 * The three card styles. Each is a timeline: drawX(ctx, W, H, data, t) paints the card at clip time t (seconds).
 * Stills use END (the settled card); videos paint every frame of the 15-second loop.
 */
import {
  BLUE, END, INTRO, beat, camDraw, canvas, cached, coverRect, cta, ctx2d, draw, drawPerson, ease, fadeUp, fitSize, font, grain,
  hash, headBox, lerp, mask, memberNo, phase, photo, place, riseIn, rrect, scratch, seg, spacing, state, still, tinted, wave,
  wipeIn, wordmarkByHeight, wordmarkSince, type CardData, type Ctx, type Fx, type Style,
} from './core';

/* ================= Stage: "Lights up" ================= */
function beams(ctx: Ctx, W: number, H: number, u: number, t: number, alpha: number, live: { amp: number; lt: number }) {
  if (alpha <= 0) return;
  const settle = 1 - ease.inOut3(seg(t, 0, 2.6));
  const { amp, lt } = live;
  // Living section: the side beams sweep slowly out of step, and every beam kicks on the beat.
  const sources = [
    { x: W * 0.08, a: 28 + 26 * settle + amp * 14 * wave(lt, 4.6) },
    { x: W * 0.92, a: -28 - 26 * settle - amp * 14 * wave(lt, 4.6, 0.37) },
    { x: W * 0.5, a: 6 * Math.sin(t * 0.9) * settle + amp * 5 * wave(lt, 6.2, 0.2) },
  ];
  const kick = 1 + amp * 0.9 * beat(lt);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  sources.forEach((s, i) => {
    const len = H * 1.05, spread = i === 2 ? 0.1 : 0.16;
    ctx.save();
    ctx.translate(s.x, -40 * u);
    ctx.rotate((s.a * Math.PI) / 180);
    for (let k = 0; k < 3; k++) {
      const sp = spread * (1 + k * 0.6);
      const g = ctx.createLinearGradient(0, 0, 0, len);
      g.addColorStop(0, `rgba(190,215,255,${Math.min(0.6, (0.22 / (k + 1)) * alpha * kick)})`);
      g.addColorStop(1, 'rgba(190,215,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-8 * u, 0);
      ctx.lineTo(8 * u, 0);
      ctx.lineTo(len * sp, len);
      ctx.lineTo(-len * sp, len);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  });
  ctx.restore();
}

function drawStage(ctx: Ctx, W: number, H: number, d: CardData, clipT: number, fx: Fx = {}) {
  const u = W / 1080, story = H / W > 1.5, f = state.frames.stage;
  const ph = phase('stage', clipT), t = ph.ti;
  // Dolly in through the intro, then the camera breathes slowly in the living section.
  const cam = { ...still(W, H), z: 1 + 0.1 * (1 - ease.out3(seg(t, 0, 3))) + (ph.amp * 0.025 * (1 - Math.cos((ph.lt / 7) * Math.PI * 2))) / 2 };
  const hasPerson = !!mask(W, H, f);

  // Scene: blue background, stage beams, the person in colour, then shading and grain.
  const S = scratch('scene', W, H), s = ctx2d(S);
  camDraw(s, photo(W, H, hasPerson ? 'duotone' : 'color', f), cam);
  if (!hasPerson) {
    s.save();
    s.globalCompositeOperation = 'soft-light';
    s.fillStyle = 'rgba(37,99,235,.55)';
    s.fillRect(0, 0, W, H);
    s.restore();
  }
  if (!fx.noBeams) beams(s, W, H, u, t, ease.out3(seg(t, 0.15, 1.1)), ph);
  drawPerson(s, W, H, f, cam, ease.out3(seg(t, 1.0, 1.35)), u);
  let g = s.createLinearGradient(0, H * 0.38, 0, H);
  g.addColorStop(0, 'rgba(5,5,12,0)');
  g.addColorStop(0.55, 'rgba(5,5,12,.72)');
  g.addColorStop(1, 'rgba(5,5,12,.96)');
  s.fillStyle = g;
  s.fillRect(0, 0, W, H);
  g = s.createLinearGradient(0, 0, 0, 300 * u);
  g.addColorStop(0, 'rgba(5,5,12,.55)');
  g.addColorStop(1, 'rgba(5,5,12,0)');
  s.fillStyle = g;
  s.fillRect(0, 0, W, 300 * u);
  // House lights: the scene starts dark and comes up.
  const dark = 0.88 * (1 - ease.out3(seg(t, 0, 0.9)));
  if (dark > 0) {
    s.fillStyle = `rgba(0,0,0,${dark})`;
    s.fillRect(0, 0, W, H);
  }
  grain(s, W, H, 0.16 * (fx.grain ?? 1), fx.seed, fx.grainSize);
  draw(ctx, S, 0, 0);

  const m = 72 * u;
  const bottom = H - (story ? 120 : 76) * u;
  const detailY = bottom - 74 * u;
  const lineY = detailY - (story ? 84 : 70) * u;
  const nameY = lineY - (story ? 112 : 92) * u;

  const name = d.first.toUpperCase();
  ctx.fillStyle = '#fff';
  const size = fitSize(ctx, name, 900, 'Inter', W - 2 * m, story ? 300 * u : 230 * u, '', -0.04);
  riseIn(ctx, seg(t, 1.25, 1.9), nameY, size * 0.73, () => {
    ctx.fillStyle = '#fff';
    ctx.fillText(name, m - size * 0.04, nameY);
  });
  spacing(ctx, 0);
  // Only the head may overlap the top half of the name; the body never covers it, so the name always reads.
  const head = headBox(W, H, f, cam);
  // Close-ups (a head wider than 40% of the card) would hide the name, so they never overlap it.
  if (hasPerson && head && head.w < W * 0.4) {
    const bottomEdge = Math.min(nameY - size * 0.36, head.y + head.h);
    if (bottomEdge > nameY - size * 0.73) personOnTopClip(ctx, S, W, H, f, cam, head.x, head.w, bottomEdge);
  }

  // The beat: one flash as the person turns to colour.
  const flash = t >= 1.0 ? 0.5 * (1 - ease.out3(seg(t, 1.0, 1.45))) : 0;
  if (flash > 0) {
    ctx.fillStyle = `rgba(235,242,255,${flash})`;
    ctx.fillRect(0, 0, W, H);
  }

  fadeUp(ctx, seg(t, 0.4, 1.0), 0, () => {
    const logo = tinted(state.logo!, '#fff', 210 * u);
    draw(ctx, logo, m, m);
    if (memberNo()) {
      ctx.fillStyle = '#fff';
      font(ctx, 700, 30 * u, 'Inter');
      spacing(ctx, 2 * u);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`NO. ${memberNo()}`, W - m, m + logo.height / 2);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      spacing(ctx, 0);
    }
  });
  const lineH = (story ? 62 : 52) * u;
  wipeIn(ctx, seg(t, 1.75, 2.3), m, lineY - lineH - 6 * u, W - 2 * m, lineH + 14 * u, () => wordmarkSince(ctx, m, lineY, lineH, '#fff', d));
  fadeUp(ctx, seg(t, 2.05, 2.6), 18 * u, () => {
    ctx.fillStyle = '#fff';
    font(ctx, 700, 40 * u, 'Inter');
    spacing(ctx, 0);
    ctx.fillText(place(d), m, detailY);
    ctx.textAlign = 'right';
    fitSize(ctx, d.crew, 700, 'Inter', W * 0.42, 40 * u);
    ctx.fillText(d.crew, W - m, detailY);
    ctx.textAlign = 'left';
  });
  fadeUp(ctx, seg(t, 2.3, 2.9), 14 * u, () => {
    font(ctx, 600, 28 * u, 'Inter');
    spacing(ctx, 0);
    ctx.fillStyle = 'rgba(255,255,255,.7)';
    ctx.fillText(cta(), m, bottom);
  });
}

/** Like personOnTopClip, but the clip starts at y0 instead of the top of the card. */
function personOnTopClipFrom(ctx: Ctx, S: HTMLCanvasElement, W: number, H: number, f: typeof state.frames.stage, cam: ReturnType<typeof still>, x: number, w: number, y0: number, y1: number) {
  const m = mask(W, H, f);
  if (!m) return;
  const p = scratch('top', W, H), px = ctx2d(p);
  draw(px, S, 0, 0);
  px.globalCompositeOperation = 'destination-in';
  camDraw(px, m, cam);
  px.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y0, w, y1 - y0);
  ctx.clip();
  draw(ctx, p, 0, 0);
  ctx.restore();
}

function personOnTopClip(ctx: Ctx, S: HTMLCanvasElement, W: number, H: number, f: typeof state.frames.stage, cam: ReturnType<typeof still>, x: number, w: number, h: number) {
  const m = mask(W, H, f);
  if (!m) return;
  const p = scratch('top', W, H), px = ctx2d(p);
  draw(px, S, 0, 0);
  px.globalCompositeOperation = 'destination-in';
  camDraw(px, m, cam);
  px.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, 0, w, h);
  ctx.clip();
  draw(ctx, p, 0, 0);
  ctx.restore();
}

/* ================= All Access: "Credential" ================= */
function passPhoto(w: number, h: number, f: typeof state.frames.pass, t: number, u: number) {
  const C = scratch('inner', w, h), x = ctx2d(C);
  const hasPerson = !!mask(w, h, f);
  draw(x, photo(w, h, hasPerson ? 'duotone' : 'color', f), 0, 0);
  drawPerson(x, w, h, f, still(w, h), ease.out3(seg(t, 2.0, 2.6)), u * 0.6);
  // Develops like an instant photo: starts white and comes through.
  const dev = 1 - ease.inOut3(seg(t, 1.3, 2.3));
  if (dev > 0) {
    x.fillStyle = `rgba(245,245,240,${dev})`;
    x.fillRect(0, 0, w, h);
  }
  return C;
}

function drawPass(ctx: Ctx, W: number, H: number, d: CardData, clipT: number, fx: Fx = {}) {
  const u = W / 1080, story = H / W > 1.5, f = state.frames.pass;
  const pz = phase('pass', clipT), t = pz.ti;
  const back = cached(`pb|${state.imgId}|${W}x${H}|${f.zoom},${f.ox},${f.oy}|${!!mask(W, H, f)}`, () => {
    const c = canvas(W, H), x = ctx2d(c);
    x.filter = `blur(${48 * u}px) brightness(.55)`;
    draw(x, photo(W, H, 'duotone', f), -60 * u, -60 * u, W + 120 * u, H + 120 * u);
    return c;
  });
  camDraw(ctx, back, { ...still(W, H), z: 1 + 0.08 * (1 - ease.out3(seg(t, 0, INTRO.pass))) + (pz.amp * 0.04 * (1 - Math.cos((pz.lt / 6) * Math.PI * 2))) / 2 });
  grain(ctx, W, H, 0.12 * (fx.grain ?? 1), fx.seed, fx.grainSize);

  const pw = 760 * u, ph = story ? 1180 * u : 960 * u;
  const cx = W / 2, top = story ? 470 * u : 250 * u;
  // Drop on the lanyard, overshoot, then a swing that settles.
  const drop = (1 - ease.outBack(seg(t, 0, 0.95))) * -(top + ph + 200 * u);
  const st = Math.max(0, t - 0.55);
  const swing = t < END ? 9 * Math.exp(-st * 1.25) * Math.cos(st * Math.PI * 1.7) * seg(t, 0.4, 0.6) : 0;
  // Living section: the pass keeps drifting on its lanyard, as if someone nearby is moving.
  const sway = swing + pz.amp * (1.8 * wave(pz.lt, 3.4) + 0.6 * wave(pz.lt, 1.9, 0.3)) + (fx.tilt ? fx.tilt.sway : 0);
  // Flip from the back to the front.
  const flip = ease.inOut3(seg(t, 0.95, 1.6));
  const sx = Math.max(0.02, Math.abs(Math.cos(flip * Math.PI)));
  const front = flip >= 0.5;

  ctx.save();
  ctx.translate(cx, top + drop);
  ctx.rotate(((-3.2 + sway) * Math.PI) / 180);
  const sw = 120 * u;
  ctx.fillStyle = BLUE;
  ctx.fillRect(-sw / 2, -top - 400 * u, sw, top + 430 * u);
  ctx.save();
  ctx.beginPath();
  ctx.rect(-sw / 2, -top - 400 * u, sw, top + 430 * u);
  ctx.clip();
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = 'rgba(255,255,255,.92)';
  font(ctx, 900, 44 * u, 'Inter');
  spacing(ctx, 6 * u);
  ctx.textBaseline = 'middle';
  let tx = -60 * u;
  for (let i = 0; i < 10; i++) {
    ctx.fillText('ENERGIZE MUSIC', tx + 30 * u, 0);
    tx += ctx.measureText('ENERGIZE MUSIC').width + 60 * u;
  }
  ctx.restore();
  ctx.fillStyle = '#c9cbd1';
  rrect(ctx, -70 * u, 10 * u, 140 * u, 70 * u, 10 * u);
  ctx.fill();
  ctx.fillStyle = '#8d9099';
  rrect(ctx, -46 * u, 30 * u, 92 * u, 28 * u, 6 * u);
  ctx.fill();

  const px = -pw / 2, py = 64 * u;
  ctx.save();
  ctx.scale(sx, 1 + 0.03 * Math.sin(flip * Math.PI));
  ctx.shadowColor = 'rgba(0,0,0,.45)';
  ctx.shadowBlur = 60 * u;
  ctx.shadowOffsetY = 30 * u;
  ctx.fillStyle = front ? '#fafaf8' : '#0b0b0d';
  rrect(ctx, px, py, pw, ph, 26 * u);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = front ? '#2b2d33' : '#3a3d45';
  rrect(ctx, -80 * u, py + 34 * u, 160 * u, 26 * u, 13 * u);
  ctx.fill();

  if (!front) {
    const logo = tinted(state.logo!, '#fff', 460 * u);
    draw(ctx, logo, -logo.width / 2, py + ph / 2 - logo.height / 2);
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    font(ctx, 800, 26 * u, 'Inter');
    spacing(ctx, 6 * u);
    ctx.textAlign = 'center';
    ctx.fillText('ALL ACCESS', 0, py + ph - 90 * u);
    ctx.textAlign = 'left';
    spacing(ctx, 0);
    ctx.restore();
    ctx.restore();
    return;
  }

  const pad = 48 * u, ix = px + pad, iw = pw - 2 * pad;
  let y = py + 100 * u;
  const logo = tinted(state.logo!, '#0b0b0d', 170 * u);
  draw(ctx, logo, ix, y);
  ctx.fillStyle = '#0b0b0d';
  font(ctx, 900, 30 * u, 'Inter');
  spacing(ctx, 3 * u);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('ALL ACCESS', ix + iw, y + logo.height / 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  y += logo.height + 32 * u;

  const photoH = story ? 520 * u : 380 * u;
  ctx.save();
  rrect(ctx, ix, y, iw, photoH, 14 * u);
  ctx.clip();
  draw(ctx, passPhoto(iw, photoH, f, t, u), ix, y);
  ctx.restore();
  y += photoH + (story ? 108 : 88) * u;

  const name = d.first.toUpperCase();
  ctx.fillStyle = '#0b0b0d';
  fitSize(ctx, name, 900, 'Inter', iw, story ? 120 * u : 100 * u, '', -0.03);
  ctx.fillText(name, ix, y);
  spacing(ctx, 0);
  y += (story ? 62 : 54) * u;
  wordmarkSince(ctx, ix, y, (story ? 38 : 34) * u, '#0b0b0d', d);
  if (memberNo()) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#0b0b0d';
    font(ctx, 800, (story ? 34 : 30) * u, 'Inter');
    spacing(ctx, 1 * u);
    const numW = ctx.measureText(memberNo()).width;
    ctx.fillText(memberNo(), ix + iw, y);
    ctx.fillStyle = '#5c5c63';
    font(ctx, 600, 22 * u, 'Inter');
    spacing(ctx, 1.5 * u);
    ctx.fillText('NO.', ix + iw - numW - 12 * u, y);
    ctx.textAlign = 'left';
    spacing(ctx, 0);
  }
  y += (story ? 74 : 60) * u;

  const fields: [string, string][] = [['City', place(d) || 'Earth'], ['Crew', d.crew]];
  const colW = [iw * 0.52, iw * 0.48];
  let fx2 = ix;
  fields.forEach(([k, v], i) => {
    ctx.fillStyle = '#5c5c63';
    font(ctx, 600, 22 * u, 'Inter');
    spacing(ctx, 1.5 * u);
    ctx.fillText(k.toUpperCase(), fx2, y);
    ctx.fillStyle = '#0b0b0d';
    spacing(ctx, 0);
    fitSize(ctx, v, 800, 'Inter', colW[i] - 16 * u, 32 * u);
    ctx.fillText(v, fx2, y + 42 * u);
    fx2 += colW[i];
  });

  // Barcode, printed as the laser passes over it.
  const by = py + ph - (story ? 156 : 122) * u, bh = (story ? 70 : 54) * u;
  const scan = ease.inOut3(seg(t, 2.6, 3.4));
  const laserX = ix + iw * scan;
  ctx.save();
  ctx.beginPath();
  ctx.rect(ix - 2, by - 4, laserX - ix + 2, bh + 8);
  ctx.clip();
  let sd = hash(d.first + d.since + d.city), bx = ix;
  ctx.fillStyle = '#0b0b0d';
  while (bx < ix + iw - 6 * u) {
    sd = Math.imul(sd ^ (sd >>> 15), 2246822507) >>> 0;
    const w = (1 + (sd % 4)) * 2.4 * u;
    ctx.fillRect(bx, by, w, bh);
    bx += w + (1 + ((sd >>> 5) % 3)) * 2.6 * u;
  }
  ctx.restore();
  if (scan > 0 && scan < 1) {
    const lg = ctx.createLinearGradient(laserX - 40 * u, 0, laserX + 6 * u, 0);
    lg.addColorStop(0, 'rgba(37,99,235,0)');
    lg.addColorStop(1, 'rgba(37,99,235,.35)');
    ctx.fillStyle = lg;
    ctx.fillRect(laserX - 40 * u, by - 14 * u, 46 * u, bh + 28 * u);
    ctx.fillStyle = BLUE;
    ctx.fillRect(laserX - 2 * u, by - 18 * u, 4 * u, bh + 36 * u);
  }
  ctx.fillStyle = '#5c5c63';
  fitSize(ctx, cta(), 600, 'Inter', iw, 24 * u);
  ctx.fillText(cta(), ix, by + bh + 38 * u);

  // Laminate sheen: once at the end of the intro, every 3.5 s after, and following the pointer in the preview.
  let filmShine = seg(t, 3.6, 4.5), shineAmp = 1;
  if (!(filmShine > 0 && filmShine < 1) && pz.amp > 0) {
    filmShine = seg(pz.lt % 3.5, 0.6, 1.6);
    shineAmp = pz.amp;
  }
  const shine = fx.tilt ? fx.tilt.shine : filmShine > 0 && filmShine < 1 ? Math.sin(filmShine * Math.PI) * shineAmp : 0;
  const shineX = fx.tilt ? fx.tilt.x : lerp(-1.2, 1.2, ease.inOut3(filmShine));
  if (shine > 0) {
    ctx.save();
    rrect(ctx, px, py, pw, ph, 26 * u);
    ctx.clip();
    const c = px + pw * (0.5 + shineX * 0.7);
    const sg = ctx.createLinearGradient(c - pw * 0.35, py, c + pw * 0.35, py + ph);
    sg.addColorStop(0, 'rgba(255,255,255,0)');
    sg.addColorStop(0.5, `rgba(255,255,255,${0.32 * shine})`);
    sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.globalCompositeOperation = 'soft-light';
    ctx.fillStyle = sg;
    ctx.fillRect(px, py, pw, ph);
    ctx.globalCompositeOperation = 'source-over';
    const sg2 = ctx.createLinearGradient(c - pw * 0.12, py, c + pw * 0.12, py + ph);
    sg2.addColorStop(0, 'rgba(255,255,255,0)');
    sg2.addColorStop(0.5, `rgba(255,255,255,${0.16 * shine})`);
    sg2.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg2;
    ctx.fillRect(px, py, pw, ph);
    ctx.restore();
  }
  ctx.restore();
  ctx.restore();
}

/* ================= Cover: "Pull back" ================= */
function drawCover(ctx: Ctx, W: number, H: number, d: CardData, clipT: number, fx: Fx = {}) {
  const u = W / 1080, story = H / W > 1.5, f = state.frames.cover;
  const ph = phase('cover', clipT), t = ph.ti;
  // Camera: an extreme close-up on the face that pulls back to the full cover.
  let face = { x: W / 2, y: H * 0.3 };
  if (state.subject && state.img) {
    const r = coverRect(state.img, W, H, f);
    face = { x: r.dx + state.subject.cx * r.s, y: r.dy + state.subject.cy * r.s };
  }
  const p = ease.inOut3(seg(t, 0.1, 2.6));
  // Living section: a slow drift across the cover, like a camera on a slider.
  const cam = {
    z: lerp(2.3, 1, p) + (ph.amp * 0.05 * (1 - Math.cos((ph.lt / 8) * Math.PI * 2))) / 2,
    cx: face.x,
    cy: face.y,
    tx: (W / 2 - face.x) * (1 - p) + ph.amp * W * 0.025 * wave(ph.lt, 8, 0.25),
    ty: (H * 0.45 - face.y) * (1 - p),
  };

  const S = scratch('scene', W, H), s = ctx2d(S);
  camDraw(s, photo(W, H, 'cover', f), cam);
  const v = s.createRadialGradient(W / 2, H * 0.45, W * 0.3, W / 2, H * 0.5, H * 0.75);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,.7)');
  s.fillStyle = v;
  s.fillRect(0, 0, W, H);
  let g = s.createLinearGradient(0, H * 0.55, 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,.88)');
  s.fillStyle = g;
  s.fillRect(0, 0, W, H);
  g = s.createLinearGradient(0, 0, 0, 420 * u);
  g.addColorStop(0, 'rgba(0,0,0,.45)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  s.fillStyle = g;
  s.fillRect(0, 0, W, 420 * u);
  // A warm light leak drifts across in the intro, then again every 5 s.
  let leak = seg(t, 0.2, 3.2), leakAmp = 1;
  if (!(leak > 0 && leak < 1) && ph.amp > 0) {
    leak = seg(ph.lt % 5, 1, 4);
    leakAmp = ph.amp * 0.8;
  }
  if (leak > 0 && leak < 1) {
    const lx = lerp(-W * 0.3, W * 1.3, ease.inOut3(leak)), la = Math.sin(leak * Math.PI) * 0.55 * leakAmp;
    const lg = s.createRadialGradient(lx, H * 0.35, 0, lx, H * 0.35, W * 0.8);
    lg.addColorStop(0, `rgba(255,140,60,${la})`);
    lg.addColorStop(0.5, `rgba(255,70,40,${la * 0.4})`);
    lg.addColorStop(1, 'rgba(255,70,40,0)');
    s.save();
    s.globalCompositeOperation = 'screen';
    s.fillStyle = lg;
    s.fillRect(0, 0, W, H);
    s.restore();
  }
  grain(s, W, H, 0.22 * (fx.grain ?? 1), fx.seed, fx.grainSize);
  draw(ctx, S, 0, 0);

  const m = 64 * u;
  const top = story ? 150 * u : 110 * u;
  const wmImg = state.wordmark!;
  const wm = wordmarkByHeight('#fff', Math.min((story ? 150 : 124) * u, ((W - 2 * m) * wmImg.height) / wmImg.width));
  // The masthead drops in behind the head.
  const mp = ease.out3(seg(t, 1.5, 2.2));
  if (mp > 0) {
    ctx.save();
    ctx.globalAlpha = mp;
    draw(ctx, wm, (W - wm.width) / 2, top - (1 - mp) * wm.height * 1.6);
    ctx.restore();
  }
  const head = headBox(W, H, f, cam);
  // The head may cover only the lower part of the masthead, and never in a close-up, so ENERGIZER always reads.
  if (head && head.w < W * 0.4) {
    const from = top + wm.height * 0.42;
    const to = Math.min(top + wm.height + 20 * u, head.y + head.h);
    if (to > from) personOnTopClipFrom(ctx, S, W, H, f, cam, head.x, head.w, from, to);
  }

  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  const nameY = H - (story ? 400 : 305) * u;
  const ns = fitSize(ctx, d.first, 400, 'Instrument Serif', W - 2 * m, story ? 330 * u : 260 * u, 'italic');
  riseIn(ctx, seg(t, 2.2, 2.9), nameY, ns * 0.7, () => {
    ctx.fillStyle = '#fff';
    ctx.fillText(d.first, W / 2, nameY);
  });
  fadeUp(ctx, seg(t, 2.6, 3.2), 16 * u, () => {
    font(ctx, 700, 34 * u, 'Inter');
    spacing(ctx, 4 * u);
    ctx.fillStyle = '#fff';
    ctx.fillText(`${place(d).toUpperCase()}   SINCE ${d.since}`, W / 2, nameY + 90 * u);
    spacing(ctx, 0);
  });
  const rowY = H - (story ? 196 : 132) * u;
  fadeUp(ctx, seg(t, 3.0, 3.6), 12 * u, () => {
    const logo = tinted(state.logo!, '#fff', 150 * u);
    draw(ctx, logo, W / 2 - logo.width / 2, rowY - logo.height * 0.72);
    font(ctx, 700, 24 * u, 'Inter');
    spacing(ctx, 3 * u);
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    ctx.textAlign = 'left';
    ctx.fillText(d.crew.toUpperCase(), m, rowY);
    if (memberNo()) {
      ctx.textAlign = 'right';
      ctx.fillText(`NO. ${memberNo()}`, W - m, rowY);
    }
    ctx.textAlign = 'center';
    font(ctx, 600, 26 * u, 'Inter');
    spacing(ctx, 0);
    ctx.fillStyle = 'rgba(255,255,255,.7)';
    ctx.fillText(cta(), W / 2, H - (story ? 96 : 56) * u);
  });
  ctx.textAlign = 'left';
}

export const DRAW: Record<Style, (ctx: Ctx, W: number, H: number, d: CardData, t: number, fx?: Fx) => void> = {
  stage: drawStage,
  pass: drawPass,
  cover: drawCover,
};
