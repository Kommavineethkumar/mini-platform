// Live board: the doc. Built from the run's plan or checklist, changed by `board_draw`, and rendered for Canvas.
import type { PlanArtifact, TodoItem } from "../types";
import { currentStep } from "./current";
import type { BoardKit } from "@mini/boardkit";
import { filmFor } from "./film";
import { drawPicture, type Drawer } from "./picture";
import { MAX_DETAIL_LINES, MAX_NOTES, MAX_SIDE_ITEMS, MAX_STEPS, MAX_TEXT, type LiveBoardDoc, type LiveBoardState, type LiveBoardStep, type StepStatus } from "./types";

export { currentStep };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Ids are 1 to 64 of these characters: what Canvas takes as a key (spec 10.3). */
const ID = /^[A-Za-z0-9._:-]{1,64}$/;
const clip = (v: unknown, max = MAX_TEXT): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const validId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

/** The statuses the model may set. `holding` and `waiting_owner` are the board's own (the hold rule and the owner's answer). */
export const DRAWABLE: readonly StepStatus[] = ["todo", "doing", "done", "skipped"];

export function newDoc(task: string, title: string, owner?: string): LiveBoardDoc {
  return { v: 1, task, title: clip(title, 120) || "Task", ...(owner ? { owner: clip(owner, 80) } : {}), status: "active", steps: [] };
}

const SOURCE_STATUS: Record<string, StepStatus> = { pending: "todo", in_progress: "doing", done: "done", blocked: "holding" };

interface SourceStep { id: string; text: string; status: StepStatus; why?: string }

/** The steps the run's own plan or checklist gives the board: an executing plan first, else the checklist. */
export function sourceSteps(plan: PlanArtifact | undefined, todo: readonly TodoItem[] | undefined): { from: "plan" | "todo"; steps: SourceStep[] } | undefined {
  if (plan?.steps?.length) return { from: "plan", steps: plan.steps.map((s) => ({ id: s.id, text: clip(s.text), status: SOURCE_STATUS[s.status] ?? "todo" })) };
  if (todo?.length) return { from: "todo", steps: todo.map((t, i) => ({ id: t.id ?? `t${i + 1}`, text: clip(t.text), status: SOURCE_STATUS[t.status] ?? "todo", ...(t.blockedReason ? { why: clip(t.blockedReason) } : {}) })) };
  return undefined;
}

/**
 * Bring the doc in line with the plan or checklist, without the model redrawing: their steps take the source's text and
 * status and keep what was drawn on them (detail, marks, links, an adopted shape); steps the source dropped go; the
 * model's own steps stay where they are. Returns whether anything changed.
 */
export function syncDoc(state: LiveBoardState, plan: PlanArtifact | undefined, todo: readonly TodoItem[] | undefined): boolean {
  const source = sourceSteps(plan, todo);
  if (!source) return false;
  const before = JSON.stringify([state.doc.steps, state.origin]);
  const wanted = new Map(source.steps.filter((s) => validId(s.id) && s.text).map((s) => [s.id, s]));
  const kept: LiveBoardStep[] = [];
  const seen = new Set<string>();
  for (const step of state.doc.steps) {
    const origin = state.origin[step.id];
    if (origin === "model") { kept.push(step); continue; }
    const src = wanted.get(step.id);
    if (!src) { delete state.origin[step.id]; continue; }
    seen.add(step.id);
    state.origin[step.id] = source.from;
    // A step the model marked skipped stays skipped until its source moves on from "pending".
    const status = step.status === "skipped" && src.status === "todo" ? "skipped" : src.status;
    kept.push({ ...step, text: src.text, status });
  }
  for (const src of wanted.values()) {
    if (seen.has(src.id) || state.origin[src.id] === "model") continue;
    if (kept.length >= MAX_STEPS) break;
    state.origin[src.id] = source.from;
    kept.push({ id: src.id, text: src.text, status: src.status, ...(src.why ? { detail: [src.why] } : {}) });
  }
  // The source's order, with the model's steps left at their places relative to what precedes them.
  const order = new Map([...wanted.keys()].map((id, i) => [id, i]));
  const sourced = kept.filter((s) => state.origin[s.id] !== "model").sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  let next = 0;
  state.doc.steps = kept.map((s) => (state.origin[s.id] === "model" ? s : sourced[next++]));
  pruneRefs(state.doc);
  return JSON.stringify([state.doc.steps, state.origin]) !== before;
}

/** Drop references to steps that are gone, and keep the focus on a step that exists. */
function pruneRefs(doc: LiveBoardDoc): void {
  const ids = new Set(doc.steps.map((s) => s.id));
  for (const s of doc.steps) {
    if (!s.after) continue;
    const after = s.after.filter((id) => ids.has(id) && id !== s.id);
    if (after.length) s.after = after;
    else delete s.after;
  }
  if (doc.links) doc.links = doc.links.filter((l) => ids.has(l.from));
  if (doc.focus && !ids.has(doc.focus)) delete doc.focus;
}

const lines = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.map((l) => clip(l)).filter(Boolean).slice(0, MAX_DETAIL_LINES) : undefined);

/** A deep copy of what a run keeps, which is JSON. Not `structuredClone`: a worker of an older Mini has none, and a run that drew there failed. */
const copyOf = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * `board_draw`: draw the picture or change it (`board`), add, change, reorder or remove steps, post ideas and "noticed" items, link to other tasks' frames, move the
 * cursor. Steps are matched by id: a known id is changed, a new one is added (it needs text). Returns what changed, or an error.
 */
export function applyDraw(state: LiveBoardState, input: unknown, newId: (prefix: string) => string, by: Drawer = { run: state.doc.task, now: Date.now() }, kit?: BoardKit): { changed: string[]; fixed?: string[]; scene?: string } | { error: string } {
  if (!isRecord(input)) return { error: "Provide an object." };
  let raw = input;
  const doc: LiveBoardDoc = copyOf(state.doc);
  const origin = { ...state.origin };
  const changed: string[] = [];
  if (raw.title !== undefined) {
    const title = clip(raw.title, 120);
    if (!title) return { error: "title must be text." };
    doc.title = title;
    changed.push("title");
  }
  let fixed: string[] = [], scene: string | undefined;
  if (raw.board !== undefined) {
    const drawn = drawPicture(doc, raw.board, by, kit);
    if ("error" in drawn) return drawn;
    fixed = drawn.fixed;
    scene = drawn.scene;
    changed.push("picture");
    if (drawn.steps.length) raw = { ...raw, steps: [...drawn.steps, ...(Array.isArray(raw.steps) ? raw.steps : [])] };
  }
  if (raw.steps !== undefined) {
    if (!Array.isArray(raw.steps)) return { error: "steps must be a list." };
    for (const item of raw.steps) {
      if (!isRecord(item) || !validId(item.id)) return { error: "Every step needs an id (letters, digits and . _ : -)." };
      const at = doc.steps.findIndex((s) => s.id === item.id);
      if (item.remove === true) {
        if (at < 0) return { error: `There is no step ${item.id}.` };
        // A plan or checklist step is not the board's to delete: it is marked skipped, and its own tool removes it.
        if (origin[item.id] !== "model") doc.steps[at] = { ...doc.steps[at], status: "skipped" };
        else { doc.steps.splice(at, 1); delete origin[item.id]; }
        changed.push(`${item.id} removed`);
        continue;
      }
      if (item.status !== undefined && !DRAWABLE.includes(item.status as StepStatus)) return { error: `status must be one of ${DRAWABLE.join(", ")}.` };
      if (item.after !== undefined && (!Array.isArray(item.after) || !item.after.every(validId))) return { error: "after must be a list of step ids." };
      const text = item.text === undefined ? undefined : clip(item.text);
      if (item.text !== undefined && !text) return { error: `Step ${item.id} needs text.` };
      const patch: Partial<LiveBoardStep> = {
        ...(text ? { text } : {}),
        ...(item.status !== undefined ? { status: item.status as StepStatus } : {}),
        ...(item.after !== undefined ? { after: item.after as string[] } : {}),
        ...(item.detail !== undefined ? { detail: lines(item.detail) ?? [] } : {}),
        ...(typeof item.expanded === "boolean" ? { expanded: item.expanded } : {}),
        ...(item.changed !== undefined ? { changed: clip(item.changed) } : {}),
      };
      if (at >= 0) {
        // A plan or checklist step's text and progress belong to its own tool (`todo_update`, `plan_step_update`).
        if (origin[item.id] !== "model") { delete patch.text; if (patch.status !== "skipped") delete patch.status; }
        const next = { ...doc.steps[at], ...patch };
        if (!next.detail?.length) delete next.detail;
        if (!next.changed) delete next.changed;
        doc.steps[at] = next;
      } else {
        if (!text) return { error: `Step ${item.id} is new: it needs text.` };
        if (doc.steps.length >= MAX_STEPS) return { error: `A board holds ${MAX_STEPS} steps at most.` };
        const next: LiveBoardStep = { id: item.id, text, status: "todo", ...patch };
        if (!next.detail?.length) delete next.detail;
        if (!next.changed) delete next.changed;
        doc.steps.push(next);
        origin[item.id] = "model";
      }
      changed.push(item.id);
    }
  }
  if (raw.order !== undefined) {
    if (!Array.isArray(raw.order) || !raw.order.every(validId)) return { error: "order must be a list of step ids." };
    const rank = new Map((raw.order as string[]).map((id, i) => [id, i]));
    const listed = doc.steps.filter((s) => rank.has(s.id)).sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    let next = 0;
    doc.steps = doc.steps.map((s) => (rank.has(s.id) ? listed[next++] : s));
    changed.push("order");
  }
  const side = (key: "ideas" | "noticed"): string | undefined => {
    const list = raw[key];
    if (list === undefined) return undefined;
    if (!Array.isArray(list)) return `${key} must be a list.`;
    const have = [...(doc[key] ?? [])] as Array<{ id: string; text: string; from?: string }>;
    for (const item of list) {
      const text = clip(isRecord(item) ? item.text : item);
      if (!text) return `Every item in ${key} needs text.`;
      const id = isRecord(item) && validId(item.id) ? item.id : newId(key === "ideas" ? "idea" : "noticed");
      const from = key === "ideas" && isRecord(item) ? clip(item.from, 80) : "";
      const entry = { id, text, ...(from ? { from } : {}) };
      const at = have.findIndex((h) => h.id === id);
      if (at >= 0) have[at] = entry;
      else have.push(entry);
    }
    doc[key] = have.slice(-MAX_SIDE_ITEMS);
    changed.push(key);
    return undefined;
  };
  const sideError = side("ideas") ?? side("noticed");
  if (sideError) return { error: sideError };
  if (raw.links !== undefined) {
    if (!Array.isArray(raw.links)) return { error: "links must be a list." };
    const links = [...(doc.links ?? [])];
    for (const item of raw.links) {
      if (!isRecord(item) || !validId(item.from) || !validId(item.toTask)) return { error: "Every link needs from (a step id) and toTask (a task id)." };
      const link = { from: item.from, toTask: item.toTask, ...(validId(item.toStep) ? { toStep: item.toStep } : {}), ...(clip(item.label, 80) ? { label: clip(item.label, 80) } : {}) };
      const at = links.findIndex((l) => l.from === link.from && l.toTask === link.toTask && l.toStep === link.toStep);
      if (at >= 0) links[at] = link;
      else links.push(link);
    }
    doc.links = links.slice(-MAX_SIDE_ITEMS);
    changed.push("links");
  }
  if (raw.focus !== undefined) {
    if (!validId(raw.focus)) return { error: "focus must be a step id." };
    doc.focus = raw.focus;
    changed.push("focus");
  }
  const ids = new Set(doc.steps.map((s) => s.id));
  for (const s of doc.steps) for (const a of s.after ?? []) if (!ids.has(a) || a === s.id) return { error: `Step ${s.id} follows ${a}, which is not another step on the board.` };
  for (const l of doc.links ?? []) if (!ids.has(l.from)) return { error: `A link starts at ${l.from}, which is not a step on the board.` };
  if (doc.focus && !ids.has(doc.focus)) return { error: `There is no step ${doc.focus} to put the cursor on.` };
  if (!changed.length) return { error: "Nothing to draw: give board, steps, order, ideas, noticed, links, focus or title." };
  state.doc = doc;
  state.origin = origin;
  return { changed, ...(fixed.length ? { fixed } : {}), ...(scene ? { scene } : {}) };
}

/** Pin a note to a step or an edit. */
export function addNote(doc: LiveBoardDoc, note: { id: string; on: string; text: string; kind: "declined" | "late" | "info" }): void {
  const text = clip(note.text, 500);
  if (!text) return;
  doc.notes = [...(doc.notes ?? []).filter((n) => n.id !== note.id), { ...note, text }].slice(-MAX_NOTES);
}

/**
 * The doc as Canvas gets it: the saved doc with the board's own statuses laid over it (a held step reads "holding", a step
 * waiting for the owner "waiting_owner"), the cursor on the current step, and "complete" once the task has finished.
 */
export function renderDoc(state: LiveBoardState): LiveBoardDoc {
  const waiting = new Set(state.edits.filter((e) => e.state === "owner" && e.step).map((e) => e.step as string));
  const held = new Set(state.held);
  const doc: LiveBoardDoc = copyOf(state.doc);
  doc.steps = doc.steps.map((s) => (s.status === "done" || s.status === "skipped" ? s : waiting.has(s.id) ? { ...s, status: "waiting_owner" } : held.has(s.id) ? { ...s, status: "holding" } : s));
  const focus = currentStep(doc) ?? doc.steps.find((s) => s.status === "holding")?.id;
  if (focus) doc.focus = focus;
  else delete doc.focus;
  const film = filmFor(state);
  if (film.length) doc.film = film;
  if (state.said?.length) doc.said = copyOf(state.said);
  for (const key of ["ideas", "noticed", "notes", "links"] as const) if (!doc[key]?.length) delete doc[key];
  return doc;
}
