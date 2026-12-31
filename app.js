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
  // Parametric 3D heart: the classic 2D heart curve, filled from centre to edge (s),
  // inflated along z so the middle is thick and the outline is thin.
  function heartOutline(u) {
    const x = 16 * Math.pow(Math.sin(u), 3);
    const y = 13 * Math.cos(u) - 5 * Math.cos(2 * u) - 2 * Math.cos(3 * u) - Math.cos(4 * u);
    return [x, y + 2.0];
  }
  const THICK = 7.2;
  function heartPoint(u, s, side, bloom) {
    const [hx, hy] = heartOutline(u);
    // bloom: start as a small tight cluster, then grow into the full heart
    const g = 0.10 + 0.90 * bloom;
    const puff = Math.pow(Math.max(0, 1 - Math.pow(s, 2.4)), 0.55);
    return [hx * s * g, hy * s * g, side * THICK * puff * (0.35 + 0.65 * g)];
  }

  const NU = 180, NS = 30;
  // grid of vertices per side: ring j=0 is the centre, ring j=NS the outline
  const verts = [];
  for (const side of [1, -1]) {
    for (let j = 0; j <= NS; j++) {
      const s = j / NS;
      for (let i = 0; i < NU; i++) {
        verts.push({ u: (i / NU) * Math.PI * 2, s, side });
      }
    }
  }
  const vid = (sideIdx, j, i) => sideIdx * (NS + 1) * NU + j * NU + ((i % NU) + NU) % NU;
  const tris = [];
  for (let sd = 0; sd < 2; sd++) {
    for (let j = 0; j < NS; j++) {
      for (let i = 0; i < NU; i++) {
        const a = vid(sd, j, i), b = vid(sd, j, i + 1), c = vid(sd, j + 1, i), d = vid(sd, j + 1, i + 1);
        if (j === 0) { tris.push(a, c, d); }
        else { tris.push(a, c, d, a, d, b); }
      }
    }
  }

  const LIGHT = norm([-0.45, 0.70, 0.55]);
  function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function shade(n) {
    const diffuse = Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
    const rim = Math.pow(1 - Math.abs(n[2]), 4) * 0.55;
    return Math.min(1, 0.34 + diffuse * 0.72 + rim);
  }

  // palette: deep red -> magenta -> pink -> white
  const PALETTE = [
    [128, 6, 44], [170, 8, 62], [206, 14, 86], [230, 26, 112],
    [244, 48, 140], [255, 80, 166], [255, 118, 188], [255, 160, 210],
    [255, 200, 230], [255, 232, 244], [255, 255, 255],
  ];

  // ---------- Glyph atlas ----------
  let atlas = null, cellW = 0, cellH = 0, fontPx = 10, dpr = 1;
  const chars = Array.from(new Set(Array.from(glyphWord))).filter(c => c !== " ");
  const charIndex = new Map(chars.map((c, i) => [c, i]));

  function buildAtlas() {
    const pad = 2;
    cellW = Math.ceil(fontPx * 0.64 * dpr) + pad * 2;
    cellH = Math.ceil(fontPx * 1.2 * dpr) + pad * 2;
    atlas = document.createElement("canvas");
    atlas.width = cellW * chars.length;
    atlas.height = cellH * PALETTE.length;
    const a = atlas.getContext("2d");
    a.textAlign = "center";
    a.textBaseline = "middle";
    a.font = "600 " + Math.round(fontPx * dpr) + "px ui-monospace, Menlo, Consolas, monospace";
    PALETTE.forEach((col, r) => {
      a.fillStyle = "rgb(" + col[0] + "," + col[1] + "," + col[2] + ")";
      chars.forEach((ch, c) => a.fillText(ch, c * cellW + cellW / 2, r * cellH + cellH / 2 + dpr * 0.3));
    });
  }

  // ---------- Sizing ----------
  let W = 0, H = 0, layout = {};
  let gw = 6, gh = 9, cols = 0, rows = 0;
  let zbuf = null, sbuf = null;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const edTop = editor.getBoundingClientRect().top || H * 0.72;
    const top = caption.getBoundingClientRect().bottom || H * 0.16;
    const availTop = Math.max(top + 8, H * 0.17);
    const availBottom = edTop - 6;
    const availH = Math.max(120, availBottom - availTop);
    const heartW = Math.min(W * 0.96, availH * 0.98);
    fontPx = Math.max(6, Math.min(10.5, heartW / 50));
    layout = { cx: W / 2, cy: availTop + availH * 0.50, scale: heartW / 34.5 };
    buildAtlas();
    gw = fontPx * 0.64;
    gh = fontPx * 1.12;
    cols = Math.ceil(W / gw) + 1;
    rows = Math.ceil(H / gh) + 1;
    zbuf = new Float32Array(cols * rows);
    sbuf = new Float32Array(cols * rows);
  }
  window.addEventListener("resize", resize);

  // ---------- Render ----------
  const VP = new Float32Array(verts.length * 5); // sx, sy, z, shade
  let startTime = 0;
  let running = false;
  function easeInOut(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  function frame(now) {
    if (!running) return;
    draw((now - startTime) / 1000);
    requestAnimationFrame(frame);
  }

  function draw(t) {
    const bloomDur = reduceMotion ? 0.01 : 3.6;
    const bloom = easeInOut(Math.min(1, Math.max(0, (t - 0.15) / bloomDur)));
    const rotY = reduceMotion ? 0.3 : 0.55 * Math.sin(t * 0.36) + 0.12;
    const rotX = -0.05 + (reduceMotion ? 0 : 0.06 * Math.sin(t * 0.25));
    const beat = reduceMotion ? 1 : 1 + 0.02 * Math.pow(Math.max(0, Math.sin(t * 2.1)), 8);
    const cy = Math.cos(rotY), sy = Math.sin(rotY);
    const cxr = Math.cos(rotX), sxr = Math.sin(rotX);
    const camDist = 90;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);

    const glowR = layout.scale * 26 * bloom;
    if (glowR > 1) {
      const grd = ctx.createRadialGradient(layout.cx, layout.cy, 0, layout.cx, layout.cy, glowR);
      grd.addColorStop(0, "rgba(200, 20, 95, 0.22)");
      grd.addColorStop(0.6, "rgba(120, 10, 60, 0.07)");
      grd.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, W, H);
    }

    const eps = 0.004;
    for (let p = 0; p < verts.length; p++) {
      const q = verts[p];
      const P = heartPoint(q.u, q.s, q.side, bloom);
      let n;
      if (q.s < 0.01) n = [0, 0, q.side];
      else {
        const Pu1 = heartPoint(q.u + eps, q.s, q.side, bloom);
        const Pu0 = heartPoint(q.u - eps, q.s, q.side, bloom);
        const Ps1 = heartPoint(q.u, Math.min(1, q.s + eps), q.side, bloom);
        const Ps0 = heartPoint(q.u, Math.max(0, q.s - eps), q.side, bloom);
        const a = [Pu1[0] - Pu0[0], Pu1[1] - Pu0[1], Pu1[2] - Pu0[2]];
        const b = [Ps1[0] - Ps0[0], Ps1[1] - Ps0[1], Ps1[2] - Ps0[2]];
        n = norm([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]);
        if (n[2] * q.side < 0) n = [-n[0], -n[1], -n[2]];
      }
      let x = P[0] * cy + P[2] * sy;
      let z = -P[0] * sy + P[2] * cy;
      let y = P[1];
      const y2 = y * cxr - z * sxr;
      const z2 = y * sxr + z * cxr;
      let nx = n[0] * cy + n[2] * sy;
      let nz = -n[0] * sy + n[2] * cy;
      const ny2 = n[1] * cxr - nz * sxr;
      const nz2 = n[1] * sxr + nz * cxr;
      const persp = camDist / (camDist - z2);
      const o = p * 5;
      VP[o] = layout.cx + x * layout.scale * persp * beat;
      VP[o + 1] = layout.cy - y2 * layout.scale * persp * beat;
      VP[o + 2] = z2;
      VP[o + 3] = shade([nx, ny2, nz2]);
    }

    // rasterize the surface into the character grid (z-buffer), keeping the front-most shade
    zbuf.fill(-1e9);
    for (let k = 0; k < tris.length; k += 3) {
      rasterTri(tris[k], tris[k + 1], tris[k + 2]);
    }

    const glyphs = Array.from(glyphWord);
    const L = glyphs.length;
    const appear = Math.min(1, t / 0.6);
    const cw = cellW / dpr, chh = cellH / dpr;
    // grid origin: centre columns on the heart centre
    const ox = layout.cx - Math.floor(layout.cx / gw) * gw - gw / 2;
    for (let r = 0; r < rows; r++) {
      const py = r * gh + gh / 2;
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const z = zbuf[idx];
        if (z < -1e8) continue;
        const ch = glyphs[(c + r * 3) % L];
        if (ch === " ") continue;
        let sh = sbuf[idx];
        const depthFade = Math.max(0.6, Math.min(1.08, 0.9 + z / 30));
        sh *= depthFade;
        const row = Math.max(0, Math.min(PALETTE.length - 1, Math.round(sh * (PALETTE.length - 1))));
        const px = ox + c * gw + gw / 2;
        ctx.globalAlpha = appear;
        ctx.drawImage(atlas, charIndex.get(ch) * cellW, row * cellH, cellW, cellH, px - cw / 2, py - chh / 2, cw, chh);
      }
    }
    ctx.globalAlpha = 1;
  }

  function rasterTri(ia, ib, ic) {
    const a = ia * 5, b = ib * 5, c = ic * 5;
    let x0 = VP[a], y0 = VP[a + 1], x1 = VP[b], y1 = VP[b + 1], x2 = VP[c], y2 = VP[c + 1];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-6) return;
    const minC = Math.max(0, Math.floor(Math.min(x0, x1, x2) / gw));
    const maxC = Math.min(cols - 1, Math.ceil(Math.max(x0, x1, x2) / gw));
    const minR = Math.max(0, Math.floor(Math.min(y0, y1, y2) / gh));
    const maxR = Math.min(rows - 1, Math.ceil(Math.max(y0, y1, y2) / gh));
    const ox = layout.cx - Math.floor(layout.cx / gw) * gw - gw / 2;
    for (let r = minR; r <= maxR; r++) {
      const py = r * gh + gh / 2;
      for (let cc = minC; cc <= maxC; cc++) {
        const px = ox + cc * gw + gw / 2;
        let w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) / area;
        let w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) / area;
        let w2 = 1 - w0 - w1;
        if (w0 < -0.001 || w1 < -0.001 || w2 < -0.001) continue;
        const z = w0 * VP[a + 2] + w1 * VP[b + 2] + w2 * VP[c + 2];
        const idx = r * cols + cc;
        if (z > zbuf[idx]) {
          zbuf[idx] = z;
          sbuf[idx] = w0 * VP[a + 3] + w1 * VP[b + 3] + w2 * VP[c + 3];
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
  let fadeTimer = 0;
  function fadeIn(ms) {
    clearInterval(fadeTimer);
    const start = performance.now();
    music.volume = 0;
    fadeTimer = setInterval(() => {
      const k = Math.min(1, (performance.now() - start) / ms);
      music.volume = k;
      if (k >= 1) clearInterval(fadeTimer);
    }, 50);
  }
  let started = false;
  function startExperience() {
    if (started) return;
    started = true;
    intro.classList.add("gone");
    setTimeout(() => { intro.hidden = true; }, 850);
    soundBtn.hidden = false;
    resize();
    running = true;
    startTime = performance.now();
    requestAnimationFrame(frame);
    typeCaption();
    setTimeout(() => runEditor(performance.now()), 500);
  }

  function tryPlay() {
    const p = music.play();
    if (p && p.then) return p.then(() => true).catch(() => false);
    return Promise.resolve(!music.paused);
  }

  openBtn.addEventListener("click", async () => {
    music.muted = false;
    const ok = await tryPlay();
    if (ok) fadeIn(2200);
    startExperience();
  });

  soundBtn.addEventListener("click", () => {
    music.muted = !music.muted;
    soundBtn.classList.toggle("muted", music.muted);
    soundBtn.setAttribute("aria-label", music.muted ? "Включить музыку" : "Выключить музыку");
    if (!music.muted && music.paused) tryPlay();
  });

  // Try autoplay; if the browser allows it, skip the intro. Otherwise wait for the tap.
  resize();
  draw(0);
  window.addEventListener("load", async () => {
    const ok = await tryPlay();
    if (ok && !started) { fadeIn(2200); startExperience(); }
  });

  // debug hook for screenshots
  window.__startForTest = () => startExperience();
})();
