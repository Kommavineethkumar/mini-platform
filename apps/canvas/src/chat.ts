// The canvas's chat over `mini.messages` (docs/design/collaboration-framework.md § Membership): one open channel per canvas
// room, titled `canvas:<room>` in the room's workspace or project, so everyone who opens the canvas lands in the same one.
// Pure functions; tools/e2e/collab.e2e.mjs bundles openCanvasChannel to reach the channel the way the app does.
import type { MiniMessages } from "@mini/sdk";
import type { Address, ChatMessage, CollabScope, Conversation } from "@mini/types";

export const channelTitle = (room: string): string => `canvas:${room}`;

/**
 * Do view params ask for the chat to be open? The shell's inbox opens a mention in the canvas chat with `{ chat: true }`
 * (as `init.view.params`, or as the args of a `view.params` command when the canvas is already open).
 */
export const wantsChat = (p: unknown): boolean => typeof p === "object" && p !== null && (p as { chat?: unknown }).chat === true;

/** The portal's own id: team ids reach an app qualified (`<account>/<ws>`, `<org>:<ws>`). */
const bareId = (id: string): string => id.slice(Math.max(id.lastIndexOf(":"), id.lastIndexOf("/")) + 1);

export type ChannelScope = { kind: "workspace"; id: string } | { kind: "project"; id: string };

/** Where the room's channel lives: the room's own workspace or project. A personal canvas has none. */
export function channelScope(scope: Pick<CollabScope, "kind" | "workspaceId" | "projectId">): ChannelScope | null {
  if (scope.kind === "workspace") return { kind: "workspace", id: bareId(scope.workspaceId) };
  if (scope.kind === "project" && scope.projectId) return { kind: "project", id: bareId(scope.projectId) };
  return null;
}

export type CanvasChannel = { conversation: Conversation; canWrite: boolean } | { conversation: null; canWrite: false };

export const isChatReadOnly = (e: unknown): boolean => {
  const x = e as { status?: unknown; detail?: { code?: unknown } } | null;
  return x?.status === 403 && x.detail?.code === "read_only";
};

/**
 * Joins (or starts) the room's channel. A guest or viewer cannot join: they read it once someone who may edit adds or
 * mentions them, and until then there is no channel for them (`conversation: null`).
 */
export async function openCanvasChannel(api: Pick<MiniMessages, "create" | "conversations" | "get">, scope: Pick<CollabScope, "kind" | "workspaceId" | "projectId">, room: string, from?: Address): Promise<CanvasChannel | null> {
  const where = channelScope(scope);
  if (!where) return null;
  const title = channelTitle(room);
  try {
    return { conversation: await api.create({ kind: "channel", title, scope: where, members: [], open: true, ...(from ? { from } : {}) }), canWrite: true };
  } catch (e) {
    if (!isChatReadOnly(e)) throw e;
  }
  const found = (await api.conversations({ kind: "channel" })).find((c) => c.open && c.title === title && c.scope.kind === where.kind && c.scope.id === where.id);
  return found ? { conversation: await api.get(found.id), canWrite: false } : { conversation: null, canWrite: false };
}

// ---- mentions

export interface Person { address: Address; name: string }
export type Segment = { text: string } | { mention: Address };

const TOKEN = /@\{(user:[A-Za-z0-9_.-]{1,128}|bot:[A-Za-z0-9_.-]{1,128}\/[A-Za-z0-9_.-]{1,128})\}/g;
export const mentionToken = (a: Address): string => `@{${a}}`;

/** A body as text and the explicit mentions in it (`@{user:<id>}`, `@{bot:<owner>/<bot>}`). */
export function segments(body: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of body.matchAll(TOKEN)) {
    if (m.index > last) out.push({ text: body.slice(last, m.index) });
    out.push({ mention: m[1] as Address });
    last = m.index + m[0].length;
  }
  if (last < body.length) out.push({ text: body.slice(last) });
  return out;
}

/** The `@word` being typed just before `caret`: where its `@` is and what follows it. `null` inside an email or a word. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && !/\s/.test(before.charAt(at - 1)))) return null;
  const query = before.slice(at + 1);
  return /[\s@{}]/.test(query) || query.length > 40 ? null : { start: at, query };
}

/** People whose name, or a word of it, starts with `query`, by name. */
export function suggest(people: readonly Person[], query: string, limit = 6): Person[] {
  const q = query.toLocaleLowerCase();
  return people
    .filter((p) => !q || p.name.toLocaleLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.name.toLocaleLowerCase().startsWith(q))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, limit);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The composer shows `@Name` for each person picked from the list; what is sent names them by address. */
export function encodeMentions(text: string, picked: readonly Person[]): string {
  const byName = new Map<string, Address | null>();
  for (const { name, address } of picked) {
    if (!name) continue;
    const earlier = byName.get(name);
    byName.set(name, earlier === undefined || earlier === address ? address : null);
  }
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(escape);
  if (!names.length) return text;
  // A saved draft records names, not occurrence positions. Preserve an ambiguous label as text instead of pinging
  // one teammate for both; matching the longest label in one pass also keeps its shorter prefix from pinging anyone.
  return text.replace(new RegExp(`(^|\\s)@(${names.join("|")})(?=$|[\\s.,!?;:)])`, "g"), (match, lead: string, name: string) => {
    const address = byName.get(name);
    return address ? `${lead}${mentionToken(address)}` : match;
  });
}

// ---- the list

/** A row's key: a send keeps its clientId from pending to stored, so it stays one row. */
export const rowKey = (m: ChatMessage): string => m.clientId ?? (m.pending ? "" : m.id);

/** Stored messages in order, then the ones still waiting to go, in the order they were written. */
export function upsert(list: readonly ChatMessage[], m: ChatMessage): ChatMessage[] {
  const key = rowKey(m);
  const at = list.findIndex((x) => rowKey(x) === key);
  // a late "pending" never hides the stored message that already replaced it
  if (at >= 0 && !list[at]?.pending && m.pending) return list as ChatMessage[];
  const next = at >= 0 ? list.map((x, i) => (i === at ? m : x)) : [...list, m];
  return next.sort((a, b) => (a.pending ? 1 : 0) - (b.pending ? 1 : 0) || (!a.pending && !b.pending ? a.seq - b.seq : a.at - b.at));
}
