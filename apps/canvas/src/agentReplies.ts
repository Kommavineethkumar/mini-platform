// Comments to the Agent (Labs `labsAnnotate`): the Agent's answer comes back to the shape. A comment sent to the Agent used to
// leave the board with nothing to show for it; now its pin stays on the shape and follows the run the Agent started for it
// (working, waiting for your OK, answered, stopped), and pressing the pin shows the Agent's answer right beside the shape.
//
// How the run is found: the hand-off opens the Agent's panel and gives no run id back, so Canvas looks at the Agent's
// recent runs (`agent.runs.list.v1`, the same read Voice uses) for one that started just after the send, was started by a
// person (no trigger, no parent run), and whose title is the one the Agent gives a chat that begins with these words. When
// none turns up the pin says so, and the answer is in the Agent as always. Then it reads that run (`agent.run.get.v1`)
// every few seconds until it ends. Both are reads: nothing here starts, changes or approves anything.
//
// What it keeps stays on this device, per board and person, never in the board's shared rooms. Pure but for the engine's
// I/O, which is passed in.
import { readRun, RUN_GET } from "./boardBots";
import { isShapeId, type ShapeId } from "./model";

export const RUNS_LIST = "agent.runs.list.v1";
/** How long after a send Canvas looks for the run, and how often. */
export const FIND_MS = 20_000;
export const FIND_EVERY_MS = 1_500;
/** How long a run is followed, from the send, and how often it is read. */
export const FOLLOW_MS = 15 * 60_000;
export const FOLLOW_EVERY_MS = 4_000;
/** Sends kept per board, how long, and how much of an answer. */
export const MAX_SENT = 20;
export const KEEP_MS = 7 * 24 * 60 * 60_000;
export const MAX_ANSWER = 6_000;
const MAX_TEXT = 2_000;
const MAX_LABEL = 41;
const MAX_PROMPT = 20_000;

export type SentState = "finding" | "working" | "waiting" | "answered" | "stopped" | "unknown";

/** One send to the Agent: the comments in it (one, or several sent together), and what became of its run. */
export interface Sent {
  id: string;
  items: { shape: ShapeId; label: string; text: string }[];
  /** The message as sent: how its run is recognised. */
  prompt: string;
  sentAt: number;
  state: SentState;
  runId?: string;
  answer?: string;
  /** Why it stopped, in the Agent's words, cut short. */
  why?: string;
}

/** Where a board's sends are kept: one key per board (the room's scope) and person, in this workspace's `storage.kv`. */
export const sentKey = (board: string, person: string, copyRoom?: string) =>
  `canvas-annotate-sent:v1:${JSON.stringify(copyRoom ? [board, person, copyRoom] : [board, person])}`;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const STATES: readonly SentState[] = ["finding", "working", "waiting", "answered", "stopped", "unknown"];
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The title the Agent gives a chat from its first message (apps/agent/src/core/store.ts `titleFrom`): the first sentence,
 * single-spaced, cut at 60 characters on a word, without a closing full stop.
 */
export function chatTitle(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return "New chat";
  const first = t.split(/(?<=[.?!])\s/)[0] ?? t;
  const s = first.length <= 60 ? first : `${first.slice(0, 57).replace(/\s+\S*$/, "")}…`;
  return s.replace(/[.]$/, "");
}

/** Whether a run's title is the one a chat that starts with `prompt` gets. */
export function titleMatches(title: unknown, prompt: string): boolean {
  if (typeof title !== "string" || !title) return false;
  if (title === chatTitle(prompt)) return true;
  // A cut title still starts the message; a short one says too little to tell two messages apart.
  const head = title.replace(/…$/, "");
  return head.length >= 12 && prompt.replace(/\s+/g, " ").trim().startsWith(head);
}

/** The run started for `sent`: a person's run (no trigger, no parent), begun just after the send, with its title. */
export function findRun(raw: unknown, sent: Pick<Sent, "prompt" | "sentAt">, claimed: ReadonlySet<string> = new Set()): string | null {
  const runs = isRecord(raw) && Array.isArray(raw.runs) ? raw.runs : [];
  let best: { id: string; at: number } | null = null;
  for (const r of runs) {
    if (!isRecord(r) || typeof r.id !== "string" || !r.id || claimed.has(r.id)) continue;
    if (r.parentRunId || r.triggerSource || typeof r.startedAt !== "number") continue;
    if (r.startedAt < sent.sentAt - 2_000 || r.startedAt > sent.sentAt + FIND_MS) continue;
    if (!titleMatches(r.title, sent.prompt)) continue;
    if (!best || r.startedAt < best.at) best = { id: r.id, at: r.startedAt };
  }
  return best?.id ?? null;
}

function readSentOne(v: unknown, now: number): Sent | null {
  if (!isRecord(v) || typeof v.id !== "string" || !v.id || v.id.length > 64) return null;
  if (typeof v.prompt !== "string" || !v.prompt.trim() || v.prompt.length > MAX_PROMPT) return null;
  if (typeof v.sentAt !== "number" || !Number.isFinite(v.sentAt) || now - v.sentAt > KEEP_MS) return null;
  if (!STATES.includes(v.state as SentState) || !Array.isArray(v.items)) return null;
  const items: Sent["items"] = [];
  for (const it of v.items) {
    if (!isRecord(it) || !isShapeId(it.shape) || typeof it.label !== "string" || !it.label || it.label.length > MAX_LABEL) continue;
    if (typeof it.text !== "string" || !it.text.trim() || it.text.length > MAX_TEXT) continue;
    items.push({ shape: it.shape, label: it.label, text: it.text });
  }
  if (!items.length) return null;
  return {
    id: v.id, items, prompt: v.prompt, sentAt: v.sentAt, state: v.state as SentState,
    ...(typeof v.runId === "string" && v.runId && v.runId.length <= 100 ? { runId: v.runId } : {}),
    ...(typeof v.answer === "string" && v.answer ? { answer: v.answer.slice(0, MAX_ANSWER) } : {}),
    ...(typeof v.why === "string" && v.why ? { why: v.why.slice(0, 200) } : {}),
  };
}

/** Sends as stored (`{v: 1, items}`): malformed and week-old ones dropped, newest `MAX_SENT` kept, oldest first. */
export function readSent(raw: unknown, now: number): Sent[] {
  if (!isRecord(raw) || raw.v !== 1 || !Array.isArray(raw.items)) return [];
  const out: Sent[] = [], seen = new Set<string>();
  for (const v of raw.items) {
    const s = readSentOne(v, now);
    if (s && !seen.has(s.id)) { seen.add(s.id); out.push(s); }
  }
  return out.slice(-MAX_SENT);
}
export const storedSent = (list: readonly Sent[]) => ({ v: 1 as const, items: list });

/** Per shape, its sends, newest first: what its pin shows. */
export function sentByShape(list: readonly Sent[]): Map<ShapeId, Sent[]> {
  const out = new Map<ShapeId, Sent[]>();
  for (const s of [...list].sort((a, b) => b.sentAt - a.sentAt)) {
    for (const shape of new Set(s.items.map((i) => i.shape))) {
      const l = out.get(shape) ?? [];
      l.push(s);
      out.set(shape, l);
    }
  }
  return out;
}

/** A send still on its way: its pin keeps watching. */
export const going = (s: Pick<Sent, "state">): boolean => s.state === "finding" || s.state === "working" || s.state === "waiting";

/** One line for where a send is, as its pin and card say it. */
export function sentLine(s: Pick<Sent, "state" | "why">): string {
  switch (s.state) {
    case "finding": return "Sent. Waiting for the Agent to start.";
    case "working": return "The Agent is working on it…";
    case "waiting": return "The Agent is waiting for your OK.";
    case "answered": return "The Agent answered.";
    case "stopped": return s.why ? `The Agent ${s.why}.` : "The Agent stopped without an answer.";
    case "unknown": return s.why ?? "Sent. Its answer is in the Agent.";
  }
}

export interface RepliesDeps {
  /** `mini.call` for the two reads; absent on a host that has none, and then sends are kept as sent, unfollowed. */
  call?: ((action: string, input: unknown) => Promise<unknown>) | undefined;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Keep the list on this device. */
  save(list: readonly Sent[]): void;
}

/** One board's sends on this device: adds them, follows each one's run, and says when anything changes. */
export class AgentReplies {
  list: Sent[] = [];
  private following = new Set<string>();
  private listeners = new Set<() => void>();
  private closed = false;

  constructor(private deps: RepliesDeps) {}

  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  close(): void { this.closed = true; this.listeners.clear(); }

  /** The sends read back from this device; those still on their way are followed again. */
  load(list: readonly Sent[]): void {
    const mine = this.list.filter((s) => !list.some((l) => l.id === s.id));
    this.list = [...list, ...mine].slice(-MAX_SENT);
    this.changed(false);
    for (const s of this.list) if (going(s)) void this.follow(s.id);
  }

  /** A send that just went: kept, and its run looked for. */
  add(s: Omit<Sent, "state">): void {
    this.list = [...this.list, { ...s, state: "finding" as const }].slice(-MAX_SENT);
    this.changed();
    void this.follow(s.id);
  }

  /** Forget what was sent about one shape: its pin goes; a send that also covered other shapes stays on theirs. */
  forget(shape: ShapeId): void {
    this.list = this.list.map((s) => ({ ...s, items: s.items.filter((i) => i.shape !== shape) })).filter((s) => s.items.length > 0);
    this.changed();
  }

  private changed(save = true): void {
    if (this.closed) return;
    if (save) this.deps.save(this.list);
    for (const fn of this.listeners) fn();
  }

  private patch(id: string, p: Partial<Sent>): void {
    if (this.closed || !this.list.some((s) => s.id === id)) return;
    this.list = this.list.map((s) => (s.id === id ? { ...s, ...p } : s));
    this.changed();
  }

  private get(id: string): Sent | undefined { return this.list.find((s) => s.id === id); }

  private async follow(id: string): Promise<void> {
    if (this.following.has(id)) return;
    this.following.add(id);
    try { await this.watch(id); } finally { this.following.delete(id); }
  }

  private async watch(id: string): Promise<void> {
    const { call } = this.deps;
    const first = this.get(id);
    if (!first) return;
    if (!call) { this.patch(id, { state: "unknown" }); return; }
    let runId = first.runId;
    while (!runId) {
      const s = this.get(id);
      if (this.closed || !s) return;
      if (this.deps.now() > s.sentAt + FIND_MS) { this.patch(id, { state: "unknown" }); return; }
      await this.deps.sleep(FIND_EVERY_MS);
      if (this.closed) return;
      const runs = await call(RUNS_LIST, { limit: 20 }).catch(() => null);
      if (this.closed || !this.get(id)) return;
      // Match and claim together: another pin may have claimed a run while this list was in flight.
      const claimed = new Set(this.list.flatMap((x) => (x.runId ? [x.runId] : [])));
      runId = findRun(runs, s, claimed) ?? undefined;
      if (runId) this.patch(id, { runId, state: "working" });
    }
    while (!this.closed) {
      const s = this.get(id);
      if (!s) return;
      if (this.deps.now() > s.sentAt + FOLLOW_MS) { this.patch(id, { state: "unknown", why: "The Agent is still working. Its answer will be in the Agent." }); return; }
      const raw = await call(RUN_GET, { task: runId }).catch(() => undefined);
      if (this.closed) return;
      // A read that failed (the Agent busy or reloading) is tried again; only the run's own end stops the pin.
      if (raw === undefined) { await this.deps.sleep(FOLLOW_EVERY_MS); continue; }
      // Completion is known, but this read cannot say whether or why there is no displayable answer.
      if (isRecord(raw) && raw.status === "done" && (typeof raw.text !== "string" || !raw.text.trim())) {
        this.patch(id, { state: "unknown", why: "Finished. No answer is available here." });
        return;
      }
      const r = readRun(raw);
      if (r.kind === "answer") { this.patch(id, { state: "answered", answer: clip(r.text.trim(), MAX_ANSWER) }); return; }
      if (r.kind === "failed") { this.patch(id, { state: "stopped", why: r.why }); return; }
      const state: SentState = r.paused ? "waiting" : "working";
      if (s.state !== state) this.patch(id, { state });
      await this.deps.sleep(FOLLOW_EVERY_MS);
    }
  }
}
