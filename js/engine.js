/* =====================================================================
   Living ASCII Portrait — engine
   Original code for this project. Reads window.PORTRAIT (data/portrait-data.js).

   Timeline (seconds, edit CFG below):
     0 → 5      glyphs fall in and lock into place, top to bottom
     5 →        "alive" mode: breathing, hair breeze, blinking, gaze, cursor
     (optional cinematic zoom to the face: set CFG.zoom = true)
   ===================================================================== */
(() => {
  'use strict';

  const P = window.PORTRAIT;
  if (!P || !P.cells) { console.error('portrait data missing'); return; }

  /* ---------------------------------------------------------------- config */
  const CFG = {
    revealEnd: 5.0,
    zoom: true,               // true = cinematic zoom to the face after the reveal
    holdEnd: 7.0,
    zoomEnd: 10.4,
    cursorRadius: 70,          // world px (the portrait is ~720 px wide)
    cursorPush: 190,
    glow: true,
    hint: true,
  };

  const REGION = { HAIR: 1, FACE: 2, EYE: 3, HAND: 4, BODY: 5 };

  /* --------------------------------------------------------------- helpers */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const smoother = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
  // deterministic noise in [0,1)
  const rnd = (n) => { const s = Math.sin(n * 91.345 + 17.17) * 43758.5453; return s - Math.floor(s); };

  /* ------------------------------------------------------------- unpacking */
  const D = P.cells;
  const N = P.n;
  const GL = P.ramp.length;
  const CW = P.w / P.cols;
  const CH = P.h / P.rows;

  const bx = new Float32Array(N), by = new Float32Array(N);
  const gIdx = new Uint8Array(N), gLum = new Uint8Array(N), reg = new Uint8Array(N);
  const hairW = new Float32Array(N), eu = new Float32Array(N), ev = new Float32Array(N);
  const eyeId = new Uint8Array(N), edge = new Uint8Array(N);
  const sA = new Float32Array(N), sB = new Float32Array(N), sC = new Float32Array(N);
  const tSpawn = new Float32Array(N), tLock = new Float32Array(N);
  const fallY = new Float32Array(N), fallX = new Float32Array(N), hang = new Float32Array(N);
  const ox = new Float32Array(N), oy = new Float32Array(N), vx = new Float32Array(N), vy = new Float32Array(N);
  const strayHomes = [];

  let minC = 1e9, maxC = -1, minR = 1e9, maxR = -1;
  for (let i = 0; i < N; i++) {
    const c = D.c[i], r = D.r[i];
    if (c < minC) minC = c; if (c > maxC) maxC = c;
    if (r < minR) minR = r; if (r > maxR) maxR = r;
  }
  // portrait bounding box in world px
  const BB = { x0: minC * CW, x1: (maxC + 1) * CW, y0: minR * CH, y1: (maxR + 1) * CH };
  BB.cx = (BB.x0 + BB.x1) / 2; BB.cy = (BB.y0 + BB.y1) / 2;
  BB.w = BB.x1 - BB.x0; BB.h = BB.y1 - BB.y0;

  const eyeDefs = P.eyes.map((e) => ({ cx: e[0], cy: e[1], rx: e[2], ry: e[3], tilt: e[4], skin: 170, iu: 0, iv: 0, sclera: 190 }));

  for (let i = 0; i < N; i++) {
    const c = D.c[i], r = D.r[i];
    bx[i] = (c + 0.5) * CW; by[i] = (r + 0.5) * CH;
    gIdx[i] = D.g[i]; gLum[i] = D.l[i]; reg[i] = D.k[i];
    hairW[i] = D.w[i] / 100; eu[i] = D.u[i] / 100; ev[i] = D.v[i] / 100; edge[i] = D.s[i];
    sA[i] = rnd(i * 1.7 + 3.1); sB[i] = rnd(i * 2.3 + 9.7); sC[i] = rnd(i * 3.9 + 5.3);

    if (reg[i] === REGION.EYE) {       // which eye owns this glyph
      let best = 0, bd = 1e9;
      eyeDefs.forEach((e, k) => { const d = Math.hypot(bx[i] - e.cx, by[i] - e.cy); if (d < bd) { bd = d; best = k; } });
      eyeId[i] = best;
    }
    if (reg[i] === REGION.HAIR && edge[i]) strayHomes.push(i);

    // reveal schedule: top -> bottom with a wavy front
    const f = (r - minR) / Math.max(1, maxR - minR);
    const wave = Math.sin(c * 0.09 + r * 0.05) * 0.16 + (sA[i] - 0.5) * 0.26;
    tLock[i] = clamp(0.55 + f * 4.0 + wave, 0.4, CFG.revealEnd - 0.05);
    const dur = 0.55 + sB[i] * 0.7;
    tSpawn[i] = Math.max(0.02, tLock[i] - dur);
    fallY[i] = -(110 + sC[i] * 230 + (1 - f) * 60);
    fallX[i] = (sA[i] - 0.5) * 60;
    hang[i] = sC[i] > 0.78 ? 0.14 + (sC[i] - 0.78) * 0.7 : 0;   // some glyphs hover before locking
  }

  // eye set-up from the data: skin tone around each eye + where the iris sits at rest
  eyeDefs.forEach((e, k) => {
    let sum = 0, cnt = 0, wx = 0, wy = 0, ws = 0, bright = 0, bc = 0;
    for (let i = 0; i < N; i++) {
      if (reg[i] === REGION.FACE && Math.hypot(bx[i] - e.cx, by[i] - e.cy) < e.rx * 1.7) { sum += gLum[i]; cnt++; }
      if (reg[i] === REGION.EYE && eyeId[i] === k) {
        const w = Math.pow(Math.max(0, 150 - gLum[i]) / 150, 2);
        if (Math.abs(eu[i]) < 0.85) { wx += eu[i] * w; wy += ev[i] * w; ws += w; }
        if (gLum[i] > 150) { bright += gLum[i]; bc++; }
      }
    }
    e.skin = cnt ? sum / cnt : 170;
    e.iu = ws ? wx / ws : 0; e.iv = ws ? wy / ws : 0;
    e.sclera = bc ? bright / bc : 190;
  });

  /* ---------------------------------------------------------------- canvas */
  let canvas = document.getElementById('stage');
  let vw = innerWidth, vh = innerHeight, dpr = Math.min(devicePixelRatio || 1, 2);

  // glyph atlas: one row of white glyph tiles (alpha only is used)
  const TW = 24, TH = 36;
  const atlas = document.createElement('canvas');
  atlas.width = TW * GL; atlas.height = TH;
  (function buildAtlas() {
    const g = atlas.getContext('2d');
    g.fillStyle = '#fff';
    g.font = `700 28px "SF Mono","Menlo","Consolas","DejaVu Sans Mono","Liberation Mono",monospace`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let i = 1; i < GL; i++) g.fillText(P.ramp[i], i * TW + TW / 2, TH / 2 + 1);
  })();

  const MAXI = N + 160 + 64;                       // max glyph instances per frame
  const alphaOf = (lum) => 0.16 + 0.84 * (lum <= 14 ? 0 : lum >= 255 ? 1 : (lum - 14) / 241);
  let GFX = null;

  /* ---- renderer A: WebGL2, every glyph in ONE instanced draw call ---- */
  const VS = `#version 300 es
  layout(location=0) in vec2 aCorner;
  layout(location=1) in vec4 aInst;              // x, y, glyph, alpha
  uniform vec2 uView; uniform vec2 uSize; uniform float uGlyphs;
  out vec2 vUV; out float vA;
  void main() {
    vec2 p = aInst.xy + (aCorner - 0.5) * uSize;
    gl_Position = vec4(p.x / uView.x * 2.0 - 1.0, 1.0 - p.y / uView.y * 2.0, 0.0, 1.0);
    vUV = vec2((aInst.z + aCorner.x) / uGlyphs, aCorner.y);
    vA = aInst.w;
  }`;
  const FS = `#version 300 es
  precision mediump float;
  uniform sampler2D uTex; uniform vec3 uTint; uniform float uGain;
  in vec2 vUV; in float vA; out vec4 o;
  void main() { float a = clamp(texture(uTex, vUV, -1.1).a * 1.25, 0.0, 1.0) * vA * uGain; o = vec4(uTint * a, a); }`;

  function makeGL(cv) {
    const gl = cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', desynchronized: true });
    if (!gl) return null;
    cv.__glUsed = true;
    const compile = (type, src) => {
      const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const U = (n) => gl.getUniformLocation(prog, n);
    const uView = U('uView'), uSize = U('uSize'), uGain = U('uGain');
    gl.uniform1f(U('uGlyphs'), GL); gl.uniform3f(U('uTint'), 0.953, 0.941, 0.918); gl.uniform1i(U('uTex'), 0);

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const makePass = (cap) => {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, cap * 16, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1);
      return { vao, buf, data: new Float32Array(cap * 4), n: 0, cap };
    };
    const main = makePass(MAXI), halo = makePass(N + 8);

    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.enable(gl.BLEND); gl.clearColor(0, 0, 0, 1);

    const draw = (pass, w, h, gain, additive) => {
      if (!pass.n) return;
      gl.blendFunc(gl.ONE, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(uSize, w, h); gl.uniform1f(uGain, gain);
      gl.bindVertexArray(pass.vao); gl.bindBuffer(gl.ARRAY_BUFFER, pass.buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, pass.data, 0, pass.n * 4);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, pass.n);
    };
    return {
      kind: 'webgl2',
      resize() {
        cv.width = Math.round(vw * dpr); cv.height = Math.round(vh * dpr);
        gl.viewport(0, 0, cv.width, cv.height); gl.useProgram(prog); gl.uniform2f(uView, vw, vh);
      },
      begin() { main.n = 0; halo.n = 0; },
      add(x, y, g, lum) {
        if (main.n >= main.cap) return;
        const k = main.n++ * 4, d = main.data; d[k] = x; d[k + 1] = y; d[k + 2] = g; d[k + 3] = alphaOf(lum);
      },
      addGlow(x, y, g, a) {
        if (halo.n >= halo.cap) return;
        const k = halo.n++ * 4, d = halo.data; d[k] = x; d[k + 1] = y; d[k + 2] = g; d[k + 3] = a;
      },
      end(dh) {
        gl.clear(gl.COLOR_BUFFER_BIT);
        const dw = dh * (TW / TH);
        draw(main, dw, dh, 1, false);
        if (CFG.glow) draw(halo, dw * 2.2, dh * 2.2, 0.16, true);   // cheap bloom: big soft additive copies
      },
    };
  }

  /* ---- renderer B: plain Canvas2D fallback (for browsers without WebGL2) ---- */
  function make2D(cv) {
    const ctx = cv.getContext('2d', { alpha: false });
    const NB = 14;
    const bCnt = new Int32Array(NB);
    const bX = Array.from({ length: NB }, () => new Float32Array(MAXI));
    const bY = Array.from({ length: NB }, () => new Float32Array(MAXI));
    const bG = Array.from({ length: NB }, () => new Uint8Array(MAXI));
    return {
      kind: '2d',
      resize() { cv.width = Math.round(vw * dpr); cv.height = Math.round(vh * dpr); },
      begin() { bCnt.fill(0); },
      add(x, y, g, lum) {
        const b = clamp(Math.floor(((lum - 14) / 241) * NB), 0, NB - 1), k = bCnt[b];
        if (k >= MAXI) return;
        bCnt[b] = k + 1; bX[b][k] = x; bY[b][k] = y; bG[b][k] = g;
      },
      addGlow() {},
      end(dh) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, vw, vh);
        const dw = dh * (TW / TH);
        for (let b = 0; b < NB; b++) {
          const n = bCnt[b]; if (!n) continue;
          ctx.globalAlpha = 0.16 + 0.84 * (b / (NB - 1));
          const xs = bX[b], ys = bY[b], gs = bG[b];
          for (let j = 0; j < n; j++) ctx.drawImage(atlas, gs[j] * TW, 0, TW, TH, xs[j] - dw / 2, ys[j] - dh / 2, dw, dh);
        }
        ctx.globalAlpha = 1;
      },
    };
  }

  function initGFX() {
    let g = null;
    if (!(window.location.search.indexOf('2d=1') >= 0)) {
      try { g = makeGL(canvas); } catch (e) { console.warn('WebGL2 setup failed, using Canvas2D:', e); g = null; }
    }
    if (!g) {
      if (canvas.__glUsed) {          // a canvas that already holds a GL context cannot become 2D: swap in a fresh one
        const c = canvas.cloneNode(false); canvas.parentNode.replaceChild(c, canvas); canvas = c;
      }
      g = make2D(canvas);
    }
    GFX = g;
  }
  initGFX();
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => { try { GFX = makeGL(canvas) || GFX; GFX.resize(); } catch (e) { console.warn(e); } });

  /* ---------------------------------------------------------------- camera */
  const cam = {
    scale: 1, ax: BB.cx, ay: BB.cy,          // world anchor drawn at screen centre
    baseScale: 1, zoomScale: 2, zoomT: 0,
    fit() {
      vw = innerWidth; vh = innerHeight; dpr = Math.min(devicePixelRatio || 1, 2);
      if (GFX) GFX.resize();
      this.baseScale = Math.min((vw * 0.94) / BB.w, (vh * 0.92) / BB.h);
      const faceH = P.face[3] * 2, faceW = P.face[2] * 2;
      const byH = (vh * 0.9) / (faceH * 0.92), byW = (vw * 0.82) / (faceW * 1.25);
      this.zoomScale = Math.max(this.baseScale * 1.55, Math.min(byH, byW));
    },
    update(t) {
      if (!CFG.zoom) {                      // fixed framing: whole portrait, no camera movement
        this.zoomT = 0; this.scale = this.baseScale; this.ax = BB.cx; this.ay = BB.cy; return;
      }
      const z = smoother(CFG.holdEnd, CFG.zoomEnd, t);
      this.zoomT = z;
      const after = smooth(CFG.zoomEnd, CFG.zoomEnd + 2.5, t);
      const dt = t - CFG.zoomEnd;
      const sway = after * Math.sin(dt * 0.33) * 0.02;
      this.scale = Math.exp(lerp(Math.log(this.baseScale), Math.log(this.zoomScale), z)) * (1 + sway);
      const fx = P.face[0] + after * Math.sin(dt * 0.23) * 4;
      const fy = P.face[1] - 28 + after * Math.cos(dt * 0.29) * 3;
      this.ax = lerp(BB.cx, fx, z); this.ay = lerp(BB.cy, fy, z);
    },
    sx(wx) { return vw / 2 + (wx - this.ax) * this.scale; },
    sy(wy) { return vh / 2 + (wy - this.ay) * this.scale; },
    wx(sx) { return (sx - vw / 2) / this.scale + this.ax; },
    wy(sy) { return (sy - vh / 2) / this.scale + this.ay; },
  };

  /* ------------------------------------------------------------------ wind */
  function wind(t) {
    const gust = 0.75 + 0.25 * Math.sin(t * 0.42) + 0.17 * Math.sin(t * 0.77 + 1.3) + 0.1 * Math.cos(t * 0.19);
    const cross = 0.55 * Math.sin(t * 0.33 + 0.6) + 0.3 * Math.cos(t * 0.58);
    return { gust, cross };
  }

  /* ------------------------------------------------------------------ eyes */
  const eyes = {
    blink: 0, state: 0, timer: 0, next: 6.2, double: false, forced: null,
    gx: 0, gy: 0, tx: 0, ty: 0, idleT: 2, ix: 0, iy: 0, pulse: 0,
    update(dt, t) {
      if (this.forced !== null) this.blink = this.forced;
      else if (t > 4.5) {
        if (this.state === 0) { this.next -= dt; if (this.next <= 0) { this.state = 1; this.timer = 0; } }
        else if (this.state === 1) {
          this.timer += dt; const p = clamp(this.timer / 0.08, 0, 1); this.blink = p * p * (2.2 - 1.2 * p);
          if (p >= 1) { this.state = 2; this.timer = 0; this.blink = 1; }
        } else if (this.state === 2) {
          this.timer += dt; this.blink = 1; if (this.timer > 0.04) { this.state = 3; this.timer = 0; }
        } else {
          this.timer += dt; const p = clamp(this.timer / 0.16, 0, 1); this.blink = Math.pow(1 - p, 3);
          if (p >= 1) {
            this.blink = 0; this.state = 0;
            if (this.double) { this.double = false; this.next = 0.18 + Math.random() * 0.1; }
            else { this.next = 2.6 + Math.random() * 3.8; this.double = Math.random() < 0.18; }
          }
        }
      }
      // gaze: follow the cursor if it moved recently, otherwise tiny idle glances
      this.idleT -= dt;
      if (this.idleT <= 0) { this.idleT = 2 + Math.random() * 3.5; this.ix = (Math.random() - 0.5) * 0.16; this.iy = (Math.random() - 0.5) * 0.1; }
      const w = pointer.active ? clamp(1 - pointer.idle / 4.5, 0, 1) : 0;
      if (w > 0.02 && t > 4.2) {
        const mx = (eyeDefs[0].cx + eyeDefs[1].cx) / 2, my = (eyeDefs[0].cy + eyeDefs[1].cy) / 2;
        const gx = Math.atan((pointer.wx - mx) / 160) * (2 / Math.PI) * 0.3;
        const gy = Math.atan((pointer.wy - my) / 140) * (2 / Math.PI) * 0.2;
        this.tx = gx * w + this.ix * (1 - w); this.ty = gy * w + this.iy * (1 - w);
      } else { this.tx = this.ix; this.ty = this.iy; }
      const k = 1 - Math.exp(-dt * 6);
      this.gx += (this.tx - this.gx) * k; this.gy += (this.ty - this.gy) * k;
      this.pulse = 0.5 + 0.5 * Math.sin(t * 2.1) * Math.cos(t * 0.9 + 0.5);
    },
  };
  let evLum = 0, evGlow = 0, evLid = false;
  const irisMask = (u, v, cu, cv) => 1 - smooth(0.55, 1.15, Math.hypot((u - cu) / 0.36, (v - cv) / 0.8));
  function evalEye(i, lum) {
    const e = eyeDefs[eyeId[i]], u = eu[i], v = ev[i], b = eyes.blink;
    evGlow = 0; evLid = false;
    const lidY = -1.08 + b * 1.78;                   // upper lid edge sweeping down
    const lowerY = 1.08 - b * 0.2;                   // lower lid lifting a little
    if (v < lidY - 0.2) {                            // under the closed upper lid: skin
      evLid = true;
      evLum = clamp(e.skin * (0.92 + 0.1 * Math.cos(u * 1.3)) + (sA[i] - 0.5) * 10, 60, 215);
      return;
    }
    if (b > 0.05 && v <= lidY + 0.18) {              // dark lash line along the lid edge
      const d = Math.abs(v - lidY) / 0.18; evLum = 10 + d * d * 40; return;
    }
    if (b > 0.18 && v > lowerY) { evLid = true; evLum = clamp(e.skin * 0.9, 55, 190); return; }
    // open eye: original pixels + iris moved to the gaze position
    const cu = e.iu, cv = e.iv;
    const d = irisMask(u, v, cu + eyes.gx, cv + eyes.gy) - irisMask(u, v, cu, cv);
    let l = lum - d * (e.sclera - 35);
    if (d < -0.1) l = Math.max(l, e.sclera * 0.8);
    // small catch-light that travels with the iris
    const cl = 1 - smooth(0, 1, Math.hypot((u - (cu + eyes.gx + 0.16)) / 0.22, (v - (cv + eyes.gy - 0.25)) / 0.34));
    l += cl * (1 - b) * (50 + 30 * eyes.pulse);
    evGlow = cl * (1 - b) * (0.6 + 0.3 * eyes.pulse);
    if (b > 0.05) l *= 1 - 0.3 * b * (1 - smooth(0.2, 0.6, v - lidY));
    evLum = clamp(l, 0, 255);
  }

  /* --------------------------------------------------------------- pointer */
  const pointer = { x: -9999, y: -9999, wx: -9999, wy: -9999, px: -9999, py: -9999, vx: 0, vy: 0, speed: 0, active: false, idle: 10, cool: 0, fresh: true };
  const ripples = [];
  function addRipple(x, y, max, strength, life) {
    if (ripples.length >= 8) ripples.shift();
    ripples.push({ x, y, r: 8, max, s: strength, age: 0, life });
  }
  function pointerUpdate(dt) {
    pointer.idle += dt; pointer.cool = Math.max(0, pointer.cool - dt);
    if (pointer.active) {
      const nx = cam.wx(pointer.x), ny = cam.wy(pointer.y);
      if (pointer.fresh) { pointer.px = nx; pointer.py = ny; pointer.fresh = false; }
      const k = 1 - Math.exp(-dt * 12);
      pointer.vx += (clamp((nx - pointer.px) / Math.max(dt, 0.008), -900, 900) - pointer.vx) * k;
      pointer.vy += (clamp((ny - pointer.py) / Math.max(dt, 0.008), -900, 900) - pointer.vy) * k;
      pointer.speed = Math.hypot(pointer.vx, pointer.vy);
      pointer.wx = nx; pointer.wy = ny; pointer.px = nx; pointer.py = ny;
      if (pointer.speed > 55 && pointer.cool <= 0) {
        addRipple(nx, ny, 70 + Math.min(70, pointer.speed * 0.12), Math.min(1, 0.35 + pointer.speed / 480), 0.9);
        pointer.cool = 0.12;
      }
    } else {
      const d = Math.exp(-dt * 7); pointer.vx *= d; pointer.vy *= d; pointer.speed *= d; pointer.fresh = true;
    }
    for (let k = ripples.length - 1; k >= 0; k--) {
      const r = ripples[k]; r.age += dt; const p = r.age / r.life;
      if (p >= 1) ripples.splice(k, 1); else r.r = 8 + (r.max - 8) * (1 - (1 - p) * (1 - p));
    }
  }
  function onMove(e) { pointer.x = e.clientX; pointer.y = e.clientY; pointer.active = true; pointer.idle = 0; }
  addEventListener('pointermove', onMove, { passive: true });
  addEventListener('pointerdown', (e) => { onMove(e); addRipple(cam.wx(e.clientX), cam.wy(e.clientY), 130, 1, 1.1); }, { passive: true });
  addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') pointer.active = false; }, { passive: true });
  addEventListener('pointercancel', () => (pointer.active = false), { passive: true });
  document.documentElement.addEventListener('pointerleave', () => (pointer.active = false), { passive: true });
  addEventListener('blur', () => (pointer.active = false), { passive: true });

  /* ------------------------------------------------- intro dust + stray hair */
  const DUST = 110;
  const dust = Array.from({ length: DUST }, (_, k) => ({
    x: BB.x0 + rnd(k * 9.1) * BB.w, y: -rnd(k * 5.7) * 360, sp: 80 + rnd(k * 3.3) * 150,
    amp: 3 + rnd(k * 7.9) * 7, fq: 1.2 + rnd(k * 2.1) * 1.8, ph: rnd(k * 13.7) * 6.28,
    g: 1 + Math.floor(rnd(k * 17.3) * 5), l: 80 + rnd(k * 19.1) * 110,
  }));
  const STRAY = Math.min(46, strayHomes.length);
  const stray = Array.from({ length: STRAY }, (_, k) => {
    const h = strayHomes[Math.floor(rnd(k * 11.7 + 3.1) * strayHomes.length)];
    return {
      h, ph: rnd(k * 6.3 + 1.9) * 14, per: 4.8 + rnd(k * 8.9) * 4.4,
      dx: (bx[h] < P.face[0] ? -1 : 1) * (14 + rnd(k * 4.7) * 34), dy: -6 + rnd(k * 15.1) * 30,
      cf: 1.4 + rnd(k * 3.9) * 1.6, g: 1 + Math.floor(rnd(k * 19.3) * 6),
    };
  });

  const push = (sx, sy, g, lum) => GFX.add(sx, sy, g, lum);

  /* ----------------------------------------------------------------- frame */
  const perf = { u: 0, p: 0 };
  let t0 = performance.now(), last = t0, fixedT = null;
  const spring = 26, damp0 = 7.6;

  function frame(now) {
    const dt = clamp((now - last) / 1000, 0.001, 0.05); last = now;
    const t = fixedT !== null ? fixedT : (now - t0) / 1000;

    cam.update(t); pointerUpdate(dt); eyes.update(dt, t);
    const wd = wind(t);
    const hairRamp = smooth(0.6, 5.4, t);
    const live = smooth(3.8, 6.2, t);
    const bph = t * 1.15;
    const bodyB = Math.sin(bph) * 1.5 * live, handB = Math.sin(bph - 0.35) * 0.9 * live, faceB = Math.sin(bph - 0.55) * 0.55 * live;
    const faceBX = Math.sin(t * 0.42) * 0.35 * live;
    const interact = smooth(2.5, 5.2, t);
    const R = CFG.cursorRadius, R2 = R * R;
    const damp = Math.exp(-dt * damp0);
    const sc = cam.scale, offX = vw / 2 - cam.ax * sc, offY = vh / 2 - cam.ay * sc;

    GFX.begin();
    const tU = performance.now();
    const cm = 46 * sc;                         // margin for sway / cursor push
    const inReveal = t < CFG.revealEnd + 0.5;

    for (let i = 0; i < N; i++) {
      if (t < tSpawn[i]) continue;
      if (!inReveal) {                                   // off-screen (e.g. while zoomed in): skip all work
        const qx = offX + bx[i] * sc, qy = offY + by[i] * sc;
        if (qx < -cm || qx > vw + cm || qy < -cm || qy > vh + cm) continue;
      }
      const rg = reg[i];
      let x = bx[i], y = by[i], lum = gLum[i], g = gIdx[i], glow = 0;

      /* --- materialise --- */
      if (t < tLock[i]) {
        const p = clamp((t - tSpawn[i]) / (tLock[i] - tSpawn[i]), 0, 1), h = hang[i];
        let a;
        if (h > 0 && p > 1 - h) {
          const hp = (p - (1 - h)) / h, e = 1 - smoother(0, 1, hp);
          x += Math.sin(t * 9.5 + sA[i] * 20) * 2.6 * e; y += Math.cos(t * 7.5 + sB[i] * 20) * 2.2 * e - 4 * e;
          a = 0.72 + 0.28 * hp;
        } else {
          const fp = h > 0 ? p / (1 - h) : p, inv = 1 - fp, e = inv * inv * inv;
          y += fallY[i] * e; x += fallX[i] * e + Math.sin(fp * 6.28 + sA[i] * 6.28) * 4 * inv;
          a = smooth(0, 0.22, fp) * (0.45 + 0.55 * fp);
        }
        if (p < 0.82) g = clamp(Math.round(1 + (((Math.floor(t * 14 + sB[i] * 10)) % 10) / 10) * Math.max(2, g)), 1, GL - 1);
        lum = Math.max(lum, 150) * a;
      } else {
        const s = t - tLock[i];
        if (s < 0.42) { const q = 1 - s / 0.42; lum = Math.min(255, lum + q * q * 65); glow += q * q * 0.45; }
      }
      const settled = t >= tLock[i];

      /* --- living layers --- */
      if (rg === REGION.HAIR) {
        const w = hairW[i] * hairRamp, ph = sA[i] * 6.28;
        const left = x < P.face[0] ? -1 : 1;
        const w1 = Math.sin(by[i] * 0.021 - t * 1.7 + ph * 0.3 + bx[i] * 0.012);
        const w2 = Math.sin(by[i] * 0.043 - t * 2.8 + ph);
        const w3 = Math.sin(by[i] * 0.011 - t * 1.0 + bx[i] * 0.01);
        x += (w1 * 3.4 + w2 * 1.3 + w3 * 2.2 * wd.gust + wd.cross * 1.4 + left * wd.gust * 0.9) * w;
        y += Math.cos(by[i] * 0.021 - t * 1.7 + ph * 0.3) * 0.9 * w;
        if (settled && g > 0) {
          const crest = 0.65 * w1 + 0.35 * w2;
          lum = clamp(lum + crest * 24 * w, 26, 255);
          g = clamp(g + Math.round(crest * 1.6 * w), 1, GL - 1);
          if (crest > 0.62 && lum > 150) glow += (crest - 0.62) * 0.45 * w;
        }
      } else if (rg === REGION.EYE) {
        x += faceBX; y += faceB;
        if (settled) {
          evalEye(i, lum); lum = evLum; glow += evGlow;
          g = lum < 14 ? 0 : evLid
            ? clamp(Math.floor(((lum - 48) / 172) * 8) + 6, 6, 14)
            : clamp(Math.round(Math.pow(lum / 255, 0.92) * (GL - 1)), 1, GL - 1);
        }
      } else if (rg === REGION.FACE) { x += faceBX; y += faceB; }
      else if (rg === REGION.HAND) { x += faceBX * 0.5; y += handB; }
      else { y += bodyB; }

      /* --- shimmer + flicker --- */
      if (settled && g > 0 && rg !== REGION.EYE) {
        const f = Math.sin(t * (1.8 + sA[i] * 2.9) + sB[i] * 62.8);
        lum = clamp(lum + f * (lum > 155 ? 11 : 5), 22, 255);
        if (sC[i] > 0.86 && lum > 135 && f > 0.82) g = clamp(g + (sA[i] > 0.5 ? 1 : -1), 1, GL - 1);
      }

      /* --- cursor + ripples (spring-damper offset) --- */
      let fx = 0, fy = 0, glint = 0;
      if (interact > 0.01 && settled) {
        const resp = rg === REGION.HAIR ? 1.7 : rg === REGION.EYE ? 0.22 : rg === REGION.FACE ? 0.4 : 0.9;
        if (pointer.active) {
          const dx = x - pointer.wx, dy = y - pointer.wy, d2 = dx * dx + dy * dy;
          if (d2 < R2 && d2 > 0.01) {
            const d = Math.sqrt(d2), f = 1 - d / R, sf = f * f * (3 - 2 * f);
            const push = CFG.cursorPush * sf * resp * interact;
            fx += (dx / d) * push - (dy / d) * push * 0.16; fy += (dy / d) * push + (dx / d) * push * 0.16;
            if (rg === REGION.HAIR && pointer.speed > 12) { const dr = sf * 0.5 * hairW[i] * interact; fx += pointer.vx * dr; fy += pointer.vy * dr; }
            glint += sf * 26 * resp;
          }
        }
        for (let k = 0; k < ripples.length; k++) {
          const rp = ripples[k], dx = x - rp.x, dy = y - rp.y, d = Math.sqrt(dx * dx + dy * dy), band = Math.abs(d - rp.r);
          if (band < 20 && d > 1) {
            const wv = Math.cos((band / 20) * 1.5708), env = (1 - rp.age / rp.life) * rp.s * wv * wv;
            const pz = 150 * env * resp * interact; fx += (dx / d) * pz; fy += (dy / d) * pz; glint += env * 34;
          }
        }
      }
      let oxi = ox[i], oyi = oy[i];
      if (fx !== 0 || fy !== 0 || oxi * oxi + oyi * oyi > 1e-5 || vx[i] * vx[i] + vy[i] * vy[i] > 1e-5) {   // skip glyphs at rest
        const vxi = (vx[i] + (fx - oxi * spring) * dt) * damp, vyi = (vy[i] + (fy - oyi * spring) * dt) * damp;
        oxi += vxi * dt; oyi += vyi * dt;
        const maxD = rg === REGION.HAIR ? 24 : (rg === REGION.FACE || rg === REGION.EYE) ? 6 : 15, m2 = oxi * oxi + oyi * oyi;
        if (m2 > maxD * maxD) { const k = maxD / Math.sqrt(m2); oxi *= k; oyi *= k; }
        vx[i] = vxi; vy[i] = vyi; ox[i] = oxi; oy[i] = oyi;
      }
      x += oxi; y += oyi;
      if (glint > 0.5 && g > 0) { lum = clamp(lum + glint, 0, 255); glow += Math.min(0.45, glint / 90); }

      if (g <= 0 || lum < 16) continue;
      const sx = offX + x * sc, sy = offY + y * sc;
      if (sx < -30 || sx > vw + 30 || sy < -30 || sy > vh + 30) continue;
      GFX.add(sx, sy, g, lum);
      if (CFG.glow && (lum > 205 || glow > 0.16)) GFX.addGlow(sx, sy, g, clamp((lum - 195) / 60 * 0.5 + glow, 0.1, 1));
    }

    perf.u += (performance.now() - tU - perf.u) * 0.1;
    /* --- falling intro dust --- */
    if (t < CFG.revealEnd + 0.4) {
      const fade = smooth(0, 0.45, t) * (1 - smooth(CFG.revealEnd - 0.9, CFG.revealEnd + 0.2, t));
      const frontier = BB.y0 + clamp(t / (CFG.revealEnd - 0.25), 0, 1) * BB.h;
      for (let k = 0; k < DUST; k++) {
        const d = dust[k], y = ((d.y + t * d.sp) % (BB.h + 140)) + BB.y0 - 70, ahead = y - frontier;
        if (ahead > 110) continue;
        const l = d.l * fade * (1 - smooth(15, 110, ahead)); if (l < 22) continue;
        const sx = offX + (d.x + Math.sin(t * d.fq + d.ph) * d.amp) * sc, sy = offY + y * sc;
        if (sx < -20 || sx > vw + 20 || sy < -20 || sy > vh + 20) continue;
        push(sx, sy, d.g, l);
      }
    }
    /* --- stray hair glyphs drifting off and back --- */
    if (t > 3.2 && STRAY) {
      const sr = smooth(3.2, 6.2, t);
      for (let k = 0; k < STRAY; k++) {
        const s = stray[k]; if (t < tLock[s.h]) continue;
        const cyc = ((t + s.ph) % s.per) / s.per; if (cyc > 0.68) continue;
        const p = cyc / 0.68, arc = Math.sin(p * Math.PI), a2 = arc * arc;
        const x = bx[s.h] + s.dx * a2 * wd.gust + Math.sin(p * 6.28 * s.cf + s.ph) * 5 * arc;
        const y = by[s.h] + s.dy * a2 + Math.cos(p * 6.28 + s.ph) * 4 * arc;
        const l = (92 + 78 * arc) * sr; if (l < 22) continue;
        push(offX + x * sc, offY + y * sc, s.g, l);
      }
    }

    /* --- paint --- */
    const tP = performance.now();
    GFX.end(CH * sc * 1.16);
    perf.p += (performance.now() - tP - perf.p) * 0.1;
    requestAnimationFrame(frame);
  }

  /* ---------------------------------------------------------------- startup */
  cam.fit();
  addEventListener('resize', () => cam.fit());
  function replay() {
    t0 = performance.now(); fixedT = null;
    for (let i = 0; i < N; i++) { ox[i] = oy[i] = vx[i] = vy[i] = 0; }
    ripples.length = 0; eyes.state = 0; eyes.next = 6.2; eyes.blink = 0;
    hint(true);
  }
  addEventListener('keydown', (e) => { if (e.key === 'r' || e.key === 'R') replay(); });
  const replayBtn = document.getElementById('replay');
  if (replayBtn) replayBtn.addEventListener('click', replay);

  const hintEl = document.getElementById('hint');
  function hint(show) {
    if (!hintEl || !CFG.hint) return;
    hintEl.classList.toggle('show', false);
    if (show) setTimeout(() => hintEl.classList.add('show'), 6500);
    setTimeout(() => hintEl.classList.remove('show'), 15000);
  }
  hint(true);

  // handy for testing: ?t=7  or  window.__LP.setT(7), setBlink(1), clear()
  window.__LP = {
    setT(v) { fixedT = v; }, clear() { fixedT = null; t0 = performance.now(); },
    setBlink(b) { eyes.forced = b; }, stats() { return { renderer: GFX.kind, updateMs: perf.u, paintMs: perf.p, glyphs: N, scale: cam.scale, zoom: cam.zoomT, blink: eyes.blink, gaze: [eyes.gx, eyes.gy] }; },
  };
  const q = new URLSearchParams(location.search);
  if (q.has('t')) fixedT = parseFloat(q.get('t')) || 0;

  requestAnimationFrame(frame);
})();
