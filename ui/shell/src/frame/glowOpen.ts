// The light a pane arrives with (docs/design/design-system/motion.md, "The light"): when the Agent starts a job and opens
// the Canvas beside its chat by itself, a line of light wakes at the new pane's outer edge, bends into an arc, sweeps
// across to the divider and goes out there. It says where the pane came from and that the Agent opened it, not the person.
// Only an open that asked for it (`openView` with `arrive: "glow"`, state/glowOpen.ts) plays it.
//
// It is one canvas over the stage, above the app frames (glowOpen.css), and nothing waits on it: the pane is in its place,
// settles (paneSettle.ts) and takes input from the first frame, with the light passing over it. Full motion only, never in
// a hidden window, one at a time. However it ends (played, the window hidden, the pane closed or left alone, motion turned
// down, no frames coming), the canvas, the frame request, the timer and the listener are gone.
//
// Not over a native page (the desktop draws those above the shell), and not where the pane has no other one beside it: on a
// stage too narrow for columns there is one pane at a time and no divider for the light to come to rest on.
import { motionLevel } from "@mini/kit";
import { holdsNativePage } from "./paneSettle";
import "./glowOpen.css";

/** The whole motion (ms). */
export const GLOW_MS = 1700;
/** The most the arc bends ahead of the line (px). */
export const GLOW_REACH = 250;
/** How far past the line its softest glow is seen (px). */
const HALO = 75;
/** The light is soft: drawn finer than this it looks the same and costs more. */
const MAX_DPR = 1.5;
/** The most the clock moves in one frame (ms): the app that opens holds the window up while it loads, and the light goes on from where it was. */
const MAX_STEP = 50;

/** Where the light travels, in the stage's own pixels: from the pane's outer edge to the divider, over the pane's height. `room`: how far the arc may bend past the divider. */
export interface GlowPlace { from: number; to: number; top: number; h: number; room: number }
/** The light at one moment: the line's place, how far its middle is bent (signed, the way it travels), how much of the height it has, how thick its glow is and how bright (0 to 1). */
export interface GlowMoment { x: number; arc: number; len: number; swell: number; light: number }

const clamp = (v: number) => (v > 0 ? Math.min(1, v) : 0); // NaN is 0 too
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** Where the light is at `t` (0 to 1). Pure: the first fifth wakes the line, then it travels, and it fades once it is there. */
export function glowAt(t: number, p: GlowPlace): GlowMoment {
  const k = clamp(t);
  const span = Math.abs(p.to - p.from), dir = Math.sign(p.to - p.from);
  const start = p.from + dir * Math.min(2, span); // inside the edge, or the first moments are cut in half
  const x = start + (p.to - start) * easeInOut(clamp((k - 0.16) / 0.5));
  const bend = Math.sin(Math.PI * clamp((k - 0.1) / 0.62)) * Math.min(GLOW_REACH, span * 0.3);
  return {
    x,
    arc: dir * Math.min(bend, Math.abs(p.to - x) + Math.max(0, p.room)),
    len: p.h * easeOut(clamp(k / 0.2)),
    swell: 0.45 + 0.55 * Math.sin(Math.PI * clamp(k / 0.8)),
    light: 1 - easeOut(clamp((k - 0.66) / 0.34)),
  };
}

const VIOLET = "#8b5cf6", BLUE = "#2563ff", WHITE = "#ffffff"; // style-ok: the light's own colours, in every theme; the kit has no hue tokens
/** Down the line, after the agent's own colour at the top: a warmer orange, pink, violet, blue, and a paler blue at the foot. */
const REST: readonly [number, string][] = [[0.22, "#ff7a45"], [0.42, "#ff9cc4"], [0.62, VIOLET], [0.82, BLUE], [1, "#5aaaff"]]; // style-ok: as above
const AGENT = "#ff7a45"; // style-ok: --agent (dark), for a theme whose token the canvas cannot read
const alpha = (hex: string, a: number) => `${hex}${Math.round(clamp(a) * 255).toString(16).padStart(2, "0")}`;
/** How many strokes build the glow, from the widest and faintest to the line itself. */
const STROKES = 16;
/** The grid of dots that light up behind the line, as on a Canvas board (px). */
const DOT_STEP = 22;

/** Draw the light at `t`. `cx` is in the stage's pixels. */
export function drawGlow(cx: CanvasRenderingContext2D, t: number, p: GlowPlace, dark: boolean, agent: string): void {
  const g = glowAt(t, p);
  const dir = Math.sign(p.to - p.from), span = Math.abs(p.to - p.from);
  const mid = p.top + p.h / 2, y0 = mid - g.len / 2, y1 = y0 + g.len;
  const line = (bend: number) => {
    const near = g.x + g.arc * bend * 0.19, far = g.x + g.arc * bend;
    cx.beginPath();
    cx.moveTo(g.x, y0 - 10);
    cx.bezierCurveTo(near, y0 + g.len * 0.22, far, y0 + g.len * 0.3, far, mid);
    cx.bezierCurveTo(far, y0 + g.len * 0.7, near, y0 + g.len * 0.78, g.x, y1 + 10);
  };

  // Behind the line, inside the pane: a wash that thins toward the outer edge, and a ring of dots running out from it.
  cx.save();
  line(1);
  cx.lineTo(p.from, y1 + 10);
  cx.lineTo(p.from, y0 - 10);
  cx.closePath();
  cx.clip();
  const wash = cx.createLinearGradient(g.x + g.arc, 0, g.x - dir * Math.max(1, span * 0.63), 0);
  wash.addColorStop(0, alpha(VIOLET, (dark ? 0.5 : 0.3) * g.light));
  wash.addColorStop(0.35, alpha(BLUE, (dark ? 0.26 : 0.14) * g.light));
  wash.addColorStop(1, alpha(BLUE, 0));
  cx.fillStyle = wash;
  cx.fillRect(Math.min(p.from, p.to - GLOW_REACH), p.top, span + 2 * GLOW_REACH, p.h);
  const front = (clamp(t) - 0.12) * 2.5 * span;
  for (let dx = DOT_STEP / 2; dx < span; dx += DOT_STEP) {
    for (let y = p.top + DOT_STEP / 2; y < p.top + p.h; y += DOT_STEP) {
      const a = Math.exp(-(((Math.hypot(dx, (y - mid) * 0.7) - front) / 95) ** 2)) * g.light;
      if (a < 0.03) continue;
      cx.fillStyle = alpha(dx / span > 0.5 ? VIOLET : BLUE, a * (dark ? 0.95 : 0.7));
      cx.beginPath();
      cx.arc(p.from + dir * dx, y, 1 + a * 2.6, 0, 2 * Math.PI);
      cx.fill();
    }
  }
  cx.restore();

  // The line: many strokes of one gradient, wide and faint to narrow and bright, and a white core.
  const hue = cx.createLinearGradient(0, y0, 0, Math.max(y0 + 1, y1));
  hue.addColorStop(0, agent);
  for (const [at, c] of REST) hue.addColorStop(at, c);
  cx.lineCap = "round";
  cx.strokeStyle = hue;
  for (let i = 0; i < STROKES; i++) {
    const u = i / (STROKES - 1);
    cx.globalAlpha = ((0.016 + 0.16 * u * u) + (i === STROKES - 1 ? 0.4 : 0)) * g.light;
    cx.lineWidth = (2 * HALO - (2 * HALO - 9) * u ** 0.6) * g.swell;
    line(0.8 + 0.2 * u);
    cx.stroke();
  }
  cx.strokeStyle = WHITE;
  cx.globalAlpha = 0.95 * g.light;
  cx.lineWidth = 3;
  line(1);
  cx.stroke();
  cx.globalAlpha = 1;
}

/**
 * Where the light goes for `pane` as the stage stands now, or null when no other pane or empty slot is beside it. It comes
 * from the pane's free side; between two others, from the end of the reading direction. Read from the layout, not from
 * what is drawn: the pane is still settling.
 */
export function glowPlace(pane: HTMLElement): GlowPlace | null {
  const stage = pane.parentElement;
  const left = pane.offsetLeft, right = left + pane.offsetWidth;
  if (!stage || right - left < 2 || pane.offsetHeight < 2) return null;
  let before: HTMLElement | null = null, after: HTMLElement | null = null;
  for (const el of stage.querySelectorAll<HTMLElement>(":scope > :is(.pane, .slot-empty):not([data-dock], [data-slide-over])")) {
    if (el === pane || el.offsetWidth < 2) continue;
    if (el.offsetLeft + el.offsetWidth <= left + 1) { if (!before || el.offsetLeft > before.offsetLeft) before = el; }
    else if (el.offsetLeft >= right - 1 && (!after || el.offsetLeft < after.offsetLeft)) after = el;
  }
  const toLeft = before && after ? getComputedStyle(stage).direction !== "rtl" : !!before;
  const beside = toLeft ? before : after;
  if (!beside) return null;
  // A native page beside it is drawn over the shell and would cut the arc off: it flattens against the divider instead.
  return { from: toLeft ? right : left, to: toLeft ? left : right, top: pane.offsetTop, h: pane.offsetHeight, room: holdsNativePage(beside) ? 0 : GLOW_REACH };
}

/** The theme's agent colour as the canvas spells it, or the default where it cannot read the token. */
function agentColour(cx: CanvasRenderingContext2D): string {
  cx.fillStyle = AGENT;
  const token = getComputedStyle(document.documentElement).getPropertyValue("--agent").trim();
  if (token) cx.fillStyle = token; // ignored when it is no colour
  return typeof cx.fillStyle === "string" ? cx.fillStyle : AGENT;
}

let ending: (() => void) | null = null;

/** Play the light over a pane that was just added to the stage. Returns what ends it early, or undefined when it does not play. */
export function playGlow(pane: HTMLElement): (() => void) | undefined {
  const stage = pane.parentElement;
  if (!stage || document.visibilityState === "hidden" || motionLevel() !== "full") return undefined;
  // The Agent side column glides in from the window's edge instead (sideGlide.ts).
  if (pane.hasAttribute("data-side-col") || holdsNativePage(pane) || !glowPlace(pane)) return undefined;
  const canvas = document.createElement("canvas");
  let cx: CanvasRenderingContext2D | null = null;
  try { cx = canvas.getContext("2d"); } catch { cx = null; }
  if (!cx) return undefined;
  const ctx = cx;
  ending?.();
  canvas.className = "glow-open";
  canvas.setAttribute("aria-hidden", "true");
  stage.appendChild(canvas);

  const agent = agentColour(ctx);
  const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
  let raf = 0, last = 0, played = 0, size = "";
  const finish = () => {
    if (ending !== finish) return;
    ending = null;
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onHide);
    canvas.remove();
  };
  const onHide = () => { if (document.visibilityState === "hidden") finish(); };
  // Frames can stop without a word (a covered window): it never stays longer than this.
  const timer = window.setTimeout(finish, GLOW_MS + 1500);
  const step = (now: number) => {
    if (last) played += Math.min(MAX_STEP, Math.max(0, now - last));
    last = now;
    // Measured on every frame: the window, a divider or the arrangement can change while it plays.
    const p = played < GLOW_MS && canvas.isConnected && pane.isConnected && motionLevel() === "full" ? glowPlace(pane) : null;
    if (!p) { finish(); return; }
    // Only the part the light can reach: the pane, and as much of its neighbour as the arc and its glow take.
    const over = GLOW_REACH + HALO;
    const x0 = Math.max(0, Math.min(p.from, p.to - over)), x1 = Math.min(stage.clientWidth || p.to + over, Math.max(p.from, p.to + over));
    const w = Math.max(1, x1 - x0);
    const next = `${x0} ${p.top} ${w} ${p.h}`;
    if (next !== size) {
      size = next;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(p.h * dpr);
      Object.assign(canvas.style, { left: `${x0}px`, top: `${p.top}px`, width: `${w}px`, height: `${p.h}px` });
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, -x0 * dpr, -p.top * dpr);
    drawGlow(ctx, played / GLOW_MS, p, document.documentElement.classList.contains("dark"), agent);
    raf = requestAnimationFrame(step);
  };
  ending = finish;
  document.addEventListener("visibilitychange", onHide);
  raf = requestAnimationFrame(step);
  return finish;
}
