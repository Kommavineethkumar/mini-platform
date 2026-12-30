// The live board: the Agent's plan for one task, drawn as a frame on the team board and kept in step with it
// (docs/superpowers/specs/2026-12-11-live-board-design.md, section 10.3). The Agent owns the desired state (a
// `LiveBoardDoc`); Canvas owns the shapes. Everything here is pure: `planApply` turns a doc into one change to the
// board, `detect` reads people's edits off the board, `outline` reads a frame back as text. useLiveBoard.tsx does the
// rooms, the actions and the timing.
//
// Who made what is kept beside the board, in the team room `canvas-liveboard`, so the shape model does not change:
//
//   t:<task>  TaskEntry   the frame, step id -> shape, edge -> connector, the other shapes written (ideas, notes,
//                         marks, links), each with the sequence number and a checksum of the live board's last write;
//                         the pending edits with their marks; the notes pinned by a decline. One entry per task.
//   c:<task>  FocusEntry  the step the Agent is on, and when. Its own entry because it changes with every step and is
//                         a few bytes; removed when the task completes.
//
// So a running task is two entries and a finished one is one, with its connectors, edits and pins dropped.

import { chatBoard } from "./chatBoard";
import { cardWords, check, FILM_MAX, validFilm, type CardFace, type Cell, type Measure as CardMeasure, type Said, type Scene, type Step } from "@mini/boardkit";
import { validNow, type RunNow } from "./run";
import { COLLAB_LIMITS } from "@mini/types";
import { approxCardMeasure, CARD_FIELDS, cardOf, fieldWords, type CardField } from "./cards";
import { between } from "./fractional";
import { nodeSize, type Measure } from "./graph/measure";
import type { Graph, GraphColor, GraphEdge, GraphNode, NodeShape } from "./graph/types";
import { graphToBoard, refusalFor } from "./graphBoard";
import { cableKey, cardKey, layCards, steady, validPicture, type LivePicture } from "./liveboardCards";
import {
  attached, buildTree, CONNECTOR_STROKE, descendants, edgePos, isBox, isConnector, isOpaque, isPlaceholderBox, textOf, isShapeId, MAX_TEXT, removeOps,
  type BoxShape, type Connector, type Doc, type DocOp, type ParentId, type Rect, type Shape, type ShapeId, type Tree,
} from "./model";
import { cutText } from "./textLayout";
import { boxBounds, localMatrix, type Box } from "./transform";

export const LIVEBOARD_ROOM = "canvas-liveboard";
export const APPLY_ACTION = "canvas.liveboard.apply.v1";
export const READ_ACTION = "canvas.liveboard.read.v1";
/** The Agent's action that takes people's edits. */
export const EDITS_ACTION = "agent.run.board.v1";

// ---------------------------------------------------------------- the contract (spec 10.3)

export const STEP_STATUSES = ["todo", "doing", "done", "holding", "waiting_owner", "skipped"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];
export interface LiveStep {
  id: string; text: string; status: StepStatus;
  /** Step ids this one follows; omitted: it follows the previous step. */
  after?: string[];
  /** Lines shown when expanded. */
  detail?: string[];
  expanded?: boolean;
  /** The "Changed because…" mark. */
  changed?: string;
  /** The id of a person's shape this step takes over. */
  adopt?: string;
}
export const NOTE_KINDS = ["declined", "late", "info"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];
export interface LiveBoardDoc {
  v: 1;
  /** The run id: the frame's stable key. */
  task: string;
  title: string;
  owner?: string;
  /** The name of an agent from outside Mini (outside.ts). Absent: Mini's own Agent. */
  agent?: string;
  status: "active" | "complete";
  steps: LiveStep[];
  ideas?: Array<{ id: string; text: string; from?: string }>;
  noticed?: Array<{ id: string; text: string }>;
  /** `on` is a step id or an edit id. */
  notes?: Array<{ id: string; on: string; text: string; kind: NoteKind }>;
  links?: Array<{ from: string; toTask: string; toStep?: string; label?: string }>;
  /** The step the Agent's cursor sits on. */
  focus?: string;
  /** The whole picture: goal, parts, checks and thoughts (the board kit's description). With it, everything is drawn as cards. */
  board?: LivePicture;
  /** The board explained, scene by scene, and the Agent's newest answers to what the person said to the board (film.ts). */
  film?: Scene[];
  said?: Said[];
  /** How the run stands right now, on a chat's own board only (run.ts). */
  now?: RunNow;
}
export const VERDICTS = ["seen", "follow", "decline", "owner"] as const;
export type Verdict = (typeof VERDICTS)[number];
export interface Resolve { edit: string; verdict: Verdict; note?: string }
/** Which board a call is about: the shared board of a workspace or project, or with `session` (a chat's id) that chat's own. */
export interface BoardRef { ws?: string; prj?: string; session?: string }
export interface ApplyInput { doc: LiveBoardDoc; resolve?: Resolve[]; board?: BoardRef }
export interface ApplyOutput { applied: boolean; frame?: string; link?: string }
export interface ReadInput { task?: string; board?: BoardRef }
export interface ReadFrame { task: string; title: string; status: string; outline: string }
export interface ReadOutput { frames: ReadFrame[] }
export const EDIT_KINDS = ["add", "change", "remove", "connect", "disconnect"] as const;
export type EditKind = (typeof EDIT_KINDS)[number];
/** One person's edit, as `agent.run.board.v1` takes it. `before` and `after` are that person's writing: untrusted. */
export interface BoardEdit {
  id: string; by: { id: string; name: string }; at: number; kind: EditKind;
  step?: string; shape?: string; before?: string; after?: string; near?: string[];
  /** On a card of the picture: its id, and which of its fields was changed (none: its words, in a build without cards). */
  card?: string; field?: CardField;
}

export const MAX_STEPS = 150;
/** Ideas, noticed lines, notes and links, each. */
export const MAX_ASIDES = 50;
export const MAX_KEY = 64;
export const MAX_TITLE = 200;
/** Pending edits one task holds; past it nothing new is read until some are settled. */
export const MAX_PENDING = 40;
/** Notes a decline pinned that one task keeps (the oldest go first). */
export const MAX_PINS = 20;
/** The longest text of a person's that an edit carries. */
export const EDIT_TEXT = 2000;
const PIN_TEXT = 500;
/** An edit's `by.id` when the room cannot say who made it: the Agent takes no edit without one (spec 10.3). */
export const UNKNOWN_PERSON = "unknown";
/** The most edits one `agent.run.board.v1` call carries, and the longest edit id (the Agent's manifest). */
export const EDITS_PER_CALL = 200;
const EDIT_ID = /^[A-Za-z0-9._:-]{1,200}$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isKey = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_KEY && !/[\s>]/.test(v);
const isText = (v: unknown, max = MAX_TEXT): v is string => typeof v === "string" && v.length <= max;
const optText = (v: unknown, max = MAX_TEXT) => v === undefined || isText(v, max);
const isList = (v: unknown, max: number): v is unknown[] => Array.isArray(v) && v.length <= max;
const distinct = (keys: string[]) => new Set(keys).size === keys.length;

/** Why a value is not a doc the board can draw, or null when it is. */
export function validDoc(value: unknown): string | null {
  if (!isObj(value)) return "the doc is not an object";
  if (value.v !== 1) return "unknown doc version";
  if (!isKey(value.task)) return "the task id is missing or not usable";
  if (!isText(value.title, MAX_TITLE)) return "the title is missing or too long";
  if (!optText(value.owner, MAX_TITLE)) return "the owner is not a name";
  if (!optText(value.agent, MAX_TITLE)) return "the agent is not a name";
  if (value.status !== "active" && value.status !== "complete") return "unknown status";
  if (!isList(value.steps, MAX_STEPS)) return `the steps are missing or more than ${MAX_STEPS}`;
  for (const s of value.steps) {
    if (!isObj(s) || !isKey(s.id) || !isText(s.text)) return "a step has no id or text";
    if (!(STEP_STATUSES as readonly unknown[]).includes(s.status)) return `step ${s.id} has an unknown status`;
    if (s.after !== undefined && !(isList(s.after, MAX_STEPS) && s.after.every(isKey))) return `step ${s.id} follows something that is not a step id`;
    if (s.detail !== undefined && !(isList(s.detail, MAX_ASIDES) && s.detail.every((d) => isText(d)))) return `step ${s.id} has detail that is not lines of text`;
    if (s.expanded !== undefined && typeof s.expanded !== "boolean") return `step ${s.id} is neither expanded nor collapsed`;
    if (!optText(s.changed) || !optText(s.adopt, MAX_KEY)) return `step ${s.id} has a mark that is not text`;
  }
  if (!distinct((value.steps as LiveStep[]).map((s) => s.id))) return "two steps share an id";
  const asides: Array<[string, (x: Record<string, unknown>) => boolean]> = [
    ["ideas", (x) => isText(x.text) && optText(x.from, MAX_TITLE)],
    ["noticed", (x) => isText(x.text)],
    ["notes", (x) => isText(x.text) && isText(x.on, 256) && (NOTE_KINDS as readonly unknown[]).includes(x.kind)],
  ];
  for (const [name, ok] of asides) {
    const list = value[name];
    if (list === undefined) continue;
    if (!isList(list, MAX_ASIDES) || !list.every((x) => isObj(x) && isKey(x.id) && ok(x))) return `the ${name} are not usable`;
    if (!distinct((list as Array<{ id: string }>).map((x) => x.id))) return `two ${name} share an id`;
  }
  if (value.links !== undefined && !(isList(value.links, MAX_ASIDES) && value.links.every((l) => isObj(l) && isKey(l.from) && isKey(l.toTask) && (l.toStep === undefined || isKey(l.toStep)) && optText(l.label, MAX_TITLE)))) return "the links are not usable";
  if (value.focus !== undefined && !isKey(value.focus)) return "the focus is not a step id";
  if (value.board !== undefined) return validPicture(value.board);
  return null;
}

/** The verdicts of an apply that are usable; the rest are dropped. */
export function readResolves(value: unknown): Resolve[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((r): Resolve[] => (isObj(r) && isText(r.edit, 256) && r.edit && (VERDICTS as readonly unknown[]).includes(r.verdict)
    ? [{ edit: r.edit, verdict: r.verdict as Verdict, ...(isText(r.note) && r.note.trim() ? { note: r.note } : {}) }] : []));
}

/**
 * Whether a call's `board` names the board that is open: `here.board` is the chat board on screen, absent or null for the
 * shared one. Absent, or with nothing in it: the shared board. A chat's board is only ever meant by its chat's id.
 */
export function boardIsHere(board: unknown, here: { workspace: string; project?: string | null; board?: string | null }): boolean {
  const shared = !here.board;
  if (board === undefined || board === null) return shared;
  if (!isObj(board)) return false;
  // With a chat, `ws` says nothing here: the Agent sends one that no Canvas from before chats had boards takes for its own (CONTRACT).
  if (board.session !== undefined) return !shared && chatBoard(board.session) === here.board;
  if (board.ws !== undefined && board.ws !== here.workspace) return false;
  if (!shared) return false;
  return board.prj === undefined || board.prj === (here.project ?? undefined);
}

// ---------------------------------------------------------------- the bookkeeping room

/**
 * One shape the live board wrote: its id, the last sequence number written or read, a checksum of the content
 * at that sequence (`sumOf`), and 1 once a person has moved it (it then stays where they put it).
 */
export type Wrote = [id: ShapeId, seq: number, sum: number, pinned?: 1];
export type EditMark = "new" | "seen" | "owner";
export interface PendingEdit { mark: EditMark; edit: BoardEdit; /** 1 once the Agent has taken it. */ sent?: 1 }
/** A note a decline pinned: to a step of the flow, or to a person's shape. */
export interface Pin { text: string; step?: string; shape?: ShapeId; at: number; /** A card of the picture, and what the person had put there. */ card?: string; said?: string }
export interface TaskEntry {
  v: 1; kind: "task";
  frame: Wrote;
  title: string; owner?: string; agent?: string; status: "active" | "complete";
  /** Step id to its shape, in the doc's order. */
  steps: Record<string, Wrote>;
  /** "<from step>><to step>" (and "note:<key>") to its connector. Dropped when the task completes. */
  lines?: Record<string, Wrote>;
  /** The rest: "i:<idea>", "n:<noticed>", "o:<note>", "d:<edit>" (a pinned note), "m:<edit>" (a mark), "l:<link>", "k:<card>", "h:<heading>". */
  extra?: Record<string, Wrote>;
  /** People's shapes in the frame that have been settled, so they are not read as new again. */
  known?: ShapeId[];
  edits?: Record<string, PendingEdit>;
  pins?: Record<string, Pin>;
  /** Which column and row each part of the picture stands in, so that a change does not shuffle them. */
  cells?: Record<string, Cell>;
  /** Set while a drawing is under way: what it says of a shape may not be on the board yet. */
  drawing?: 1;
}
export interface FocusEntry { v: 1; kind: "focus"; step: string; at: number }
/** The film of one task, kept apart from its shapes: an entry holds only so much. `at`: when it last changed. */
export interface FilmEntry { v: 1; kind: "film"; at: number; scenes: Scene[]; said?: Said[] }
/** What an agent from outside Mini has described on a board so far (outside.ts): its later calls hold only what changed. A Canvas from before it leaves the entry alone. */
export interface OutsideEntry { v: 1; kind: "outside"; agent: string; title: string; board: LivePicture & { steps?: Step[] }; done?: 1 }
/** How the run stood when the Agent last said so. `at`: when that was. */
export interface NowEntry { v: 1; kind: "now"; at: number; now: RunNow }
export type LiveEntry = TaskEntry | FocusEntry | FilmEntry | OutsideEntry | NowEntry;

export const taskKey = (task: string): string => `t:${task}`;
export const focusKey = (task: string): string => `c:${task}`;
export const filmKey = (task: string): string => `f:${task}`;
export const nowKey = (task: string): string => `n:${task}`;
export const outsideKey = (task: string): string => `d:${task}`;
export const taskOfKey = (key: string): string | null => (key.startsWith("t:") ? key.slice(2) : null);
export const isTaskEntry = (v: unknown): v is TaskEntry => isObj(v) && v.kind === "task";
export const isFilmEntry = (v: unknown): v is FilmEntry => isObj(v) && v.kind === "film";
export const isNowEntry = (v: unknown): v is NowEntry => isObj(v) && v.kind === "now";
export const isOutsideEntry = (v: unknown): v is OutsideEntry => isObj(v) && v.kind === "outside";
/** A teammate's Canvas may have written it: only a description that the kit finds sound is drawn from. */
export const isDescription = (v: unknown): boolean => {
  if (!isObj(v)) return false;
  const { kit: _look, ...said } = unmade(v); // its look is asked in validPicture; an agent does not describe it
  return check({ title: "Board", ...said }, undefined, Array.isArray(v.objects) ? v.objects : []).length === 0 && validPicture(v) === null;
};
export const isFocusEntry = (v: unknown): v is FocusEntry => isObj(v) && v.kind === "focus";

const isWrote = (v: unknown): v is Wrote => Array.isArray(v) && v.length >= 3 && v.length <= 4 && isShapeId(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
const wroteMap = (v: unknown): boolean => v === undefined || (isObj(v) && Object.values(v).every(isWrote));

const MAX_SAID = 6;
const validSaid = (v: unknown): boolean => v === undefined || (isList(v, MAX_SAID) && v.every((x) => isObj(x) && isKey(x.id) && isText(x.text, FILM_MAX.answer) && Number.isFinite(x.at) && (x.show === undefined || (isList(x.show, FILM_MAX.show) && x.show.every(isKey)))));
/** The film of a doc, as it is kept. A film that cannot be played is left out: the board is drawn all the same. */
export function filmOfDoc(doc: Pick<LiveBoardDoc, "film" | "said">, was: FilmEntry | undefined, now: number): FilmEntry | null {
  if (!doc.film?.length || validFilm(doc.film) !== null) return null;
  const next = { scenes: doc.film, ...(doc.said?.length && validSaid(doc.said) ? { said: doc.said } : {}) };
  return { v: 1, kind: "film", at: was && JSON.stringify({ scenes: was.scenes, ...(was.said ? { said: was.said } : {}) }) === JSON.stringify(next) ? was.at : now, ...next };
}

/** The room's `validate`: why an entry is refused, or null. */
export function validEntry(id: string, value: unknown): string | null {
  if (!isObj(value) || value.v !== 1) return "unknown live board entry";
  if (value.kind === "focus") return id.startsWith("c:") && isKey(value.step) && Number.isFinite(value.at) ? null : "not a focus entry";
  if (value.kind === "film") return id.startsWith("f:") && Number.isFinite(value.at) && validFilm(value.scenes) === null && validSaid(value.said) ? null : "not a film entry";
  if (value.kind === "now") return id.startsWith("n:") && Number.isFinite(value.at) && validNow(value.now) ? null : "not a now entry";
  if (value.kind === "outside") return id.startsWith("d:") && isText(value.agent, MAX_TITLE) && isText(value.title, MAX_TITLE) && isDescription(value.board) ? null : "not a description";
  if (value.kind !== "task" || !id.startsWith("t:")) return "unknown live board entry";
  if (!isWrote(value.frame) || !isText(value.title, MAX_TITLE) || !optText(value.owner, MAX_TITLE) || !optText(value.agent, MAX_TITLE)) return "not a task entry";
  if (value.status !== "active" && value.status !== "complete") return "not a task entry";
  if (!isObj(value.steps) || !wroteMap(value.steps) || !wroteMap(value.lines) || !wroteMap(value.extra)) return "not a task entry";
  if (value.known !== undefined && !(Array.isArray(value.known) && value.known.every(isShapeId))) return "not a task entry";
  if (value.edits !== undefined && !(isObj(value.edits) && Object.values(value.edits).every((e) => isObj(e) && isObj(e.edit) && typeof e.mark === "string"))) return "not a task entry";
  if (value.cells !== undefined && !(isObj(value.cells) && Object.values(value.cells).every((c) => Array.isArray(c) && c.length === 2 && c.every((n) => Number.isInteger(n) && n >= 0 && n < 100)))) return "not a task entry";
  if (value.pins !== undefined && !(isObj(value.pins) && Object.values(value.pins).every((p) => isObj(p) && isText(p.text)))) return "not a task entry";
  return null;
}

/** Without the marks Mini keeps on each card, which no description may hold. */
const unmade = (v: Record<string, unknown>): Record<string, unknown> => JSON.parse(JSON.stringify(v, (k, x: unknown) => (k === "made" ? undefined : x))) as Record<string, unknown>;

/** FNV-1a over the text: small enough to keep per shape, and enough to tell "what I wrote" from "what is there". */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
const endKey = (e: Connector["from"]): string => (attached(e) ? e.shape : "-");
/**
 * What of a shape a person's edit changes: a box's writing (and a card's fields), a connector's two ends and its label. Where it sits is not
 * part of it. A kind this build does not know has no writing it can vouch for, so only its kind and parent count.
 */
export const sumOf = (s: Shape): number => {
  if (isOpaque(s)) return hash(`${s.kind}|${s.parent.id}|${s.parent.pos}`);
  if (isBox(s) && s.card) { const { made: _made, ...card } = s.card as Record<string, unknown>; return hash(`${s.text ?? ""}|${steady(card)}`); }
  return hash(isConnector(s) ? `${endKey(s.from)}>${endKey(s.to)}|${s.text ?? ""}` : s.text ?? "");
};

const everyWrote = (e: TaskEntry): Wrote[] => [e.frame, ...Object.values(e.steps), ...Object.values(e.lines ?? {}), ...Object.values(e.extra ?? {})];
/** The ids of everything the live board wrote for a task. */
export const writtenIds = (e: TaskEntry): Set<ShapeId> => new Set(everyWrote(e).map((w) => w[0]));

// ---------------------------------------------------------------- how a doc reads on the board

export const STATUS_WORD: Record<StepStatus, string> = {
  todo: "Not started", doing: "In progress", done: "Done", holding: "Holding", waiting_owner: "Waiting for the owner", skipped: "Skipped",
};
const STATUS_LOOK: Record<StepStatus, { shape: NodeShape; color: GraphColor }> = {
  todo: { shape: "rect", color: "neutral" }, doing: { shape: "rect", color: "progress" }, done: { shape: "rect", color: "ok" },
  holding: { shape: "hexagon", color: "private" }, waiting_owner: { shape: "hexagon", color: "danger" }, skipped: { shape: "pill", color: "neutral" },
};
const NOTE_LEAD: Record<NoteKind, string> = { declined: "Not taken: ", late: "Too late to change: ", info: "" };
const NOTE_COLOR: Record<NoteKind, GraphColor> = { declined: "danger", late: "progress", info: "neutral" };
export const MARK_TEXT: Record<Exclude<EditMark, "new">, string> = { seen: "Seen", owner: "Waiting for the owner" };

/** The lines the board adds under a step's own text: its status in words (never colour alone), why it changed, its detail. */
function stepMarks(s: LiveStep): string[] {
  const out = [`[${STATUS_WORD[s.status]}]`];
  if (s.changed?.trim()) out.push(`Changed because: ${s.changed.trim()}`);
  const detail = (s.detail ?? []).filter((d) => d.trim());
  if (s.expanded) for (const d of detail) out.push(`· ${d.trim()}`);
  else if (detail.length) out.push(`+ ${detail.length} ${detail.length === 1 ? "detail" : "details"}`);
  return out;
}
export const stepLabel = (s: LiveStep): string => cutText([s.text.trim() || "Step", ...stepMarks(s)].join("\n"), MAX_TEXT);
/** A step's text as a person left it, without the lines the board added. */
export function ownText(text: string, s: LiveStep | undefined): string {
  if (!s) return text;
  const marks = new Set(stepMarks(s));
  return text.split("\n").filter((l) => !marks.has(l)).join("\n");
}
/** A step as a card of the picture. */
function stepFace(s: LiveStep, n: number, why: string | undefined): CardFace {
  const state = ({ todo: "todo", doing: "doing", done: "done", holding: "hold", waiting_owner: "wait", skipped: undefined } as const)[s.status], detail = (s.detail ?? []).map((d) => d.trim()).filter(Boolean);
  const note = [s.status === "skipped" ? `${STATUS_WORD.skipped}.` : "", ...(s.expanded ? detail : detail.length ? [`+ ${detail.length} ${detail.length === 1 ? "detail" : "details"}`] : [])].filter(Boolean).join(" ");
  const changed = why ?? s.changed?.trim();
  return { as: "step", id: s.id, title: s.text.trim() || "Step", n, ...(state ? { state } : {}), ...(note ? { note } : {}), ...(changed ? { why: changed } : {}) };
}
/** How the Agent looks on the goal: at work, asking, held up or done. */
const moodOf = (d: LiveBoardDoc): CardFace["mood"] => {
  const has = (s: StepStatus) => d.steps.some((x) => x.status === s);
  return d.status === "complete" || (d.steps.length > 0 && d.steps.every((s) => s.status === "done" || s.status === "skipped")) ? "done" : has("waiting_owner") ? "ask" : has("holding") ? "stop" : "work";
};
/** The frame's name: the Agent's mark first, so it reads as the Agent's at any zoom. */
export const frameLabel = (d: Pick<LiveBoardDoc, "title" | "owner" | "agent" | "status">): string =>
  cutText([`${d.agent?.trim() || "Agent"} · ${d.title.trim() || "Task"}`, ...(d.owner?.trim() ? [`for ${d.owner.trim()}`] : []), ...(d.status === "complete" ? ["Complete"] : [])].join(" · "), MAX_TEXT);

// ---------------------------------------------------------------- placing

/** Room kept between a new frame and what is already on the board. */
export const FRAME_GAP = 80;
const PAD = 24;
const NOTE_GAP = 16;
const MARK_H = 22;

const overlaps = (a: Rect, b: Rect, gap: number): boolean => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/**
 * The drawn bounds of top-level boxes (a frame stands for what it holds). A placeholder for
 * a kind this build does not know takes up its space too, so nothing new lands on it; one with no box has none to give.
 */
export function topRects(doc: Doc, tree: Tree, skip: ReadonlySet<ShapeId> = new Set()): Rect[] {
  const out: Rect[] = [];
  for (const id of tree.children.get("root") ?? []) {
    const s = doc.get(id);
    if (skip.has(id)) continue;
    const box = isBox(s) ? s : isPlaceholderBox(s) ? s as unknown as Box : undefined;
    if (box) out.push(boxBounds(localMatrix(box), box.w, box.h));
  }
  return out;
}

/**
 * Where a new frame of `size` goes: right of `beside` when there is one (the frame of a task it links to), else right
 * of everything, and from there further right until it stands clear of every box by `FRAME_GAP`. An empty board: the origin.
 */
export function freeSpot(rects: readonly Rect[], size: { w: number; h: number }, beside?: Rect): { x: number; y: number } {
  if (!rects.length) return { x: 0, y: 0 };
  let x: number, y: number;
  if (beside) { x = beside.x + beside.w + FRAME_GAP; y = beside.y; }
  else { x = Math.max(...rects.map((r) => r.x + r.w)) + FRAME_GAP; y = Math.min(...rects.map((r) => r.y)); }
  for (let turn = 0; turn <= rects.length; turn++) {
    const hit = rects.filter((r) => overlaps({ x, y, ...size }, r, FRAME_GAP - 1));
    if (!hit.length) break;
    x = Math.max(...hit.map((r) => r.x + r.w)) + FRAME_GAP;
  }
  return { x: Math.round(x), y: Math.round(y) };
}

// ---------------------------------------------------------------- reconcile

export interface ApplyContext {
  /** The board as it is. */
  board: Doc;
  entry: TaskEntry | undefined;
  /** The other tasks on this board, by task id: for links and for placing beside one. */
  others: ReadonlyMap<string, TaskEntry>;
  /** A new shape id each call. */
  nextId: () => ShapeId;
  measure?: Measure;
  /** The width of a card's words as this screen draws them. */
  cardMeasure?: CardMeasure;
  /** A person's write to this shape is still being saved: nothing is written over it, and the next look reads it. */
  saving?: (id: ShapeId) => boolean;
  now: number;
}
export interface ApplyPlan {
  ok: true;
  /** For one `transact`: the whole reconcile is one undoable change. Empty when the board already matches. */
  ops: DocOp[];
  /** The entry to keep once the ops are written, its sequence numbers still those of the last write (`stamp` sets them). */
  entry: TaskEntry;
  frame: ShapeId;
}
export type ApplyResult = ApplyPlan | { ok: false; message: string };

const clip = (s: string, max: number): string => (s.length <= max ? s : s.slice(0, max));
/** The edits that hold a shape as a person left it until the Agent has answered. */
const HOLDS: ReadonlySet<EditKind> = new Set<EditKind>(["change", "remove", "disconnect"]);

/** New words on a cable that the live board drew: they stay on it until the Agent has answered, as a card's do. */
const relabelled = (e: BoardEdit, mine: ReadonlySet<string>): boolean => e.kind === "connect" && e.after !== undefined && !!e.shape && mine.has(e.shape);

interface Aside { key: string; text: string; color: GraphColor; step?: string; shape?: ShapeId; /** The same as a card, for a board with a picture. */ face?: Omit<CardFace, "id"> }
/** What the Agent says beside a card that a person holds. */
const UNANSWERED = "Changed, not answered before the task ended";
const SUGGESTS = "The agent suggests: ", TAKES_AWAY = "The agent wants to take this away";

/** Hands out positions in a parent of the board, each in front of the last. */
function frontsOf(doc: Doc, tree: Tree): (parent: ParentId) => string {
  const last = new Map<ParentId, string>();
  return (parent) => {
    const prev = last.get(parent);
    const pos = prev ? between(prev, null) : tree.children.has(parent) ? edgePos(doc, tree, parent, "front") : between(null, null);
    last.set(parent, pos);
    return pos;
  };
}

const sameEnds = (a: Connector, from: ShapeId, to: ShapeId): boolean => attached(a.from) && attached(a.to) && a.from.shape === from && a.to.shape === to;

/** What of `want` differs from `cur`, leaving alone what the live board does not own on this shape. */
function patchOf(cur: Shape, want: Shape, keep: { place?: boolean; text?: boolean; kind?: boolean }): Partial<Shape> | null {
  const patch: Record<string, unknown> = {};
  if (isConnector(cur) && isConnector(want)) {
    const [f, t] = [want.from, want.to];
    if (attached(f) && attached(t) && !sameEnds(cur, f.shape, t.shape)) { patch.from = f; patch.to = t; }
    if (cur.fromHead !== want.fromHead) patch.fromHead = want.fromHead;
    if (cur.toHead !== want.toHead) patch.toHead = want.toHead;
    if (!keep.text && want.text !== undefined && (cur.text ?? "") !== want.text) patch.text = want.text;
    if (cur.cable !== want.cable) patch.cable = want.cable;
  } else if (isBox(cur) && isBox(want)) {
    if (!keep.kind && cur.kind !== want.kind) patch.kind = want.kind;
    if (!keep.place) for (const k of ["x", "y"] as const) if (cur[k] !== want[k]) patch[k] = want[k];
    if (!keep.text) {
      for (const k of ["w", "h"] as const) if (cur[k] !== want[k]) patch[k] = want[k];
      if (want.text !== undefined && cur.text !== want.text) patch.text = want.text;
      if (sumOf(cur) !== sumOf(want) && steady(cur.card) !== steady(want.card)) patch.card = want.card;
    }
    for (const k of ["fill", "stroke"] as const) if (cur[k] !== want[k]) patch[k] = want[k];
  } else return null;
  return Object.keys(patch).length ? (patch as Partial<Shape>) : null;
}

/**
 * The one change that makes the frame of `doc.task` match `doc`, with the verdicts in `resolves` carried out.
 *
 * It touches only what the live board wrote for the task (the entry lists it), a shape a step adopts, and, for a
 * decline, the connectors that wired a person's shape into the flow. A step a person moved stays where they put it;
 * a shape with an edit that is not settled yet stays as that person left it; a verdict for an edit that is not
 * pending is ignored. Nothing is written when the board has no room for all of it.
 */
export function planApply(doc: LiveBoardDoc, resolves: readonly Resolve[], ctx: ApplyContext): ApplyResult {
  const { board } = ctx, old = ctx.entry;
  const edits: Record<string, PendingEdit> = { ...(old?.edits ?? {}) };
  let pins: Record<string, Pin> = { ...(old?.pins ?? {}) };
  const known = new Set<ShapeId>(old?.known ?? []);
  const mine = old ? writtenIds(old) : new Set<ShapeId>();
  const stepById = new Map(doc.steps.map((s) => [s.id, s]));
  const unwire = new Set<ShapeId>(), unsaid = new Set<ShapeId>();
  const picture = doc.board, cards = new Set(picture ? ["goal", "decision", ...picture.picture.parts.map((p) => p.id), ...(picture.checks?.items ?? []).map((c) => c.id), ...(picture.thinking ?? []).map((t) => t.id)] : []);
  /** Why a card reads as it does: a note on it, or the reason for a no. By its key in the books, "s:" for a step. */
  const whys = new Map<string, string>();

  for (const r of resolves) {
    const p = edits[r.edit];
    if (!p) continue;
    if (r.verdict === "seen" || r.verdict === "owner") { edits[r.edit] = { ...p, mark: r.verdict }; continue; }
    delete edits[r.edit];
    const e = p.edit, shape = isShapeId(e.shape) ? e.shape : undefined;
    if (shape && (e.kind === "add" || e.kind === "connect") && !mine.has(shape)) known.add(shape);
    if (r.verdict !== "decline") continue;
    if (shape && relabelled(e, mine)) unsaid.add(shape);
    if (shape && e.kind === "add") {
      // Out of the flow, and the shape stays: the lines people drew between it and the Agent's shapes go.
      for (const [id, s] of board) {
        if (!isConnector(s) || mine.has(id) || !attached(s.from) || !attached(s.to)) continue;
        if ((s.from.shape === shape && mine.has(s.to.shape)) || (s.to.shape === shape && mine.has(s.from.shape))) unwire.add(id);
      }
    } else if (shape && e.kind === "connect" && !mine.has(shape) && board.has(shape)) { unwire.add(shape); known.delete(shape); }
    const text = r.note?.trim();
    if (!text) continue;
    const near = e.near?.[0], card = e.card ?? (e.step || (near && stepById.has(near)) ? undefined : near && cards.has(near) ? near : undefined), step = e.step ?? near;
    if (card) pins[r.edit] = { text: clip(text, PIN_TEXT), card, at: ctx.now, ...(e.field && e.after ? { said: clip(e.after, MAX_TITLE) } : {}) };
    else if (e.kind === "add" && shape) pins[r.edit] = { text: clip(text, PIN_TEXT), shape, at: ctx.now };
    else if (step) pins[r.edit] = { text: clip(text, PIN_TEXT), step, at: ctx.now };
  }

  const done = doc.status === "complete";
  const pending = done ? [] : Object.entries(edits);
  const held = new Set<ShapeId>();
  for (const [, p] of pending) if (isShapeId(p.edit.shape) && (HOLDS.has(p.edit.kind) || relabelled(p.edit, mine))) held.add(p.edit.shape);
  if (ctx.saving) for (const id of mine) if (ctx.saving(id)) held.add(id);
  // A task that ends with a change to a card unanswered leaves the card as the person has it, and says so.
  const unanswered = new Set<ShapeId>();
  if (done && doc.board) for (const p of Object.values(edits)) if (p.edit.card && HOLDS.has(p.edit.kind) && isShapeId(p.edit.shape) && board.has(p.edit.shape)) { held.add(p.edit.shape); unanswered.add(p.edit.shape); }
  // A peer can rewrite a held step while the look for edits is being saved. In that case even a colour
  // update would replace their author and sequence before the next look, so leave that shape alone.
  const heldSums = new Map<ShapeId, number>();
  if (old && held.size) for (const [id, , sum] of everyWrote(old)) if (held.has(id)) heldSums.set(id, sum);
  /** A written shape that is on the board, or is held away from it by an unsettled edit. */
  const kept = (w: Wrote | undefined): ShapeId | undefined => (w && (board.has(w[0]) || held.has(w[0])) ? w[0] : undefined);

  // The frame, the steps and what goes with them, as one graph: the board's own layout places them.
  const adopted = new Set<ShapeId>();
  const taken = new Set<ShapeId>(mine);
  const ids: ShapeId[] = [];
  const nodeIds = new Map<string, ShapeId>();
  const frameId = old && board.has(old.frame[0]) ? old.frame[0] : ctx.nextId();
  ids.push(frameId);
  const nodes: GraphNode[] = [], edges: GraphEdge[] = [], edgeKeys: string[] = [];
  const node = (id: string, shape: ShapeId, n: Omit<GraphNode, "id" | "group">) => { nodes.push({ id, group: "f", ...n }); nodeIds.set(id, shape); ids.push(shape); };

  const drawn = new Map<string, ShapeId>();
  for (const s of doc.steps) {
    let id = kept(old?.steps[s.id]);
    if (id && !board.has(id)) continue; // removed by a person, and the Agent has not answered yet: it stays away
    if (!id && isShapeId(s.adopt) && isBox(board.get(s.adopt)) && board.get(s.adopt)?.kind !== "frame" && !taken.has(s.adopt)) { id = s.adopt; adopted.add(id); }
    id ??= ctx.nextId();
    taken.add(id);
    drawn.set(s.id, id);
    node(`s:${s.id}`, id, { label: stepLabel(s), ...STATUS_LOOK[s.status] });
  }
  doc.steps.forEach((s, i) => {
    const before = s.after ?? doc.steps.slice(Math.max(0, i - 1), i).map((p) => p.id);
    for (const a of new Set(before)) {
      if (a === s.id || !drawn.has(a) || !drawn.has(s.id)) continue;
      edges.push({ from: `s:${a}`, to: `s:${s.id}` });
      edgeKeys.push(`${a}>${s.id}`);
    }
  });

  /** Whether the Agent has drawn a card again since a no was pinned to it: what the card says then is newer than the no. */
  const drawnAt = new Map(picture ? [...picture.picture.parts, ...(picture.checks?.items ?? []), ...(picture.thinking ?? [])].map((c) => [cardKey(c.id), c.made?.at ?? 0]) : []);
  const since = (on: string, pin: Pin | undefined): boolean => pin !== undefined && (drawnAt.get(on) ?? 0) > pin.at;
  const noTo = (text: string, said: string | undefined): string => `${said ? NOTE_LEAD.declined.replace(": ", ` (${said}): `) : NOTE_LEAD.declined}${text}`;
  const asides: Aside[] = [];
  for (const x of doc.ideas ?? []) asides.push({ key: `i:${x.id}`, text: `Idea${x.from?.trim() ? ` from ${x.from.trim()}` : ""}: ${x.text}`, color: "private", face: { as: "thought", kind: "idea", title: "Idea", note: x.text, ...(x.from?.trim() ? { by: x.from.trim() } : {}) } });
  for (const x of doc.noticed ?? []) asides.push({ key: `n:${x.id}`, text: `Noticed along the way: ${x.text}`, color: "neutral", face: { as: "thought", kind: "noticed", title: "Noticed along the way", note: x.text } });
  const answered = new Set<string>();
  for (const n of doc.notes ?? []) {
    const pin = pins[n.on], of = edits[n.on]?.edit;
    if (pin || of) answered.add(n.on);
    const step = stepById.has(n.on) ? n.on : pin?.step ?? (of && of.kind !== "add" ? of.step ?? of.near?.[0] : undefined);
    const shape = stepById.has(n.on) ? undefined : pin?.shape ?? (of?.kind === "add" && isShapeId(of.shape) ? of.shape : undefined);
    const on = picture && (step ? `s:${step}` : cards.has(n.on) ? cardKey(n.on) : pin?.card ? cardKey(pin.card) : of?.card ? cardKey(of.card) : undefined);
    if (on) { if (!since(on, pin)) whys.set(on, n.kind === "declined" ? noTo(n.text, pin?.said) : `${NOTE_LEAD[n.kind]}${n.text}`); continue; }
    asides.push({ key: `o:${n.id}`, text: `${NOTE_LEAD[n.kind]}${n.text}`, color: NOTE_COLOR[n.kind], face: { as: "thought", kind: "thought", title: NOTE_LEAD[n.kind].replace(": ", "") || "Note", note: n.text }, ...(step ? { step } : {}), ...(shape ? { shape } : {}) });
  }
  // A decline's own note stands until the doc carries a note on that edit, or what it was pinned to is gone.
  for (const [edit, p] of Object.entries(pins)) {
    const there = p.card ? cards.has(p.card) : p.shape ? board.has(p.shape) : !!p.step && drawn.has(p.step);
    if (!there && !answered.has(edit)) { delete pins[edit]; continue; }
    if (answered.has(edit)) continue;
    if (picture && !p.shape) { const on = p.card ? cardKey(p.card) : `s:${p.step}`; if (!since(on, p)) whys.set(on, noTo(p.text, p.said)); continue; }
    asides.push({ key: `d:${edit}`, text: `${NOTE_LEAD.declined}${p.text}`, color: "danger", ...(p.step ? { step: p.step } : {}), ...(p.shape ? { shape: p.shape } : {}) });
  }
  pins = Object.fromEntries(Object.entries(pins).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_PINS));

  const beside: Aside[] = [];
  const extraIds = new Map<string, ShapeId>();
  const extraId = (key: string): ShapeId => {
    const id = kept(old?.extra?.[key]) ?? ctx.nextId();
    extraIds.set(key, id);
    return id;
  };
  for (const a of asides) {
    if (a.shape) { if (isBox(board.get(a.shape))) beside.push(a); continue; }
    const id = extraId(a.key);
    if (!board.has(id) && held.has(id)) continue;
    node(a.key, id, { label: a.text, shape: "sticky", color: a.color });
    if (picture) continue;
    if (a.step && drawn.has(a.step)) { edges.push({ from: `s:${a.step}`, to: a.key, line: "dashed", head: "none" }); edgeKeys.push(`note:${a.key}`); }
  }

  // The cables between the parts, in the same books as the connectors between the steps.
  const kinds = new Map<string, string>(), sayings = new Map<string, string>();
  const layout = picture && layCards({
    picture, mood: moodOf(doc), ...(old?.cells ? { cells: old.cells } : {}), measure: ctx.cardMeasure ?? approxCardMeasure,
    steps: doc.steps.flatMap((s, i) => (drawn.has(s.id) ? [{ key: `s:${s.id}`, card: stepFace(s, i + 1, whys.get(`s:${s.id}`)) }] : [])),
    thoughts: asides.flatMap((a) => (a.face && extraIds.has(a.key) && nodeIds.has(a.key) ? [{ key: a.key, card: { ...a.face, id: a.key } }] : [])),
  });
  for (const item of layout?.items ?? []) {
    if (nodeIds.has(item.key)) continue;
    const id = extraId(item.key);
    if (!board.has(id) && held.has(id)) continue; // removed by a person, and not answered yet
    nodeIds.set(item.key, id);
    ids.push(id);
  }
  for (const l of layout?.links ?? []) {
    if (!nodeIds.has(cardKey(l[0])) || !nodeIds.has(cardKey(l[1]))) continue;
    const key = cableKey(l[0], l[1]);
    edges.push({ from: cardKey(l[0]), to: cardKey(l[1]) });
    edgeKeys.push(key);
    kinds.set(key, l[2] ?? "flow");
    if (l[3] !== undefined) sayings.set(key, l[3]);
  }
  for (const { from, to } of layout?.stops ?? []) {
    if (!nodeIds.has(from) || !nodeIds.has(to)) continue;
    edges.push({ from, to });
    edgeKeys.push(`${from}>${to.slice(2)}`);
    kinds.set(edgeKeys[edgeKeys.length - 1], "stop");
  }

  // The connectors, in the order the graph draws them. One a person removed stays away until the Agent has answered.
  const lines: Record<string, Wrote> = {};
  const lineIds: ShapeId[] = [];
  const graphEdges: GraphEdge[] = [];
  const lineKeys: string[] = [];
  edges.forEach((e, i) => {
    const key = edgeKeys[i] ?? "", was = old?.lines?.[key];
    let id = kept(was);
    if (id && !board.has(id)) return;
    if (!id) {
      // Bookkeeping that lost a connector (a finished task drawn again) takes the one that already joins the two.
      const from = nodeIds.get(e.from), to = nodeIds.get(e.to);
      for (const [cid, s] of board) if (from && to && isConnector(s) && !taken.has(cid) && sameEnds(s, from, to)) { id = cid; break; }
    }
    id ??= ctx.nextId();
    taken.add(id);
    graphEdges.push(e);
    lineKeys.push(key);
    lineIds.push(id);
    lines[key] = [id, was?.[0] === id ? was[1] : 0, 0];
  });
  ids.push(...lineIds);

  // The board without this task's shapes: what the layout must fit beside, and what the room's cap counts.
  const rest = new Map(board);
  for (const id of [...mine, ...adopted]) rest.delete(id);
  const restTree = buildTree(rest);
  const graph: Graph = { direction: "TB", nodes, edges: graphEdges, groups: [{ id: "f", label: frameLabel(doc) }] };
  let next = 0;
  const placed = layout ? undefined : graphToBoard(graph, {
    doc: rest, tree: restTree, parent: "root", anchor: { x: 0, y: 0 }, align: "top-left", nextId: () => ids[next++] ?? ctx.nextId(),
    ...(ctx.measure ? { measure: ctx.measure } : {}),
  }, { groupPad: PAD });
  // The picture's own layout asks for room as the graph's does: every box, every line and the frame.
  const full = layout && refusalFor(rest.size, ids.length);
  if (full) return { ok: false, message: full.message };
  if (placed && !placed.ok) return { ok: false, message: placed.message };

  const want = new Map<ShapeId, Shape>();
  for (const op of placed?.ops ?? []) if (op.op === "create") want.set(op.id, op.shape);
  const tree = buildTree(board);
  const front = frontsOf(board, tree);
  if (layout) {
    let last: string | null = null;
    const inFrame = () => { last = between(last, null); return { id: frameId, pos: last }; };
    want.set(frameId, { kind: "frame", parent: { id: "root", pos: front("root") }, x: 0, y: 0, w: layout.w, h: layout.h, rot: 0, fill: "neutral", stroke: "neutral", text: frameLabel(doc) });
    for (const { key, card, heading, ...at } of layout.items) {
      const id = nodeIds.get(key);
      if (!id) continue;
      if (!card) { want.set(id, { kind: "text", parent: inFrame(), ...at, rot: 0, fill: "none", stroke: "none", text: heading ?? "" }); continue; }
      const step = key.startsWith("s:") ? stepById.get(card.id) : undefined, why = whys.get(key), face = why && !step ? { ...card, why } : card;
      want.set(id, { kind: "rect", parent: inFrame(), ...at, rot: 0, fill: "neutral", stroke: "neutral", text: step ? stepLabel(step) : clip(cardWords(face), MAX_TEXT), card: face });
    }
    graphEdges.forEach((e, i) => {
      const from = nodeIds.get(e.from), to = nodeIds.get(e.to), id = lineIds[i];
      if (from && to && id) want.set(id, { kind: "connector", parent: inFrame(), from: { shape: from, side: "auto" }, to: { shape: to, side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: CONNECTOR_STROKE, cable: kinds.get(lineKeys[i]) ?? "step", ...(sayings.has(lineKeys[i]) ? { text: sayings.get(lineKeys[i]) } : unsaid.has(id) ? { text: "" } : {}) });
    });
  }
  const frameNow = board.get(frameId), frameWant = want.get(frameId);
  if (!isBox(frameWant)) return { ok: false, message: "The task's frame could not be laid out." };

  // People's shapes in the frame, and the steps that stay where a person put them, are inside it after the change too.
  const pinned = (key: string) => old?.steps[key]?.[3] === 1 && old.steps[key]?.[0] === drawn.get(key);
  const stays = new Set<ShapeId>(adopted);
  for (const [key, id] of drawn) if (pinned(key)) stays.add(id);
  if (layout) for (const { key } of layout.items) { const w = old?.extra?.[key], id = nodeIds.get(key); if (id && w?.[0] === id && w[3] === 1) stays.add(id); }
  // A card that a person moved or changed is theirs to let go of: when the Agent drops it, it stays and says so.
  const wanted = new Map<ShapeId, string>();
  for (const [key, was] of Object.entries(old?.extra ?? {})) {
    if (!key.startsWith("k:") || want.has(was[0]) || !isBox(board.get(was[0])) || !(was[3] === 1 || held.has(was[0]))) continue;
    stays.add(was[0]);
    wanted.set(was[0], TAKES_AWAY);
  }
  let w = frameWant.w, h = frameWant.h;
  if (isBox(frameNow)) {
    for (const id of tree.children.get(frameId) ?? []) {
      const s = board.get(id);
      if (!isBox(s) || (want.has(id) && !stays.has(id) && !held.has(id))) continue;
      w = Math.max(w, Math.round(s.x + s.w + PAD)); h = Math.max(h, Math.round(s.y + s.h + PAD));
    }
  }

  // What stands beside a person's shape: a note pinned to it. In that shape's own parent, so it moves with it.
  const boxAt = (id: ShapeId): BoxShape | undefined => { const s = want.get(id) ?? board.get(id); return isBox(s) ? s : undefined; };
  const stacked = new Map<ShapeId, number>();
  for (const a of beside) {
    const at = a.shape, t = at && boxAt(at);
    if (!at || !t) continue;
    const id = extraId(a.key), size = nodeSize(a.text, "sticky", ctx.measure), n = stacked.get(at) ?? 0;
    stacked.set(at, n + size.h + NOTE_GAP);
    const cur = board.get(id);
    want.set(id, { kind: "sticky", parent: isBox(cur) ? cur.parent : { id: t.parent.id, pos: front(t.parent.id) }, x: Math.round(t.x + t.w + NOTE_GAP), y: Math.round(t.y + n), w: Math.round(size.w), h: Math.round(size.h), rot: 0, fill: a.color, stroke: "none", text: clip(a.text, MAX_TEXT) });
  }

  // The marks: "Seen" and "Waiting for the owner", above what the edit touched, or at the foot of the frame when that is gone.
  let foot = 0;
  for (const [id, p] of pending) {
    if (p.mark === "new") continue;
    const t = isShapeId(p.edit.shape) ? board.get(p.edit.shape) : undefined;
    const target = isBox(t) ? t : undefined;
    const what = p.edit.kind === "remove" ? "a removed step" : p.edit.kind === "disconnect" ? "a removed line" : p.edit.kind === "connect" ? "a new line" : "";
    const text = target || !what ? MARK_TEXT[p.mark] : `${MARK_TEXT[p.mark]}: ${what}`;
    const mid = extraId(`m:${id}`), cur = board.get(mid), size = { w: Math.round((ctx.measure ?? ((s: string) => s.length * 8))(text) + 16), h: MARK_H };
    const at = target ? { x: Math.round(target.x), y: Math.round(target.y - MARK_H - 2) } : { x: PAD, y: h + foot };
    if (!target) foot += MARK_H + 4;
    const parent = target ? target.parent.id : frameId;
    want.set(mid, { kind: "text", parent: isBox(cur) ? cur.parent : { id: parent, pos: front(parent) }, ...at, ...size, rot: 0, fill: "none", stroke: "none", text });
  }
  if (foot) h += foot + PAD - 4;
  // Beside a card that a person holds: what the Agent would have there instead.
  for (const [, p] of pending) {
    const { field, shape, before, after } = p.edit, next = field && isShapeId(shape) ? cardOf(want.get(shape)) : undefined;
    if (!field || !next || !isShapeId(shape)) continue;
    const offer = fieldWords(next, field);
    if (offer && offer !== before && offer !== after) wanted.set(shape, `${SUGGESTS}${offer.replace(/\n/g, ", ")}`);
  }
  if (done) { wanted.clear(); for (const id of unanswered) wanted.set(id, UNANSWERED); }
  for (const [shape, text] of wanted) {
    const t = board.get(shape);
    if (!isBox(t)) continue;
    const mid = extraId(`m:s:${shape}`), cur = board.get(mid), above = pending.filter(([, p]) => p.edit.shape === shape && p.mark !== "new").length + 1;
    want.set(mid, {
      kind: "text", parent: isBox(cur) ? cur.parent : { id: t.parent.id, pos: front(t.parent.id) }, x: Math.round(t.x), y: Math.round(t.y - (MARK_H + 2) * above),
      w: Math.round((ctx.measure ?? ((s: string) => s.length * 8))(clip(text, MAX_TITLE)) + 16), h: MARK_H, rot: 0, fill: "none", stroke: "none", text: clip(text, MAX_TITLE),
    });
  }

  // Links to other tasks' frames, across the board.
  const spotRects = topRects(rest, restTree);
  let besideFrame: Rect | undefined;
  for (const l of doc.links ?? []) {
    const other = l.toTask === doc.task ? undefined : ctx.others.get(l.toTask);
    const far = other && (l.toStep ? other.steps[l.toStep]?.[0] : other.frame[0]);
    const otherFrame = other ? board.get(other.frame[0]) : undefined;
    if (!besideFrame && isBox(otherFrame) && otherFrame.parent.id === "root") besideFrame = otherFrame;
    const from = drawn.get(l.from);
    if (!from || !far || !isBox(board.get(far))) continue;
    const key = `l:${l.from}>${l.toTask}>${l.toStep ?? ""}`;
    if (extraIds.has(key)) continue;
    const id = extraId(key), cur = board.get(id);
    want.set(id, {
      kind: "connector", parent: isConnector(cur) ? cur.parent : { id: "root", pos: front("root") }, from: { shape: from, side: "auto" }, to: { shape: far, side: "auto" },
      route: "elbow", fromHead: "none", toHead: "arrow", stroke: CONNECTOR_STROKE, line: "dashed", ...(l.label?.trim() ? { text: clip(l.label.trim(), MAX_TEXT) } : {}),
    });
  }

  // A frame stays where it is, unless it has grown over another task's frame: then it moves clear of it (its shapes go with it).
  const otherFrames: Rect[] = [];
  for (const o of ctx.others.values()) {
    const f = o.frame[0] === frameId ? undefined : board.get(o.frame[0]);
    if (isBox(f) && f.parent.id === "root") otherFrames.push({ x: f.x, y: f.y, w: f.w, h: f.h });
  }
  const crowded = isBox(frameNow) && otherFrames.some((r) => overlaps({ x: frameNow.x, y: frameNow.y, w, h }, r, 0));
  const spot = isBox(frameNow) && !crowded ? { x: frameNow.x, y: frameNow.y } : freeSpot(spotRects, { w, h }, besideFrame);
  want.set(frameId, { ...frameWant, ...spot, w, h, ...(isBox(frameNow) ? { parent: frameNow.parent, rot: frameNow.rot } : {}) });

  // The diff. Creates first (the frame leads them), then updates, then what the doc no longer has.
  const creates: DocOp[] = [], updates: DocOp[] = [];
  for (const [id, shape] of want) {
    const cur = board.get(id);
    if (!cur) {
      // A new shape in a frame that already stands goes in front of what the frame holds.
      const inFrame = isBox(frameNow) && id !== frameId && shape.parent.id === frameId;
      creates.push({ op: "create", id, shape: inFrame ? { ...shape, parent: { id: frameId, pos: front(frameId) } } : shape });
      continue;
    }
    if (heldSums.has(id) && heldSums.get(id) !== sumOf(cur)) continue;
    const patch = patchOf(cur, shape, {
      place: id === frameId ? false : stays.has(id) || held.has(id), text: held.has(id), kind: (adopted.has(id) && !layout) || held.has(id),
    });
    if (patch) updates.push({ op: "update", id, patch });
  }
  const leaving = [...mine].filter((id) => !want.has(id) && board.has(id) && !held.has(id) && !stays.has(id));
  const gone = new Set<ShapeId>([...leaving, ...unwire]);
  const ops = [...creates, ...updates.filter((o) => !gone.has(o.id)), ...removeOps(board, tree, [...gone])];

  // The entry: what is written carries the checksum of this write; `stamp` gives it the write's sequence number.
  const wrote = (id: ShapeId, was: Wrote | undefined, pin = false): Wrote => {
    const shape = want.get(id), same = was?.[0] === id;
    // A shape held for an unsettled edit keeps the person's writing, so its sum is of what the board holds now: the Agent's
    // next write to it (a status change) must still read as its own once `stamp` checks it against the board.
    const sum = heldSums.get(id) ?? (shape ? sumOf(held.has(id) ? board.get(id) ?? shape : shape) : 0);
    const w3: Wrote = [id, same ? was[1] : 0, sum];
    if (pin) w3.push(1);
    return w3;
  };
  const steps: Record<string, Wrote> = {};
  for (const s of doc.steps) {
    const id = drawn.get(s.id), was = old?.steps[s.id];
    if (id) steps[s.id] = wrote(id, was, stays.has(id));
    else if (was && held.has(was[0])) steps[s.id] = was;
  }
  // A step the doc dropped while an edit on it is unsettled keeps its place in the books, so it is still the Agent's.
  for (const [key, was] of Object.entries(old?.steps ?? {})) if (!(key in steps) && held.has(was[0]) && board.has(was[0])) steps[key] = was;
  for (const [key, w] of Object.entries(lines)) lines[key] = wrote(w[0], old?.lines?.[key]);
  for (const [key, was] of Object.entries(old?.lines ?? {})) if (!(key in lines) && held.has(was[0])) lines[key] = was;
  const extra: Record<string, Wrote> = {};
  for (const [key, id] of extraIds) if (want.has(id)) extra[key] = wrote(id, old?.extra?.[key], stays.has(id));
  for (const [key, was] of Object.entries(old?.extra ?? {})) if (!(key in extra) && (held.has(was[0]) || stays.has(was[0]))) extra[key] = was;

  const livesOn = (id: ShapeId) => board.has(id) && !gone.has(id);
  const knownNow = [...known].filter(livesOn);
  const entry: TaskEntry = {
    v: 1, kind: "task", frame: wrote(frameId, old?.frame), title: clip(doc.title, MAX_TITLE), ...(doc.owner?.trim() ? { owner: clip(doc.owner.trim(), MAX_TITLE) } : {}), ...(doc.agent?.trim() ? { agent: clip(doc.agent.trim(), MAX_TITLE) } : {}),
    status: doc.status, steps,
    // Kept past the end, so that a last drawing sent twice leaves those cards alone both times.
    ...(unanswered.size ? { edits: Object.fromEntries(Object.entries(edits).filter(([, p]) => isShapeId(p.edit.shape) && unanswered.has(p.edit.shape))) } : {}),
    ...(done ? {} : {
      ...(Object.keys(lines).length ? { lines } : {}),
      ...(knownNow.length ? { known: knownNow } : {}),
      ...(pending.length ? { edits: Object.fromEntries(pending) } : {}),
      ...(Object.keys(pins).length ? { pins } : {}),
    }),
    ...(Object.keys(extra).length ? { extra } : {}),
    ...(layout ? { cells: layout.cells } : {}),
  };
  if (JSON.stringify(entry).length > COLLAB_LIMITS.entryBytes) return { ok: false, message: "This task is too large to keep on the board. Give it fewer steps." };
  return { ok: true, ops, entry, frame: frameId };
}

/** What the board room says of one entry: its sequence number, who wrote it last, and when. */
export interface Stamp { seq: number; by: string; at: number }

/**
 * The entry once its change is on the board: each shape the change touched gets the sequence number the board gave
 * that write. One that no longer reads as written (someone changed it in the same moment) keeps 0, so the next look
 * at the board reads it as a person's edit.
 */
export function stamp(entry: TaskEntry, touched: ReadonlySet<ShapeId>, board: Doc, info: (id: ShapeId) => Stamp | undefined): TaskEntry {
  const one = (w: Wrote): Wrote => {
    if (!touched.has(w[0])) return w;
    const s = board.get(w[0]), seq = s && sumOf(s) === w[2] ? info(w[0])?.seq ?? 0 : 0;
    return w[3] ? [w[0], seq, w[2], 1] : [w[0], seq, w[2]];
  };
  const each = (m: Record<string, Wrote> | undefined) => (m ? Object.fromEntries(Object.entries(m).map(([k, w]) => [k, one(w)])) : undefined);
  const lines = each(entry.lines), extra = each(entry.extra);
  return { ...entry, frame: one(entry.frame), steps: each(entry.steps) ?? {}, ...(lines ? { lines } : {}), ...(extra ? { extra } : {}) };
}

/**
 * The books after a drawing that only reached the board in part, as when a teammate changed one of its shapes at that moment: what
 * arrived reads as the live board's own, and the rest as it stood before, so that only what someone else did is still an edit.
 * Undefined when none of it arrived.
 */
export function cutShort(was: TaskEntry | undefined, plan: TaskEntry, board: Doc, info: (id: ShapeId) => Stamp | undefined): TaskEntry | undefined {
  const before = new Map((was ? everyWrote(was) : []).map((w) => [w[0], w]));
  let arrived = false, unfinished = false;
  const one = (w: Wrote): Wrote => {
    const s = board.get(w[0]), seq = s && sumOf(s) === w[2] ? info(w[0])?.seq : undefined, old = before.get(w[0]);
    if (seq && seq !== old?.[1]) { arrived = true; return w[3] ? [w[0], seq, w[2], 1] : [w[0], seq, w[2]]; }
    if (old) return old;
    unfinished = true;
    return [w[0], 0, w[2]];
  };
  /** What the drawing was to take away and is still there stays in the books too. */
  const each = (now: Record<string, Wrote> = {}, then: Record<string, Wrote> = {}) => ({
    ...Object.fromEntries(Object.entries(then).filter(([k, w]) => !(k in now) && board.has(w[0]))), ...Object.fromEntries(Object.entries(now).map(([k, w]) => [k, one(w)])),
  });
  const next: TaskEntry = {
    ...(was ?? plan), frame: one(plan.frame), steps: each(plan.steps, was?.steps), lines: each(plan.lines, was?.lines), extra: each(plan.extra, was?.extra), ...(plan.cells ? { cells: plan.cells } : {}), status: "active",
  };
  if (!arrived) return undefined;
  if (unfinished) next.drawing = 1;
  return next;
}

// ---------------------------------------------------------------- people's edits

export interface DetectContext {
  board: Doc;
  info: (id: ShapeId) => Stamp | undefined;
  /** Who removed a shape and when, as far as this Canvas saw it happen. */
  gone?: (id: ShapeId) => { by: string; at: number } | undefined;
  /** A person's name by their id. */
  name: (id: string) => string;
  /** Whether this edit is on its way to the Agent now. */
  sending?: (id: string) => boolean;
  /** Where the live board last left a card, when this Canvas drew it. */
  placed?: (id: ShapeId) => { x: number; y: number } | undefined;
  /** The doc last drawn for the task, when this Canvas drew it: gives an edit its `before`. */
  last?: LiveBoardDoc;
  now: number;
}
export interface Detected { entry: TaskEntry; fresh: BoardEdit[]; changed: boolean }

/**
 * People's edits to a task's frame since the live board last wrote or looked, by the three rules of the bookkeeping:
 * a listed shape whose sequence number has moved, a listed shape that is gone, an unlisted shape or connector in the
 * frame. Each becomes one pending edit, marked "new", under an id that any Canvas looking at the same board derives
 * the same way, so one edit is one entry whoever sees it first.
 *
 * A listed shape that only moved is no edit: it is marked as moved, and stays where it was put. The live board's own
 * writes carry the sequence numbers the entry already lists, so they are never read back as edits. A finished task
 * steers nothing: its frame is read no more.
 */
export function detect(entry: TaskEntry, ctx: DetectContext): Detected {
  const none: Detected = { entry, fresh: [], changed: false };
  if (entry.status === "complete") return none;
  const { board } = ctx, edits = { ...(entry.edits ?? {}) };
  if (Object.keys(edits).length >= MAX_PENDING) return none;
  const fresh: BoardEdit[] = [];
  let changed = false;
  const who = (by: string | undefined, at: number | undefined) => ({ by: { id: by || UNKNOWN_PERSON, name: by ? ctx.name(by) : "Someone" }, at: at ?? ctx.now });
  const stepOfShape = new Map(Object.entries(entry.steps).map(([k, w]) => [w[0], k]));
  for (const [k, w] of Object.entries(entry.extra ?? {})) if (k.startsWith("k:")) stepOfShape.set(w[0], k.slice(2)); // a card is named by its id, as a step is
  const stepsAt = (id: ShapeId): string[] => { const k = stepOfShape.get(id); return k === undefined ? [] : [k]; };
  const lastCard = (id: string) => { const p = ctx.last?.board; return [...(p?.picture.parts ?? []), ...(p?.checks?.items ?? []), ...(p?.thinking ?? [])].find((c) => c.id === id)?.title ?? (id === "goal" ? p?.goal : id === "decision" ? p?.decision?.title : undefined); };
  const lastStep = new Map((ctx.last?.steps ?? []).map((s) => [s.id, s]));
  const add = (e: BoardEdit) => {
    if (edits[e.id] || Object.keys(edits).length >= MAX_PENDING) return;
    edits[e.id] = { mark: "new", edit: e };
    fresh.push(e);
    changed = true;
  };
  const text = (s: string | undefined) => (s === undefined ? undefined : clip(s, EDIT_TEXT));
  /** One listed shape; the tuple to keep for it. */
  const look = (w: Wrote, about: { step?: string; card?: string; near?: string[]; line?: boolean; quiet?: boolean }): Wrote => {
    const [id, seq, sum] = w, s = board.get(id);
    if (!s) {
      if (about.quiet || (entry.drawing && !seq)) return w; // a drawing that was cut short never got to it
      const g = ctx.gone?.(id), before = about.step ? lastStep.get(about.step)?.text : about.card ? lastCard(about.card) : undefined;
      add({ id: `${about.line ? "disconnect" : "remove"}-${id}`, ...who(g?.by, g?.at), kind: about.line ? "disconnect" : "remove", shape: id,
        ...(about.step ? { step: about.step } : {}), ...(about.card ? { card: about.card } : {}), ...(before !== undefined ? { before: text(before) } : {}), ...(about.near?.length ? { near: about.near } : {}) });
      return w;
    }
    const now = ctx.info(id);
    if (!now || now.seq <= seq) return w;
    changed = true;
    // A held step may be recoloured without changing the person's words. Stamp that redraw against the
    // text seen here, not the previous Agent text or a newer rewrite that might arrive before the redraw.
    const observed = sumOf(s);
    const keep = (pin: boolean): Wrote => (pin ? [id, now.seq, observed, 1] : [id, now.seq, observed]);
    // Still as written: it was only moved, and a box a person moved stays where they put it.
    if (observed === sum) return keep(w[3] === 1 || (!about.line && !entry.drawing));
    // A card moved and changed between two looks stays where it was put too. Drawn by another Canvas, nobody here can tell: then it stays.
    const left = ctx.placed?.(id), stays = w[3] === 1 || (isBox(s) && !!cardOf(s) && !(left && left.x === s.x && left.y === s.y));
    if (about.card) {
      // Each field on its own, so that the Agent can take one and not another. One it already has is not told again.
      let undone = false;
      const card = cardOf(s), told = (field: CardField | undefined, after: string) => Object.values(edits).some((p) => p.edit.shape === id && p.edit.field === field && p.edit.after === after);
      const fields = card?.edited ? CARD_FIELDS.filter((f) => card.edited?.[f] !== undefined) : [];
      for (const f of fields) { const after = text(card ? fieldWords(card, f) : "") ?? ""; if (!told(f, after)) add({ id: `change-${id}-${now.seq}-${f}`, ...who(now.by, now.at), kind: "change", shape: id, card: about.card, field: f, before: text(card?.edited?.[f]), after }); }
      // One change to a field at a time: a newer one, or the person's own undo, takes the place of what was told before.
      const now1 = new Set<string>(fields);
      for (const p of Object.values(edits)) {
        const f = p.edit.field, after = f && text(card ? fieldWords(card, f) : "");
        if (p.edit.shape !== id || !f || p.edit.id.startsWith(`change-${id}-${now.seq}-`) || p.edit.after === after) continue;
        delete edits[p.edit.id];
        changed = true;
        // Undone after the Agent heard of it: it is told, as a change back.
        if (!now1.has(f) && (p.sent || ctx.sending?.(p.edit.id))) add({ id: `change-${id}-${now.seq}-${f}`, ...who(now.by, now.at), kind: "change", shape: id, card: about.card, field: f, before: p.edit.after, after: after ?? "" });
        else if (!now1.has(f)) undone = true;
      }
      if (!fields.length && !undone && !Object.values(edits).some((p) => p.edit.shape === id && p.edit.field) && !told(undefined, text(textOf(s)) ?? "")) add({ id: `change-${id}-${now.seq}`, ...who(now.by, now.at), kind: "change", shape: id, card: about.card, after: text(textOf(s) ?? "") });
      return keep(stays);
    }
    if (!about.quiet) {
      const step = about.step ? lastStep.get(about.step) : undefined;
      const near = about.line && isConnector(s) ? [s.from, s.to].flatMap((e) => (attached(e) ? stepsAt(e.shape) : [])) : about.near;
      const words = about.line && isConnector(s) && s.cable ? text(s.text ?? "") : undefined, was = words === undefined ? undefined : ctx.last?.board?.picture.links?.find((l) => l[0] === near?.[0] && l[1] === near[1])?.[3];
      // Typed over again before the Agent answered: only the newest words are still a question.
      if (words !== undefined) for (const p of Object.values(edits)) if (p.edit.shape === id && p.edit.kind === "connect") delete edits[p.edit.id];
      add({ id: `${about.line ? "connect" : "change"}-${id}-${now.seq}`, ...who(now.by, now.at), kind: about.line ? "connect" : "change", shape: id,
        ...(about.step ? { step: about.step } : {}), ...(step ? { before: text(step.text) } : {}), ...(isBox(s) ? { after: text(ownText(s.text ?? "", step)) } : {}),
        ...(was ? { before: text(was) } : {}), ...(words !== undefined ? { after: words } : {}),
        ...(near?.length ? { near } : {}) });
    }
    return keep(stays);
  };
  const each = (m: Record<string, Wrote> | undefined, about: (key: string) => Parameters<typeof look>[1]) =>
    (m ? Object.fromEntries(Object.entries(m).map(([k, w]) => [k, look(w, about(k))])) : undefined);

  const frame = look(entry.frame, {});
  const steps = each(entry.steps, (step) => ({ step })) ?? {};
  const lines = each(entry.lines, (key) => {
    const cable = key.startsWith("k:"), ends = key.startsWith("note:") ? [] : key.slice(cable ? 2 : 0).split(">");
    return { line: true, near: ends, quiet: key.startsWith("note:"), ...(ends[1] && !cable ? { step: ends[1] } : {}) };
  });
  // Marks are the board's own furniture: one a person removed is drawn again, without a word.
  const extra = each(entry.extra, (key) => ({ quiet: key.startsWith("m:") || key.startsWith("d:") || key.startsWith("l:") || key.startsWith("h:"), ...(key.startsWith("k:") ? { card: key.slice(2) } : {}) }));

  // What people put in the frame, or wired to its shapes.
  const mine = writtenIds(entry), known = new Set(entry.known ?? []);
  if (board.has(entry.frame[0])) {
    const tree = buildTree(board), inside = new Set(descendants(tree, entry.frame[0]));
    const member = (id: ShapeId) => mine.has(id) || inside.has(id);
    const nearOf = (id: ShapeId): string[] => {
      const out = new Set<string>();
      for (const s of board.values()) {
        if (!isConnector(s) || !attached(s.from) || !attached(s.to)) continue;
        const other = s.from.shape === id ? s.to.shape : s.to.shape === id ? s.from.shape : undefined;
        const step = other && stepOfShape.get(other);
        if (step) out.add(step);
      }
      return [...out];
    };
    for (const [id, s] of board) {
      if (mine.has(id) || known.has(id)) continue;
      const now = ctx.info(id);
      if (isConnector(s)) {
        const ends = [s.from, s.to].flatMap((e) => (attached(e) ? [e.shape] : []));
        if (!ends.some((e) => mine.has(e)) && !(inside.has(id) && ends.some(member))) continue;
        const near = ends.flatMap(stepsAt);
        add({ id: `connect-${id}`, ...who(now?.by, now?.at), kind: "connect", shape: id, ...(s.text ? { after: text(s.text) } : {}), ...(near.length ? { near } : {}), ...near.slice(-1).filter((k) => k in entry.steps).map((step) => ({ step }))[0] });
      } else if (inside.has(id)) {
        const near = nearOf(id);
        add({ id: `add-${id}`, ...who(now?.by, now?.at), kind: "add", shape: id, after: text(textOf(s) ?? ""), ...(near.length ? { near } : {}) });
      }
    }
  }
  if (!changed) return none;
  const next: TaskEntry = { ...entry, frame, steps, ...(lines ? { lines } : {}), ...(extra ? { extra } : {}), ...(Object.keys(edits).length ? { edits } : {}) };
  return { entry: next, fresh, changed };
}

/** The entry with these edits marked as taken by the Agent. */
export function markSent(entry: TaskEntry, ids: readonly string[]): TaskEntry {
  if (!entry.edits) return entry;
  const edits = { ...entry.edits };
  let any = false;
  for (const id of ids) { const p = edits[id]; if (p && !p.sent) { edits[id] = { ...p, sent: 1 }; any = true; } }
  return any ? { ...entry, edits } : entry;
}
/** The pending edits the Agent has not taken yet. */
export const unsent = (entry: TaskEntry): BoardEdit[] => Object.values(entry.edits ?? {}).filter((p) => !p.sent).map((p) => p.edit);

/**
 * Edits as `agent.run.board.v1` takes them, in calls of at most `EDITS_PER_CALL`: the Agent refuses a whole call for one
 * edit it cannot read, so an edit whose id it would not take is left out, nobody is `""`, and long text is cut here.
 */
export function editBatches(edits: readonly BoardEdit[]): BoardEdit[][] {
  const cut = (v: string | undefined, max: number) => (v === undefined ? undefined : v.slice(0, max));
  const ready = edits.filter((e) => EDIT_ID.test(e.id)).map((e): BoardEdit => {
    const step = cut(e.step, 200), shape = cut(e.shape, 200), before = cut(e.before, EDIT_TEXT), after = cut(e.after, EDIT_TEXT);
    return {
      id: e.id, by: { id: e.by.id || UNKNOWN_PERSON, name: e.by.name }, at: e.at, kind: e.kind,
      ...(step !== undefined ? { step } : {}), ...(shape !== undefined ? { shape } : {}),
      ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}),
      ...(e.card !== undefined ? { card: e.card.slice(0, MAX_KEY) } : {}), ...(e.field ? { field: e.field } : {}),
      ...(e.near ? { near: e.near.slice(0, 20).map((n) => n.slice(0, 200)) } : {}),
    };
  });
  const out: BoardEdit[][] = [];
  for (let i = 0; i < ready.length; i += EDITS_PER_CALL) out.push(ready.slice(i, i + EDITS_PER_CALL));
  return out;
}

// ---------------------------------------------------------------- reading a frame back

const oneLine = (s: string | undefined, fallback: string): string => (s ?? "").split("\n").map((l) => l.trim()).filter(Boolean).join(" / ") || fallback;

/**
 * A task's frame as indented text: the flow from its first steps down, a shape under what leads to it, then what is
 * joined to nothing. Every line says who made it: the Agent (what the entry lists) or the person who wrote it last.
 */
export function outline(entry: TaskEntry, board: Doc, name: (id: ShapeId) => string): string {
  const tree = buildTree(board), mine = writtenIds(entry);
  const marks = new Set(Object.entries(entry.extra ?? {}).filter(([k]) => k.startsWith("m:") || k.startsWith("h:")).map(([, w]) => w[0]));
  const order: ShapeId[] = [];
  const seen = new Set<ShapeId>();
  const push = (id: ShapeId) => { if (!seen.has(id) && !marks.has(id) && id !== entry.frame[0] && isBox(board.get(id))) { seen.add(id); order.push(id); } };
  for (const [k, w] of Object.entries(entry.extra ?? {})) if (k.startsWith("k:")) push(w[0]); // the picture first, then its steps
  for (const w of Object.values(entry.steps)) push(w[0]);
  if (board.has(entry.frame[0])) for (const id of descendants(tree, entry.frame[0])) push(id);
  for (const w of Object.values(entry.extra ?? {})) push(w[0]);
  const nextOf = new Map<ShapeId, ShapeId[]>(), led = new Set<ShapeId>(), words = new Map<string, string>();
  for (const s of board.values()) {
    if (!isConnector(s) || !attached(s.from) || !attached(s.to) || !seen.has(s.from.shape) || !seen.has(s.to.shape) || s.from.shape === s.to.shape) continue;
    nextOf.set(s.from.shape, [...(nextOf.get(s.from.shape) ?? []), s.to.shape]);
    led.add(s.to.shape);
    if (s.cable && s.text?.trim()) words.set(`${s.from.shape} ${s.to.shape}`, oneLine(s.text, ""));
  }
  // A shape of the Agent's that a person has changed, and the Agent has not yet answered, says so.
  const edited = new Map<ShapeId, string>();
  for (const p of Object.values(entry.edits ?? {})) if (p.edit.shape && p.edit.kind === "change") edited.set(p.edit.shape as ShapeId, p.edit.by.name);
  const out: string[] = [], said = new Set<ShapeId>();
  const say = (id: ShapeId, depth: number, via = "") => {
    const s = board.get(id);
    if (said.has(id) || !isBox(s)) return;
    said.add(id);
    const editor = edited.get(id);
    const agent = entry.agent ?? "Agent", who = mine.has(id) ? (editor ? `${agent}, edited by ${editor}` : agent) : name(id);
    out.push(`${"  ".repeat(Math.min(depth, 12))}- ${via && `(${via}) `}${oneLine(s.text, "(no text)")} (${who})`);
    for (const n of nextOf.get(id) ?? []) say(n, depth + 1, words.get(`${id} ${n}`));
  };
  for (const id of order) if (!led.has(id)) say(id, 0);
  for (const id of order) say(id, 0); // a loop with no way in still gets said
  return out.join("\n");
}

/** The frames the board holds, for `canvas.liveboard.read.v1`: every task, or the one asked for. */
export function readFrames(entries: Iterable<[string, TaskEntry]>, board: Doc, name: (id: ShapeId) => string, task?: string): ReadFrame[] {
  const out: ReadFrame[] = [];
  for (const [t, e] of entries) {
    if ((task !== undefined && t !== task) || !board.has(e.frame[0])) continue;
    out.push({ task: t, title: e.title, status: e.status, outline: outline(e, board, name) });
  }
  return out;
}
