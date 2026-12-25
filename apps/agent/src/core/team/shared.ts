// Shared chats: what one shared chat is, which words of a chat may go, and how they are carried. Pure: no SDK, no page.
// What goes is a copy of the words the person ticked. Steps, tool results, thinking, files, pictures and attachments never do.
// Everything that comes out of a shared room passes `checkChat`, `checkPiece` and `parseCopy` before anything else sees it.
// docs/design/agent-shared-chats.md
import { shareRefusal } from "../chatBring";
import { replyText } from "../chat-export";
import { redactSecrets } from "../memory/safety";
import type { Conversation, ConversationSummary, PlanArtifact, Run, TodoItem } from "../types";

/** The list: one small entry per shared chat, by its id. */
export const CHATS_ROOM = "chats";
/** One version's words. Each version has a room of its own, so an update never leaves half of the old and half of the new. */
export const copyRoom = (copy: string) => `chat-copy-${copy}`;

export const MAX_COPY_BYTES = 512 * 1024;
/** Raw bytes in one piece: 30,000 base64 characters, under the 32 KB one entry may hold. */
export const PIECE_BYTES = 22_500;
export const PIECE_CHARS = (PIECE_BYTES / 3) * 4;
export const NAME_MAX = 120;
export const NOTE_MAX = 200;
export const MAX_TURNS = 2000;
/** What the checklist goes by among the ticks a device remembers. No message of a chat has this id. */
export const STANDS = "where it stands";
/** The most of a checklist that goes, and of one line of it. */
export const MAX_STANDS = 40;
export const STAND_CHARS = 240;
/** A filter earns its place once the list no longer fits a look. */
export const FILTER_FROM = 9;

export interface Person { id: string; name: string }
export interface SharedChat {
  v: 1; id: string; title: string; note?: string; by: Person;
  /** When it was first shared, and when its copy last changed. */
  at: number; updatedAt: number;
  /** When it stops being shared by itself. Without one it stays until its owner stops it. */
  until?: number;
  version: number; turns: number; size: number; sha256: string; pieces: number; copy: string;
}
/** One message of a copy: what the person wrote, or what the Agent answered. */
export interface SharedTurn { who: "person" | "agent"; text: string; at?: number }
/** One line of the chat's own checklist: done, being done, left to do, or blocked, with what it waits for. */
export interface StandItem { state: "done" | "now" | "left" | "stuck"; text: string; why?: string }
export interface SharedCopy { turns: SharedTurn[]; /** Where the work stands, when the sharer sent it along. */ stands?: StandItem[] }
/** What a room hands out, as far as this needs it. `by` is stamped by Mini, not by the writer. */
export interface Row<T = unknown> { id: string; value: T; by: string; at: number; seq?: number; pending?: true }

export const TOKEN = /^[a-z0-9]{16,40}$/;
const SHA = /^[0-9a-f]{64}$/;
// Control characters, and the marks that turn text round.
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are exactly the characters to refuse
const ODD = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2028\u2029\u2066-\u2069\ufeff]/;
// A message may hold new lines and tabs.
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are exactly the characters to leave out
const ODD_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const whole = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const only = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every((k) => keys.includes(k));
export const isPerson = (v: unknown): v is Person => isRecord(v) && only(v, ["id", "name"]) &&
  typeof v.id === "string" && v.id.length > 0 && v.id.length <= 200 && typeof v.name === "string" && v.name.trim().length > 0 && v.name.length <= 200 && !ODD.test(v.name);
/** Past this a clock is not a date any more (year 2200). */
const LATEST = 7_258_118_400_000;

export const newToken = (): string => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");
export const piecesFor = (size: number): number => Math.ceil(size / PIECE_BYTES);
export const pieceId = (index: number): string => `p${String(index).padStart(4, "0")}`;

/** One line of at most `max` characters: odd characters become a space, and no emoji is cut in half. */
export const cleanLine = (text: string, max: number): string =>
  [...text].map((c) => ODD.test(c) ? " " : c).join("").replace(/ {2,}/g, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "").trim();
/** The first `max` characters, never half of one. */
export const cutTo = (text: string, max: number): string => text.length > max ? text.slice(0, max).replace(/[\ud800-\udbff]$/, "") : text;
export const cleanText = (text: string): string => text.replace(/\r\n?/g, "\n").replace(ODD_TEXT, "").trim();

// ------------------------------------------------------------------ what may go

type Told = Pick<Conversation, "projectId" | "projectWorkspace">;
export const bare = (id: string | undefined) => id?.split("/").at(-1);
/** Where a copy would go: the workspace, and the project when the person has one open. */
export interface Place { workspaceId: string; projectId?: string | undefined }

/** Why a chat can never be shared, by what the chat list knows of it: said on the row, before anything is read. */
export function kindRefusal(c: Pick<ConversationSummary, "bot" | "mailOf" | "workOf">): string | undefined {
  if (c.bot) return "A bot's chat can't be shared.";
  if (c.mailOf) return "A mail chat can't be shared.";
  if (c.workOf) return "A task's chat can't be shared.";
  return undefined;
}

/** A chat kept in a project is for that project's people, so it is shared from there and nowhere wider. */
export function placeRefusal(chat: Told, place: Place): string | undefined {
  if (!chat.projectId) return undefined;
  if (chat.projectWorkspace && bare(chat.projectWorkspace) !== bare(place.workspaceId)) return "This chat belongs to a project in another workspace. Open that project to share it there.";
  return bare(chat.projectId) === bare(place.projectId) ? undefined : "This chat belongs to a project. Open that project in Mini to share it with its people.";
}

const REFUSED = {
  bot: "A bot's chat can't be shared.", mail: "A mail chat can't be shared.", work: "A task's chat can't be shared.", open: "",
  private: "This chat was private or kept in a Room, so it can't be shared.",
  missing: "Part of this chat is no longer saved, so Mini can't check what is in it. It can't be shared.",
  gone: "That chat is no longer there.", empty: "There is nothing in this chat to share yet.",
} as const;

/** One message the person may tick, with its words exactly as they would go. */
export interface Choice extends SharedTurn { /** The message's id in the person's own chat. It stays on this device. */ id: string; /** Secrets taken out of it. */ hidden: number }
export interface Standing { items: StandItem[]; hidden: number; /** They are the steps of the agent's plan. `from` is the message that shows it. */ plan?: { from?: string } }
export type Choices = { ok: true; turns: Choice[]; /** Its checklist or else its plan, while something on it is still to be done. */ stands?: Standing; /** The answer being written now is not in it. */ writing: boolean } | { ok: false; message: string };

/** Why nothing of a chat may go to this team, not even a question its agent asked. Every run of it, and every helper under them, is checked. */
export function whyNot(conv: Conversation, runs: ReadonlyMap<string, Run>, children: ReadonlyMap<string, Run>, place: Place): string | undefined {
  const why = shareRefusal(conv, runs, { children });
  return why ? REFUSED[why] : placeRefusal(conv, place);
}

/** The words of a chat that may be shared, or why none may. */
export function choicesOf(conv: Conversation, runs: ReadonlyMap<string, Run>, children: ReadonlyMap<string, Run>, place: Place): Choices {
  const why = whyNot(conv, runs, children, place);
  if (why !== undefined) return { ok: false, message: why };
  const turns: Choice[] = [];
  let writing = false;
  const add = (id: string, who: SharedTurn["who"], raw: string, at: number | undefined) => {
    const { text, count } = redactSecrets(cleanText(raw));
    if (text) turns.push({ id, who, text, hidden: count, ...(whole(at, 1, LATEST) ? { at } : {}) });
  };
  for (const item of conv.items ?? []) {
    if (item.kind === "user") add(item.id, "person", String(item.text ?? ""), item.at);
    else if (item.kind === "run") {
      const run = runs.get(item.runId);
      if (!run) continue;
      if (run.status === "running" || run.status === "waiting") { writing = true; continue; }
      add(item.id, "agent", replyText(run), run.endedAt ?? run.startedAt);
    }
  }
  if (!turns.length) return { ok: false, message: REFUSED.empty };
  const plan = conv.activePlan;
  let stands = standingOf(conv.todo);
  if (!stands && plan) {
    const steps = standingOf(planLines(plan)), from = conv.items.find((i) => i.kind === "run" && runs.get(i.runId)?.plan?.id === plan.id)?.id;
    if (steps) stands = { ...steps, plan: { ...(from === undefined ? {} : { from }) } };
  }
  return { ok: true, turns, writing, ...(stands ? { stands } : {}) };
}

const STATE = { done: "done", in_progress: "now", pending: "left", blocked: "stuck" } as const;
const standLine = (raw: unknown) => { const { text, count } = redactSecrets(cleanLine(typeof raw === "string" ? raw : "", STAND_CHARS * 4)); return { text: cleanLine(text, STAND_CHARS), count }; };
/** A checklist line's words as teammates have them, to tell which line of the person's own chat a part is about. */
export const standText = (raw: string): string => standLine(raw).text;
type StandLine = Pick<TodoItem, "text" | "status" | "blockedReason">;
/**
 * A plan's steps as lines of a checklist. A step whose check says it wasn't done is not done here either, whatever the step says of itself.
 * What Mini recorded against a step stays here: it can name what the person refused.
 */
export function planLines(plan: Pick<PlanArtifact, "steps" | "status" | "skill">): StandLine[] {
  if (plan.skill || plan.status === "dropped" || plan.status === "revised") return [];
  return (plan.steps ?? []).map(({ text, status, outcome, note, doubt }) => {
    const missing = outcome === "partly" || outcome === "not_done";
    return { text, status: missing ? "blocked" : doubt && status === "done" ? "pending" : status, ...((missing || status === "blocked") && note ? { blockedReason: note } : {}) };
  });
}
/** The lines of the person's own chat that teammates can take on: the checklist, or else the plan. As {@link choicesOf} picks them. */
export const ownLines = (todo: readonly StandLine[], plan: PlanArtifact | undefined): readonly StandLine[] => todo.some((i) => i.status !== "done") ? todo : plan ? planLines(plan) : todo;
/** The checklist as it would go. One with nothing left says nothing the answers don't, so it is not offered. */
function standingOf(todo: readonly StandLine[] | undefined): Standing | undefined {
  let hidden = 0;
  const line = (raw: unknown) => { const { text, count } = standLine(raw); hidden += count; return text; };
  const items: StandItem[] = [];
  for (const item of (todo ?? []).slice(0, MAX_STANDS)) {
    const text = line(item.text), why = item.status === "blocked" ? line(item.blockedReason) : "";
    if (text) items.push({ state: STATE[item.status] ?? "left", text, ...(why ? { why } : {}) });
  }
  return items.some((i) => i.state !== "done") ? { items, hidden } : undefined;
}

// ------------------------------------------------------------------ a copy's words as bytes

export function encodeCopy({ turns, stands }: { turns: readonly SharedTurn[]; stands?: readonly StandItem[] | undefined }): Uint8Array<ArrayBuffer> {
  const plain = turns.map((t) => ({ w: t.who === "person" ? "p" : "a", t: t.text, ...(t.at ? { at: t.at } : {}) }));
  return new TextEncoder().encode(JSON.stringify({ v: 1, turns: plain, ...(stands?.length ? { stands: stands.map(({ state, text, why }) => ({ s: state, t: text, ...(why ? { why } : {}) })) } : {}) }));
}

/** What a copy holds, or nothing when it is not one. A field this version doesn't know is left out, never shown. */
export function parseCopy(bytes: Uint8Array<ArrayBuffer>): SharedCopy | undefined {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { return undefined; }
  if (!isRecord(value) || value.v !== 1 || !Array.isArray(value.turns) || value.turns.length > MAX_TURNS) return undefined;
  const out: SharedTurn[] = [];
  for (const t of value.turns) {
    if (!isRecord(t) || (t.w !== "p" && t.w !== "a") || typeof t.t !== "string") return undefined;
    const text = cleanText(t.t);
    if (text) out.push({ who: t.w === "p" ? "person" : "agent", text, ...(whole(t.at, 1, LATEST) ? { at: t.at } : {}) });
  }
  const stands = parseStands(value.stands);
  return out.length ? { turns: out, ...(stands ? { stands } : {}) } : undefined;
}

/** A line that can't be read is left out: the messages are what was shared, and they still open. */
function parseStands(raw: unknown): StandItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: StandItem[] = [];
  for (const i of raw.slice(0, MAX_STANDS)) {
    if (!isRecord(i) || typeof i.t !== "string" || (i.s !== "done" && i.s !== "now" && i.s !== "left" && i.s !== "stuck")) continue;
    const text = cleanLine(i.t, STAND_CHARS), why = i.s === "stuck" && typeof i.why === "string" ? cleanLine(i.why, STAND_CHARS) : "";
    if (text) out.push({ state: i.s, text, ...(why ? { why } : {}) });
  }
  return out.length ? out : undefined;
}

const toBase64 = (bytes: Uint8Array): string => { let bin = ""; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin); };
export const splitPieces = (bytes: Uint8Array): string[] =>
  Array.from({ length: piecesFor(bytes.length) }, (_, i) => toBase64(bytes.subarray(i * PIECE_BYTES, (i + 1) * PIECE_BYTES)));
export async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Put a copy together: its bytes, "waiting" while pieces are missing, or "broken" when they are not what was shared. */
export async function joinPieces(chat: Pick<SharedChat, "pieces" | "size" | "sha256">, piece: (id: string) => unknown): Promise<Uint8Array<ArrayBuffer> | "waiting" | "broken"> {
  const parts: string[] = [];
  for (let i = 0; i < chat.pieces; i++) {
    const value = piece(pieceId(i));
    if (value === undefined) return "waiting";
    if (checkPiece(pieceId(i), value) !== null) return "broken";
    parts.push((value as { d: string }).d);
  }
  const out = new Uint8Array(chat.size);
  let at = 0;
  for (const part of parts) {
    let bin: string;
    try { bin = atob(part); } catch { return "broken"; }
    if (at + bin.length > out.length) return "broken";
    for (let i = 0; i < bin.length; i++) out[at + i] = bin.charCodeAt(i);
    at += bin.length;
  }
  return at === out.length && await sha256(out) === chat.sha256 ? out : "broken";
}

// ------------------------------------------------------------------ what comes out of a room

/** Nothing when `value` is a shared chat this app can show, otherwise what is wrong (for the SDK, never for the screen). */
export function checkChat(id: string, value: unknown): string | null {
  if (!isRecord(value) || value.v !== 1) return "not a shared chat";
  if (!only(value, ["v", "id", "title", "note", "by", "at", "updatedAt", "until", "version", "turns", "size", "sha256", "pieces", "copy"])) return "unknown field";
  if (!TOKEN.test(id) || value.id !== id) return "wrong id";
  if (typeof value.title !== "string" || !value.title || cleanLine(value.title, NAME_MAX) !== value.title) return "title not allowed";
  if (value.note !== undefined && (typeof value.note !== "string" || !value.note || cleanLine(value.note, NOTE_MAX) !== value.note)) return "note not allowed";
  if (!isPerson(value.by)) return "no sharer";
  if (!whole(value.at, 1, LATEST) || !whole(value.updatedAt, value.at, LATEST)) return "time not allowed";
  if (value.until !== undefined && !whole(value.until, value.updatedAt + 1, LATEST)) return "end not allowed";
  if (!whole(value.version, 1, 1_000_000)) return "version not allowed";
  if (!whole(value.turns, 1, MAX_TURNS)) return "number of messages not allowed";
  if (!whole(value.size, 1, MAX_COPY_BYTES)) return "size not allowed";
  if (value.pieces !== piecesFor(value.size)) return "pieces do not match the size";
  if (typeof value.sha256 !== "string" || !SHA.test(value.sha256)) return "no fingerprint";
  if (typeof value.copy !== "string" || !TOKEN.test(value.copy)) return "no copy";
  return null;
}

export const checkPiece = (id: string, value: unknown): string | null =>
  /^p\d{4}$/.test(id) && Number(id.slice(1)) < piecesFor(MAX_COPY_BYTES) && isRecord(value) && only(value, ["d"]) && typeof value.d === "string" &&
  value.d.length > 0 && value.d.length <= PIECE_CHARS && /^[A-Za-z0-9+/]+={0,2}$/.test(value.d) ? null : "not a piece of a chat";

/** When Mini received a row. The writer's own clock can be wrong, or set ahead to hold the first place. */
const stampOf = (said: number, row: Row) => row.at > 0 && !row.pending ? row.at : said;

/** Its time is over, whether or not its owner's device has taken it down yet. */
export const isOver = (chat: Pick<SharedChat, "until">, now: number): boolean => chat.until !== undefined && chat.until <= now;

/** The list to show, newest first. A row whose words name someone other than the person who wrote it is left out, and so is one whose time is over. */
export function chatRows(rows: readonly Row[], now = Date.now()): SharedChat[] {
  const out: SharedChat[] = [];
  for (const row of rows) {
    if (checkChat(row.id, row.value) !== null) continue;
    const chat = row.value as SharedChat;
    if (chat.by.id !== row.by || isOver(chat, now)) continue;
    const updatedAt = stampOf(chat.updatedAt, row);
    out.push({ ...chat, updatedAt, at: chat.version === 1 ? updatedAt : Math.min(chat.at, updatedAt) });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));
}

const fold = (text: string) => text.normalize("NFKC").toLocaleLowerCase();
/** Chats whose name, sharer or note holds every word typed. */
export const filterChats = (rows: readonly SharedChat[], query: string): SharedChat[] => {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return rows.filter((c) => { const all = fold(`${c.title}\n${c.by.name}\n${c.note ?? ""}`); return words.every((w) => all.includes(w)); });
};

/** Workspace owners and admins may take down what someone else shared. In a project they are its managers. */
export const mayStop = (chat: SharedChat, me: string | undefined, role: string | undefined): boolean =>
  chat.by.id === me || role === "owner" || role === "admin" || role === "manager";

export const messages = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "message" : "messages"}`;
