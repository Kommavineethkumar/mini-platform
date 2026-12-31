// Tag a bot on the board (Labs, Canvas setting `labsTagBots`, off by default). The person adds some of their own bots to a
// canvas; when they tag one in a frame comment (`@Code Reviewer`), Canvas fires that bot's mention trigger through the
// Agent (`agent.bot.trigger.v1`) with the thread as untrusted data, and posts the bot's answer as a reply in the same thread.
//
// What keeps it safe: only a comment the person wrote themselves, on this device, after the switch was on, ever fires a
// bot, and only one of their own bots that they added to this board. A teammate's words never start anyone's bot. The bot
// runs in its own mode with its own triggers, limits and approvals: nothing here lets it do more than it already could.
// Everything but the engine's I/O (passed in as `BoardBotsDeps`) is pure.
import { botAddress } from "@mini/types";
import { MAX_COMMENT, MAX_NAME, newReply, noteId, type Author, type Note, type Reply, type ThreadId } from "./feedback";
import { kindName } from "./kinds";
import { leftOut } from "./stored";
import { wordsIn } from "./table";
import { FILLS, isConnector, isKnown, type BoxKind, type Fill, type OpaqueKind, type Rect, type Shape, type ShapeId, type Tree } from "./model";
import { cutText } from "./textLayout";

/** The Canvas app's own Labs switch (manifest setting `labsTagBots`, off by default). */
export const LABS_TAG_BOTS = "labsTagBots";
/** Who a question from Builder (Ask the board, askLink.ts) reads as to a bot: it has no author. */
const APP_ASKED = "Builder";
export const tagBotsOn = (settings: Record<string, unknown> | undefined): boolean => settings?.[LABS_TAG_BOTS] === true;

export const BOT_TRIGGER = "agent.bot.trigger.v1";
export const BOTS_LIST = "agent.bots.list.v1";
export const RUN_GET = "agent.run.get.v1";

/** Bots one board can hold, and how long a note on one may be. */
export const MAX_BOARD_BOTS = 8;
export const MAX_PURPOSE = 40;
/** Keys of fired comments kept per board, so a reload never fires a comment twice. */
export const MAX_FIRED = 200;
/** How much of the thread goes to the bot. */
export const THREAD_NOTES = 12;
export const NOTE_CHARS = 600;
/** How long a run that waits for the person's OK in the Agent is followed before Canvas stops looking. */
export const FOLLOW_MS = 15 * 60_000;
export const FOLLOW_EVERY_MS = 4_000;
/** The Agent refuses a trigger payload over 16 KB (`MAX_TRIGGER_PAYLOAD_BYTES`); this leaves room to spare. */
export const PAYLOAD_BYTES = 15 * 1024;
/** How many of the frame's shapes the bot is shown, and how much of each one's text. */
export const BOARD_SHAPES = 40;
export const BOARD_TEXT = 200;

/** A bot of mine, as `agent.bots.list.v1` lists it. */
export interface MyBot { id: string; title: string; role?: string; enabled?: boolean; paused?: boolean; circuitState?: string }

/**
 * One bot added to one board. The same bot can be added twice with different purposes ("design crits", "copy"): each is
 * its own entry with its own label, and the purpose goes to the bot with the thread.
 */
export interface BoardBot { key: string; botId: string; title: string; purpose?: string; added: number }

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const oneLine = (s: string) => s.replace(/[\s@{}]+/g, " ").trim();

/** What the bot is called on this board: its name, and its purpose in brackets when it has one. */
export const botLabel = (b: Pick<BoardBot, "title" | "purpose">): string => (b.purpose ? `${b.title} (${b.purpose})` : b.title);

/** Where a board's bots are kept on this device: per canvas scope and room. */
export const boardBotsKey = (scopeKey: string, room: string): string => `canvas-board-bots:v1:${JSON.stringify([scopeKey, room])}`;
export const firedKey = (scopeKey: string, room: string): string => `canvas-board-bots-fired:v1:${JSON.stringify([scopeKey, room])}`;

/** `agent.bots.list.v1`'s answer as clean rows; anything malformed is dropped. */
export function readMyBots(raw: unknown): MyBot[] {
  const list = isRecord(raw) && Array.isArray(raw.bots) ? raw.bots : [];
  const out: MyBot[] = [];
  for (const b of list) {
    if (!isRecord(b) || typeof b.id !== "string" || !b.id || b.id.length > 100) continue;
    const title = typeof b.title === "string" && oneLine(b.title) ? clip(oneLine(b.title), 60) : "Bot";
    out.push({
      id: b.id, title,
      ...(typeof b.role === "string" ? { role: b.role } : {}),
      ...(typeof b.enabled === "boolean" ? { enabled: b.enabled } : {}),
      ...(typeof b.paused === "boolean" ? { paused: b.paused } : {}),
      ...(typeof b.circuitState === "string" ? { circuitState: b.circuitState } : {}),
    });
  }
  return out;
}

/** Why a bot cannot answer right now, or null when it can. */
export function botUnavailable(b: MyBot): string | null {
  if (b.enabled === false) return "turned off";
  if (b.paused) return "paused";
  if (b.circuitState === "open") return "resting after failures";
  return null;
}

/** A stored list read back: malformed entries are dropped, never thrown on. */
export function readBoardBots(raw: unknown): BoardBot[] {
  if (!Array.isArray(raw)) return [];
  const out: BoardBot[] = [];
  for (const b of raw) {
    if (!isRecord(b) || typeof b.key !== "string" || typeof b.botId !== "string" || typeof b.title !== "string" || typeof b.added !== "number") continue;
    if (!b.key || !b.botId || !oneLine(b.title)) continue;
    const purpose = typeof b.purpose === "string" ? clip(oneLine(b.purpose), MAX_PURPOSE) : "";
    if (out.some((x) => x.key === b.key || botLabel(x).toLowerCase() === botLabel({ title: b.title as string, purpose }).toLowerCase())) continue;
    out.push({ key: b.key, botId: b.botId, title: clip(oneLine(b.title), 60), ...(purpose ? { purpose } : {}), added: b.added });
    if (out.length >= MAX_BOARD_BOTS) break;
  }
  return out;
}

/** Why a bot cannot be added as asked, or null. */
export function addProblem(list: readonly BoardBot[], bot: MyBot, purpose: string): string | null {
  if (list.length >= MAX_BOARD_BOTS) return `A board holds at most ${MAX_BOARD_BOTS} bots.`;
  const label = botLabel({ title: bot.title, purpose: clip(oneLine(purpose), MAX_PURPOSE) }).toLowerCase();
  if (list.some((b) => botLabel(b).toLowerCase() === label)) return purpose.trim() ? "That bot is already on this board for that." : "That bot is already on this board. Give it a purpose to add it again.";
  return null;
}

export function addBoardBot(list: readonly BoardBot[], bot: MyBot, purpose: string, now: number, rand: () => string = () => noteId("t").slice(2, 12)): BoardBot[] {
  const p = clip(oneLine(purpose), MAX_PURPOSE);
  return [...list, { key: rand(), botId: bot.id, title: bot.title, ...(p ? { purpose: p } : {}), added: now }];
}

// ---- mentions

/**
 * The board's bots tagged in a comment: `@` and the bot's label, at the start or after a space, and not run into a word.
 * Longer labels win, so `@Reviewer (copy)` is that entry and not plain `@Reviewer`; each entry counts once.
 * `people` are the names teammates are asked under (asks.ts): "@Ben Okafor" is that person, never a bot called Ben.
 */
export function taggedBots(text: string, bots: readonly BoardBot[], people: readonly string[] = []): BoardBot[] {
  const lower = text.toLowerCase();
  const taken: [number, number][] = [];
  const names = people.map((p) => p.toLowerCase());
  const out: BoardBot[] = [];
  for (const b of [...bots].sort((x, y) => botLabel(y).length - botLabel(x).length)) {
    const needle = `@${botLabel(b).toLowerCase()}`;
    for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + 1)) {
      const end = at + needle.length;
      const before = at === 0 ? " " : lower.charAt(at - 1);
      const after = end >= lower.length ? " " : lower.charAt(end);
      if (!/\s/.test(before) || /[\p{L}\p{N}_]/u.test(after)) continue;
      if (taken.some(([s, e]) => at < e && end > s)) continue;
      if (names.some((n) => n.length + 1 > needle.length && lower.startsWith(n, at + 1))) continue;
      taken.push([at, end]);
      if (!out.includes(b)) out.push(b);
      break;
    }
  }
  return out;
}

/** The `@word` being typed just before `caret`, for the composer's list: where its `@` is and what follows. */
export function tagQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && !/\s/.test(before.charAt(at - 1)))) return null;
  const query = before.slice(at + 1);
  return query.length > 60 || /[\n@{}]/.test(query) ? null : { start: at, query };
}

/** The board's bots whose label starts with what is typed, or has a word that does. */
export function suggestBots(bots: readonly BoardBot[], query: string, limit = 6): BoardBot[] {
  const q = query.toLowerCase();
  return bots.filter((b) => {
    const l = botLabel(b).toLowerCase();
    return !q || l.startsWith(q) || l.split(/[\s(]+/).some((w) => w.startsWith(q));
  }).slice(0, limit);
}

/** The text with the typed `@query` replaced by the bot's whole label and a space. */
export function insertTag(text: string, at: { start: number; query: string }, bot: BoardBot): { text: string; caret: number } {
  const tag = `@${botLabel(bot)} `;
  const end = at.start + 1 + at.query.length;
  return { text: text.slice(0, at.start) + tag + text.slice(end), caret: at.start + tag.length };
}

// ---- what the bot gets

export interface MentionContext {
  /** The comment that tagged the bot. */
  note: { id: string; value: Note };
  thread: ThreadId;
  /** The thread's notes so far, oldest first, this comment included. */
  notes: readonly Note[];
  frameName: string;
  /** What is in the frame, so the bot can see what the thread is about (`frameBoard`). */
  board?: BoardView | null;
}

/** One shape in the frame as the bot reads it: where it sits inside the frame, its size, and its text. */
export interface BoardShape { kind: BoxKind | OpaqueKind; x: number; y: number; w: number; h: number; text?: string; fill?: Fill; rot?: number; pinned?: true }
/** The frame a thread is on, as the bot reads it: its shapes top to bottom, and which one the comment is pinned to. */
export interface BoardView { size: { w: number; h: number }; shapes: BoardShape[]; more?: number; pinned?: string }

/**
 * The frame's contents for the bot: every shape inside it (nested frames too), with positions measured from the frame's
 * top-left corner, in reading order, the pinned shape first. At most `BOARD_SHAPES`, each text cut to `BOARD_TEXT`.
 * Null when the frame is gone. Pure: reads the layout, never the DOM.
 */
export function frameBoard(layout: { doc: ReadonlyMap<ShapeId, Shape>; tree: Pick<Tree, "children">; bounds(id: ShapeId): Rect | undefined }, frame: ShapeId, pinned?: ShapeId): BoardView | null {
  const f = layout.doc.get(frame), fb = layout.bounds(frame);
  if (f?.kind !== "frame" || !fb) return null;
  const inside: ShapeId[] = [];
  const walk = (p: ShapeId) => { for (const id of layout.tree.children.get(p) ?? []) { if (inside.length > 2000) return; inside.push(id); walk(id); } };
  walk(frame);
  const rows: { id: ShapeId; s: BoardShape }[] = [];
  for (const id of inside) {
    const sh = layout.doc.get(id), b = layout.bounds(id);
    // A connector is a line between two of these shapes, not a thing at a place: the bot's view leaves it out.
    if (!sh || !b || isConnector(sh)) continue;
    // A kind this build does not know keeps its place and size; its text, fill and turn are read only when they are
    // what a known shape would store.
    const text = (isKnown(sh) ? wordsIn(sh) : undefined)?.replace(/\s+/g, " ").trim();
    const rot = typeof sh.rot === "number" && Number.isFinite(sh.rot) ? Math.round((sh.rot * 180) / Math.PI) : 0;
    const fill = (FILLS as readonly unknown[]).includes(sh.fill) ? (sh.fill as Fill) : "none";
    rows.push({ id, s: {
      kind: sh.kind, x: Math.round(b.x - fb.x), y: Math.round(b.y - fb.y), w: Math.round(b.w), h: Math.round(b.h),
      ...(text ? { text: clip(text, BOARD_TEXT) } : {}), ...(fill !== "none" ? { fill } : {}), ...(rot ? { rot } : {}),
      ...(id === pinned ? { pinned: true as const } : {}),
    } });
  }
  rows.sort((a, b) => (a.id === pinned ? -1 : b.id === pinned ? 1 : a.s.y - b.s.y || a.s.x - b.s.x));
  const shown = rows.slice(0, BOARD_SHAPES);
  const p = pinned !== undefined ? rows.find((r) => r.id === pinned)?.s : undefined;
  return {
    size: { w: Math.round(fb.w), h: Math.round(fb.h) },
    shapes: shown.map((r) => r.s),
    ...(rows.length > shown.length ? { more: rows.length - shown.length } : {}),
    ...(p ? { pinned: p.text ? `${kindName(p.kind)} "${clip(p.text, 60)}"` : kindName(p.kind) } : {}),
  };
}

const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).byteLength;

/**
 * The trigger's payload: the frame, why the bot is on this board, the thread, and what the frame holds. All of it is data to
 * the bot. It always fits the Agent's 16 KB limit: when it would not, it gives up first the older notes of a long thread,
 * then the frame's shapes (never the pinned one), then the rest of the thread but the last note, and last cuts the comment.
 */
export function mentionPayload(bot: BoardBot, c: MentionContext, budget = PAYLOAD_BYTES): Record<string, unknown> {
  const last = c.notes.slice(-THREAD_NOTES);
  let thread = last.map((n) => ({ by: n.author?.name ?? APP_ASKED, text: clip(n.text, NOTE_CHARS) }));
  let shapes = c.board ? [...c.board.shapes] : [];
  let comment = clip(c.note.value.text, NOTE_CHARS * 2);
  const build = (): Record<string, unknown> => {
    const earlier = c.notes.length - thread.length;
    const more = c.board ? (c.board.more ?? 0) + c.board.shapes.length - shapes.length : 0;
    const board = c.board ? { size: c.board.size, shapes, ...(more ? { more } : {}) } : undefined;
    return {
      source: "canvas",
      event: "canvas.comment.mention",
      frame: clip(c.frameName, 120),
      ...(bot.purpose ? { purpose: bot.purpose } : {}),
      ...(c.board?.pinned ? { about: c.board.pinned } : {}),
      comment: { by: c.note.value.author?.name ?? APP_ASKED, text: comment },
      thread,
      ...(earlier > 0 ? { earlier } : {}),
      ...(board ? { board } : {}),
      reply: "Your answer is posted as a reply in this comment thread, where everyone on the board can read it. Keep it short.",
    };
  };
  let out = build();
  while (bytes(out) > budget) {
    let looseShape = -1;
    for (let i = shapes.length - 1; i >= 0 && looseShape < 0; i--) if (!shapes[i]?.pinned) looseShape = i;
    if (thread.length > 4) thread = thread.slice(1);
    else if (looseShape >= 0) shapes = shapes.filter((_, i) => i !== looseShape);
    else if (thread.length > 1) thread = thread.slice(1);
    else if (comment.length > 200) comment = clip(comment, Math.floor(comment.length / 2));
    else if (shapes.length) shapes = [];
    else if (thread[0] && thread[0].text.length > 200) thread = [{ by: thread[0].by, text: clip(thread[0].text, Math.floor(thread[0].text.length / 2)) }];
    else break;
    out = build();
  }
  return out;
}

/** One firing per comment and board entry, whichever window or device sees it. */
export const idempotencyKey = (noteId: string, bot: BoardBot): string => `canvas-tag:${noteId}:${bot.key}`.slice(0, 200);

/** Who a bot's reply is from: the bot, by its address under the person, named by its label on this board. */
export function botAuthor(me: Author, bot: BoardBot): Author {
  const id = botAddress(me.id, bot.botId) ?? `bot:${me.id}/${bot.botId}`;
  return { id: id.slice(0, MAX_NAME), name: clip(botLabel(bot), MAX_NAME) };
}
export const isBotAuthor = (a: Author): boolean => a.id.startsWith("bot:");
/** A reply from one of my own bots (its address is under my id), as opposed to a teammate's bot. */
export const isMyBot = (a: Author, me: Author): boolean => a.id.startsWith(`bot:${me.id}/`);

/** An answer fit for one reply: trimmed, and cut with a pointer to the Agent when it is longer than a comment may be. */
export function replyText(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  if (t.length <= MAX_COMMENT) return t;
  const tail = "… (the rest is in the Agent)";
  return cutText(t, MAX_COMMENT - tail.length) + tail;
}

/** What one tagged bot is doing in one thread. `key` is the board entry, so two bots tagged in one comment each keep a line. */
export type TagStatus =
  | { key: string; kind: "answering"; bot: string }
  | { key: string; kind: "waiting"; bot: string }
  | { key: string; kind: "sharing"; bot: string }
  | { key: string; kind: "answered"; bot: string }
  | { key: string; kind: "failed"; bot: string; why: string };
type StatusOf<K extends TagStatus["kind"]> = Omit<Extract<TagStatus, { kind: K }>, "key">;
type NewStatus = StatusOf<"answering"> | StatusOf<"waiting"> | StatusOf<"sharing"> | StatusOf<"answered"> | StatusOf<"failed">;

/** What `agent.bot.trigger.v1` answered, read into what to do next. */
export type TriggerOutcome =
  | { kind: "answer"; text: string }
  | { kind: "follow"; runId: string }
  | { kind: "duplicate" }
  | { kind: "failed"; why: string };

const REASONS: Record<string, string> = {
  not_found: "has no mention trigger. Add one in Agent › Bots so it can answer when you tag it",
  disabled: "has its mention trigger turned off in Agent › Bots",
  filtered: "has a mention trigger whose filter did not match this comment",
  circuit_open: "is resting after failing several times in a row",
  rate_limited: "has run as often as it may this hour",
};

/** "in about 3 minutes", for a wait the Agent named; nothing when it named none. */
const inAbout = (ms: unknown): string => {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  const min = Math.max(1, Math.round(ms / 60_000));
  return min >= 90 ? ` It can answer again in about ${Math.round(min / 60)} hours` : ` It can answer again in about ${min} ${min === 1 ? "minute" : "minutes"}`;
};

/** A failed run: the Agent keeps it as a dead letter to try again when it says so. */
const errorWhy = (raw: Record<string, unknown>): string =>
  typeof raw.deadLetterId === "string" && raw.deadLetterId ? "ran into an error. The Agent kept the run so it can be tried again" : "ran into an error";

export function readTrigger(raw: unknown): TriggerOutcome {
  if (!isRecord(raw)) return { kind: "failed", why: "did not say how the run went" };
  const reason = typeof raw.reason === "string" ? raw.reason : typeof raw.skippedReason === "string" ? raw.skippedReason : "";
  if (raw.duplicate === true || raw.deduplicated === true || reason === "duplicate") return { kind: "duplicate" };
  if (raw.fired === false || raw.triggered === false) {
    if (reason === "rate_limited") return { kind: "failed", why: `${REASONS.rate_limited}.${inAbout(raw.retryAfterMs)}`.replace(/\.$/, "") };
    if (reason === "error") return { kind: "failed", why: errorWhy(raw) };
    return { kind: "failed", why: REASONS[reason] ?? (reason ? `did not run (${clip(reason, 80)})` : "did not run") };
  }
  const status = raw.status;
  if (status === "done" && typeof raw.text === "string") return { kind: "answer", text: raw.text };
  if ((status === "running" || status === "waiting") && typeof raw.runId === "string") return { kind: "follow", runId: raw.runId };
  if (status === "error" || status === "stopped") return { kind: "failed", why: status === "error" ? errorWhy(raw) : "was stopped" };
  if (typeof raw.text === "string") return { kind: "answer", text: raw.text };
  return { kind: "failed", why: "did not say how the run went" };
}

/** `agent.run.get.v1` read: finished with text, still going, or ended without an answer. */
export function readRun(raw: unknown): { kind: "answer"; text: string } | { kind: "going"; paused: boolean } | { kind: "failed"; why: string } {
  if (!isRecord(raw)) return { kind: "failed", why: "could not be followed" };
  const s = raw.status;
  if (s === "done") return typeof raw.text === "string" ? { kind: "answer", text: raw.text } : { kind: "failed", why: "finished without an answer" };
  if (s === "error" || s === "stopped" || s === "cancelled") return { kind: "failed", why: s === "error" ? "ran into an error" : "was stopped" };
  return { kind: "going", paused: raw.paused === true || s === "waiting" };
}

// ---- the engine

export interface NoteEntry { id: string; value: Note; pending?: unknown }
interface ReplyReceipt extends NoteEntry { seq: number }

export interface BoardBotsDeps {
  /** `mini.call`: another app's action, waiting for any approval it needs. */
  call(action: string, input: unknown): Promise<unknown>;
  /** Write a new reply to the comments room (create only); an offline receipt can still be pending. */
  write(id: string, note: Reply): Promise<ReplyReceipt>;
  /** A note as the room has it now. */
  get(id: string): Note | undefined;
  /** Whether the comment was written on this device. The person's other computer has it too, and the bots there would answer it a second time. */
  here?(id: string): boolean;
  kv?: { get<T = unknown>(key: string): Promise<T | null | undefined>; set(key: string, value: unknown): Promise<unknown>;
    /** Undefined, or no such call, on a host too old for it. */
    compareExchange?(key: string, expected: unknown, replacement: unknown): Promise<boolean | undefined> } | undefined;
  now(): number;
  sleep(ms: number): Promise<void>;
}

/**
 * One board's bots, on this device. `observe` is handed the comments room's entries on every change; a comment of mine,
 * written here and stored (not pending), written since `since`, that tags a board bot, fires it once.
 */
export class BoardBotsEngine {
  bots: BoardBot[] = [];
  /** The names teammates are asked under here (asks.ts), which are never a bot's tag. */
  people: readonly string[] = [];
  /** Per thread, one line per tagged bot, in the order they were tagged. */
  readonly status = new Map<ThreadId, TagStatus[]>();
  private fired = new Set<string>();
  private replyWrites = new Map<string, { note: Reply; label: string; at: (s: NewStatus) => void }>();
  private loaded = false;
  private saving: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  private closed = false;

  constructor(private deps: BoardBotsDeps, private keys: { bots: string; fired: string }, private me: Author, readonly since: number) {}

  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private changed(): void { for (const fn of this.listeners) fn(); }
  close(): void { this.closed = true; this.replyWrites.clear(); this.listeners.clear(); }

  async load(): Promise<void> {
    const kv = this.deps.kv;
    if (kv) {
      const [b, f] = await Promise.all([kv.get(this.keys.bots).catch(() => false), kv.get(this.keys.fired).catch(() => null)]);
      this.bots = readBoardBots(b);
      if (Array.isArray(f)) for (const k of f) if (typeof k === "string") this.fired.add(k);
    }
    this.loaded = true;
    this.changed();
  }

  setBots(next: BoardBot[]): Promise<void> { return this.changeBots(() => next); }

  /** Changes the roster as it is stored now, one change after another: another window may have put a bot on it since this one read it. */
  changeBots(change: (now: BoardBot[]) => BoardBot[]): Promise<void> {
    const work = this.saving.then(async () => {
      const kv = this.deps.kv, WHAT = "The bots on this board";
      let saved = kv ? undefined : readBoardBots(change(this.bots));
      for (let i = 0; kv && !saved; i++) {
        if (i > 5) throw new Error("Another Canvas pane kept changing the bots on this board. Try again.");
        const raw = await kv.get(this.keys.bots).catch(() => false), odd = leftOut(raw, (row) => readBoardBots([row]).length > 0, WHAT);
        const next = readBoardBots(change(readBoardBots(raw))), swapped = await kv.compareExchange?.(this.keys.bots, raw ?? undefined, [...next, ...odd]);
        if (swapped === false) continue;
        // The bots on screen, including mention choices, stay until the device accepts the change.
        if (swapped === undefined) await kv.set(this.keys.bots, [...next, ...odd]);
        saved = next;
      }
      if (this.closed || !saved) return;
      this.bots = saved;
      this.changed();
    });
    this.saving = work.catch(() => {});
    return work;
  }

  /** Comments to fire for, as they are now. Exposed for tests. */
  due(entries: Iterable<NoteEntry>): { entry: NoteEntry; thread: ThreadId; bot: BoardBot }[] {
    if (!this.loaded || !this.bots.length) return [];
    const out: { entry: NoteEntry; thread: ThreadId; bot: BoardBot }[] = [];
    for (const e of entries) {
      const v = e.value;
      if (e.pending === true || v.author?.id !== this.me.id || v.created < this.since || this.deps.here?.(e.id) === false) continue;
      const thread = (v.kind === "thread" ? e.id : v.thread) as ThreadId;
      for (const bot of taggedBots(v.text, this.bots, this.people)) if (!this.fired.has(idempotencyKey(e.id, bot))) out.push({ entry: e, thread, bot });
    }
    return out;
  }

  /**
   * `board` reads what is in a thread's frame (and which shape it is pinned to) when a bot fires, so the bot sees what it is
   * asked about. Without it the bot gets the thread alone.
   */
  observe(entries: readonly NoteEntry[], frameName: (id: ShapeId) => string, board?: (frame: ShapeId, pinned?: ShapeId) => BoardView | null): void {
    if (this.closed) return;
    for (const d of this.due(entries)) {
      this.fired.add(idempotencyKey(d.entry.id, d.bot));
      void this.saveFired();
      void this.fire(d, entries, frameName, board);
    }
  }

  /** A queued bot reply is not shared until the comments room confirms that exact entry. */
  repliesChanged(entries: readonly ReplyReceipt[], removed: readonly string[]): void {
    for (const entry of entries) if (!entry.pending) this.finishReply(entry.id, entry);
    for (const id of removed) this.finishReply(id);
  }

  repliesReplaced(): void {
    for (const id of this.replyWrites.keys()) this.finishReply(id);
  }

  private finishReply(id: string, receipt?: ReplyReceipt): void {
    const write = this.replyWrites.get(id);
    if (!write) return;
    this.replyWrites.delete(id);
    const { label, at, note } = write;
    const got = receipt?.value;
    if (receipt?.id === id && !receipt.pending && Number.isSafeInteger(receipt.seq) && receipt.seq > 0 &&
        got?.kind === "reply" && got.thread === note.thread && got.text === note.text && got.created === note.created &&
        got.author.id === note.author.id && got.author.name === note.author.name) {
      at({ kind: "answered", bot: label });
    } else {
      at({ kind: "failed", bot: label, why: "answered, but Canvas could not confirm its reply. Look for the answer in the Agent" });
    }
  }

  private async saveFired(): Promise<void> {
    await this.deps.kv?.set(this.keys.fired, [...this.fired].slice(-MAX_FIRED)).catch(() => {});
  }

  private set(thread: ThreadId, key: string, s: NewStatus | null): TagStatus | undefined {
    if (this.closed) return;
    const list = (this.status.get(thread) ?? []).filter((x) => x.key !== key);
    const at = (this.status.get(thread) ?? []).findIndex((x) => x.key === key);
    const row = s ? { ...s, key } : undefined;
    if (row) list.splice(at < 0 ? list.length : at, 0, row);
    if (list.length) this.status.set(thread, list); else this.status.delete(thread);
    this.changed();
    return row;
  }

  private async fire(
    d: { entry: NoteEntry; thread: ThreadId; bot: BoardBot }, entries: readonly NoteEntry[], frameName: (id: ShapeId) => string,
    board?: (frame: ShapeId, pinned?: ShapeId) => BoardView | null,
  ): Promise<void> {
    const { bot, thread } = d;
    const label = botLabel(bot);
    let row: TagStatus | undefined;
    const at = (s: NewStatus | null) => {
      // A newer tag of the same bot owns its status line, even if an earlier reply confirms later.
      if (!row || this.status.get(thread)?.includes(row)) row = this.set(thread, bot.key, s);
    };
    const head = entries.find((e) => e.id === thread)?.value;
    if (head?.kind !== "thread") return;
    const notes = [head, ...entries.filter((e) => e.value.kind === "reply" && e.value.thread === thread).map((e) => e.value)]
      .sort((a, b) => a.created - b.created)
      .filter((n) => n.created <= d.entry.value.created);
    at({ kind: "answering", bot: label });
    try {
      let view: BoardView | null = null;
      try { view = board?.(head.frame, head.shape) ?? null; } catch { view = null; }
      const out = readTrigger(await this.deps.call(BOT_TRIGGER, {
        botId: bot.botId,
        kind: "mention",
        idempotencyKey: idempotencyKey(d.entry.id, bot),
        payload: mentionPayload(bot, { note: d.entry, thread, notes, frameName: frameName(head.frame), board: view }),
      }));
      if (out.kind === "duplicate") { at(null); return; }
      if (out.kind === "failed") { at({ kind: "failed", bot: label, why: out.why }); return; }
      const text = out.kind === "answer" ? out.text : await this.follow(out.runId, at, label);
      if (text === null) return;
      await this.post(thread, bot, label, text, at);
    } catch (e) {
      at({ kind: "failed", bot: label, why: e instanceof Error && e.message ? `could not be reached: ${clip(e.message, 120)}` : "could not be reached" });
    }
  }

  /** A run that needs the person's OK or more time: looked at every few seconds until it ends or `FOLLOW_MS` passes. */
  private async follow(runId: string, at: (s: NewStatus) => void, label: string): Promise<string | null> {
    const until = this.deps.now() + FOLLOW_MS;
    let readUnavailable = false;
    while (!this.closed && this.deps.now() < until) {
      await this.deps.sleep(FOLLOW_EVERY_MS);
      if (this.closed || this.deps.now() >= until) break;
      const raw = await this.deps.call(RUN_GET, { task: runId }).catch(() => undefined);
      if (this.closed) return null;
      // A failed read is not an outcome. Keep following this run, never trigger the bot again.
      readUnavailable = raw === undefined;
      if (readUnavailable) continue;
      const r = readRun(raw);
      if (r.kind === "answer") return r.text;
      if (r.kind === "failed") { at({ kind: "failed", bot: label, why: r.why }); return null; }
      at(r.paused ? { kind: "waiting", bot: label } : { kind: "answering", bot: label });
    }
    if (!this.closed) at({ kind: "failed", bot: label, why: readUnavailable
      ? "could not be checked. Look for its answer in the Agent"
      : "is still working. Its answer will be in the Agent" });
    return null;
  }

  private async post(thread: ThreadId, bot: BoardBot, label: string, answer: string, at: (s: NewStatus) => void): Promise<void> {
    if (this.closed) return;
    const text = replyText(answer);
    if (!text) { at({ kind: "failed", bot: label, why: "answered with nothing" }); return; }
    const head = this.deps.get(thread);
    if (head?.kind !== "thread") { at({ kind: "failed", bot: label, why: "answered, but the thread is gone. The answer is in the Agent" }); return; }
    if (head.resolved) { at({ kind: "failed", bot: label, why: "answered after the thread was resolved. The answer is in the Agent" }); return; }
    const id = noteId("r");
    const note = newReply(thread, botAuthor(this.me, bot), text, this.deps.now());
    this.replyWrites.set(id, { note, label, at });
    at({ kind: "sharing", bot: label });
    try {
      const saved = await this.deps.write(id, note);
      if (!saved.pending || saved.id !== id) this.finishReply(id, saved);
    } catch {
      this.finishReply(id);
    }
  }
}

/** One line for a thread's status, as the panel shows it. */
export function statusLine(s: TagStatus | NewStatus): string {
  switch (s.kind) {
    case "answering": return `${s.bot} is reading the thread…`;
    case "waiting": return `${s.bot} is waiting for your OK in the Agent.`;
    case "sharing": return `${s.bot}'s reply is waiting for the board to confirm it.`;
    case "answered": return `${s.bot} answered.`;
    case "failed": return `${s.bot} ${s.why}.`;
  }
}
