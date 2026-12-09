// Theme wipe (Labs, `labs.wipe`, off by default; docs/design/mini-vision/LABS-BUILT.md). A design post showed a redesign
// revealed by a vertical line with a round ‹› handle that sweeps across the window from right to left: what is right of the
// line is already the new look, what is left of it is still the old one. With the lab on, switching between light and dark
// does that: from Settings › Appearance, the Look panel (⌘⇧L) and the palette's "Wipe to dark/light theme" the sweep plays
// once; and the easter egg, holding both Shift keys, starts it after a short hold and keeps the new theme only if you hold
// until the line reaches the left edge. Let go earlier and the line runs back and nothing changes.
//
// How: a view transition. The old window is a still picture; the new one is live and clipped to the right of the line
// (`::view-transition-new(root)`), and the handle is its own element with its own name so it rides on top. Nothing is kept
// while the sweep runs: the theme is set in this window only, and saved (setTheme) when the sweep ends on the new side.
// Under reduced motion, or where the engine has no view transitions, the theme just changes. Native pages drawn by the
// desktop layer over a pane are not in the picture: they change at once. Keys reach the shell only while it has focus (the
// sidebar, the top band, a shell page); an app pane keeps its own keys.
import { reducedMotion } from "@mini/kit";
import { labWipe } from "./labSignals";

/** Both Shift keys held this long start the sweep (a quick press while typing never does). */
export const WIPE_HOLD_MS = 500;
/** The sweep while holding: long enough to let go in time. */
export const WIPE_HOLD_SWEEP_MS = 1100;
/** The sweep after a click (Settings, the Look panel, the palette). */
export const WIPE_AUTO_SWEEP_MS = 750;
/** Letting go early runs the line back this many times faster than it came. */
export const WIPE_BACK_RATE = 2;
export const WIPE_EASING = "cubic-bezier(0.65, 0, 0.35, 1)";
/** The handle's `view-transition-name` and its element's class (styles.css). */
export const WIPE_NAME = "mini-theme-wipe";
/** Width of the handle element; its line is its centre. */
export const WIPE_HANDLE_W = 40;

export type ShellTheme = "light" | "dark";
export const otherTheme = (t: ShellTheme): ShellTheme => (t === "dark" ? "light" : "dark");

/** What `::view-transition-new(root)` and the handle's picture are at progress `p` (0: all old, 1: all new), in a window `w` wide. */
export function wipeFrame(p: number, w: number): { clip: string; handle: string } {
  const q = Math.min(1, Math.max(0, p));
  const x = (1 - q) * w; // the line, from the right edge to the left
  // The handle element sits at the right edge, its centre WIPE_HANDLE_W / 2 in from it.
  return { clip: `inset(0 0 0 ${round(x)}px)`, handle: `translateX(${round(x - (w - WIPE_HANDLE_W / 2))}px)` };
}
const round = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- the easter egg: both Shift keys

/**
 * Follows the two Shift keys. `armed` is true while both are down and nothing else was pressed since the first went
 * down; another key spoils the hold until both are up again.
 */
export class ShiftPair {
  private down = new Set<string>();
  private spoiled = false;
  get armed(): boolean { return !this.spoiled && this.down.has("ShiftLeft") && this.down.has("ShiftRight"); }
  /** Feed a key event; returns whether the pair is armed after it. */
  key(e: Pick<KeyboardEvent, "type" | "code" | "key">): boolean {
    const shift = e.code === "ShiftLeft" || e.code === "ShiftRight";
    if (e.type === "keydown") {
      if (shift) this.down.add(e.code);
      else this.spoiled = true;
    } else if (e.type === "keyup" && shift) {
      this.down.delete(e.code);
      if (!this.down.size) this.spoiled = false;
    }
    return this.armed;
  }
  reset(): void { this.down.clear(); this.spoiled = false; }
}

// ---------------------------------------------------------------- the sweep

export interface WipeAnim {
  finished: Promise<unknown>;
  updatePlaybackRate(rate: number): void;
  cancel(): void;
}
export interface WipeTransition { ready: Promise<unknown>; finished: Promise<unknown> }
/** What the sweep needs from the page, so tests can stand in for it. */
export interface WipeEnv {
  /** null when the engine has no view transitions. */
  startViewTransition: ((update: () => void) => WipeTransition) | null;
  animate(pseudo: string, keyframes: Keyframe[], timing: KeyframeAnimationOptions): WipeAnim;
  reduced(): boolean;
  width(): number;
  /** Put the handle and the `data-theme-wipe` mark on the page; returns their removal. */
  mark(): () => void;
}

export interface WipeOpts {
  /** Switch this window to the new theme (nothing saved). */
  apply(): void;
  /** Back to the old theme, after an early let-go. */
  revert(): void;
  /** Keep the new theme (save it). */
  commit(): void;
  duration: number;
}
export type WipeEnd = "kept" | "undone";
export interface Wipe {
  /** Let go early: the line runs back and the old theme stays. No effect once the sweep has ended. */
  release(): void;
  readonly done: Promise<WipeEnd>;
}

let running: Wipe | null = null;
/** A sweep is on screen. */
export const wipeRunning = (): boolean => running !== null;

export function startWipe(o: WipeOpts, env: WipeEnv = pageEnv()): Wipe | null {
  if (running) return null;
  if (env.reduced() || !env.startViewTransition) {
    o.apply();
    o.commit();
    return { release() {}, done: Promise.resolve("kept") };
  }
  let settle!: (e: WipeEnd) => void;
  const done = new Promise<WipeEnd>((r) => { settle = r; });
  let back = false;
  let ended = false;
  let anims: WipeAnim[] = [];
  const end = (how: WipeEnd) => {
    if (ended) return;
    ended = true;
    if (how === "kept") o.commit(); else o.revert();
    settle(how);
  };
  const unmark = env.mark();
  let tr: WipeTransition;
  try { tr = env.startViewTransition(() => o.apply()); }
  catch { unmark(); o.apply(); o.commit(); return { release() {}, done: Promise.resolve("kept") }; }
  const wipe: Wipe = {
    release() {
      if (ended || back) return;
      back = true;
      for (const a of anims) a.updatePlaybackRate(-WIPE_BACK_RATE);
      if (!anims.length) end("undone"); // let go before the picture was ready: nothing moved yet
    },
    done,
  };
  running = wipe;
  const clear = () => { unmark(); if (running === wipe) running = null; };
  void tr.finished.then(clear, clear);
  tr.ready.then(() => {
    if (ended) { for (const a of anims) a.cancel(); return; }
    const w = env.width();
    const from = wipeFrame(0, w), to = wipeFrame(1, w);
    const timing: KeyframeAnimationOptions = { duration: o.duration, easing: WIPE_EASING, fill: "both" };
    const clip = env.animate("::view-transition-new(root)", [{ clipPath: from.clip }, { clipPath: to.clip }], timing);
    const handle = env.animate(`::view-transition-new(${WIPE_NAME})`, [{ transform: from.handle }, { transform: to.handle }], timing);
    anims = [clip, handle];
    if (back) for (const a of anims) a.updatePlaybackRate(-WIPE_BACK_RATE);
    clip.finished.then(() => end(back ? "undone" : "kept"), () => end(back ? "undone" : "kept"));
  }, () => {
    // No picture (the page was hidden, another transition took over): the theme is already applied, so keep it.
    end("kept");
  });
  return wipe;
}

/** The real page. */
export function pageEnv(doc: Document = document): WipeEnv {
  const svt = (doc as Document & { startViewTransition?: (cb: () => void) => WipeTransition }).startViewTransition;
  return {
    startViewTransition: typeof svt === "function" ? (cb) => svt.call(doc, cb) : null,
    animate: (pseudo, keyframes, timing) => doc.documentElement.animate(keyframes, { ...timing, pseudoElement: pseudo }),
    reduced: reducedMotion,
    width: () => doc.documentElement.clientWidth || doc.defaultView?.innerWidth || 0,
    mark: () => {
      const root = doc.documentElement;
      const el = doc.createElement("div");
      el.className = "theme-wipe-handle";
      el.setAttribute("aria-hidden", "true");
      el.innerHTML = '<span class="theme-wipe-line"></span><span class="theme-wipe-knob"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M6 4 2 8l4 4M10 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
      doc.body.appendChild(el);
      root.setAttribute("data-theme-wipe", "");
      return () => { el.remove(); root.removeAttribute("data-theme-wipe"); };
    },
  };
}

// ---------------------------------------------------------------- the shell's theme

export interface ThemeHooks {
  resolved(): ShellTheme;
  /** Set the theme in this window without saving it. */
  show(pref: ShellTheme | "system"): void;
  /** Current preference, to go back to. */
  pref(): ShellTheme | "system";
  /** Save a preference (the store's setTheme). */
  save(pref: ShellTheme | "system"): void;
  /** The system's own mode now (what "System" shows). */
  system(): ShellTheme;
}

const resolveWith = (pref: ShellTheme | "system", h: ThemeHooks): ShellTheme => (pref === "system" ? h.system() : pref);

/**
 * Change the theme preference to `pref`. With the lab on and the colours changing, the sweep plays once; otherwise
 * it is a plain setTheme.
 */
export function wipeToTheme(pref: ShellTheme | "system", h: ThemeHooks, env?: WipeEnv): void {
  const before = h.pref();
  if (!labWipe.peek() || wipeRunning() || resolveWith(pref, h) === h.resolved()) { h.save(pref); return; }
  startWipe({ apply: () => h.show(pref), revert: () => h.show(before), commit: () => h.save(pref), duration: WIPE_AUTO_SWEEP_MS }, env);
}

/** Start the held sweep to the other theme; returns the sweep so a let-go can run it back. */
export function holdWipe(h: ThemeHooks, env?: WipeEnv): Wipe | null {
  if (!labWipe.peek() || wipeRunning()) return null;
  const before = h.pref();
  const next = otherTheme(h.resolved());
  return startWipe({ apply: () => h.show(next), revert: () => h.show(before), commit: () => h.save(next), duration: WIPE_HOLD_SWEEP_MS }, env);
}

/** Watches both Shift keys on a window and drives the held sweep. Returns the unwiring. */
export function wireWipeKeys(win: Window, h: ThemeHooks, opts: { paused?: () => boolean; env?: () => WipeEnv } = {}): () => void {
  const pair = new ShiftPair();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held: Wipe | null = null;
  /** One sweep per hold: holding on after it ends does not start another. */
  let fired = false;
  const stop = () => {
    clearTimeout(timer); timer = undefined;
    held?.release(); held = null;
  };
  const onKey = (e: KeyboardEvent) => {
    if (!labWipe.peek() || opts.paused?.()) { pair.reset(); fired = false; stop(); return; }
    const armed = pair.key(e);
    if (!armed) { fired = false; stop(); return; }
    if (timer || held || fired) return;
    timer = setTimeout(() => {
      timer = undefined;
      fired = true;
      held = holdWipe(h, opts.env?.());
      void held?.done.then(() => { held = null; });
    }, WIPE_HOLD_MS);
  };
  const onBlur = () => { pair.reset(); fired = false; stop(); };
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("keyup", onKey, true);
  win.addEventListener("blur", onBlur);
  return () => {
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("keyup", onKey, true);
    win.removeEventListener("blur", onBlur);
    stop();
  };
}

/** Test hook. */
export function resetWipeForTest(): void { running = null; }
