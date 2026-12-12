// Replay (labs, app setting `labsReplay`): one timeline of every tool step of the chat, the hub's "Scrub the run · after
// step 4 of 7". The scrubber over turns keeps working by turn; this lays the chat's steps (from `worldSteps`) end to end,
// so the person can arrow through them across turns, and says, before anything is pressed, what a rewind to that point
// would take back and which later step can't be taken back because it left Mini.
//
// Pure: it only reads the steps it is given. Nothing here runs, writes or sends; the timeline only moves the world view.
import type { WorldCut, WorldStep } from "./replay-world";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (t: string, n = 60) => { const s = t.replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s || "A step"; };

/**
 * Where a cut sits on the timeline, 0-based: the picked step, or else the last step up to the end of `cut.turn`. -1 when
 * no step comes before the cut (or the picked step is not one of `steps`).
 */
export function timelineIndex(steps: readonly Pick<WorldStep, "id" | "turn">[], cut: WorldCut): number {
  if (cut.step) return steps.findIndex((s) => s.id === cut.step);
  let at = -1;
  steps.forEach((s, i) => { if (s.turn <= cut.turn) at = i; });
  return at;
}

/** What the steps after a point on the timeline left behind, by whether a rewind can take it back. */
export interface TimelineLater {
  /** Later steps that changed files this chat kept copies of: they can go back with Rewind files to here. */
  files: number;
  /** Later steps with no kept copy whose app named its own way back. */
  apps: number;
  /** Later steps that changed something in Mini with no kept copy and no way back: they stay. */
  stay: number;
  /** Later steps that took effect outside Mini: no rewind takes them back. Oldest first. */
  outside: WorldStep[];
}

/** The steps after index `at` (-1 for before the first step), sorted by what a rewind could do with them. */
export function laterThan(steps: readonly WorldStep[], at: number): TimelineLater {
  const out: TimelineLater = { files: 0, apps: 0, stay: 0, outside: [] };
  for (const s of steps.slice(Math.max(0, at + 1))) {
    if (s.undo === "back") out.files++;
    else if (s.undo === "outside") out.outside.push(s);
    else if (s.undo === "uncopied") { if (s.inverse) out.apps++; else out.stay++; }
  }
  return out;
}

/** The word a step's mark gives on the slider, or "" for a step with no mark. */
function markWord(s: Pick<WorldStep, "undo" | "inverse">): string {
  if (s.undo === "outside") return "can't be taken back";
  if (s.undo === "back") return "can be taken back";
  if (s.undo === "uncopied") return s.inverse ? "its app can take it back" : "no copy kept";
  if (s.undo === "read") return "read only";
  return "";
}

/** How the slider names a point, for screen readers: "Step 4 of 9, turn 2: “Send mail to Dana”, can't be taken back". */
export function timelineValueText(steps: readonly WorldStep[], at: number): string {
  const s = steps[at];
  if (!s) return steps.length ? `Before step 1 of ${steps.length}` : "No steps";
  const mark = markWord(s);
  return `Step ${at + 1} of ${steps.length}, turn ${s.turn}: “${clip(s.title)}”${mark ? `, ${mark}` : ""}`;
}

/**
 * The line under the slider, read only: where the world view stands and what the steps after it left behind. A step
 * that left Mini is named, so it is flagged before the person presses any rewind.
 */
export function timelineLine(steps: readonly WorldStep[], at: number): string {
  if (!steps.length) return "This chat has no tool steps yet.";
  if (at >= steps.length - 1) return "This is the last step. Move back to see what a rewind to an earlier step would take back.";
  const cut = steps[at];
  const where = cut ? `After step ${at + 1} of ${steps.length}, in turn ${cut.turn}.` : `Before step 1 of ${steps.length}.`;
  const l = laterThan(steps, at);
  const parts: string[] = [];
  if (l.files) parts.push(`${plural(l.files, "later step")} changed files that can go back`);
  if (l.apps) parts.push(`${plural(l.apps, "later step")} can be taken back through ${l.apps === 1 ? "its app" : "their apps"}`);
  if (l.stay) parts.push(`${plural(l.stay, "later step")} kept no copy, so ${l.stay === 1 ? "it stays" : "they stay"}`);
  const said = parts.length ? ` ${parts.join("; ")}.` : l.outside.length ? "" : " Nothing after it changed anything a rewind takes back.";
  const first = l.outside[0];
  const out = first
    ? ` “${clip(first.title)}” can't be taken back: it left Mini${l.outside.length > 1 ? `, and so did ${plural(l.outside.length - 1, "more step")}` : ""}.`
    : "";
  return `${where}${said}${out}`;
}
