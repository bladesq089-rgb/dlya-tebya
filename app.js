(() => {
  "use strict";

  // ---------- Telegram Mini App ----------
  try {
    const tg = window.Telegram && window.Telegram.WebApp;
    if (tg) {
      tg.ready();
      tg.expand();
      if (tg.setHeaderColor) try { tg.setHeaderColor("#000000"); } catch (e) { /* older clients */ }
      if (tg.setBackgroundColor) try { tg.setBackgroundColor("#000000"); } catch (e) { /* older clients */ }
      if (tg.disableVerticalSwipes) try { tg.disableVerticalSwipes(); } catch (e) { /* older clients */ }
    }
  } catch (e) { console.warn("Telegram WebApp init failed", e); }

  // ---------- Params ----------
  const params = new URLSearchParams(location.search);
  const DEFAULT_PHRASE = "позволь мне любить только тебя";
  const clean = (s, max) => (s || "").replace(/[<>]/g, "").trim().slice(0, max);
  const phrase = clean(params.get("text"), 60) || DEFAULT_PHRASE;
  const to = clean(params.get("to"), 24);
  const glyphWord = phrase + " ";

  // ---------- Elements ----------
  const canvas = document.getElementById("rose");
  const ctx = canvas.getContext("2d", { alpha: false });
  const intro = document.getElementById("intro");
  const openBtn = document.getElementById("open");
  const caption = document.getElementById("caption");
  const capSmall = document.getElementById("capSmall");
  const captionText = document.getElementById("captionText");
  const editor = document.getElementById("editor");
  const codeEl = document.getElementById("code");
  const soundBtn = document.getElementById("sound");
  const music = document.getElementById("music");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- Heart geometry ----------
  // Parametric 3D heart: classic heart curve filled centre->edge (s), inflated along z.
  // A high exponent keeps the body thick almost to the outline, then rounds off: a plump heart.
  function heartOutline(u) {
    const su = Math.sin(u);
    const x = 16 * su * su * su;
    const y = 13 * Math.cos(u) - 5 * Math.cos(2 * u) - 2 * Math.cos(3 * u) - Math.cos(4 * u);
    // slightly fuller lobes, slightly softer bottom tip
    return [x * 1.02, y * 0.98 + 2.0];
  }
  const THICK = 11.5;
  function heartPoint(u, s, side, shell) {
    const [hx, hy] = heartOutline(u);
    const k = shell || 1;
    const q = Math.pow(s, 5.0);
    const puff = Math.pow(Math.max(0, 1 - q), 0.42);
    // gentle extra bulge on the front face centre
    const bulge = 1 + 0.10 * (1 - s) * (side > 0 ? 1 : 0.6);
    return [hx * s * k, hy * s * k, side * THICK * puff * bulge * k];
  }

  const NU = 120, NS = 18;
  const verts = [];
  for (const side of [1, -1]) {
    for (let j = 0; j <= NS; j++) {
      const s = j / NS;
      for (let i = 0; i < NU; i++) verts.push({ u: (i / NU) * Math.PI * 2, s, side });
    }
  }
  const vid = (sd, j, i) => sd * (NS + 1) * NU + j * NU + ((i % NU) + NU) % NU;
  const tris = [];
  for (let sd = 0; sd < 2; sd++) {
    for (let j = 0; j < NS; j++) {
      for (let i = 0; i < NU; i++) {
        const a = vid(sd, j, i), b = vid(sd, j, i + 1), c = vid(sd, j + 1, i), d = vid(sd, j + 1, i + 1);
        if (j === 0) tris.push(a, c, d);
        else tris.push(a, c, d, a, d, b);
      }
    }
  }

  const LIGHT = norm([-0.40, 0.62, 0.68]);
  const HALF = norm([LIGHT[0], LIGHT[1], LIGHT[2] + 1]);
  function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }

  // palette: deep blood red -> crimson -> warm red, soft rose-white highlights (16 steps)
  const PALETTE = [
    [36, 0, 4], [52, 0, 6], [68, 0, 8], [84, 1, 10],
    [100, 2, 12], [116, 3, 14], [130, 4, 16], [144, 6, 18],
    [156, 8, 20], [168, 10, 22], [178, 14, 24], [188, 20, 28],
    [198, 30, 34], [208, 44, 44], [218, 64, 60], [228, 96, 88],
  ];
  const NP = PALETTE.length;

  // ---------- Glyph atlases ----------
  let atlas = null, glowAtlas = null, cellW = 0, cellH = 0, fontPx = 10, dpr = 1;
  const chars = Array.from(new Set(Array.from(glyphWord))).filter(c => c !== " ");
  const charIndex = new Map(chars.map((c, i) => [c, i]));

  function buildAtlas() {
    const pad = 3;
    cellW = Math.ceil(fontPx * 0.64 * dpr) + pad * 2;
    cellH = Math.ceil(fontPx * 1.2 * dpr) + pad * 2;
    atlas = document.createElement("canvas");
    atlas.width = cellW * chars.length;
    atlas.height = cellH * NP;
    const a = atlas.getContext("2d");
    a.textAlign = "center";
    a.textBaseline = "middle";
    a.font = "600 " + Math.round(fontPx * dpr) + "px ui-monospace, Menlo, Consolas, monospace";
    PALETTE.forEach((col, r) => {
      a.fillStyle = "rgb(" + col[0] + "," + col[1] + "," + col[2] + ")";
      chars.forEach((ch, c) => a.fillText(ch, c * cellW + cellW / 2, r * cellH + cellH / 2 + dpr * 0.3));
    });
    // glow atlas: one row of soft bright glyphs, used additively for bloom
    glowAtlas = document.createElement("canvas");
    glowAtlas.width = cellW * chars.length;
    glowAtlas.height = cellH;
    const g = glowAtlas.getContext("2d");
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = a.font;
    g.shadowColor = "rgba(170, 6, 18, 0.95)";
    g.shadowBlur = fontPx * dpr * 1.1;
    g.fillStyle = "rgb(180, 20, 30)";
    for (let pass = 0; pass < 2; pass++) chars.forEach((ch, c) => g.fillText(ch, c * cellW + cellW / 2, cellH / 2 + dpr * 0.3));
  }

  // ---------- Background assets ----------
  let bgCanvas = null;
  const stars = [];
  const sparkles = [];
  const floaters = [];
  function rand(seed) { const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

  function buildBackground() {
    bgCanvas = document.createElement("canvas");
    bgCanvas.width = Math.round(W * dpr);
    bgCanvas.height = Math.round(H * dpr);
    const b = bgCanvas.getContext("2d");
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    const grd = b.createRadialGradient(W * 0.5, H * 0.42, 0, W * 0.5, H * 0.45, Math.max(W, H) * 0.75);
    grd.addColorStop(0, "#1c0718");
    grd.addColorStop(0.45, "#10040f");
    grd.addColorStop(1, "#040105");
    b.fillStyle = grd;
    b.fillRect(0, 0, W, H);
    // starry field
    const n = Math.round((W * H) / 2600);
    for (let i = 0; i < n; i++) {
      const x = rand(i * 3 + 1) * W, y = rand(i * 3 + 2) * H;
      const r = 0.3 + rand(i * 3 + 3) * 0.9;
      const a = 0.15 + rand(i * 7 + 5) * 0.55;
      b.fillStyle = "rgba(" + (255) + "," + (200 + Math.round(rand(i) * 55)) + ",235," + a.toFixed(3) + ")";
      b.beginPath(); b.arc(x, y, r, 0, Math.PI * 2); b.fill();
    }
    // vignette
    const vg = b.createRadialGradient(W * 0.5, H * 0.48, Math.min(W, H) * 0.35, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,0.72)");
    b.fillStyle = vg;
    b.fillRect(0, 0, W, H);

    stars.length = 0;
    for (let i = 0; i < 26; i++) stars.push({ x: rand(i + 40) * W, y: rand(i + 90) * H, p: rand(i + 140) * 6.28, s: 0.8 + rand(i + 200) * 1.4 });
    sparkles.length = 0;
    for (let i = 0; i < 46; i++) sparkles.push({
      x: rand(i + 300) * W, y: rand(i + 400) * H, vy: 6 + rand(i + 500) * 14,
      p: rand(i + 600) * 6.28, s: 0.8 + rand(i + 700) * 1.8, drift: (rand(i + 800) - 0.5) * 8,
    });
    floaters.length = 0;
    for (let i = 0; i < 7; i++) floaters.push({
      x: (0.06 + rand(i + 900) * 0.88) * W, y: rand(i + 1000) * H, vy: 10 + rand(i + 1100) * 12,
      size: 9 + rand(i + 1200) * 12, p: rand(i + 1300) * 6.28, a: 0.16 + rand(i + 1400) * 0.22,
    });
  }

  let sparkSprite = null;
  function buildSparkSprite() {
    sparkSprite = document.createElement("canvas");
    sparkSprite.width = 64; sparkSprite.height = 64;
    const s = sparkSprite.getContext("2d");
    const g = s.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,225,242,1)");
    g.addColorStop(0.18, "rgba(255,150,205,0.75)");
    g.addColorStop(0.45, "rgba(255,70,160,0.22)");
    g.addColorStop(1, "rgba(255,40,140,0)");
    s.fillStyle = g;
    s.fillRect(0, 0, 64, 64);
  }

  // small heart path
  function heartPath(c, x, y, s) {
    c.beginPath();
    c.moveTo(x, y + s * 0.35);
    c.bezierCurveTo(x, y, x - s * 0.5, y - s * 0.1, x - s * 0.5, y - s * 0.45);
    c.bezierCurveTo(x - s * 0.5, y - s * 0.8, x - s * 0.05, y - s * 0.85, x, y - s * 0.5);
    c.bezierCurveTo(x + s * 0.05, y - s * 0.85, x + s * 0.5, y - s * 0.8, x + s * 0.5, y - s * 0.45);
    c.bezierCurveTo(x + s * 0.5, y - s * 0.1, x, y, x, y + s * 0.35);
    c.closePath();
  }

  // ---------- Sizing ----------
  let W = 0, H = 0, layout = {};
  let gw = 6, gh = 9, cols = 0, rows = 0;
  let zbuf = null, sbuf = null, fbuf = null, seedX = null, seedY = null, seedD = null;
  let glowLayer = null, glowCtx = null;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const edTop = editor.getBoundingClientRect().top || H * 0.72;
    const top = caption.getBoundingClientRect().bottom || H * 0.16;
    const availTop = Math.max(top + 8, H * 0.17);
    const availBottom = edTop - 6;
    const availH = Math.max(120, availBottom - availTop);
    const heartW = Math.min(W * 0.92, availH * 0.94);
    fontPx = Math.max(5.5, Math.min(9.5, heartW / 58));
    layout = { cx: W / 2, cy: availTop + availH * 0.50, scale: heartW / 35.5, top: availTop, bottom: availBottom };
    buildAtlas();
    buildBackground();
    buildSparkSprite();
    gw = fontPx * 0.64;
    gh = fontPx * 1.08;
    cols = Math.ceil(W / gw) + 1;
    rows = Math.ceil(H / gh) + 1;
    const N = cols * rows;
    zbuf = new Float32Array(N);
    sbuf = new Float32Array(N);
    fbuf = new Float32Array(N); // facing: |n.z|
    seedX = new Float32Array(N); seedY = new Float32Array(N); seedD = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const ang = rand(i + 1) * Math.PI * 2;
      const rad = Math.max(W, H) * (0.35 + rand(i + 5000) * 0.55);
      seedX[i] = layout.cx + Math.cos(ang) * rad * (0.6 + rand(i + 9000) * 0.6);
      seedY[i] = layout.cy + Math.sin(ang) * rad;
      seedD[i] = rand(i + 13000);
    }
    glowLayer = document.createElement("canvas");
    glowLayer.width = Math.max(1, Math.round(W * dpr * 0.5));
    glowLayer.height = Math.max(1, Math.round(H * dpr * 0.5));
    glowCtx = glowLayer.getContext("2d");
  }
  window.addEventListener("resize", resize);

  // ---------- Render ----------
  const VP = new Float32Array(verts.length * 5);
  const WPOS = new Float32Array(verts.length * 5); // sx, sy, z, light, facing
  let startTime = 0;
  let running = false;
  function easeInOut(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

  // double-beat heartbeat, ~70 bpm
  function heartbeat(t) {
    const period = 60 / 70;
    const p = (t % period) / period;
    const b1 = Math.exp(-Math.pow((p - 0.06) / 0.05, 2));
    const b2 = 0.62 * Math.exp(-Math.pow((p - 0.22) / 0.055, 2));
    return Math.min(1, b1 + b2);
  }

  function frame(now) {
    if (!running) return;
    draw((now - startTime) / 1000);
    requestAnimationFrame(frame);
  }

  let lastT = 0;
  function drawBackground(t) {
    const dt = Math.min(0.05, Math.max(0, t - lastT));
    lastT = t;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bgCanvas, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // twinkling stars
    for (const s of stars) {
      const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.3 + s.p));
      ctx.fillStyle = "rgba(255,225,245," + a.toFixed(3) + ")";
      ctx.beginPath(); ctx.arc(s.x, s.y, s.s, 0, Math.PI * 2); ctx.fill();
    }

    // drifting small hearts
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const f of floaters) {
      if (!reduceMotion) f.y -= f.vy * dt;
      if (f.y < -30) { f.y = H + 30; }
      const x = f.x + Math.sin(t * 0.6 + f.p) * 10;
      const a = f.a * (0.7 + 0.3 * Math.sin(t * 0.9 + f.p));
      ctx.font = f.size.toFixed(1) + "px -apple-system, 'Segoe UI Symbol', sans-serif";
      ctx.fillStyle = "rgba(255,90,170," + a.toFixed(3) + ")";
      ctx.shadowColor = "rgba(255,60,150,0.6)";
      ctx.shadowBlur = 8;
      ctx.fillText("♥", x, f.y);
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;

    // sparkles
    ctx.globalCompositeOperation = "lighter";
    for (const s of sparkles) {
      if (!reduceMotion) { s.y -= s.vy * dt; s.x += s.drift * dt; }
      if (s.y < -5) { s.y = H + 5; }
      if (s.x < -5) s.x = W + 5; else if (s.x > W + 5) s.x = -5;
      const tw = 0.5 + 0.5 * Math.sin(t * 2.2 + s.p);
      const a = 0.25 + 0.65 * tw;
      const r = s.s * (0.8 + 0.4 * tw);
      ctx.globalAlpha = a;
      const d = r * 8;
      ctx.drawImage(sparkSprite, s.x - d / 2, s.y - d / 2, d, d);
    }
    ctx.globalCompositeOperation = "source-over";
  }

  function draw(t) {
    const formDur = reduceMotion ? 0.01 : 4.2;
    const form = clamp01((t - 0.1) / formDur);        // assembly progress
    const grow = easeInOut(form);
    const rotY = reduceMotion ? 0.28 : 0.42 * Math.sin(t * 0.6) + 0.16;
    const rotZ = -0.06 + (reduceMotion ? 0 : 0.025 * Math.sin(t * 0.38));
    const rotX = -0.10 + (reduceMotion ? 0 : 0.05 * Math.sin(t * 0.42));
    const beatAmt = reduceMotion ? 0 : heartbeat(Math.max(0, t - 3.0));
    const beat = 1 + 0.06 * beatAmt * easeOutCubic(clamp01((t - 3.0) / 1.5));
    const cy = Math.cos(rotY), sy = Math.sin(rotY);
    const cxr = Math.cos(rotX), sxr = Math.sin(rotX);
    const cz = Math.cos(rotZ), sz = Math.sin(rotZ);
    const camDist = 80;

    drawBackground(t);

    // halo behind the heart
    const glowR = layout.scale * 27 * (0.25 + 0.75 * grow);
    {
      const pulse = 1 + 0.05 * beatAmt;
      const grd = ctx.createRadialGradient(layout.cx, layout.cy, 0, layout.cx, layout.cy, glowR * pulse);
      grd.addColorStop(0, "rgba(150, 6, 18, " + (0.30 * grow + 0.06 * beatAmt).toFixed(3) + ")");
      grd.addColorStop(0.45, "rgba(90, 2, 10, " + (0.12 * grow).toFixed(3) + ")");
      grd.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, W, H);
    }

    const scaleNow = layout.scale * beat;
    // positions
    for (let p = 0; p < verts.length; p++) {
      const q = verts[p];
      const P = heartPoint(q.u, q.s, q.side, 1);
      let x = P[0] * cy + P[2] * sy;
      let z = -P[0] * sy + P[2] * cy;
      let y = P[1];
      let y2 = y * cxr - z * sxr;
      const z2 = y * sxr + z * cxr;
      const x2 = x * cz - y2 * sz;
      y2 = x * sz + y2 * cz;
      const o = p * 5;
      WPOS[o] = x2; WPOS[o + 1] = y2; WPOS[o + 2] = z2;
      const persp = camDist / (camDist - z2);
      VP[o] = layout.cx + x2 * scaleNow * persp;
      VP[o + 1] = layout.cy - y2 * scaleNow * persp;
      VP[o + 2] = z2;
    }
    // normals from neighbouring grid vertices (central differences)
    const per = (NS + 1) * NU;
    for (let p = 0; p < verts.length; p++) {
      const q = verts[p];
      const sd = q.side > 0 ? 0 : 1;
      const j = Math.round(q.s * NS);
      const i = Math.round(q.u / (Math.PI * 2) * NU) % NU;
      const ia = vid(sd, j, i + 1) * 5, ib = vid(sd, j, i - 1) * 5;
      const jc = Math.min(NS, j + 1), jd = Math.max(0, j - 1);
      const ic = vid(sd, jc, i) * 5, id = vid(sd, jd, i) * 5;
      const ax = WPOS[ia] - WPOS[ib], ay = WPOS[ia + 1] - WPOS[ib + 1], az = WPOS[ia + 2] - WPOS[ib + 2];
      const bx = WPOS[ic] - WPOS[id], by = WPOS[ic + 1] - WPOS[id + 1], bz = WPOS[ic + 2] - WPOS[id + 2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      if (nz * q.side < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const diffuse = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
      const spec = Math.pow(Math.max(0, nx * HALF[0] + ny * HALF[1] + nz * HALF[2]), 26);
      const rim = Math.pow(1 - Math.abs(nz), 3.2) * 0.5;
      const upBias = 0.06 * clamp01(WPOS[p * 5 + 1] / 14);
      const o = p * 5;
      VP[o + 3] = clamp01(0.30 + diffuse * 0.58 + spec * 0.8 + rim * 0.9 + upBias);
      VP[o + 4] = Math.abs(nz);
    }

    zbuf.fill(-1e9);
    calibrateWinding();
    for (let k = 0; k < tris.length; k += 3) rasterTri(tris[k], tris[k + 1], tris[k + 2]);

    // inner glow core (faint second shell): a soft heart-shaped light in the middle
    if (grow > 0.2) {
      const coreA = 0.22 * (grow - 0.2) / 0.8 + 0.08 * beatAmt;
      ctx.globalCompositeOperation = "lighter";
      const cr = layout.scale * 11 * beat;
      const cg = ctx.createRadialGradient(layout.cx, layout.cy + layout.scale * 1.5, 0, layout.cx, layout.cy + layout.scale * 1.5, cr);
      cg.addColorStop(0, "rgba(170,14,24," + coreA.toFixed(3) + ")");
      cg.addColorStop(0.5, "rgba(120,4,14," + (coreA * 0.45).toFixed(3) + ")");
      cg.addColorStop(1, "rgba(120,0,10,0)");
      ctx.fillStyle = cg;
      ctx.fillRect(layout.cx - cr, layout.cy - cr, cr * 2, cr * 2 + layout.scale * 3);
      ctx.globalCompositeOperation = "source-over";
    }

    const glyphs = Array.from(glyphWord);
    const L = glyphs.length;
    const cw = cellW / dpr, chh = cellH / dpr;
    const ox = layout.cx - Math.floor(layout.cx / gw) * gw - gw / 2;

    // glow pass target
    const gs = dpr * 0.5;
    glowCtx.setTransform(1, 0, 0, 1, 0, 0);
    glowCtx.clearRect(0, 0, glowLayer.width, glowLayer.height);
    glowCtx.setTransform(gs, 0, 0, gs, 0, 0);
    glowCtx.globalCompositeOperation = "lighter";

    const forming = form < 1;
    let lastAlpha = -1;
    for (let r = 0; r < rows; r++) {
      const py = r * gh + gh / 2;
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const z = zbuf[idx];
        if (z < -1e8) continue;
        const ch = glyphs[(c + r * 3) % L];
        if (ch === " ") continue;
        const ci = charIndex.get(ch);

        const depth = clamp01((z + 12) / 24);
        const sh = Math.min(1, sbuf[idx] * (0.70 + 0.26 * depth) + 0.05);
        const row = Math.max(0, Math.min(NP - 1, Math.round(sh * (NP - 1))));
        const tx = ox + c * gw + gw / 2;
        let size = (0.80 + 0.20 * depth) * (0.84 + 0.16 * fbuf[idx]);

        let px = tx, pyy = py, alpha = 1;
        if (forming) {
          const d = seedD[idx];
          const local = clamp01((form - d * 0.45) / 0.55);
          const ee = easeOutCubic(local);
          const sx0 = seedX[idx], sy0 = seedY[idx];
          const swirl = (1 - ee) * 12;
          px = sx0 + (tx - sx0) * ee + Math.sin(ee * 6.28 + d * 10) * swirl;
          pyy = sy0 + (py - sy0) * ee + Math.cos(ee * 6.28 + d * 10) * swirl;
          alpha = clamp01(local * 2.2);
          size *= 0.85 + 0.15 * ee;
          if (alpha <= 0.01) continue;
        }

        if (alpha !== lastAlpha) { ctx.globalAlpha = alpha; lastAlpha = alpha; }
        const w = cw * size, h = chh * size;
        ctx.drawImage(atlas, ci * cellW, row * cellH, cellW, cellH, px - w / 2, pyy - h / 2, w, h);

        const bright = sh * alpha;
        if (bright > 0.42) {
          glowCtx.globalAlpha = Math.min(1, (bright - 0.42) * 1.9);
          const gsz = size * 1.25;
          glowCtx.drawImage(glowAtlas, ci * cellW, 0, cellW, cellH, px - (cw * gsz) / 2, pyy - (chh * gsz) / 2, cw * gsz, chh * gsz);
        }
      }
    }
    ctx.globalAlpha = 1;

    // composite bloom
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.85;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(glowLayer, 0, 0, canvas.width, canvas.height);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  let frontSignNeg = false;
  function calibrateWinding() {
    // pick the winding of the front-facing centre vertex of the front shell
    const o = vid(0, 0, 0) * 5;
    // screen y grows downward; a front face has nz > 0. Determine sign from a triangle of the front shell near centre.
    const k = tris.indexOf(vid(0, 0, 0));
    const t = Math.floor(k / 3) * 3;
    const A = tris[t] * 5, B = tris[t + 1] * 5, C = tris[t + 2] * 5;
    const ar = (VP[B] - VP[A]) * (VP[C + 1] - VP[A + 1]) - (VP[C] - VP[A]) * (VP[B + 1] - VP[A + 1]);
    frontSignNeg = ar < 0;
  }

  function rasterTri(ia, ib, ic) {
    const a = ia * 5, b = ib * 5, c = ic * 5;
    const x0 = VP[a], y0 = VP[a + 1], x1 = VP[b], y1 = VP[b + 1], x2 = VP[c], y2 = VP[c + 1];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-6) return;
    // back faces: skip surfaces facing away (both shells are closed; saves work and avoids bleed)
    const minC = Math.max(0, Math.floor((Math.min(x0, x1, x2) - gw) / gw));
    const maxC = Math.min(cols - 1, Math.ceil((Math.max(x0, x1, x2) + gw) / gw));
    const minR = Math.max(0, Math.floor(Math.min(y0, y1, y2) / gh) - 1);
    const maxR = Math.min(rows - 1, Math.ceil(Math.max(y0, y1, y2) / gh) + 1);
    const ox = layout.cx - Math.floor(layout.cx / gw) * gw - gw / 2;
    for (let r = minR; r <= maxR; r++) {
      const py = r * gh + gh / 2;
      for (let cc = minC; cc <= maxC; cc++) {
        const px = ox + cc * gw + gw / 2;
        const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) / area;
        const w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.001 || w1 < -0.001 || w2 < -0.001) continue;
        const z = w0 * VP[a + 2] + w1 * VP[b + 2] + w2 * VP[c + 2];
        const idx = r * cols + cc;
        if (z > zbuf[idx]) {
          zbuf[idx] = z;
          sbuf[idx] = w0 * VP[a + 3] + w1 * VP[b + 3] + w2 * VP[c + 3];
          fbuf[idx] = w0 * VP[a + 4] + w1 * VP[b + 4] + w2 * VP[c + 4];
        }
      }
    }
  }

  // ---------- Caption typing ----------
  function typeCaption() {
    caption.classList.add("show");
    const small = to ? "для тебя, " + to + ":" : "для тебя:";
    const main = phrase;
    let i = 0, j = 0;
    const stepSmall = () => {
      if (i <= small.length) { capSmall.textContent = small.slice(0, i); i++; setTimeout(stepSmall, 70); }
      else setTimeout(stepMain, 260);
    };
    const stepMain = () => {
      if (j <= main.length) { captionText.textContent = main.slice(0, j); j++; setTimeout(stepMain, 85); }
    };
    if (reduceMotion) { capSmall.textContent = small; captionText.textContent = main; return; }
    setTimeout(stepSmall, 350);
  }

  // ---------- Code editor ----------
  const CODE = [
    [["k", "import"], ["", " "], ["", "math"]],
    [],
    [["", "WORD"], ["", " = "], ["s", '"'], ["s", phrase + " "], ["s", '"']],
    [["", "THICK"], ["", " = "], ["n", "7.2"]],
    [],
    [["k", "def"], ["", " "], ["f", "heart"], ["", "(u, s, side, bloom):"]],
    [["", "    "], ["c", "# классическая кривая сердца"]],
    [["", "    x = "], ["n", "16"], ["", " * math."], ["f", "sin"], ["", "(u) ** "], ["n", "3"]],
    [["", "    y = "], ["n", "13"], ["", " * math."], ["f", "cos"], ["", "(u) - "], ["n", "5"], ["", " * math."], ["f", "cos"], ["", "("], ["n", "2"], ["", " * u)"]],
    [["", "    y -= "], ["n", "2"], ["", " * math."], ["f", "cos"], ["", "("], ["n", "3"], ["", " * u) + math."], ["f", "cos"], ["", "("], ["n", "4"], ["", " * u)"]],
    [["", "    g = "], ["n", "0.10"], ["", " + "], ["n", "0.90"], ["", " * "], ["f", "ease"], ["", "(bloom)"]],
    [["", "    puff = ("], ["n", "1"], ["", " - s ** "], ["n", "2.4"], ["", ") ** "], ["n", "0.55"]],
    [["k", "    return"], ["", " (x * s * g, y * s * g,"]],
    [["", "            side * THICK * puff * g)"]],
    [],
    [["k", "def"], ["", " "], ["f", "shade"], ["", "(normal, light=(-"], ["n", "0.45"], ["", ", "], ["n", "0.70"], ["", ", "], ["n", "0.55"], ["", ")):"]],
    [["", "    diffuse = "], ["f", "max"], ["", "("], ["n", "0.0"], ["", ", "], ["f", "dot"], ["", "(normal, light))"]],
    [["", "    rim = ("], ["n", "1"], ["", " - "], ["f", "abs"], ["", "(normal.z)) ** "], ["n", "4"], ["", " * "], ["n", "0.55"]],
    [["k", "    return"], ["", " "], ["f", "min"], ["", "("], ["n", "1.0"], ["", ", "], ["n", "0.2"], ["", " + diffuse + rim)"]],
    [],
    [["k", "for"], ["", " side "], ["k", "in"], ["", " ("], ["n", "1"], ["", ", -"], ["n", "1"], ["", "):"]],
    [["k", "    for"], ["", " u, s "], ["k", "in"], ["", " "], ["f", "surface"], ["", "():"]],
    [["", "        p = "], ["f", "heart"], ["", "(u, s, side, bloom)"]],
    [["", "        "], ["f", "draw"], ["", "(p, WORD, "], ["f", "shade"], ["", "("], ["f", "normal"], ["", "(p)))"]],
  ];

  function renderCode(visibleChars) {
    let left = visibleChars;
    let html = "";
    let line = 0;
    let done = false;
    // repeat code so it can scroll continuously
    for (let rep = 0; rep < 3 && !done; rep++) {
      for (let li = 0; li < CODE.length; li++) {
        line++;
        const toks = CODE[li];
        let row = '<span class="row' + (li === 12 ? " hl" : "") + '"><span class="ln">' + (li + 1) + "</span>";
        for (const [cls, txt] of toks) {
          let piece = txt;
          if (left !== Infinity) {
            if (left <= 0) { piece = ""; done = true; }
            else if (piece.length > left) { piece = piece.slice(0, left); left = 0; done = true; }
            else left -= piece.length;
          }
          row += cls ? '<span class="' + cls + '">' + escapeHtml(piece) + "</span>" : escapeHtml(piece);
          if (done && left <= 0 && piece.length === 0) break;
        }
        row += "</span>";
        html += row;
        if (done) break;
      }
      if (visibleChars === Infinity) break;
    }
    codeEl.innerHTML = html;
  }
  function escapeHtml(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

  const totalChars = CODE.reduce((a, l) => a + l.reduce((b, t) => b + t[1].length, 0) + 1, 0);
  function runEditor(t0) {
    editor.classList.add("show");
    const lineH = () => parseFloat(getComputedStyle(codeEl).lineHeight) || 22;
    const tick = () => {
      const t = (performance.now() - t0) / 1000;
      const typed = reduceMotion ? Infinity : Math.min(Infinity, Math.floor(t * 38));
      if (typed < totalChars) {
        renderCode(typed);
        codeEl.style.transform = "translateY(0)";
      } else {
        if (!codeEl.dataset.full) { renderCode(Infinity); codeEl.dataset.full = "1"; }
        const block = lineH() * CODE.length;
        const scroll = reduceMotion ? 0 : ((t - totalChars / 38) * 9) % block;
        codeEl.style.transform = "translateY(" + (-scroll).toFixed(2) + "px)";
      }
      requestAnimationFrame(tick);
    };
    tick();
  }

  // ---------- Music ----------
  // Чтобы добавить песню, положите mp3 в папку сайта и допишите строку сюда.
  // Первая песня в списке играет по умолчанию. Выбор: ?song=<id>
  const TRACKS = [
    { id: "baby",     label: "baby",     src: "baby.mp3" },
    { id: "lovesong", label: "Lovesong", src: "lovesong.mp3" },
    { id: "mistake",  label: "mistake",  src: "mistake.mp3" },
  ];
  const trackBtn = document.getElementById("track");
  const trackName = document.getElementById("trackName");
  const decks = [music, document.getElementById("music2")];
  decks.forEach((d) => { d.loop = true; d.preload = "auto"; });

  const wantSong = (params.get("song") || "").trim().toLowerCase();
  let trackIdx = Math.max(0, TRACKS.findIndex((t) => t.id.toLowerCase() === wantSong));
  let active = 0;            // which deck is currently audible
  let userMuted = false;
  let master = 0;            // overall fade-in level 0..1
  const level = [0, 0];      // per-deck crossfade level 0..1

  // iPhone ignores audio.volume, so route through Web Audio gain nodes when possible.
  let actx = null, masterGain = null, gains = null;
  function setupWebAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      // Use Web Audio only where the element volume is read-only (iPhone); elsewhere plain volume is simpler.
      const probe = document.createElement("audio");
      probe.volume = 0.5;
      if (Math.abs(probe.volume - 0.5) < 0.01) return;
      actx = new AC();
      masterGain = actx.createGain();
      masterGain.gain.value = 0;
      masterGain.connect(actx.destination);
      gains = decks.map((d) => {
        const src = actx.createMediaElementSource(d);
        const g = actx.createGain();
        g.gain.value = 0;
        src.connect(g); g.connect(masterGain);
        return g;
      });
    } catch (e) { actx = null; gains = null; }
  }
  function resumeCtx() { if (actx && actx.state !== "running") { try { actx.resume(); } catch (e) {} } }
  function applyLevels() {
    if (gains) {
      const now = actx.currentTime;
      masterGain.gain.setTargetAtTime(master, now, 0.02);
      gains.forEach((g, i) => g.gain.setTargetAtTime(level[i], now, 0.02));
    } else {
      decks.forEach((d, i) => { d.volume = Math.max(0, Math.min(1, master * level[i])); });
    }
  }

  function loadDeck(i, track) {
    const d = decks[i];
    d.src = track.src;
    d.loop = true;
    d.load();
  }
  function showTrack() {
    const t = TRACKS[trackIdx];
    trackName.textContent = t.label;
    trackBtn.setAttribute("aria-label", "Сейчас играет " + t.label + ". Сменить песню");
    trackBtn.dataset.song = t.id;
  }
  setupWebAudio();
  loadDeck(0, TRACKS[trackIdx]);
  showTrack();

  let fadeTimer = 0;
  function fadeIn(ms) {
    clearInterval(fadeTimer);
    const start = performance.now();
    const from = master;
    fadeTimer = setInterval(() => {
      const k = Math.min(1, (performance.now() - start) / ms);
      master = from + (1 - from) * k;
      applyLevels();
      if (k >= 1) clearInterval(fadeTimer);
    }, 40);
  }

  let started = false;
  function startExperience() {
    if (started) return;
    started = true;
    intro.classList.add("gone");
    setTimeout(() => { intro.hidden = true; }, 850);
    soundBtn.hidden = false;
    trackBtn.hidden = false;
    lyricsEl.hidden = false;
    preloadNext();
    startLyricsLoop();
    resize();
    running = true;
    startTime = performance.now();
    requestAnimationFrame(frame);
    typeCaption();
    setTimeout(() => runEditor(performance.now()), 500);
  }

  function playDeck(i) {
    const d = decks[i];
    d.muted = userMuted;
    const p = d.play();
    if (p && p.then) return p.then(() => true).catch(() => false);
    return Promise.resolve(!d.paused);
  }
  function tryPlay() {
    resumeCtx();
    return playDeck(active);
  }

  openBtn.addEventListener("click", async () => {
    userMuted = false;
    decks.forEach((d) => { d.muted = false; });
    level[active] = 1;
    applyLevels();
    const ok = await tryPlay();
    if (ok) fadeIn(2200);
    startExperience();
  });

  soundBtn.addEventListener("click", () => {
    userMuted = !userMuted;
    decks.forEach((d) => { d.muted = userMuted; });
    soundBtn.classList.toggle("muted", userMuted);
    soundBtn.setAttribute("aria-label", userMuted ? "Включить музыку" : "Выключить музыку");
    if (!userMuted && decks[active].paused) tryPlay();
  });

  // ---------- Track switcher (instant) ----------
  function setDeckLevel(i, v) {
    level[i] = v;
    if (gains) gains[i].gain.setValueAtTime(v, actx.currentTime);
    else decks[i].volume = Math.max(0, Math.min(1, master * v));
  }
  function preloadNext() {
    const idle = 1 - active;
    const next = TRACKS[(trackIdx + 1) % TRACKS.length];
    const d = decks[idle];
    d.pause();
    if (d.getAttribute("src") !== next.src) loadDeck(idle, next);
    try { d.currentTime = 0; } catch (e) {}
    setDeckLevel(idle, 0);
  }
  function nextTrack() {
    const from = active, to = 1 - active;
    const nextIdx = (trackIdx + 1) % TRACKS.length;
    // stop the old song immediately
    decks[from].pause();
    try { decks[from].currentTime = 0; } catch (e) {}
    setDeckLevel(from, 0);
    // start the new one from its beginning, at once
    const d = decks[to];
    if (d.getAttribute("src") !== TRACKS[nextIdx].src) loadDeck(to, TRACKS[nextIdx]);
    try { d.currentTime = 0; } catch (e) {}
    trackIdx = nextIdx;
    active = to;
    setDeckLevel(to, 1);
    if (master < 1 && !fadeTimer) { master = 1; applyLevels(); }
    resumeCtx();
    playDeck(to);
    showTrack();
    resetLyrics();
    preloadNext();
  }
  trackBtn.addEventListener("click", nextTrack);

  // Try autoplay; if the browser allows it, skip the intro. Otherwise wait for the tap.
  resize();
  draw(0);
  window.addEventListener("load", async () => {
    const ok = await tryPlay();
    if (ok && !started) { level[active] = 1; fadeIn(2200); startExperience(); }
  });

  // ---------- Subtitles ----------
  // Per track: [start, end, text] in seconds of that mp3. Timings from a Whisper (medium) transcription
  // with word timestamps; baby text checked against the lyric captions burned into the source video.
  // [start, end, text, wordTimes]: wordTimes = [[s,e],...] per word, from Whisper word timestamps
  const LYRICS = {
    baby: [
      [0.0, 2.6, "Baby, I don't wanna ever fall in love", [[0.0, 0.6], [0.84, 0.96], [0.94, 1.06], [0.98, 1.1], [1.2, 1.4], [1.4, 1.64], [1.64, 2.02], [2.02, 2.42]]],
      [2.7, 5.3, "Взгляни в мои глаза, что ты видишь там?", [[2.74, 3.02], [3.02, 3.16], [3.16, 3.3], [3.3, 3.74], [3.88, 4.0], [4.0, 4.28], [4.28, 4.74], [4.74, 5.08]]],
      [5.5, 8.0, "Не нужны слова, читай всё по губам", [[5.52, 5.64], [5.62, 5.9], [5.9, 6.24], [6.0, 6.24], [6.36, 6.64], [6.72, 6.92], [6.92, 7.52]]],
      [8.1, 10.4, "Не такой, как все? Это знаю сам", [[8.16, 8.28], [8.26, 8.46], [8.72, 8.98], [9.1, 9.22], [9.12, 9.38], [9.68, 9.98], [9.98, 10.24]]],
      [10.6, 13.1, "С каждым божьим днём всё ближе к небесам", [[10.62, 10.74], [10.68, 11.0], [11.0, 11.4], [11.4, 11.58], [11.5, 11.62], [11.58, 11.88], [11.88, 12.0], [11.98, 12.58]]],
      [13.3, 15.8, "Да, я поп-звезда, я кручу косой в машине, а", [[13.36, 13.48], [13.52, 13.64], [13.6, 14.14], [14.18, 14.34], [14.34, 14.68], [14.44, 14.68], [14.68, 15.06], [15.06, 15.18], [15.1, 15.6]]],
      [15.9, 18.1, "Мои деньги знают, через что вместе прошли мы, а", [[15.96, 16.14], [16.14, 16.38], [16.38, 16.66], [16.48, 16.66], [16.76, 16.96], [16.96, 17.2], [17.06, 17.2], [17.26, 17.38], [17.36, 17.86]]],
      [18.2, 20.8, "Я у микрофона, значит, делаю красиво, а", [[18.22, 18.52], [18.52, 18.7], [18.7, 19.3], [18.8, 19.3], [19.34, 19.62], [19.86, 20.08], [20.08, 20.62]]],
    ],
    lovesong: [
      [0.0, 4.9, "However far away,", [[0.0, 0.6], [1.56, 2.16], [3.06, 3.66]]],
      [5.3, 9.2, "I will always love you", [[5.42, 5.82], [5.82, 6.36], [6.36, 6.96], [7.1, 7.64], [7.64, 8.24]]],
      [9.5, 13.6, "However long I stay,", [[9.6, 10.2], [10.24, 10.84], [11.3, 11.9], [12.0, 12.6]]],
      [14.1, 17.9, "I will always love you", [[14.22, 14.54], [14.54, 15.14], [15.22, 15.82], [15.82, 16.42], [16.46, 17.06]]],
    ],
    mistake: [
      [0.8, 5.7, "I know if you look for me, I look you in the eye", [[0.9, 1.5], [1.62, 2.1], [2.1, 2.36], [2.36, 2.66], [2.66, 2.86], [2.86, 3.24], [3.24, 3.68], [3.78, 3.9], [3.9, 4.12], [4.12, 4.6], [4.6, 4.98], [4.98, 5.36], [5.36, 5.7]]],
      [5.7, 11.1, "I know if you look for me, I look you in the eye", [[5.7, 6.3], [6.54, 6.96], [6.96, 7.24], [7.06, 7.24], [7.24, 7.52], [7.52, 7.74], [7.74, 8.1], [8.1, 8.5], [8.58, 8.7], [8.7, 9.06], [8.8, 9.06], [9.06, 9.5], [9.5, 9.82]]],
      [11.1, 15.7, "I know if you look for me, I look you in the eye", [[11.1, 11.26], [11.26, 11.66], [11.66, 11.9], [11.9, 12.22], [12.22, 12.62], [12.62, 12.94], [12.94, 13.25], [13.25, 13.41], [13.41, 13.81], [13.81, 14.13], [14.13, 14.37], [14.37, 14.69], [14.69, 15.01]]],
      [15.8, 20.6, "I know if you look for me, I look you in the eye", [[15.8, 15.97], [15.97, 16.38], [16.38, 16.63], [16.63, 16.97], [16.97, 17.38], [17.38, 17.72], [17.72, 18.05], [18.05, 18.21], [18.21, 18.63], [18.63, 18.96], [18.96, 19.21], [19.21, 19.55], [19.55, 19.88]]],
      [20.6, 25.2, "I know if you look for me, I look you in the eye", [[20.7, 20.82], [20.8, 21.22], [21.22, 21.48], [21.48, 21.78], [21.78, 22.02], [22.02, 22.36], [22.36, 22.76], [22.8, 23.14], [23.14, 23.44], [23.44, 24.04], [24.1, 24.22], [24.18, 24.66], [24.66, 24.84]]],
      [25.3, 29.9, "I know if you look for me, I look you in the eye", [[25.3, 25.46], [25.46, 25.86], [25.86, 26.1], [26.1, 26.42], [26.42, 26.82], [26.82, 27.14], [27.14, 27.45], [27.45, 27.61], [27.61, 28.01], [28.01, 28.33], [28.33, 28.57], [28.57, 28.89], [28.89, 29.21]]],
      [30.0, 34.5, "I know if you look for me, I'll look you in the eye", [[30.0, 30.15], [30.15, 30.51], [30.51, 30.74], [30.74, 31.03], [31.03, 31.4], [31.4, 31.69], [31.69, 31.99], [31.99, 32.35], [32.35, 32.72], [32.72, 33.02], [33.02, 33.24], [33.24, 33.53], [33.53, 33.83]]],
      [34.6, 39.9, "I know if you look for me, I'll look you in the eye", [[34.6, 34.77], [34.77, 35.21], [35.21, 35.47], [35.47, 35.81], [35.81, 36.25], [36.25, 36.59], [36.59, 36.94], [36.94, 37.37], [37.37, 37.81], [37.81, 38.15], [38.15, 38.41], [38.41, 38.76], [38.76, 39.1]]],
    ],
  };

  const lyricsEl = document.getElementById("lyrics");
  const lyricsText = document.getElementById("lyricsText");
  let lyricShown = null;
  let lyricToken = 0;
  function resetLyrics() {
    lyricToken++;
    lyricShown = -1;
    lyricsEl.classList.remove("show");
    lyricsText.textContent = "";
    lastTyped = null;
  }
  let lastTyped = null;
  function setLyric(i, text) {
    if (i !== lyricShown) { lyricShown = i; }
    if (text === lastTyped) return;
    lastTyped = text;
    lyricsText.textContent = text;
    if (!lyricsEl.classList.contains("show")) lyricsEl.classList.add("show");
  }
  function updateLyrics() {
    if (!started) return;
    const cues = LYRICS[TRACKS[trackIdx].id] || [];
    const t = decks[active].currentTime || 0;
    let found = -1;
    for (let i = 0; i < cues.length; i++) {
      if (t >= cues[i][0] && t < cues[i][1]) { found = i; break; }
    }
    if (found < 0) { setLyric(-1, ""); return; }
    const [s0, e0, full, wt] = cues[found];
    // hand-typed feel: each word is typed letter by letter while it is being sung,
    // with small uneven gaps between keystrokes
    const words = full.split(" ");
    let outTxt = "", typing = false;
    for (let i = 0; i < words.length; i++) {
      const w = words[i], tw = wt && wt[i] ? wt[i] : [s0, s0];
      if (t < tw[0]) break;
      const span = Math.max(0.12, tw[1] - tw[0]);
      let shown = w.length;
      if (t < tw[1]) {
        // uneven keystroke timing (deterministic per letter)
        let acc = 0, tot = 0; const ks = [];
        for (let c = 0; c < w.length; c++) { const j = 0.55 + ((Math.sin((i * 31 + c * 17 + found * 7) * 12.9898) * 43758.5453) % 1 + 1) % 1; ks.push(j); tot += j; }
        const p = (t - tw[0]) / span * tot; shown = 0;
        for (let c = 0; c < w.length; c++) { acc += ks[c]; if (acc <= p) shown = c + 1; else break; }
        shown = Math.max(1, shown); typing = true;
      }
      outTxt += (i ? " " : "") + w.slice(0, shown);
      if (shown < w.length) break;
    }
    lyricsEl.classList.toggle("typing", typing);
    setLyric(found, outTxt);
  }
  let lyricsRunning = false;
  function startLyricsLoop() {
    if (lyricsRunning) return;
    lyricsRunning = true;
    const step = () => { updateLyrics(); requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }

  // debug hook for screenshots
  window.__startForTest = () => startExperience();
})();
