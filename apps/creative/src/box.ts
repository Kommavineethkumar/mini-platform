// What the widget's box wrote, in a view that is open. The worker puts an idea straight into a room of this device, and a room that is
// open holds its own copy, so it is told by one key (`BOX_KEY`) and writes the same entry itself, as if it had been typed there: the same
// words under the same id, so doing it twice changes nothing. Personal rooms only: the worker never writes to a shared one.
import type { WorkerCtx } from "@mini/sdk/worker";
import { defaultTitle, LANES, LIMITS, newSessionId, roomOf, SESSION_ID, SESSIONS_ROOM, sessionProblem, type Card, type Item, type Person, type SessionInfo } from "./model";

export const BOX_KEY = "creative.box.v1";
/** A note older than this is of no use to a room that opens now: it read the store itself. */
export const BOX_FRESH_MS = 60_000;
/** One change to a room; `value` null takes the entry away. */
export interface BoxWrite {
  room: string; id: string; value: Item | SessionInfo | null;
  /** A change of an entry that was there: what it held. A room that holds anything else by now keeps that. */
  was?: Item;
}
export interface BoxNote { at: number; writes: BoxWrite[] }

export const roomPrefix = (room: string): string => `collab/v1/p/${room}`;
/** Who writes here (rooms.ts `ME`): in a personal workspace the room names nobody. */
const ME: Person = { id: "me", name: "You" };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export function readNote(raw: unknown, now: number): BoxNote | null {
  if (!isRecord(raw) || typeof raw.at !== "number" || now - raw.at > BOX_FRESH_MS || !Array.isArray(raw.writes)) return null;
  const writes = raw.writes.filter((w): w is BoxWrite => isRecord(w) && typeof w.room === "string" && typeof w.id === "string" && (w.value === null || isRecord(w.value)));
  return { at: raw.at, writes };
}

export const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? null;

export interface Row { key: string; value?: unknown }
/** The most rows one `getPrefix` answers with, and one `getMany` takes (the host's own limits). */
const PAGE = 2000, MANY = 500;
/** Everything stored under `prefix`. Rows come by the order of their keys, so a part of them is not the newest, nor all that says what is hidden. */
export async function rowsUnder(ctx: WorkerCtx, prefix: string): Promise<Row[]> {
  const rows = (await ctx.cap<{ entries?: Row[] }>("storage.kv", "getPrefix", { prefix, limit: PAGE }))?.entries ?? [];
  if (rows.length < PAGE) return rows;
  const have = new Set(rows.map((r) => r.key)), keys = ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? []).filter((k) => !have.has(k));
  for (let i = 0; i < keys.length; i += MANY) {
    const { values } = await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: keys.slice(i, i + MANY) });
    rows.push(...Object.entries(values ?? {}).map(([key, value]) => ({ key, value })));
  }
  return rows;
}

/** Writes one entry of a personal room as the SDK's own driver does (sdk/js/src/collab.ts, `personalDriver`): the record, and where the room is up to. */
async function put(ctx: WorkerCtx, { room, id, value }: BoxWrite, at: number): Promise<void> {
  const prefix = roomPrefix(room), old = await get(ctx, `${prefix}/meta`), meta = isRecord(old) ? old : { v: 1 };
  const was = await get(ctx, `${prefix}/e/${id}`), top = Math.max(typeof meta.head === "number" ? meta.head : 0, isRecord(was) && typeof was.seq === "number" ? was.seq : 0);
  const head = top + 1, mark = { seq: head, by: ME.id, at };
  await ctx.cap("storage.kv", "setMany", { entries: { [`${prefix}/e/${id}`]: value ? { value, ...mark } : { tomb: true, ...mark }, [`${prefix}/meta`]: { ...meta, head } } });
}
export async function write(ctx: WorkerCtx, writes: BoxWrite[], at: number): Promise<void> {
  for (const w of writes) await put(ctx, w, at);
  await ctx.cap("storage.kv", "set", { key: BOX_KEY, value: { at, writes } satisfies BoxNote });
}

export const listed = async (ctx: WorkerCtx, session: string): Promise<SessionInfo | null> => {
  const raw = await get(ctx, `${roomPrefix(SESSIONS_ROOM)}/e/${session}`), value = isRecord(raw) && raw.tomb !== true ? raw.value : null;
  return sessionProblem(value) === null ? value as SessionInfo : null;
};
const refuse = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });

export interface Idea { session: string; card: string; /** As it was put there: an idea that was changed since is left alone. */ text: string; /** The box started the session for it. */ started?: true }

/** Puts an idea in the first lane of `session`, or in a new brainstorm when there is none (any more). */
export async function addIdea(ctx: WorkerCtx, input: { text?: unknown; session?: unknown } | undefined, now: number, random: () => number): Promise<Idea> {
  const text = typeof input?.text === "string" ? input.text.trim() : "";
  if (!text) throw refuse("Write the idea first.");
  if (text.length > LIMITS.text) throw refuse(`Keep an idea under ${LIMITS.text} characters.`);
  const asked = typeof input?.session === "string" && SESSION_ID.test(input.session) ? input.session : null, there = asked ? await listed(ctx, asked) : null;
  const session = asked && there ? asked : newSessionId(now, random()), kind = there?.kind ?? "brainstorm";
  const card = `w${now.toString(36)}${Math.floor(random() * 36 ** 6).toString(36).padStart(6, "0")}`;
  const value: Card = { t: "card", text, lane: LANES[kind][0]?.id ?? "ideas", by: ME, at: now };
  await write(ctx, [
    ...(there ? [] : [{ room: SESSIONS_ROOM, id: session, value: { title: defaultTitle(kind, now), kind, by: ME, at: now } }]),
    { room: roomOf(session), id: card, value },
  ], now);
  return { session, card, text, ...(there ? {} : { started: true as const }) };
}

/** Takes an idea off again, with the brainstorm that was started for it when it holds nothing else. One that was changed since stays. */
export async function takeIdeaBack(ctx: WorkerCtx, input: Partial<Record<keyof Idea, unknown>> | undefined, now: number): Promise<{ removed: boolean }> {
  const { session, card, started } = input ?? {};
  if (typeof session !== "string" || !SESSION_ID.test(session) || typeof card !== "string" || !/^w[a-z0-9]{8,30}$/.test(card)) throw refuse("This idea cannot be found.");
  const prefix = `${roomPrefix(roomOf(session))}/e/`;
  const rows = await rowsUnder(ctx, prefix);
  const live = rows.filter((r) => isRecord(r.value) && r.value.tomb !== true), mine = live.find((r) => r.key === prefix + card);
  if (!mine) return { removed: false };
  const value = (mine.value as { value?: unknown }).value;
  if (!isRecord(value) || value.text !== input?.text) throw Object.assign(new Error("This idea was changed since, so it stays. Remove it in Creative."), { code: "conflict" });
  if (live.some((r) => r !== mine && isRecord((r.value as { value?: unknown }).value) && ((r.value as { value: Record<string, unknown> }).value).card === card)) throw Object.assign(new Error("This idea has votes or answers now, so it stays. Remove it in Creative."), { code: "conflict" });
  await write(ctx, [{ room: roomOf(session), id: card, value: null }, ...(started === true && live.length === 1 ? [{ room: SESSIONS_ROOM, id: session, value: null }] : [])], now);
  return { removed: true };
}

const plain = (v: unknown): unknown => (Array.isArray(v) ? v.map(plain) : isRecord(v) ? Object.fromEntries(Object.keys(v).sort().flatMap((k) => (v[k] === undefined ? [] : [[k, plain(v[k])]]))) : v);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

/** What an open room does with a note: the entries that are its own, written or taken away as the person would. */
export async function follow(note: BoxNote | null, name: string, room: { get(id: string): unknown; update(id: string, value: never): Promise<unknown>; remove(id: string): Promise<unknown> }): Promise<void> {
  for (const w of note?.writes ?? []) {
    if (w.room !== name) continue;
    const have = room.get(w.id) !== undefined;
    if (w.value && w.was) { if (same(room.get(w.id), w.was)) await room.update(w.id, w.value as never); }
    else if (w.value && !have) await room.update(w.id, w.value as never);
    else if (!w.value && have) await room.remove(w.id);
  }
}
