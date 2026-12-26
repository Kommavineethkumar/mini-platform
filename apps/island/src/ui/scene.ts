// The island's picture and the one loop that draws it. Everything here is cheap and everything stops: the loop runs only while the
// iframe is visible and a session is open, at the display's rate during a fold, ~30 fps while someone is talking or Mini is busy,
// ~12 fps for calm faces (waiting, muted, error), and not at all otherwise. The DOM is touched only for transforms and opacity.
import type { Face } from "../core/types";
import { drawAurora, drawNight, drawWave, type Mood } from "./draw";
import { BAR_H, Fold, layersAt, orbAt, place, waveSpan, type Layers, type Place } from "./fold";
import { EXTENT, Orb } from "./orb";
import { HUES, wallTime } from "./palette";

export interface Inputs {
  face: Face;
  /** Mini is talking. */
  speaking: boolean;
  level: number;
  levels: ArrayLike<number>;
}

export interface Els {
  root: HTMLElement;
  night: HTMLCanvasElement;
  aurora: HTMLCanvasElement;
  wave: HTMLCanvasElement;
  /** The caption's last piece of text: the wave begins after it. */
  words: HTMLElement;
  orbBox: HTMLElement;
  barUi: HTMLElement;
  stageUi: HTMLElement;
}

const NORM = 1000 / 30;
const CALM = 1000 / 12;

export class Scene {
  readonly fold = new Fold(1);
  orb: Orb;
  private raf = 0;
  private timer: ReturnType<typeof setTimeout> | 0 = 0;
  private last = 0;
  private lvl = 0;
  private mute = 0;
  private busy = 0;
  private energy = 0;
  private vw = 0;
  private vh = 0;
  private safeLeft = 14;
  private pl: Place;
  private visible = true;
  private dark = false;
  private still = false;
  private orbSide = 0;
  private lastK = -1;
  private stageSide = 0;
  private waveWidth = 0;
  private chipRight = 296;
  private lastNight = "";
  private lastAurora = "";
  private lastBarUi = "";
  private lastStageUi = "";
  private lastOrbA = "";
  private lastOrbTransform = "";
  private lastFold = "";
  private lastLayers: Layers = layersAt(1, false);
  /** Set by the owner: where the inputs come from. */
  inputs: () => Inputs = () => ({ face: "off", speaking: false, level: 0, levels: [] });
  /** Called on every frame in which the fold changed, so the owner can set the settled/moving flags. */
  onSettle: (() => void) | null = null;

  constructor(private els: Els, private dpr = () => Math.min(2, window.devicePixelRatio || 1)) {
    this.orb = new Orb(els.orbBox, HUES);
    this.pl = place(window.innerWidth || 800, window.innerHeight || 600, this.safeLeft);
    this.resize();
  }

  setDark(on: boolean) { this.dark = on; this.wake(); }
  setStill(on: boolean) { this.still = on; this.wake(); }
  setVisible(on: boolean) { this.visible = on; if (on) this.wake(); else this.halt(); }
  /** How far from the right edge the shell's "Mic in use" chip begins. */
  setChip(px: number) { if (px !== this.chipRight) { this.chipRight = px; this.layWave(); } }
  setSafeLeft(px: number) { if (px !== this.safeLeft) { this.safeLeft = px; this.resize(); } }

  /** The iframe's size changed (the bar became the stage, the window was resized). */
  resize() {
    this.vw = this.els.root.clientWidth || window.innerWidth || 800;
    this.vh = this.els.root.clientHeight || window.innerHeight || 600;
    this.pl = place(this.vw, this.vh, this.safeLeft);
    const S = this.pl.stage.d * EXTENT;
    this.els.orbBox.style.setProperty("--S", `${S}px`);
    this.stageSide = S;
    this.els.root.style.setProperty("--st", `${Math.round(this.pl.stage.y + this.pl.stage.d / 2 + 34)}px`);
    this.els.root.style.setProperty("--cap-l", `${Math.round(this.pl.bar.x + this.pl.bar.d / 2 + 16)}px`);
    this.layWave();
  }

  /** The words, the bar or the shell's chip changed size: the wave takes the room between them. */
  layWave() {
    const left = this.els.root.getBoundingClientRect().left;
    const span = waveSpan(this.els.words.getBoundingClientRect().right - left, this.vw - this.chipRight);
    this.waveWidth = span.width;
    this.els.wave.style.left = `${span.left}px`;
    this.els.wave.style.width = `${span.width}px`;
    this.wake();
  }

  /** The shell began moving the box. */
  startFold(target: 0 | 1, durationMs: number, reduced: boolean) {
    this.fold.start(target, durationMs, reduced, performance.now());
    this.wake();
  }
  settleFold(target: 0 | 1) { this.fold.settle(target); this.wake(); }

  private wanted(): boolean {
    if (!this.visible || document.hidden) return false;
    const f = this.inputs().face;
    return f !== "off" || this.fold.moving || this.fold.e < 1 || this.lvl > 0.01;
  }

  /** Make sure a frame is coming (state changed, a fold started, the window came back). */
  wake() {
    if (this.raf || this.timer) return;
    if (!this.wanted()) { this.paintOnce(); return; }
    this.raf = requestAnimationFrame((t) => this.loop(t));
  }

  halt() {
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.timer) clearTimeout(this.timer);
    this.raf = 0; this.timer = 0;
  }

  dispose() { this.halt(); this.orb.dispose(); }

  /** One frame outside the loop: the picture for a state that is not moving (the first paint, a change of face). */
  private paintOnce() {
    if (!this.visible) return;
    this.draw(performance.now(), true);
  }

  private loop(now: number) {
    this.raf = 0;
    this.draw(now, false);
    this.last = now;
    if (!this.wanted()) { this.draw(now, true); return; }
    this.next();
  }

  /** The next frame: straight away during a fold, otherwise after the face's own pause (so a calm island wakes 12 times a second, not 60). */
  private next() {
    const flying = this.fold.moving;
    const f = this.inputs().face;
    const calm = f === "ready" || f === "muted" || f === "error" || f === "starting";
    const gap = flying ? 0 : calm ? CALM : NORM;
    const wait = gap - (performance.now() - this.last);
    if (wait <= 4) { this.raf = requestAnimationFrame((t) => this.loop(t)); return; }
    // Timer-driven frames (no rAF): a canvas drawn between vsyncs is composited with the next one, and the page wakes ~30 times a second, not 60.
    this.timer = setTimeout(() => { this.timer = 0; if (this.wanted()) this.loop(performance.now()); else this.paintOnce(); }, wait);
  }

  private draw(now: number, settle: boolean) {
    const els = this.els;
    const inp = this.inputs();
    const e = this.fold.tick(now);
    const l = layersAt(e, this.fold.reduced);
    this.lastLayers = l;
    const t = wallTime();
    // smoothed signals
    const wantLvl = inp.face === "listening" ? inp.level : 0;
    this.lvl += (wantLvl - this.lvl) * (wantLvl > this.lvl ? 0.45 : 0.18);
    this.mute += ((inp.face === "muted" ? 1 : 0) - this.mute) * 0.16;
    this.busy += (((inp.face === "thinking" || (inp.face === "answering" && inp.speaking)) ? 1 : 0) - this.busy) * 0.12;
    const talk = inp.face === "answering" && inp.speaking ? 0.3 + 0.2 * Math.abs(Math.sin(t * 5.3) * Math.cos(t * 2.1)) : 0;
    const idle = inp.face === "thinking" ? 0.16 : 0.05;
    const target = Math.max(this.lvl, talk, idle);
    this.energy += (target - this.energy) * 0.3;
    if (settle) { this.lvl = wantLvl; this.mute = inp.face === "muted" ? 1 : 0; this.busy = inp.face === "thinking" ? 1 : 0; this.energy = target; }

    // layers
    const o = orbAt(this.pl, l);
    const k = o.d / this.pl.stage.d;
    const nightOp = String(l.night);
    if (nightOp !== this.lastNight) { this.lastNight = nightOp; els.night.style.opacity = nightOp; }
    const auroraOp = String(l.aurora);
    if (auroraOp !== this.lastAurora) { this.lastAurora = auroraOp; els.aurora.style.opacity = auroraOp; }
    const barUiOp = String(l.barUi);
    if (barUiOp !== this.lastBarUi) { this.lastBarUi = barUiOp; els.barUi.style.opacity = barUiOp; els.root.style.setProperty("--bar-a", barUiOp); }
    const stageUiOp = String(l.stageUi);
    if (stageUiOp !== this.lastStageUi) { this.lastStageUi = stageUiOp; els.stageUi.style.opacity = stageUiOp; }
    const orbOp = String(l.orbA);
    if (orbOp !== this.lastOrbA) { this.lastOrbA = orbOp; els.orbBox.style.opacity = orbOp; }
    if (Math.abs(k - this.lastK) > 0.002) { this.lastK = k; els.orbBox.style.setProperty("--k", k.toFixed(3)); }
    const orbTransform = `translate3d(${(o.x - this.stageSide / 2).toFixed(2)}px, ${(o.y - this.stageSide / 2).toFixed(2)}px, 0) scale(${k.toFixed(4)})`;
    if (orbTransform !== this.lastOrbTransform) { this.lastOrbTransform = orbTransform; els.orbBox.style.transform = orbTransform; }
    // Hit area: the orb's disc, not its halo (set once per layout in CSS); keep the stage content out of the way while it is not shown.
    const foldState = this.fold.moving ? "moving" : l.e >= 1 ? "bar" : l.e <= 0 ? "stage" : "mid";
    if (foldState !== this.lastFold) { this.lastFold = foldState; els.root.dataset.fold = foldState; }

    const mood: Mood = { t, dark: this.dark, level: this.lvl, mute: this.mute, busy: this.busy, still: this.still };
    const dpr = this.dpr();
    if (l.night > 0.01) drawNight(els.night, this.vw, this.vh, HUES, mood, { x: o.x, y: o.y, d: o.d }, this.energy);
    if (l.aurora > 0.01) drawAurora(els.aurora, this.vw, BAR_H, HUES, mood, this.pl.bar.x);
    if (l.barUi > 0.05) {
      const m = inp.face === "listening" ? "level" : inp.face === "answering" && inp.speaking ? "speaking" : inp.face === "thinking" ? "thinking" : "idle";
      drawWave(els.wave, this.waveWidth, BAR_H, dpr, HUES, mood, inp.levels, m);
    }
    // The orb: smaller orbs burn brighter. Buffer size follows the biggest the orb gets in the current mode.
    const small = !this.fold.moving && l.e >= 0.999;
    const want = Math.round(Math.min(700, Math.max(64, (small ? this.pl.bar.d * EXTENT : this.stageSide) * dpr)));
    if (want !== this.orbSide) { this.orbSide = want; this.orb.resize(want); }
    this.orb.draw({ t, energy: this.energy, swirl: 0.15 + this.busy * 0.85, mute: this.mute, vivid: 1 - Math.min(1, o.d / 90), halo: this.dark || l.e < 0.5 ? 1 : 0.7 });
    if (!this.fold.moving) this.onSettle?.();
  }
}
