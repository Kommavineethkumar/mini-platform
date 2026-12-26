// The presenter's half of the glance relay: the menu bar popover and the notch island hold the model the main shell last
// published and say what the person pressed. Nothing here reads Mini's state or calls the host; the main shell does both
// (state/glanceBoot.ts) and answers each press.
import { signal } from "@preact/signals";
import { postDesktop } from "./popWindows";
import { parseGlance, type GlanceAct, type GlanceModel } from "./glanceModel";

export const GLANCE_ACT_TIMEOUT_MS = 8000;
/** A line for a widget's box may be answered by a slow action; the box is free again long before (widgets.tsx `ADD_WAIT_MS`). */
export const GLANCE_ADD_TIMEOUT_MS = 60_000;
export const GLANCE_NO_ANSWER = "Mini did not answer";

/** The model last published, or null before the first one arrives. */
export const glance = signal<GlanceModel | null>(null);

/** `window.__MINI_SHELL__.glance(model)`. A model of another version or shape is ignored and the last one stays. */
export function receiveGlance(raw: unknown): boolean {
  const model = parseGlance(raw);
  if (!model) return false;
  glance.value = model;
  return true;
}

export interface GlanceActResult { ok: boolean; message?: string }
const waiting = new Map<string, (r: GlanceActResult) => void>();
let seq = 0;

/** Ask the main shell to do what the person pressed. Always resolves: a press that gets no answer fails after 8 s (`waitMs`). */
export function sendGlanceAct(act: GlanceAct, waitMs = GLANCE_ACT_TIMEOUT_MS): Promise<GlanceActResult> {
  seq += 1;
  const id = `g${Date.now().toString(36)}-${seq.toString(36)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { waiting.delete(id); resolve({ ok: false, message: GLANCE_NO_ANSWER }); }, waitMs);
    waiting.set(id, (r) => { clearTimeout(timer); waiting.delete(id); resolve(r); });
    postDesktop({ type: "glance.act", id, act });
  });
}

/** Say something nobody answers: the microphone's levels and its recording. */
export function postGlanceAct(act: GlanceAct): void {
  seq += 1;
  postDesktop({ type: "glance.act", id: `m${Date.now().toString(36)}-${seq.toString(36)}`, act });
}

/** `window.__MINI_SHELL__.glanceResult({id, ok, message?})`. An answer to a press nobody is waiting on is dropped. */
export function receiveGlanceResult(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) return false;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.ok !== "boolean") return false;
  const done = waiting.get(r.id);
  if (!done) return false;
  done({ ok: r.ok, ...(typeof r.message === "string" && r.message ? { message: r.message } : {}) });
  return true;
}

/**
 * How the desktop placed the island window: in a notch (and how tall it is) or under the menu bar, compact or expanded.
 * `width`: how wide the compact island is; the window itself is the card's size from the moment the card is asked for.
 */
export interface IslandShape { notch: boolean; safeTop: number; expanded: boolean; width?: number }
export const islandShape = signal<IslandShape>({ notch: false, safeTop: 0, expanded: false });

/** `window.__MINI_SHELL__.islandShape({notch, safeTop, width, expanded})`. */
export function receiveIslandShape(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) return false;
  const r = raw as Record<string, unknown>;
  if (typeof r.notch !== "boolean" || typeof r.expanded !== "boolean") return false;
  const top = typeof r.safeTop === "number" && Number.isFinite(r.safeTop) ? Math.min(Math.max(r.safeTop, 0), 80) : 0;
  const width = typeof r.width === "number" && Number.isFinite(r.width) && r.width > 0 ? r.width : undefined;
  islandShape.value = { notch: r.notch, safeTop: top, expanded: r.expanded, ...(width ? { width } : {}) };
  return true;
}
