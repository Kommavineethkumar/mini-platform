// "Send to a teammate": a shared item or a project named in an ordinary direct message, and "Got it", an ordinary reply to it.
// Pure: how the message is written and read back, and who can open the thing it names. sections/SendTo.tsx draws it.
//
// The message is plain sentences with one reference at its end, so an older Mini (or Board's Inbox) shows words that still make
// sense. A reference names only a kind and an id: never an address. What it opens is decided here and by the Portal, which checks
// again who may open it; a message can point at something, never give access to it.
import type { ChatMessage } from "@mini/types";
import type { Person } from "./types";
import { bare } from "./util";

export type SendKind = "shared" | "project";
/** What can be sent. `workspaceId` and `projectId` say where a shared item lives; both empty is the whole organisation. */
export interface SendItem { kind: SendKind; id: string; title: string; workspaceId?: string | null | undefined; projectId?: string | null | undefined }
export interface SentItem { kind: SendKind; id: string; /** The message as people read it, without the reference. */ text: string }

const ID: Record<SendKind, RegExp> = { shared: /^snap_[A-Za-z0-9_-]{1,80}$/, project: /^prj_[A-Za-z0-9_-]{1,80}$/ };
const WHAT: Record<SendKind, string> = { shared: "shared item", project: "project" };
const PLACE: Record<SendKind, string> = { shared: "Library", project: "Projects" };
/** The whole last line, and nothing else on it. */
const LAST = /^It is in Portal, under (Library|Projects)\. Reference: mini-item:(shared|project)\/([A-Za-z0-9_-]{1,90})$/;

export const GOT_IT = "Got it.";
export const NOTE_MAX = 2000;
const TITLE_MAX = 200;

/** Only something with a Portal id can be named; anything else is not offered for sending. */
export const canSend = (item: Pick<SendItem, "kind" | "id">): boolean => ID[item.kind].test(bare(item.id));

/** A title or a note never turns into a mention: the only one told is the person it is sent to. */
export const plain = (text: string) => text.replace(/@\{/g, "@ {");
const oneLine = (text: string) => Array.from(plain(text).replace(/[\s\p{Cc}]+/gu, " ").trim()).slice(0, TITLE_MAX).join("");

/** The last line of a message that names something: where it is, and the reference `sentItemOf` reads back. */
export function inSendTo(item: SendItem): string {
  if (!canSend(item)) throw new Error("This cannot be sent in a message.");
  return `It is in Portal, under ${PLACE[item.kind]}. Reference: mini-item:${item.kind}/${bare(item.id)}`;
}

export function sendBody(item: SendItem, note = ""): string {
  return [`Here is the ${WHAT[item.kind]} “${oneLine(item.title)}”.`, plain(note).trim(), inSendTo(item)].filter(Boolean).join("\n\n");
}

/** What a message names, when its last line is exactly a reference this Mini writes. One from another organisation or portal names nothing here. */
export function sentItemOf(m: Pick<ChatMessage, "body" | "notice"> & { origin?: string }): SentItem | null {
  if (m.notice || m.origin) return null;
  const body = m.body.trimEnd(), at = body.lastIndexOf("\n") + 1;
  const [, place, kind, id] = LAST.exec(body.slice(at)) ?? [];
  if ((kind !== "shared" && kind !== "project") || PLACE[kind] !== place || !id || !ID[kind].test(id)) return null;
  const text = body.slice(0, at).trimEnd();
  return text ? { kind, id, text } : null;
}

/** The same message with its words only, for the thread and the list. Anything else comes back as it is. */
export function asRead<T extends Pick<ChatMessage, "body" | "notice">>(m: T): T {
  const item = sentItemOf(m);
  return item ? { ...m, body: item.text } : m;
}

export type Taken = "no" | "waiting" | "yes";
/**
 * Whether the person it was sent to has it: their own reply that says only "Got it." Any other reply is just talk.
 * `waiting` is a reply that has not left this device yet.
 */
export function takenBy(m: ChatMessage, items: readonly ChatMessage[], receiver: string): Taken {
  if (m.pending) return "no";
  const said = items.filter(r => r.replyTo === m.id && !r.notice && r.body.trim() === GOT_IT && (r.from === receiver || (r.pending && !r.from)));
  return said.some(r => !r.pending) ? "yes" : said.length ? "waiting" : "no";
}

// ---------------------------------------------------------------- who can open it

export interface Audience { can: Person[]; cannot: Person[] }

/**
 * Everyone else in the organisation, by whether they can open the item. `members` is who is in its project or workspace, or null
 * for something the whole organisation can open; owners and admins open everything. The Portal checks again when it is opened.
 */
export function audienceOf(people: readonly Person[], members: ReadonlySet<string> | null, meId: string): Audience {
  const out: Audience = { can: [], cannot: [] };
  for (const p of [...people].sort((a, b) => a.name.localeCompare(b.name)))
    if (bare(p.userId) !== bare(meId)) (!members || members.has(bare(p.userId)) || p.role === "owner" || p.role === "admin" ? out.can : out.cannot).push(p);
  return out;
}

/** Why some teammates are not in the list; empty when everybody is. */
export function leftOutWords(cannot: readonly Pick<Person, "name">[], kind: SendKind): string {
  if (!cannot.length) return "";
  const names = cannot.map(p => p.name), one = names.length === 1;
  const who = names.length > 3 ? `${names.length} people` : names.length === 3 ? `${names[0]}, ${names[1]} and ${names[2]}` : names.join(" and ");
  return `${who} ${one ? "is" : "are"} not listed: ${one ? "this person" : "they"} cannot open this ${WHAT[kind]}.`;
}
