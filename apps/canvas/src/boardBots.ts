// Tag a bot on the board (Labs, Canvas setting `labsTagBots`, off by default). The person adds some of their own bots to a
// canvas; when they tag one in a frame comment (`@Code Reviewer`), Canvas fires that bot's mention trigger through the
// Agent (`agent.bot.trigger.v1`) with the thread as untrusted data, and posts the bot's answer as a reply in the same thread.
//
// What keeps it safe: only a comment the person wrote themselves, on this device, after the switch was on, ever fires a
// bot, and only one of their own bots that they added to this board. A teammate's words never start anyone's bot. The bot
// runs in its own mode with its own triggers, limits and approvals: nothing here lets it do more than it already could.
// Everything but the engine's I/O (passed in as `BoardBotsDeps`) is pure.
import { botAddress } from "@mini/types";
import { MAX_COMMENT, MAX_NAME, newReply, noteId, type Author, type Note, type ThreadId } from "./feedback";
import type { ShapeId } from "./model";

/** The Canvas app's own Labs switch (manifest setting `labsTagBots`, off by default). */
export const LABS_TAG_BOTS = "labsTagBots";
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
 */
export function taggedBots(text: string, bots: readonly BoardBot[]): BoardBot[] {
  const lower = text.toLowerCase();
  const taken: [number, number][] = [];
  const out: BoardBot[] = [];
  for (const b of [...bots].sort((x, y) => botLabel(y).length - botLabel(x).length)) {
    const needle = `@${botLabel(b).toLowerCase()}`;
    for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + 1)) {
      const end = at + needle.length;
      const before = at === 0 ? " " : lower.charAt(at - 1);
      const after = end >= lower.length ? " " : lower.charAt(end);
      if (!/\s/.test(before) || /[\p{L}\p{N}_]/u.test(after)) continue;
      if (taken.some(([s, e]) => at < e && end > s)) continue;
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
}

/** The trigger's payload: the frame, why the bot is on this board, and the thread, each note trimmed. All of it is data to the bot. */
export function mentionPayload(bot: BoardBot, c: MentionContext): Record<string, unknown> {
  const last = c.notes.slice(-THREAD_NOTES);
  return {
    source: "canvas",
    event: "canvas.comment.mention",
    frame: clip(c.frameName, 120),
    ...(bot.purpose ? { purpose: bot.purpose } : {}),
    comment: { by: c.note.value.author.name, text: clip(c.note.value.text, NOTE_CHARS * 2) },
    thread: last.map((n) => ({ by: n.author.name, text: clip(n.text, NOTE_CHARS) })),
    ...(c.notes.length > last.length ? { earlier: c.notes.length - last.length } : {}),
    reply: "Your answer is posted as a reply in this comment thread, where everyone on the board can read it. Keep it short.",
  };
}

/** One firing per comment and board entry, whichever window or device sees it. */
export const idempotencyKey = (noteId: string, bot: BoardBot): string => `canvas-tag:${noteId}:${bot.key}`.slice(0, 200);

/** Who a bot's reply is from: the bot, by its address under the person, named by its label on this board. */
export function botAuthor(me: Author, bot: BoardBot): Author {
  const id = botAddress(me.id, bot.botId) ?? `bot:${me.id}/${bot.botId}`;
  return { id: id.slice(0, MAX_NAME), name: clip(botLabel(bot), MAX_NAME) };
}
export const isBotAuthor = (a: Author): boolean => a.id.startsWith("bot:");

/** An answer fit for one reply: trimmed, and cut with a pointer to the Agent when it is longer than a comment may be. */
export function replyText(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  if (t.length <= MAX_COMMENT) return t;
  const tail = "… (the rest is in the Agent)";
  return t.slice(0, MAX_COMMENT - tail.length) + tail;
}

export type TagStatus =
  | { kind: "answering"; bot: string }
  | { kind: "waiting"; bot: string }
  | { kind: "answered"; bot: string }
  | { kind: "failed"; bot: string; why: string };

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

export function readTrigger(raw: unknown): TriggerOutcome {
  if (!isRecord(raw)) return { kind: "failed", why: "did not say how the run went" };
  if (raw.duplicate === true || raw.deduplicated === true) return { kind: "duplicate" };
  if (raw.fired === false || raw.triggered === false) {
    const reason = typeof raw.reason === "string" ? raw.reason : typeof raw.skippedReason === "string" ? raw.skippedReason : "";
    return { kind: "failed", why: REASONS[reason] ?? (reason ? `did not run (${clip(reason, 80)})` : "did not run") };
  }
  const status = raw.status;
  if (status === "done" && typeof raw.text === "string") return { kind: "answer", text: raw.text };
  if ((status === "running" || status === "waiting") && typeof raw.runId === "string") return { kind: "follow", runId: raw.runId };
  if (status === "error" || status === "stopped") return { kind: "failed", why: status === "error" ? "ran into an error" : "was stopped" };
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

export interface BoardBotsDeps {
  /** `mini.call`: another app's action, waiting for any approval it needs. */
  call(action: string, input: unknown): Promise<unknown>;
  /** Write a new note to the comments room (create only). */
  write(id: string, note: Note): Promise<void>;
  /** A note as the room has it now. */
  get(id: string): Note | undefined;
  kv?: { get<T = unknown>(key: string): Promise<T | null | undefined>; set(key: string, value: unknown): Promise<unknown> } | undefined;
  now(): number;
  sleep(ms: number): Promise<void>;
}

/**
 * One board's bots, on this device. `observe` is handed the comments room's entries on every change; a comment of mine,
 * stored (not pending), written since `since`, that tags a board bot, fires it once.
 */
export class BoardBotsEngine {
  bots: BoardBot[] = [];
  readonly status = new Map<ThreadId, TagStatus>();
  private fired = new Set<string>();
  private loaded = false;
  private listeners = new Set<() => void>();
  private closed = false;

  constructor(private deps: BoardBotsDeps, private keys: { bots: string; fired: string }, private me: Author, readonly since: number) {}

  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private changed(): void { for (const fn of this.listeners) fn(); }
  close(): void { this.closed = true; this.listeners.clear(); }

  async load(): Promise<void> {
    const kv = this.deps.kv;
    if (kv) {
      const [b, f] = await Promise.all([kv.get(this.keys.bots).catch(() => null), kv.get(this.keys.fired).catch(() => null)]);
      this.bots = readBoardBots(b);
      if (Array.isArray(f)) for (const k of f) if (typeof k === "string") this.fired.add(k);
    }
    this.loaded = true;
    this.changed();
  }

  async setBots(next: BoardBot[]): Promise<void> {
    this.bots = readBoardBots(next);
    this.changed();
    await this.deps.kv?.set(this.keys.bots, this.bots);
  }

  /** Comments to fire for, as they are now. Exposed for tests. */
  due(entries: Iterable<NoteEntry>): { entry: NoteEntry; thread: ThreadId; bot: BoardBot }[] {
    if (!this.loaded || !this.bots.length) return [];
    const out: { entry: NoteEntry; thread: ThreadId; bot: BoardBot }[] = [];
    for (const e of entries) {
      const v = e.value;
      if (e.pending === true || v.author.id !== this.me.id || v.created < this.since) continue;
      const thread = (v.kind === "thread" ? e.id : v.thread) as ThreadId;
      for (const bot of taggedBots(v.text, this.bots)) if (!this.fired.has(idempotencyKey(e.id, bot))) out.push({ entry: e, thread, bot });
    }
    return out;
  }

  observe(entries: readonly NoteEntry[], frameName: (id: ShapeId) => string): void {
    if (this.closed) return;
    for (const d of this.due(entries)) {
      this.fired.add(idempotencyKey(d.entry.id, d.bot));
      void this.saveFired();
      void this.fire(d, entries, frameName);
    }
  }

  private async saveFired(): Promise<void> {
    await this.deps.kv?.set(this.keys.fired, [...this.fired].slice(-MAX_FIRED)).catch(() => {});
  }

  private set(thread: ThreadId, s: TagStatus): void {
    if (this.closed) return;
    this.status.set(thread, s);
    this.changed();
  }

  private async fire(d: { entry: NoteEntry; thread: ThreadId; bot: BoardBot }, entries: readonly NoteEntry[], frameName: (id: ShapeId) => string): Promise<void> {
    const { bot, thread } = d;
    const label = botLabel(bot);
    const head = entries.find((e) => e.id === thread)?.value;
    if (head?.kind !== "thread") return;
    const notes = [head, ...entries.filter((e) => e.value.kind === "reply" && e.value.thread === thread).map((e) => e.value)]
      .sort((a, b) => a.created - b.created)
      .filter((n) => n.created <= d.entry.value.created);
    this.set(thread, { kind: "answering", bot: label });
    try {
      const out = readTrigger(await this.deps.call(BOT_TRIGGER, {
        botId: bot.botId,
        kind: "mention",
        idempotencyKey: idempotencyKey(d.entry.id, bot),
        payload: mentionPayload(bot, { note: d.entry, thread, notes, frameName: frameName(head.frame) }),
      }));
      if (out.kind === "duplicate") { this.status.delete(thread); this.changed(); return; }
      if (out.kind === "failed") { this.set(thread, { kind: "failed", bot: label, why: out.why }); return; }
      const text = out.kind === "answer" ? out.text : await this.follow(out.runId, thread, label);
      if (text === null) return;
      await this.post(thread, bot, label, text);
    } catch (e) {
      this.set(thread, { kind: "failed", bot: label, why: e instanceof Error && e.message ? `could not be reached: ${clip(e.message, 120)}` : "could not be reached" });
    }
  }

  /** A run that needs the person's OK or more time: looked at every few seconds until it ends or `FOLLOW_MS` passes. */
  private async follow(runId: string, thread: ThreadId, label: string): Promise<string | null> {
    const until = this.deps.now() + FOLLOW_MS;
    while (!this.closed && this.deps.now() < until) {
      await this.deps.sleep(FOLLOW_EVERY_MS);
      const r = readRun(await this.deps.call(RUN_GET, { task: runId }).catch(() => null));
      if (r.kind === "answer") return r.text;
      if (r.kind === "failed") { this.set(thread, { kind: "failed", bot: label, why: r.why }); return null; }
      this.set(thread, r.paused ? { kind: "waiting", bot: label } : { kind: "answering", bot: label });
    }
    if (!this.closed) this.set(thread, { kind: "failed", bot: label, why: "is still working. Its answer will be in the Agent" });
    return null;
  }

  private async post(thread: ThreadId, bot: BoardBot, label: string, answer: string): Promise<void> {
    const text = replyText(answer);
    if (!text) { this.set(thread, { kind: "failed", bot: label, why: "answered with nothing" }); return; }
    const head = this.deps.get(thread);
    if (head?.kind !== "thread") { this.set(thread, { kind: "failed", bot: label, why: "answered, but the thread is gone. The answer is in the Agent" }); return; }
    if (head.resolved) { this.set(thread, { kind: "failed", bot: label, why: "answered after the thread was resolved. The answer is in the Agent" }); return; }
    await this.deps.write(noteId("r"), newReply(thread, botAuthor(this.me, bot), text, this.deps.now()));
    this.set(thread, { kind: "answered", bot: label });
  }
}

/** One line for a thread's status, as the panel shows it. */
export function statusLine(s: TagStatus): string {
  switch (s.kind) {
    case "answering": return `${s.bot} is reading the thread…`;
    case "waiting": return `${s.bot} is waiting for your OK in the Agent.`;
    case "answered": return `${s.bot} answered.`;
    case "failed": return `${s.bot} ${s.why}.`;
  }
}
