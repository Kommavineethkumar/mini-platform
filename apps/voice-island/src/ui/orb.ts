// Dieter Rams / Teenage Engineering machined monochrome disc: crisp anti-aliased edge, subtle voice-reactive concentric ring, zero neon glow or rainbow iridescence.
import { css, type Hues } from "./palette";

/** The canvas shows the disc at 1/EXTENT of its side; the outer margin accommodates subtle level rings. */
export const EXTENT = 1.8;

export interface OrbState {
  /** Seconds, wall clock. */
  t: number;
  /** Voice energy 0..1 (modulates the concentric ring and inner indicator). */
  energy: number;
  /** 0..1: Mini is busy. */
  swirl: number;
  /** 0..1: the microphone is off, the disc dims. */
  mute: number;
  /** 0..1: small bar scale vs full stage scale. */
  vivid: number;
  /** Ring visibility factor. */
  halo: number;
}

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `
precision highp float;
uniform vec2 res; uniform float t, e, swirl, mute, vivid, halo, edge;
uniform vec3 cA, cB;
void main(){
  float rpx = res.x / (2.0 * edge);
  vec2 p = vec2(gl_FragCoord.x - 0.5*res.x, gl_FragCoord.y - 0.5*res.y) / rpx;
  float r = length(p);
  float px = 1.5 / rpx;
  float R = 1.0 + e * 0.035 * (1.0 - mute);

  // Subtle flat concentric voice-level ring outside the disc (zero soft neon blur)
  float ringR = R + 0.10 + e * 0.22;
  float ringW = max(1.25 / rpx, 0.018);
  float ring = (1.0 - smoothstep(ringW - px, ringW + px, abs(r - ringR))) * clamp(e * 1.15, 0.0, 0.38) * (1.0 - mute) * clamp(halo, 0.35, 1.0);

  float cover = 1.0 - smoothstep(R - px, R + px, r);
  if (cover <= 0.0 && ring <= 0.001) { gl_FragColor = vec4(0.0); return; }

  // Machined matte charcoal disc with 1px hairline rim and subtle center breath
  vec3 disc = vec3(0.11, 0.115, 0.13);
  float rim = (1.0 - smoothstep(1.4 / rpx, 2.8 / rpx, abs(R - r))) * 0.28;
  float dotR = 0.20 + e * 0.16 + swirl * 0.05 * (0.5 + 0.5 * sin(t * 5.0));
  float centerDot = 1.0 - smoothstep(dotR - px, dotR + px, r);
  vec3 pip = mix(cA, vec3(0.88, 0.38, 0.20), (1.0 - mute) * (0.35 + 0.65 * clamp(e + swirl * 0.5, 0.0, 1.0)));
  pip = mix(pip, cB, mute * 0.85);

  vec3 col = disc + cA * rim;
  col = mix(col, pip, centerDot * (0.85 - mute * 0.45));

  float a = clamp(cover + ring * (1.0 - cover), 0.0, 1.0);
  vec3 premul = col * cover + cA * ring * (1.0 - cover);
  gl_FragColor = vec4(premul, a);
}`;

export class Orb {
  canvas!: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private prog: WebGLProgram | null = null;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private side = 0;
  /** True when WebGL is not available and the flat 2D disc draws instead. */
  fallback = false;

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
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.mount(true); }, false);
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

  /** Flat 2D hardware disc fallback (zero gradients). */
  private drawFlat(s: OrbState) {
    const c = this.ctx2d ?? (this.ctx2d = this.canvas.getContext("2d"));
    if (!c) return;
    const w = this.canvas.width, h = this.canvas.height, cx = w / 2, cy = h / 2, R = w / (2 * EXTENT);
    c.clearRect(0, 0, w, h);
    const active = 1 - s.mute;
    const rad = R * (1 + s.energy * 0.035 * active);

    if (s.energy > 0.02 && active > 0.05) {
      c.strokeStyle = css(this.hues.a, Math.min(0.35, s.energy * 0.4) * active);
      c.lineWidth = Math.max(1, R * 0.04);
      c.beginPath(); c.arc(cx, cy, rad + R * (0.1 + s.energy * 0.2), 0, Math.PI * 2); c.stroke();
    }

    c.fillStyle = "rgb(28,30,34)";
    c.beginPath(); c.arc(cx, cy, rad, 0, Math.PI * 2); c.fill();

    c.strokeStyle = css(this.hues.a, 0.26);
    c.lineWidth = Math.max(1, R * 0.035);
    c.beginPath(); c.arc(cx, cy, rad - c.lineWidth * 0.5, 0, Math.PI * 2); c.stroke();

    const dotR = rad * (0.2 + s.energy * 0.16 * active);
    c.fillStyle = s.mute > 0.5 ? css(this.hues.b, 0.7) : "rgb(224,97,51)";
    c.beginPath(); c.arc(cx, cy, dotR, 0, Math.PI * 2); c.fill();
  }
}
