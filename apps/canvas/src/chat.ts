// The canvas's chat over `mini.messages` (docs/design/collaboration-framework.md § Membership): one open channel per canvas
// room, titled `canvas:<room>` in the room's workspace or project, so everyone who opens the canvas lands in the same one.
// Pure functions; tools/e2e/collab.e2e.mjs bundles openCanvasChannel to reach the channel the way the app does.
import type { MiniMessages } from "@mini/sdk";
import { mentionQuery, mentionToken, rowKey, segments, upsert, type Segment } from "@mini/sdk/conversations";
import type { Address, CollabScope, Conversation } from "@mini/types";

export { mentionQuery, mentionToken, rowKey, segments, upsert, type Segment };

const CHAT_TITLE = "canvas:";
export const channelTitle = (room: string): string => `${CHAT_TITLE}${room}`;

/**
 * Do view params ask for the chat to be open? The shell's inbox opens a mention in the canvas chat with `{ chat: true }`
 * (as `init.view.params`, or as the args of a `view.params` command when the canvas is already open).
 */
export const wantsChat = (p: unknown): boolean => typeof p === "object" && p !== null && (p as { chat?: unknown }).chat === true;

/** The message such a mention is, when the inbox names it: a question about a comment opens that comment (useAsks.ts). */
export const mentionIn = (p: unknown): string | null => {
  const id = wantsChat(p) ? (p as { message?: unknown }).message : null;
  return typeof id === "string" && id ? id : null;
};

/** The conversation such a mention was made in. */
export const conversationIn = (p: unknown): string | null => {
  const id = wantsChat(p) ? (p as { conversation?: unknown }).conversation : null;
  return typeof id === "string" && id ? id : null;
};
/** The board whose chat a conversation is, by its room; null when it is not one of a board here. */
export function chatRoomOf(c: Pick<Conversation, "title" | "scope">, scope: Pick<CollabScope, "kind" | "workspaceId" | "projectId">): string | null {
  const where = channelScope(scope), room = typeof c.title === "string" && c.title.startsWith(CHAT_TITLE) ? c.title.slice(CHAT_TITLE.length) : "";
  return where && c.scope?.kind === where.kind && c.scope.id === where.id && room ? room : null;
}

/** The portal's own id: team ids reach an app qualified (`<account>/<ws>`, `<org>:<ws>`). */
export const bareId = (id: string): string => id.slice(Math.max(id.lastIndexOf(":"), id.lastIndexOf("/")) + 1);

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

// ---- mentions & list

export interface Person { address: Address; name: string }

/** People whose name, or a word of it, starts with `query`, by name. */
export function suggest(people: readonly Person[], query: string, limit = 6): Person[] {
  const q = query.toLocaleLowerCase();
  return people
    .filter((p) => !q || p.name.toLocaleLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.name.toLocaleLowerCase().startsWith(q))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, limit);
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The composer shows `@Name` for each person picked from the list; what is sent names them by address. */
export function encodeMentions(text: string, picked: readonly Person[]): string {
  const byName = new Map<string, Address | null>();
  for (const { name, address } of picked) {
    if (!name) continue;
    const earlier = byName.get(name);
    byName.set(name, earlier === undefined || earlier === address ? address : null);
  }
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(escapeRegex);
  if (!names.length) return text;
  // A saved draft records names, not occurrence positions. Preserve an ambiguous label as text instead of pinging
  // one teammate for both; matching the longest label in one pass also keeps its shorter prefix from pinging anyone.
  return text.replace(new RegExp(`(^|\\s)@(${names.join("|")})(?=$|[\\s.,!?;:)])`, "g"), (match, lead: string, name: string) => {
    const address = byName.get(name);
    return address ? `${lead}${mentionToken(address)}` : match;
  });
}
