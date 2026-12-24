// Rehearsal (lab `labs.rehearse`, frame/Rehearse.tsx): Mini's getting-started list, where every step can be seen done
// before you try it. The reference was a checklist whose hover card plays a short clip of the step. Mini goes one further:
// it rehearses the step on your own screen. A ghost hand walks to the real control, and a see-through ghost of the result
// stands where it will land (the second pane in your panes, the command bar where it opens), in your theme. Leave the
// step and the ghost fades; nothing was changed. Steps tick themselves when you do the real thing, however you did it.
//
// This is the pure part: the step catalogue, the `welcome` block a theme pack may carry (so a company's pack, published
// through the portal, can choose and order the steps and title the list), what this device remembers, and the geometry
// of each rehearsal from the boxes the frame drew. Leaf module: no store, no DOM.
import { clampText } from "./firstLook";

/** Where this device keeps what is done and whether the list was put away: `{ done: StepId[], hidden: boolean }`. */
export const REHEARSE_KEY = "mini.rehearse";

export const STEP_IDS = ["palette", "split", "look", "agent", "labs"] as const;
export type StepId = (typeof STEP_IDS)[number];
export const isStepId = (v: unknown): v is StepId => typeof v === "string" && (STEP_IDS as readonly string[]).includes(v);

export interface StepInfo {
  id: StepId;
  title: string;
  /** One line: what it is for. */
  body: string;
  /** The button that does it for real. */
  action: string;
  /** The key that does it from anywhere, if there is one (kit `formatShortcut` form). */
  shortcut?: string;
  /** Shown once the step is done: the faster way next time. */
  tip: string;
}

export const STEPS: Readonly<Record<StepId, StepInfo>> = {
  palette: { id: "palette", title: "Find anything", body: "One bar for apps, tabs, files and every command.", action: "Open it", shortcut: "Mod+K", tip: "It opens from anywhere, even over a web page." },
  split: { id: "split", title: "Put two side by side", body: "Work in one app while the other stays in view.", action: "Split now", tip: "Drag a tab onto a pane to split it too." },
  look: { id: "look", title: "Make it yours", body: "Theme, accent and density, tried on as you go.", action: "Change the look", shortcut: "Mod+Shift+L", tip: "Themes your company publishes show up here too." },
  agent: { id: "agent", title: "Ask the Agent", body: "It reads what you show it and asks before it acts.", action: "Open the Agent", tip: "It asks before every step that changes something." },
  labs: { id: "labs", title: "Try something new", body: "Labs hold ideas that are built but off until you turn them on.", action: "Open Labs", tip: "Every lab turns off again from the same switch." },
};

/** Mini's own order, when no pack says otherwise. */
export const DEFAULT_STEPS: readonly StepId[] = STEP_IDS;
export const DEFAULT_TITLE = "Getting started";
export const WELCOME_LIMITS = { title: 40, steps: STEP_IDS.length } as const;

/** A theme pack's `welcome` block, read: a title for the list and which steps it holds, in order. */
export interface PackWelcome { title?: string; steps?: StepId[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Read a pack's `welcome`. Like the rest of a theme file, anything unknown is an error, not ignored. The title is plain
 * text on one line; steps are names from Mini's own catalogue (a pack cannot add a step that runs anything new).
 */
export function readWelcome(raw: unknown, errors: string[]): PackWelcome | null {
  if (raw === undefined) return null;
  if (!isObj(raw)) { errors.push("theme.welcome must be an object"); return null; }
  const out: PackWelcome = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "title") {
      const t = clampText(v, 4 * WELCOME_LIMITS.title);
      if (!t || [...t].length > WELCOME_LIMITS.title) errors.push(`welcome.title must be 1 to ${WELCOME_LIMITS.title} characters`);
      else out.title = t;
    } else if (k === "steps") {
      if (!Array.isArray(v) || v.length === 0 || v.length > WELCOME_LIMITS.steps) { errors.push(`welcome.steps must list 1 to ${WELCOME_LIMITS.steps} steps`); continue; }
      const bad = v.filter((s) => !isStepId(s));
      if (bad.length) { errors.push(`welcome.steps can only name ${STEP_IDS.join(", ")}`); continue; }
      if (new Set(v).size !== v.length) { errors.push("welcome.steps names a step twice"); continue; }
      out.steps = v as StepId[];
    } else errors.push(`welcome.${k} is not part of a welcome`);
  }
  return out;
}

/** The list as it will be drawn: the pack's title and steps where it gives them, else Mini's own. */
export function listFor(welcome: PackWelcome | null | undefined): { title: string; steps: readonly StepId[] } {
  return { title: welcome?.title ?? DEFAULT_TITLE, steps: welcome?.steps?.length ? welcome.steps : DEFAULT_STEPS };
}

export interface RehearseMemory { done: StepId[]; hidden: boolean }
export const EMPTY_MEMORY: RehearseMemory = { done: [], hidden: false };

export function readMemory(store: Pick<Storage, "getItem"> | null): RehearseMemory {
  try {
    const v: unknown = JSON.parse(store?.getItem(REHEARSE_KEY) ?? "null");
    if (!isObj(v)) return { ...EMPTY_MEMORY };
    const done = Array.isArray(v.done) ? [...new Set(v.done.filter(isStepId))] : [];
    return { done, hidden: v.hidden === true };
  } catch { return { ...EMPTY_MEMORY }; }
}

export function writeMemory(store: Pick<Storage, "setItem"> | null, m: RehearseMemory): void {
  try { store?.setItem(REHEARSE_KEY, JSON.stringify(m)); } catch { /* private mode: kept for this window only */ }
}

export const markDone = (m: RehearseMemory, id: StepId): RehearseMemory => (m.done.includes(id) ? m : { ...m, done: [...m.done, id] });

/** How far along the list is, 0 to 1, counting only the steps it holds. */
export function progress(steps: readonly StepId[], done: readonly StepId[]): number {
  if (!steps.length) return 1;
  return steps.filter((s) => done.includes(s)).length / steps.length;
}

/** The next step to do: the first in the list that is not done, or null when all are. */
export const nextStep = (steps: readonly StepId[], done: readonly StepId[]): StepId | null => steps.find((s) => !done.includes(s)) ?? null;

// ---- Geometry ------------------------------------------------------------------------------------------------------

export interface Box { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }

/** One see-through shape of the result. `rows` draws that many placeholder lines inside it. */
export interface Ghost {
  kind: "pane" | "bar" | "panel" | "bubble" | "switch";
  box: Box;
  label: string;
  rows?: number;
  /** Seconds after the hand arrives that it appears, so the parts land one after another. */
  delay: number;
}

/** A rehearsal: where the hand walks (none for a step done by a key) and what appears, plus the keys it shows. */
export interface Rehearsal { path: Pt[]; ghosts: Ghost[]; keys?: string; /** Said in words when the real control is not on screen, so the hand points at nothing. */ note?: string }

/** What the frame drew, as boxes on screen. Any may be missing (a frame with no sidebar, no panes yet). */
export interface Scene {
  window: { w: number; h: number };
  main: Box | null;
  /** The step's row in the list: where the hand starts. */
  from: Pt;
  /** The Agent's button in the sidebar, if it has one. */
  agentButton: Box | null;
  /** The pane in front, if any. */
  pane: Box | null;
}

const centre = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const inset = (b: Box, d: number): Box => ({ x: b.x + d, y: b.y + d, w: Math.max(0, b.w - 2 * d), h: Math.max(0, b.h - 2 * d) });
const clampW = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The panes' box, or the window less a sidebar's worth when the frame drew none. */
export function stage(s: Scene): Box {
  if (s.main && s.main.w > 0 && s.main.h > 0) return s.main;
  return { x: 64, y: 40, w: Math.max(0, s.window.w - 64), h: Math.max(0, s.window.h - 40) };
}

/** Where the command bar opens: centred over the window, a fifth of the way down (the palette's own place in styles.css). */
export function paletteBox(win: { w: number; h: number }): Box {
  const w = clampW(win.w * 0.56, 320, 640);
  return { x: (win.w - w) / 2, y: Math.round(win.h * 0.18), w, h: 52 };
}

/** Lay out the rehearsal of one step on the scene. */
export function rehearsalFor(id: StepId, s: Scene, keys?: string): Rehearsal {
  const st = stage(s);
  switch (id) {
    case "palette": {
      const bar = paletteBox(s.window);
      const list: Box = { x: bar.x, y: bar.y + bar.h + 8, w: bar.w, h: 132 };
      return { path: [], keys, ghosts: [{ kind: "bar", box: bar, label: "Search apps, tabs, files…", delay: 0 }, { kind: "panel", box: list, label: "", rows: 3, delay: 0.18 }] };
    }
    case "split": {
      const pane = s.pane ?? st;
      const half: Box = { x: pane.x + pane.w / 2 + 3, y: pane.y, w: pane.w / 2 - 3, h: pane.h };
      const edge: Pt = { x: pane.x + pane.w - 24, y: pane.y + 18 };
      return { path: [s.from, edge, centre(half)], ghosts: [{ kind: "pane", box: inset(half, 4), label: "Your second app", rows: 4, delay: 0 }] };
    }
    case "look": {
      const w = clampW(s.window.w * 0.24, 240, 320);
      const panel: Box = { x: s.window.w - w - 16, y: 56, w, h: clampW(s.window.h * 0.5, 220, 360) };
      // Under the panel's three lines (rehearse.css draws them from 36 to 80), so the switch never lands on top of them.
      const sw: Box = { x: panel.x + 16, y: panel.y + 100, w: panel.w - 32, h: 32 };
      return { path: [], keys, ghosts: [{ kind: "panel", box: panel, label: "Look", rows: 3, delay: 0 }, { kind: "switch", box: sw, label: "Accent", delay: 0.22 }] };
    }
    case "agent": {
      const right: Box = { x: st.x + st.w * 0.55, y: st.y, w: st.w * 0.45, h: st.h };
      const ask: Box = { x: right.x + 20, y: right.y + right.h - 96, w: Math.max(0, right.w - 40), h: 44 };
      // No Agent button on screen (a collapsed sidebar, a narrow window): no hand to nowhere, just where it opens.
      const note = s.agentButton ? undefined : "The Agent's button is not on screen here, so only where it opens is shown.";
      return { path: s.agentButton ? [s.from, centre(s.agentButton)] : [], note, ghosts: [{ kind: "pane", box: inset(right, 4), label: "Agent", rows: 2, delay: 0 }, { kind: "bubble", box: ask, label: "Sum up this page for me", delay: 0.3 }] };
    }
    case "labs": {
      const card: Box = { x: st.x + st.w / 2 - 170, y: st.y + st.h / 2 - 60, w: 340, h: 120 };
      const sw: Box = { x: card.x + 20, y: card.y + 58, w: card.w - 40, h: 36 };
      return { path: [s.from, { x: sw.x + sw.w - 22, y: sw.y + sw.h / 2 }], ghosts: [{ kind: "panel", box: card, label: "Settings › Advanced › Labs", delay: 0 }, { kind: "switch", box: sw, label: "A new idea", delay: 0.16 }] };
    }
  }
}

/** Say a rehearsal for a screen reader: the hand and the ghosts are decoration, so this is what it shows, in words. */
export function rehearsalWords(id: StepId, keys?: string): string {
  switch (id) {
    case "palette": return `Showing where the command bar opens${keys ? `, with ${keys}` : ""}. Nothing has changed.`;
    case "split": return "Showing a second app beside the one in front. Nothing has changed.";
    case "look": return `Showing the Look panel${keys ? `, ${keys}` : ""}. Nothing has changed.`;
    case "agent": return "Showing the Agent opening beside your work. Nothing has changed.";
    case "labs": return "Showing a switch in Settings › Advanced › Labs. Nothing has changed.";
  }
}
