// What the person's agent can look up among the chats their team shared, so work a teammate already did is found before it is done
// again. It reads what the person can read on the Shared chats page, changes nothing, and tells nobody it looked. The words are
// another person's, so the loop hands them to the model as untrusted text, like a web page's (core/loop.ts).
import { wordsIn } from "../memory/text";
import type { ToolSpec } from "../types";
import { TEAM_CHATS } from "../virtual-names";
import { carryChat } from "./carry";
import { checkCheck, type Checks, CHECKS_ROOM, checksOf, NO_CHECKS } from "./checks";
import { type CopyRoom, fetchCopy, type OpenRoom } from "./copy";
import type { Device } from "./device";
import { type Names, named } from "./names";
import { chatRows, checkChat, CHATS_ROOM, copyRoom, messages, parseCopy, type Row, type SharedChat, type SharedCopy, TOKEN } from "./shared";

export const teamChatsSpec = (): ToolSpec => ({
  name: TEAM_CHATS,
  description: "People in this workspace share copies of their chats with an agent. Look here when the person asks what a teammate found, decided or tried, and before long research or work a teammate may have done already. With `find`: the shared chats that mention those words, with the lines that do. With `chat` (an id from an earlier look): that chat's messages. With neither: the newest ones. Read only. When you use one, name who shared it and when, and link its title with its `link`.",
  inputSchema: {
    type: "object",
    properties: {
      find: { type: "string", maxLength: 200, description: "A few words to look for, such as a customer, a feature or a place." },
      chat: { type: "string", maxLength: 40, description: "The id of one shared chat, to read its messages." },
    },
  },
});

export interface LookAsk { find?: string; chat?: string }
export function lookAsk(input: unknown): LookAsk {
  const { find, chat } = (input ?? {}) as { find?: unknown; chat?: unknown };
  if (typeof chat === "string" && chat.trim()) return { chat: chat.trim().slice(0, 40) };
  return typeof find === "string" && find.trim() ? { find: find.trim().slice(0, 200) } : {};
}

/** One chat in a list. `lines` are its messages that hold the words looked for, cut round them. */
export interface Found { id: string; title: string; by: string; date: string; messages: number; note?: string; link?: string; lines?: string[] }
export type Look =
  | { is: "list"; find?: string; chats: Found[]; /** Others that fit, or are there to be looked through. */ more: number; /** Whose messages could not be read in time. */ unread: number }
  | { is: "chat"; chat: Found; text: string; cut: boolean }
  | { is: "none" | "gone" | "offline" | "elsewhere" };

/** How many chats one look lists, how many it reads through for words, and how long that may take. */
const LISTED = 10, SEARCHED = 24, AT_ONCE = 4, OPEN_MS = 6000, READ_MS = 5000, LOOK_MS = 12_000;
/** The words of copies kept for the next look, in characters. A version never changes, so what is kept is never old. */
const HELD_CHARS = 2_000_000;
export const CHAT_CHARS = 24_000;
const LINES = 3, LINE_CHARS = 280;

const fold = (text: string) => text.normalize("NFKC").toLocaleLowerCase();
export const wordsOf = (find: string): string[] => [...new Set(wordsIn(fold(find)).filter((w) => w.length > 1))].slice(0, 12);

/** The part of a message round the first word it holds. */
function lineOf(text: string, words: readonly string[]): string {
  const flat = text.replace(/\s+/g, " ").trim(), low = flat.toLocaleLowerCase();
  if (flat.length <= LINE_CHARS) return flat;
  const hits = words.map((w) => low.indexOf(w)).filter((i) => i >= 0), at = hits.length ? Math.min(...hits) : 0;
  const from = Math.max(0, Math.min(at - 80, flat.length - LINE_CHARS)), end = Math.min(flat.length, from + LINE_CHARS);
  return `${from > 0 ? "…" : ""}${flat.slice(from, end).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "").trim()}${end < flat.length ? "…" : ""}`;
}

/** How well a chat fits: how many of the words it holds anywhere, then how many its name and note hold. */
function matchOf(chat: SharedChat, copy: SharedCopy | undefined, words: readonly string[]): { score: number; lines: string[] } {
  const head = fold(`${chat.title}\n${chat.note ?? ""}\n${chat.by.name}`), said = (copy?.turns ?? []).map((t) => ({ t, low: fold(t.text) }));
  const inHead = words.filter((w) => head.includes(w)), all = words.filter((w) => inHead.includes(w) || said.some((s) => s.low.includes(w)));
  if (!all.length) return { score: 0, lines: [] };
  const lines = said.map((s, i) => ({ i, n: words.filter((w) => s.low.includes(w)).length, ...s })).filter((s) => s.n).sort((a, b) => b.n - a.n || b.i - a.i)
    .slice(0, LINES).sort((a, b) => a.i - b.i).map(({ t }) => `${t.who === "person" ? chat.by.name : `${chat.by.name}'s agent`}: ${lineOf(t.text, words)}`);
  return { score: all.length * 10 + inHead.length, lines };
}

export interface LookDesk {
  open: OpenRoom; scopeKey: string; device: Pick<Device, "read" | "forget">;
  link: (chat: SharedChat) => string | null;
  /** What the portal calls people, when it can be asked. */
  names?: () => Promise<Names | undefined>;
  /** Copies read by an earlier look, by their id. */
  held: Map<string, SharedCopy>;
}

const listed = (desk: LookDesk, chat: SharedChat, lines?: string[]): Found => {
  const link = desk.link(chat);
  return {
    id: chat.id, title: chat.title, by: chat.by.name, date: new Date(chat.updatedAt).toISOString().slice(0, 10), messages: chat.turns,
    ...(chat.note ? { note: chat.note } : {}), ...(link ? { link } : {}), ...(lines?.length ? { lines } : {}),
  };
};

async function readCopy(desk: LookDesk, chat: SharedChat, signal: AbortSignal): Promise<SharedCopy | undefined> {
  const held = desk.held.get(chat.copy);
  if (held) return held;
  const room = copyRoom(chat.copy);
  try {
    const copy = parseCopy(await fetchCopy(desk.open, room, desk.scopeKey, chat, signal, READ_MS));
    if (copy && !signal.aborted) desk.held.set(chat.copy, copy);
    return copy;
  } catch { return undefined; }
  finally { void desk.device.forget(room).catch(() => {}); } // Reading a chat leaves no copy of it here.
}

const sizeOf = (copy: SharedCopy) => copy.turns.reduce((n, t) => n + t.text.length, 0);
/** Let go of what is no longer shared, then of the oldest reads. */
function tidy(held: Map<string, SharedCopy>, rows: readonly SharedChat[]): void {
  const there = new Set(rows.map((r) => r.copy));
  for (const id of [...held.keys()]) if (!there.has(id)) held.delete(id);
  let total = [...held.values()].reduce((n, c) => n + sizeOf(c), 0);
  for (const [id, copy] of [...held]) { if (total <= HELD_CHARS) break; held.delete(id); total -= sizeOf(copy); }
}

/** What a room holds now, or nothing when it can't be had. */
export async function rowsNow(open: OpenRoom, name: string, check: (id: string, value: unknown) => string | null, scopeKey: string, signal: AbortSignal): Promise<Row[] | undefined> {
  let room: CopyRoom | undefined;
  try {
    room = await open(name, check);
    const at = room;
    if (at.scope.key !== scopeKey) return undefined;
    const live = await new Promise<boolean>((resolve) => {
      const done = (v: boolean) => { clearTimeout(timer); off(); signal.removeEventListener("abort", stop); resolve(v); };
      const look = () => { if (at.status === "live") done(true); else if (at.status === "closed" || at.status === "access-removed" || at.status === "offline") done(false); };
      const stop = () => done(false), timer = setTimeout(stop, OPEN_MS);
      const off = at.subscribe("status", look);
      signal.addEventListener("abort", stop);
      if (signal.aborted) stop(); else look();
    });
    return live ? [...at.entries()] as Row[] : undefined;
  } catch { return undefined; }
  finally { room?.close(); }
}
/** The list as it is now, or nothing: offline it may name a chat its owner has stopped sharing since. */
async function listNow(desk: LookDesk, signal: AbortSignal): Promise<SharedChat[] | undefined> {
  const [rows, names] = await Promise.all([rowsNow(desk.open, CHATS_ROOM, checkChat, desk.scopeKey, signal), desk.names?.().catch(() => undefined)]);
  return rows && chatRows(named(rows, names));
}
/** What teammates said about one chat's answers. Without it the chat can still be read, so a failure only leaves it out. */
export async function checksNow(open: OpenRoom, scopeKey: string, chat: Pick<SharedChat, "id">, signal: AbortSignal, names?: Names): Promise<Checks> {
  return checksOf(named(await rowsNow(open, CHECKS_ROOM, checkCheck, scopeKey, signal) ?? [], names), [chat]).get(chat.id) ?? NO_CHECKS;
}

/** One look. `own` is the chat that asks: a copy of itself is not something to find. */
export async function lookInChats(desk: LookDesk, ask: LookAsk, own: string | undefined, signal?: AbortSignal): Promise<Look> {
  const stop = new AbortController(), end = () => stop.abort();
  signal?.addEventListener("abort", end);
  const timer = setTimeout(end, LOOK_MS);
  try {
    if (signal?.aborted) return { is: "offline" };
    const every = await listNow(desk, stop.signal);
    if (!every) return { is: "offline" };
    tidy(desk.held, every);
    const mine = await desk.device.read("mine").catch(() => ({}) as Awaited<ReturnType<Device["read"]>>) as Record<string, { chat: string }>;
    const rows = every.filter((r) => own === undefined || mine[r.id]?.chat !== own);
    if (ask.chat !== undefined) {
      const chat = TOKEN.test(ask.chat) ? rows.find((r) => r.id === ask.chat) : undefined;
      if (!chat) return { is: "gone" };
      const [copy, checks] = await Promise.all([readCopy(desk, chat, stop.signal), checksNow(desk.open, desk.scopeKey, chat, stop.signal, await desk.names?.().catch(() => undefined))]);
      if (!copy) return { is: "offline" };
      const { chip, cutFrom } = carryChat(chat, copy, CHAT_CHARS, checks);
      return { is: "chat", chat: listed(desk, chat), text: chip.text ?? "", cut: cutFrom !== undefined };
    }
    const words = ask.find === undefined ? [] : wordsOf(ask.find);
    if (!words.length) return rows.length ? { is: "list", chats: rows.slice(0, LISTED).map((r) => listed(desk, r)), more: Math.max(0, rows.length - LISTED), unread: 0 } : { is: "none" };
    if (!rows.length) return { is: "none" };
    const reading = rows.slice(0, SEARCHED), copies = new Map<string, SharedCopy>();
    const queue = [...reading];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let chat = queue.shift(); chat && !stop.signal.aborted; chat = queue.shift()) {
        const copy = await readCopy(desk, chat, stop.signal);
        if (copy) copies.set(chat.id, copy);
      }
    }));
    if (signal?.aborted) return { is: "offline" };
    const fits = rows.map((chat) => ({ chat, ...matchOf(chat, copies.get(chat.id), words) })).filter((f) => f.score > 0)
      .sort((a, b) => b.score - a.score || b.chat.updatedAt - a.chat.updatedAt);
    return {
      is: "list", ...(ask.find ? { find: ask.find } : {}), chats: fits.slice(0, LISTED).map((f) => listed(desk, f.chat, f.lines)),
      more: Math.max(0, fits.length - LISTED), unread: rows.length - copies.size,
    };
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", end); }
}

// ------------------------------------------------------------------ what the step says, and what the model reads

export const lookTitle = (ask: LookAsk, look: Look | null): string =>
  look?.is === "chat" ? `Read “${look.chat.title}”, shared by ${look.chat.by}` : ask.find ? `Looked for “${ask.find}” in shared chats` : "Looked at the chats your team shared";
const count = (n: number) => n === 1 ? "1 chat" : `${n} chats`;
export function lookSummary(look: Look | null): string {
  switch (look?.is) {
    case "chat": return messages(look.chat.messages);
    case "list": return look.chats.length ? look.find === undefined ? count(look.chats.length + look.more) : `Found in ${count(look.chats.length + look.more)}` : "Nothing about that is shared";
    case "none": return "Nothing is shared here yet";
    case "gone": return "No longer shared";
    case "elsewhere": return "Mini is in another workspace now";
    default: return "Shared chats could not be opened";
  }
}
/** What the step keeps on the person's device: which chats were looked at, never their words. */
export const lookKept = (look: Look | null): { chats: { title: string; by: string; date: string }[] } | Record<string, never> => {
  const of = look?.is === "chat" ? [look.chat] : look?.is === "list" ? look.chats : [];
  return of.length ? { chats: of.map(({ title, by, date }) => ({ title, by, date })) } : {};
};

/** The words a teammate wrote, and what the loop itself says beside them. */
export function lookText(look: Look | null): { said?: string; aside: string } {
  switch (look?.is) {
    case "chat": return { said: look.text, aside: `${look.chat.link ? `Link: ${look.chat.link}` : ""}${look.cut ? "\nThe earliest messages did not fit." : ""}`.trim() };
    case "list": {
      const unread = look.unread ? ` The messages of ${count(look.unread)} were not looked through.` : "", more = look.more ? ` ${count(look.more)} more not listed.` : "";
      if (!look.chats.length) return { aside: `No shared chat mentions that.${unread}` };
      return { said: JSON.stringify(look.chats, null, 1), aside: `Call this again with \`chat\` to read one.${more}${unread}` };
    }
    case "none": return { aside: "Nobody has shared a chat here yet." };
    case "gone": return { aside: "That chat is not shared any more. Do not use what an earlier look found in it without saying so." };
    case "elsewhere": return { aside: "Mini's window is in another workspace now, so shared chats can't be looked up. Go on without them." };
    default: return { aside: "Shared chats can't be opened right now. Go on without them, and say so if it matters." };
  }
}
