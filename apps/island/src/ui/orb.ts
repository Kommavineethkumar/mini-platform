// The orb: a glass sphere with swirling light inside, drawn by one small fragment shader (WebGL 1). It is the original island's
// raymarched orb without the raymarch: the sphere's silhouette wobbles with the voice, the inside is a few samples of the same
// swirl, and the rim, specular and halo are the same maths. No WebGL (or a lost context): a flat radial-gradient orb in 2D.
import { css, mix, type Hues } from "./palette";

/** The canvas shows the orb at 1/EXTENT of its side: the rest is the halo. */
export const EXTENT = 1.8;

export interface OrbState {
  /** Seconds, wall clock. */
  t: number;
  /** Voice energy 0..1 (how much the surface moves and the core burns). */
  energy: number;
  /** 0..1: the light inside moves fast while Mini is busy. */
  swirl: number;
  /** 0..1: the microphone is off, the orb goes grey. */
  mute: number;
  /** 0..1: small orbs burn brighter and richer. */
  vivid: number;
  /** Halo strength (dimmer on a light bar). */
  halo: number;
}

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `
precision highp float;
uniform vec2 res; uniform float t, e, swirl, mute, vivid, halo, edge;
uniform vec3 cA, cB;
float fall(float a, float b, float x){ return 1.0 - smoothstep(a, b, x); }
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float amp(){ return 0.012 + e * 0.075; }
// the silhouette's wobble, by direction
float wob(vec2 d){
  float s = t * 0.55;
  return sin(d.x*3.1+s)*sin(d.y*3.5-s*0.8)*sin(2.9*0.6+s*1.1)
       + e*0.6*sin(d.x*6.8-s*1.6+1.7)*sin(d.y*6.2+s*1.2)*sin(7.4*0.6-s*0.9+0.6);
}
vec3 inner(vec3 q, float s){
  q.xz = rot(s) * q.xz; q.xy = rot(s * 0.6) * q.xy;
  q += 0.38 * vec3(sin(q.y*2.8+s*2.0), sin(q.z*3.1-s*1.7), sin(q.x*2.6+s*1.3));
  float b = 0.5 + 0.5*sin(q.x*3.2+q.y*2.1+q.z*1.5);
  float b2 = 0.5 + 0.5*sin(-q.x*2.0+q.y*3.5-q.z*2.3+1.3);
  vec3 col = mix(cB*0.8, cA, smoothstep(0.3, 0.8, b));
  return mix(col, vec3(1.0, 0.97, 0.93), pow(b*b2, 2.5)*0.7);
}
void main(){
  float rpx = res.x / (2.0 * edge);
  vec2 p = vec2(gl_FragCoord.x - 0.5*res.x, gl_FragCoord.y - 0.5*res.y) / rpx;
  float r = length(p), v = vivid;
  float h = exp(-max(r-1.0, 0.0)*(1.5 + v*1.5)) * (0.12 + e*0.42 + v*0.22) * (1.0 - mute*0.7) * fall(edge*0.55, edge, r) * halo;
  vec3 glow = mix(cB, cA, 0.5 + 0.5*sin(t*0.4)) * h;
  vec2 dir = r > 0.0001 ? p / r : vec2(1.0, 0.0);
  float R = 1.0 + amp() * wob(dir);
  float px = 1.6 / rpx;
  float cover = 1.0 - smoothstep(R - px, R + px, r);
  if (cover <= 0.0) { gl_FragColor = vec4(glow, 0.0); return; }
  float rr = min(r / R, 1.0);
  float z = sqrt(max(0.0, 1.0 - rr*rr));
  vec3 n = normalize(vec3(p / R, z + 0.0001));
  vec3 rd = vec3(0.0, 0.0, -1.0), vw = -rd;
  vec3 at = vec3(p, z);
  float fres = pow(1.0 - max(dot(n, vw), 0.0), 2.4);
  vec3 rd2 = refract(rd, n, 0.77);
  vec3 acc = vec3(0.0), fast = vec3(0.0);
  for (int k = 0; k < 3; k++) {
    vec3 x = at + rd2 * (0.18 + 0.5*float(k));
    acc += inner(x, t*0.22);
    if (swirl > 0.002) fast += inner(x, t*1.12);
  }
  acc = mix(acc, fast, swirl) / 3.0;
  float cd = length(cross(at, rd2));
  float core = exp(-cd*cd*3.6) * (0.22 + e*0.75 + swirl*0.14 + v*0.3);
  vec3 base = acc*(0.58 + e*0.30 + v*0.45) + mix(vec3(1.0, 0.96, 0.90), cA, 0.35)*core;
  vec3 irid = 0.5 + 0.5*cos(6.2831*(fres*1.15 + vec3(0.0, 0.33, 0.67) + t*0.04));
  vec3 l = normalize(vec3(-0.5, 0.72, 0.6));
  float sp = max(dot(reflect(-l, n), vw), 0.0);
  float spec = pow(sp, 52.0)*0.85 + pow(sp, 7.0)*0.10;
  vec3 o = base + irid*fres*0.50*(1.0 - v*0.6) + mix(cB, cA, 0.5)*fres*(0.30 + v*0.35) + spec;
  o *= 0.78 + 0.22*smoothstep(-1.0, 0.6, n.y);
  float lum = dot(o, vec3(0.299, 0.587, 0.114));
  o = max(mix(vec3(lum), o, 1.0 + 0.6*v), 0.0);
  o = mix(o, vec3(lum)*0.5 + vec3(0.02, 0.02, 0.04), mute*0.85);
  o = 1.0 - exp(-o*1.25);
  gl_FragColor = vec4(glow*(1.0 - cover) + o*cover, cover);
}`;

export class Orb {
  canvas!: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private prog: WebGLProgram | null = null;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private side = 0;
  private disposed = false;
  /** True when WebGL is not available and the flat fallback draws instead. */
  fallback = false;

  /** The orb makes its own canvas inside `host` (a canvas that has had a WebGL context cannot give a 2D one). */
  constructor(private host: HTMLElement, private hues: Hues) {
    this.mount(false);
  }

  private mount(flat: boolean) {
    this.canvas?.remove();
    const canvas = document.createElement("canvas");
    canvas.className = "vi-orb-canvas";
    canvas.setAttribute("aria-hidden", "true");
    this.host.append(canvas);
    this.canvas = canvas;
    this.gl = null; this.prog = null; this.ctx2d = null;
    if (flat || !this.initGl()) {
      this.fallback = true;
      if (!flat) { this.mount(true); return; }
      this.ctx2d = canvas.getContext("2d");
    }
    if (this.side) { canvas.width = this.side; canvas.height = this.side; }
  }

  private initGl(): boolean {
    const canvas = this.canvas;
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (!this.disposed) this.mount(true); }, false);
    const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "low-power", depth: false, stencil: false, preserveDrawingBuffer: false }) as WebGLRenderingContext | null;
    if (!gl) return false;
    const compile = (type: number, src: string) => { const sh = gl.createShader(type)!; gl.shaderSource(sh, src); gl.compileShader(sh); return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null; };
    const vs = compile(gl.VERTEX_SHADER, VERT), fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return false;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    for (const n of ["res", "t", "e", "swirl", "mute", "vivid", "halo", "edge", "cA", "cB"]) this.loc[n] = gl.getUniformLocation(prog, n);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.gl = gl; this.prog = prog; this.fallback = false;
    return true;
  }

  setHues(h: Hues) { this.hues = h; }

  dispose() {
    this.disposed = true;
    this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
    this.gl = null;
    this.prog = null;
    this.ctx2d = null;
    this.canvas?.remove();
  }

  /** The drawing buffer's side in device pixels (the element's CSS size does not change: it is scaled by a transform). */
  resize(side: number) {
    side = Math.max(48, Math.round(side));
    if (side === this.side) return;
    this.side = side;
    this.canvas.width = side; this.canvas.height = side;
    this.gl?.viewport(0, 0, side, side);
  }

  draw(s: OrbState) {
    const gl = this.gl;
    if (gl && this.prog) {
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const L = this.loc;
      gl.uniform2f(L.res!, this.canvas.width, this.canvas.height);
      gl.uniform1f(L.t!, s.t); gl.uniform1f(L.e!, s.energy); gl.uniform1f(L.swirl!, s.swirl); gl.uniform1f(L.mute!, s.mute);
      gl.uniform1f(L.vivid!, s.vivid); gl.uniform1f(L.halo!, s.halo); gl.uniform1f(L.edge!, EXTENT);
      gl.uniform3f(L.cA!, ...this.hues.a); gl.uniform3f(L.cB!, ...this.hues.b);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return;
    }
    this.drawFlat(s);
  }

  /** No WebGL: a radial-gradient orb with a halo. */
  private drawFlat(s: OrbState) {
    const c = this.ctx2d ?? (this.ctx2d = this.canvas.getContext("2d"));
    if (!c) return;
    const w = this.canvas.width, h = this.canvas.height, cx = w / 2, cy = h / 2, R = w / (2 * EXTENT);
    c.clearRect(0, 0, w, h);
    const m = 1 - s.mute * 0.85;
    const halo = c.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * EXTENT);
    halo.addColorStop(0, css(mix(this.hues.b, this.hues.a, 0.5 + 0.5 * Math.sin(s.t * 0.4)), (0.18 + s.energy * 0.4) * m * s.halo));
    halo.addColorStop(1, css(this.hues.a, 0));
    c.fillStyle = halo; c.fillRect(0, 0, w, h);
    const rad = R * (1 + s.energy * 0.05);
    const g = c.createRadialGradient(cx - rad * 0.3, cy - rad * 0.35, rad * 0.05, cx, cy, rad);
    g.addColorStop(0, "rgba(255,246,235,0.95)");
    g.addColorStop(0.35, css(this.hues.a, 0.95 * m + 0.05));
    g.addColorStop(1, css(this.hues.b, 0.95 * m + 0.05));
    c.fillStyle = g;
    c.beginPath(); c.arc(cx, cy, rad, 0, Math.PI * 2); c.fill();
  }
}
