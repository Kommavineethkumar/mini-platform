// Theme wipe (Labs, `labs.wipe`, off by default; docs/design/mini-vision/LABS-BUILT.md). A design post showed a redesign
// revealed by a vertical line with a round ‹› handle that sweeps across the window from right to left: what is right of the
// line is already the new look, what is left of it is still the old one. With the lab on, every change of look does that:
// light and dark (Settings › Appearance, the Look panel, the palette's "Wipe to dark/light theme"), and choosing a theme
// pack, whether it ships with Mini, came from the portal or is your own (the Theme pack row, the Themes gallery).
//
// Two things make it Mini's rather than the post's:
//   - A pack says how it arrives (`wipe` in its theme.json, state/themePack.ts): from which side, or as a circle opening
//     from where you clicked; the line in one of its own colours; a square, round or no knob. Pencil rules a line across
//     from the left, Poster drops in from the top, Shapes opens a circle. The incoming pack decides, as a guest picks how
//     to come in; a light/dark flip arrives the way the pack in use does.
//   - The easter egg, holding both Shift keys, is ⌘-Tab for the way Mini looks. After a short hold the line sweeps in the
//     theme you used before this one, its name and a swatch of its colours on the handle. Let go before it lands and nothing
//     changes; hold on and the one before that follows, back through the few you used last. With no other theme used yet,
//     it flips light and dark.
//
// How: a view transition. The old window is a still picture; the new one is live and clipped to the line
// (`::view-transition-new(root)`), and the handle is its own element with its own name so it rides on top. Nothing is kept
// while the sweep runs: the look is set in this window only, and saved (setTheme, choosePack) when the sweep ends on the
// new side. Under reduced motion, or where the engine has no view transitions, the look just changes. Native pages drawn by
// the desktop layer over a pane are not in the picture: they change at once. Keys reach the shell only while it has focus
// (the sidebar, the top band, a shell page); an app pane keeps its own keys.
import { effect } from "@preact/signals";
import { reducedMotion } from "@mini/kit";
import { labWipe } from "./labSignals";
import type { PackWipe, WipeFrom, WipeHandle } from "./themePack";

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
/** The handle's knob is this wide, centred on the line. */
export const WIPE_HANDLE_W = 40;
/** Holding on after a held sweep lands, the next of your themes follows after this pause. */
export const WIPE_CHAIN_MS = 450;
/** A click this recent is where a `point` sweep opens. */
export const WIPE_POINT_MS = 2000;

export type ShellTheme = "light" | "dark";
export const otherTheme = (t: ShellTheme): ShellTheme => (t === "dark" ? "light" : "dark");

/** How a sweep looks: the side the new look comes from (a pack can choose, state/themePack.ts `PackWipe`), the line's
 * colour as a token name, the handle, and an optional label naming what is coming (the held sweep shows it). */
export interface WipeStyle {
  from: WipeFrom;
  /** A token the line is drawn in, as checked by the pack reader: `ink`, `accent`, an `x-` token… */
  line: string;
  handle: WipeHandle;
  /** Shown beside the handle, with a swatch of the incoming colours. */
  label?: string;
  /** Where a `point` sweep opens, in px from the top left; the middle when absent. */
  at?: { x: number; y: number };
}
export const DEFAULT_WIPE: WipeStyle = { from: "right", line: "ink", handle: "square" };
/** A pack's own reveal over the default. */
export const wipeStyleOf = (w: PackWipe | undefined, extra: Partial<WipeStyle> = {}): WipeStyle => ({ ...DEFAULT_WIPE, ...w, ...extra });

/**
 * What `::view-transition-new(root)` and the handle's picture are at progress `p` (0: all old, 1: all new), in a window
 * `w` by `h`. The line starts on the side the new look comes from and crosses to the other; a `point` sweep is a circle
 * growing from `at` until it reaches the farthest corner, with the handle standing still at its centre.
 */
export function wipeFrame(p: number, w: number, h = 0, from: WipeFrom = "right", at?: { x: number; y: number }): { clip: string; handle: string } {
  const q = Math.min(1, Math.max(0, p));
  switch (from) {
    case "left": { const x = q * w; return { clip: `inset(0 ${round(w - x)}px 0 0)`, handle: `translateX(${round(x)}px)` }; }
    case "top": { const y = q * h; return { clip: `inset(0 0 ${round(h - y)}px 0)`, handle: `translateY(${round(y)}px)` }; }
    case "bottom": { const y = (1 - q) * h; return { clip: `inset(${round(y)}px 0 0 0)`, handle: `translateY(${round(y - h)}px)` }; }
    case "point": {
      const c = at ?? { x: w / 2, y: h / 2 };
      const r = Math.hypot(Math.max(c.x, w - c.x), Math.max(c.y, h - c.y));
      return { clip: `circle(${round(q * r)}px at ${round(c.x)}px ${round(c.y)}px)`, handle: "none" };
    }
    default: { const x = (1 - q) * w; return { clip: `inset(0 0 0 ${round(x)}px)`, handle: `translateX(${round(x - w)}px)` }; }
  }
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
  startViewTransition: ((update: () => void | Promise<void>) => WipeTransition) | null;
  animate(pseudo: string, keyframes: Keyframe[], timing: KeyframeAnimationOptions): WipeAnim;
  reduced(): boolean;
  width(): number;
  height(): number;
  /** Put the handle, drawn in `style`, and the `data-theme-wipe` mark on the page; returns their removal. */
  mark(style: WipeStyle): () => void;
}

export interface WipeOpts {
  /** Switch this window to the new theme (nothing saved). A promise holds the picture until the new look has drawn. */
  apply(): void | Promise<void>;
  /** Back to the old theme, after an early let-go. */
  revert(): void;
  /** Keep the new theme (save it). */
  commit(): void;
  duration: number;
  style?: WipeStyle;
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
  const style = o.style ?? DEFAULT_WIPE;
  if (env.reduced() || !env.startViewTransition) {
    void o.apply();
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
  const unmark = env.mark(style);
  let tr: WipeTransition;
  try { tr = env.startViewTransition(() => o.apply()); }
  catch { unmark(); void o.apply(); o.commit(); return { release() {}, done: Promise.resolve("kept") }; }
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
    const w = env.width(), h = env.height();
    const from = wipeFrame(0, w, h, style.from, style.at), to = wipeFrame(1, w, h, style.from, style.at);
    const timing: KeyframeAnimationOptions = { duration: o.duration, easing: WIPE_EASING, fill: "both" };
    const clip = env.animate("::view-transition-new(root)", [{ clipPath: from.clip }, { clipPath: to.clip }], timing);
    anims = [clip];
    if (style.from !== "point") anims.push(env.animate(`::view-transition-new(${WIPE_NAME})`, [{ transform: from.handle }, { transform: to.handle }], timing));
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
  const svt = (doc as Document & { startViewTransition?: (cb: () => void | Promise<void>) => WipeTransition }).startViewTransition;
  const root = doc.documentElement;
  return {
    startViewTransition: typeof svt === "function" ? (cb) => svt.call(doc, cb) : null,
    animate: (pseudo, keyframes, timing) => root.animate(keyframes, { ...timing, pseudoElement: pseudo }),
    reduced: reducedMotion,
    width: () => root.clientWidth || doc.defaultView?.innerWidth || 0,
    height: () => root.clientHeight || doc.defaultView?.innerHeight || 0,
    mark: (style) => {
      const el = handleElement(doc, style);
      doc.body.appendChild(el);
      root.setAttribute("data-theme-wipe", style.from);
      return () => { el.remove(); root.removeAttribute("data-theme-wipe"); };
    },
  };
}

/** The handle: a line with a knob on it, and the label beside it on the new side (styles.css `.theme-wipe-*`). */
export function handleElement(doc: Document, style: WipeStyle): HTMLElement {
  const el = doc.createElement("div");
  el.className = "theme-wipe-handle";
  el.setAttribute("aria-hidden", "true");
  el.dataset.from = style.from;
  el.dataset.handle = style.handle;
  // The pack reader lets only token names through (ink, accent, x-…), so this is a var() and nothing else.
  if (/^(?:x-)?[a-z][a-z0-9-]{0,30}$/.test(style.line)) el.style.setProperty("--wipe-line", `var(--${style.line})`);
  if (style.at) { el.style.setProperty("--wipe-x", `${Math.round(style.at.x)}px`); el.style.setProperty("--wipe-y", `${Math.round(style.at.y)}px`); }
  const span = (cls: string) => { const s = doc.createElement("span"); s.className = cls; return s; };
  if (style.from !== "point") el.appendChild(span("theme-wipe-line"));
  if (style.handle !== "none") {
    const knob = span("theme-wipe-knob");
    const vertical = style.from === "top" || style.from === "bottom";
    knob.innerHTML = vertical
      ? '<svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 6l4-4 4 4M4 10l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
      : '<svg viewBox="0 0 16 16" width="14" height="14"><path d="M6 4 2 8l4 4M10 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    el.appendChild(knob);
  }
  if (style.label) {
    const label = span("theme-wipe-label");
    label.appendChild(span("theme-wipe-swatch"));
    label.appendChild(doc.createTextNode(style.label)); // a pack's name is the person's text: never markup
    el.appendChild(label);
  }
  return el;
}

let lastPoint: { x: number; y: number; t: number } | null = null;
/** Where the last click was, for a `point` sweep that follows it. */
export function notePoint(x: number, y: number, t = Date.now()): void { lastPoint = { x, y, t }; }
const recentPoint = (now = Date.now()) => (lastPoint && now - lastPoint.t <= WIPE_POINT_MS ? { x: lastPoint.x, y: lastPoint.y } : undefined);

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
  /** The theme pack in use (null: Mini's own). */
  pack(): string | null;
  /** Put a pack on in this window without saving it; the promise settles once it has drawn. */
  showPack(id: string | null): void | Promise<void>;
  /** Choose a pack for good, as Settings does (its layout applied once). */
  savePack(id: string | null): void;
  /** A pack's name and how it arrives; null for a pack that is gone. */
  packInfo(id: string | null): { name: string; wipe?: PackWipe } | null;
  /** The themes used before, most recent first (may include the one in use). */
  recent(): readonly (string | null)[];
}

const resolveWith = (pref: ShellTheme | "system", h: ThemeHooks): ShellTheme => (pref === "system" ? h.system() : pref);
const modeName = (t: ShellTheme) => (t === "dark" ? "Dark" : "Light");

/** One step a sweep can take: to a mode of the pack in use, or to another pack. */
export type WipeTarget = { kind: "mode"; to: ShellTheme | "system" } | { kind: "pack"; id: string | null };

/**
 * The newest choice of each kind (a light/dark mode, a pack). A sweep that is still running when a newer choice of its kind
 * is made must not save or put back anything when it ends: the latest click wins, not the first one to finish.
 */
const newest: Record<WipeTarget["kind"], number> = { mode: 0, pack: 0 };

/**
 * Sweep to `t`. With the lab off, a sweep already running or nothing to see change, it is a plain save. The incoming
 * pack's reveal is used (for a mode change, the pack in use); `label` puts its name and swatch on the handle.
 */
export function wipeToTarget(t: WipeTarget, h: ThemeHooks, o: { env?: WipeEnv; duration?: number; label?: boolean; at?: { x: number; y: number } } = {}): Wipe | null {
  const mine = ++newest[t.kind];
  const latest = () => newest[t.kind] === mine;
  if (t.kind === "mode") {
    const before = h.pref();
    if (!labWipe.peek() || wipeRunning() || resolveWith(t.to, h) === h.resolved()) { h.save(t.to); return null; }
    const info = h.packInfo(h.pack());
    const style = wipeStyleOf(info?.wipe, { ...(o.label ? { label: modeName(resolveWith(t.to, h)) } : {}), ...(o.at ? { at: o.at } : {}) });
    const to = t.to;
    return startWipe({ apply: () => h.show(to), revert: () => { if (latest()) h.show(before); }, commit: () => { if (latest()) h.save(to); }, duration: o.duration ?? WIPE_AUTO_SWEEP_MS, style }, o.env);
  }
  const before = h.pack();
  const info = h.packInfo(t.id);
  if (!labWipe.peek() || wipeRunning() || t.id === before || !info) { h.savePack(t.id); return null; }
  const style = wipeStyleOf(info.wipe, { ...(o.label ? { label: info.name } : {}), ...(o.at ? { at: o.at } : {}) });
  const id = t.id;
  return startWipe({ apply: () => h.showPack(id), revert: () => { if (latest()) void h.showPack(before); }, commit: () => { if (latest()) h.savePack(id); }, duration: o.duration ?? WIPE_AUTO_SWEEP_MS, style }, o.env);
}

/**
 * Change the theme preference to `pref`. With the lab on and the colours changing, the sweep plays once; otherwise
 * it is a plain setTheme.
 */
export function wipeToTheme(pref: ShellTheme | "system", h: ThemeHooks, env?: WipeEnv): void {
  wipeToTarget({ kind: "mode", to: pref }, h, { env, at: recentPoint() });
}

/** Choose a pack (or Mini's own, null), swept in the pack's own way when the lab is on. */
export function wipeToPack(id: string | null, h: ThemeHooks, env?: WipeEnv): void {
  wipeToTarget({ kind: "pack", id }, h, { env, at: recentPoint() });
}

/**
 * Where holding both Shift keys goes, in order: the themes you used before, most recent first, so the first step is the
 * one you came from and holding on walks further back. With no other theme used yet, it flips light and dark.
 */
export function holdTargets(h: ThemeHooks): WipeTarget[] {
  const cur = h.pack();
  const seen = new Set<string | null>([cur]);
  const packs: WipeTarget[] = [];
  for (const id of h.recent()) {
    if (seen.has(id) || !h.packInfo(id)) continue;
    seen.add(id);
    packs.push({ kind: "pack", id });
  }
  return packs.length ? packs : [{ kind: "mode", to: otherTheme(h.resolved()) }];
}

/** Start the held sweep to `t` (the first hold target when absent); returns the sweep so a let-go can run it back. */
export function holdWipe(h: ThemeHooks, env?: WipeEnv, t: WipeTarget | undefined = holdTargets(h)[0]): Wipe | null {
  if (!labWipe.peek() || wipeRunning() || !t) return null;
  return wipeToTarget(t, h, { env, duration: WIPE_HOLD_SWEEP_MS, label: true });
}

/**
 * Watches both Shift keys on a window and drives the held sweep: after WIPE_HOLD_MS the line sweeps in the theme you used
 * last, named on the handle. Let go before it lands and nothing changes. Hold on after it lands and the one before that
 * follows, and so on back through your themes, like ⌘-Tab for the way Mini looks. Returns the unwiring.
 */
export function wireWipeKeys(win: Window, h: ThemeHooks, opts: { paused?: () => boolean; env?: () => WipeEnv } = {}): () => void {
  const pair = new ShiftPair();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held: Wipe | null = null;
  /** This hold has started its sweeps: holding on never starts over (it walks on, or stops at the end). */
  let fired = false;
  const stop = () => {
    clearTimeout(timer); timer = undefined;
    held?.release(); held = null;
  };
  const run = (targets: WipeTarget[], step: number) => {
    const t = targets[step];
    held = t ? holdWipe(h, opts.env?.(), t) : null;
    void held?.done.then((how) => {
      held = null;
      // Walk on only through other packs: a light/dark flip has nowhere further to go.
      if (how !== "kept" || !pair.armed || t?.kind !== "pack" || step + 1 >= targets.length) return;
      timer = setTimeout(() => { timer = undefined; if (pair.armed) run(targets, step + 1); }, WIPE_CHAIN_MS);
    });
  };
  const onKey = (e: KeyboardEvent) => {
    if (opts.paused?.()) { pair.reset(); fired = false; stop(); return; }
    const armed = pair.key(e);
    if (!armed) { fired = false; stop(); return; }
    if (timer || held || fired) return;
    timer = setTimeout(() => {
      timer = undefined;
      fired = true;
      run(holdTargets(h), 0); // the order is read once, at the start: each step changes what was used last
    }, WIPE_HOLD_MS);
  };
  const onBlur = () => { pair.reset(); fired = false; stop(); };
  const detach = () => {
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("keyup", onKey, true);
    win.removeEventListener("blur", onBlur);
    pair.reset(); fired = false; stop();
  };
  // The keys are listened to only while the lab is on; turning it off lets go of a hold in progress.
  const follow = effect(() => {
    if (!labWipe.value) return;
    win.addEventListener("keydown", onKey, true);
    win.addEventListener("keyup", onKey, true);
    win.addEventListener("blur", onBlur);
    return detach;
  });
  return () => { follow(); };
}

/** Test hook. */
export function resetWipeForTest(): void { running = null; lastPoint = null; newest.mode = 0; newest.pack = 0; }
