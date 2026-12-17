// Molt (labs.molt): the veil's drawing. One WebGL canvas over the whole window per molt; each pane under it is drawn in
// its own box (scissor), the rest stays clear. The fragment shader draws a ring with an uneven, moving edge from the
// pane's entry point: the theme's desk colour fills the inside of the ring while it closes and the outside while it
// opens, the edge splits into three offset bands (red, green, blue) tinted with the accent, and small sparks twinkle
// near it. Colours come from the theme's own variables, read through a 2D canvas so any CSS colour syntax works.
//
// `createVeil` returns null where WebGL is missing; Molt.tsx then draws a plain clipped veil in CSS instead.

const VERT = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `precision mediump float;
uniform vec2 uBoxXY;   // pane's top-left in CSS px
uniform float uCanvasH; // canvas height in device px
uniform float uDpr;
uniform vec2 uOrigin;  // ring centre, pane px
uniform float uR, uK, uT, uFade, uOpen, uRing;
uniform vec3 uBg, uAccent;
float hash(vec2 q) { return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 q) {
  vec2 i = floor(q), f = fract(q); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec2 local = vec2(gl_FragCoord.x / uDpr, (uCanvasH - gl_FragCoord.y) / uDpr) - uBoxXY;
  vec2 v = local - uOrigin;
  float d = length(v);
  float ang = atan(v.y, v.x);
  float wob = (noise(vec2(ang * 3.0 + 7.0, uT * 0.9)) - 0.5) * 34.0 + (noise(local * 0.018 + uT * 0.35) - 0.5) * 20.0;
  float e = d - (uR + wob * clamp(uR / 60.0, 0.0, 1.0));
  float inside = 1.0 - smoothstep(-5.0, 5.0, e);
  float veil = mix(inside, 1.0 - inside, uOpen);
  float grain = noise(local * 0.012 + vec2(uT * 0.08, 0.0));
  vec3 bg = uBg * (0.9 + 0.12 * grain);
  // The edge, split three ways.
  float rr = exp(-pow((e + 5.0) / 4.0, 2.0)), gg = exp(-pow(e / 4.0, 2.0)), bb = exp(-pow((e - 5.0) / 4.0, 2.0));
  float ringA = max(rr, max(gg, bb)) * uRing;
  vec3 ring = vec3(rr, gg, bb) * 0.55 + uAccent * gg * 0.8;
  // A soft accent glow just inside the veil side of the edge.
  float glow = exp(-abs(e) / 26.0) * 0.35 * uRing;
  // Sparks near the edge.
  vec2 cell = floor(local / 15.0);
  float h = hash(cell);
  float tw = 0.5 + 0.5 * sin(uT * 7.0 + h * 40.0);
  float spark = step(0.9, h) * pow(max(0.0, 1.0 - length(fract(local / 15.0) - 0.5) * 2.8), 3.0) * tw * exp(-abs(e) / 24.0) * uRing;
  vec3 c = bg * veil + ring * ringA + uAccent * glow + vec3(1.0) * spark;
  float a = clamp(veil + ringA * 0.9 + glow * 0.6 + spark, 0.0, 1.0) * uFade;
  gl_FragColor = vec4(c * uFade, a);
}`;

/** A theme colour as 0..1 rgb, read from a CSS custom property through the 2D canvas (any CSS colour syntax). */
export function themeRgb(names: readonly string[], fallback: [number, number, number]): [number, number, number] {
  if (typeof document === "undefined") return fallback;
  try {
    const probe = document.createElement("span");
    probe.style.display = "none";
    document.body.appendChild(probe);
    let css = "";
    for (const n of names) {
      probe.style.color = `var(${n})`;
      const got = getComputedStyle(probe).color;
      if (got) { css = got; break; }
    }
    probe.remove();
    if (!css) return fallback;
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return fallback;
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return [r / 255, g / 255, b / 255];
  } catch { return fallback; }
}

export interface PaneDraw {
  /** The pane's layout item id ("" for the whole window). */
  itemId: string;
  /** Pane box, CSS px. */
  x: number; y: number; w: number; h: number;
  /** Ring centre, pane px. */
  ox: number; oy: number;
  r: number; k: number; fade: number; open: boolean;
  /** How strongly the edge, glow and sparks show (0 in reduced motion). */
  ring: number;
}

export interface Veil { draw(panes: readonly PaneDraw[], t: number): void; size(w: number, h: number, dpr: number): void; dispose(): void }

export function createVeil(canvas: HTMLCanvasElement): Veil | null {
  let gl: WebGLRenderingContext | null = null;
  try { gl = canvas.getContext("webgl", { premultipliedAlpha: true, antialias: false, alpha: true }); } catch { gl = null; }
  if (!gl) return null;
  const g = gl;
  const sh = (type: number, src: string) => {
    const s = g.createShader(type);
    if (!s) return null;
    g.shaderSource(s, src);
    g.compileShader(s);
    return g.getShaderParameter(s, g.COMPILE_STATUS) ? s : null;
  };
  const vs = sh(g.VERTEX_SHADER, VERT), fs = sh(g.FRAGMENT_SHADER, FRAG);
  const prog = g.createProgram();
  if (!vs || !fs || !prog) return null;
  g.attachShader(prog, vs);
  g.attachShader(prog, fs);
  g.linkProgram(prog);
  if (!g.getProgramParameter(prog, g.LINK_STATUS)) return null;
  g.useProgram(prog);
  const buf = g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER, buf);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), g.STATIC_DRAW);
  const loc = g.getAttribLocation(prog, "p");
  g.enableVertexAttribArray(loc);
  g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
  const u = (n: string) => g.getUniformLocation(prog, n);
  const U = { boxXY: u("uBoxXY"), canvasH: u("uCanvasH"), dpr: u("uDpr"), origin: u("uOrigin"), r: u("uR"), k: u("uK"), t: u("uT"), fade: u("uFade"), open: u("uOpen"), ring: u("uRing"), bg: u("uBg"), accent: u("uAccent") };
  const bg = themeRgb(["--desk", "--bg"], [0.07, 0.07, 0.09]);
  const accent = themeRgb(["--accent"], [0.45, 0.55, 1]);
  g.uniform3f(U.bg, bg[0], bg[1], bg[2]);
  g.uniform3f(U.accent, accent[0], accent[1], accent[2]);
  let dpr = 1;
  g.enable(g.SCISSOR_TEST);
  return {
    size(w, h, ratio) {
      dpr = ratio;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      g.viewport(0, 0, canvas.width, canvas.height);
    },
    draw(panes, t) {
      g.scissor(0, 0, canvas.width, canvas.height);
      g.clearColor(0, 0, 0, 0);
      g.clear(g.COLOR_BUFFER_BIT);
      g.uniform1f(U.canvasH, canvas.height);
      g.uniform1f(U.dpr, dpr);
      g.uniform1f(U.t, t / 1000);
      for (const p of panes) {
        const sx = Math.floor(p.x * dpr), sy = Math.floor(canvas.height - (p.y + p.h) * dpr);
        g.scissor(sx, sy, Math.ceil(p.w * dpr) + 1, Math.ceil(p.h * dpr) + 1);
        g.uniform2f(U.boxXY, p.x, p.y);
        g.uniform2f(U.origin, p.ox, p.oy);
        g.uniform1f(U.r, p.r);
        g.uniform1f(U.k, p.k);
        g.uniform1f(U.fade, p.fade);
        g.uniform1f(U.open, p.open ? 1 : 0);
        g.uniform1f(U.ring, p.ring);
        g.drawArrays(g.TRIANGLES, 0, 6);
      }
    },
    dispose() {
      g.deleteBuffer(buf);
      g.deleteProgram(prog);
      g.deleteShader(vs);
      g.deleteShader(fs);
      g.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
