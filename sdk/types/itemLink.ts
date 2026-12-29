// A link to a shared item (CONTRACT § 5, "Links to a shared item"): the text a person sends a teammate so that they open the same
// board, note or file. This is the one place that writes and reads it, for the shell and for an app that shows messages.
//
//   mini://open?app=<app id>&view=<view id>&item=<the item's key, encoded>&ws=<workspace>&prj=<project>
//
// Whoever sent it may have typed it, so it is read strictly: every part is matched, each name stands once, and anything else in it
// makes it no link to an item. It carries no title: a name in a link would be the sender's word, and would tell anyone who sees the
// link what the item is called. `ws` and `prj` are the Portal's own ids. An account's id, which a workspace has in front of its own
// inside Mini (`<account>/<workspace>`), is made on each computer and means nothing on another, so it is never in a link.
import { appWords } from "./itemDiscussion";
import { parseSharedKey } from "./sharedItem";

/** The longest text read as a Mini link. */
export const LINK_MAX_LENGTH = 2048;
/** Characters no link is written with: control characters, and the ones that reorder or hide text on screen. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point
export const LINK_UNSEEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
/** What an app's and a view's id look like in a link. */
export const LINK_APP_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+){1,7}$/;
export const LINK_VIEW_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** The param that makes a Mini link one to an item. */
export const ITEM_LINK_PARAM = "item";
/**
 * The only params that may stand beside it, with `app` and `view`: where the item is, as the Portal's own ids. `local:` stands in front of a
 * personal workspace, which is on one computer alone: such a link is for the person's own use, and anybody else's Mini knows no such place.
 */
export const ITEM_LINK_PLACE: Readonly<Record<"ws" | "prj", RegExp>> = { ws: /^(?:local:)?[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/, prj: /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/ };
/** The one thing said about a link for somewhere the reader is not: the same whether or not that place exists. */
export const LINK_NOT_YOURS = "That link is for a workspace you are not in.";

export interface ItemLink {
  app: string;
  key: string;
  view?: string;
  /** The Portal's own id of the workspace the item is in, and of the project in it. */
  workspace?: string;
  project?: string;
}

const PREFIX = /^mini:\/\/open\/?\?/i;
/** Text with half a character in it, which no address can carry and come back the same. */
const BROKEN = /\ufffd/;
const bare = (id: string): string => id.slice(id.lastIndexOf("/") + 1);

/** An item's key as a link may hold it: a shared item's key that arrived whole. */
export const parseLinkKey = (raw: unknown): string | null => { const key = parseSharedKey(raw); return key && !BROKEN.test(key) ? key : null; };

/** Encoded so that nothing in a key can end the link early where it stands in a sentence. */
const enc = (v: string): string => encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * The link as text, or null when an item cannot be named in one. Ids of Mini's own (`<account>/<workspace>`) are cut to the Portal's.
 * One to a personal workspace leads nowhere for anybody else, so it is made only when asked for: `own`, for what the person alone reads.
 */
export function itemLink(l: ItemLink, own = false): string | null {
  if (!own && l.workspace?.startsWith("local:")) return null;
  let key: string;
  try { key = enc(l.key); } catch { return null; }
  const ws = l.workspace && bare(l.workspace), prj = l.project && bare(l.project);
  const text = `mini://open?app=${l.app}${l.view ? `&view=${l.view}` : ""}&${ITEM_LINK_PARAM}=${key}${ws ? `&ws=${ws}` : ""}${prj ? `&prj=${prj}` : ""}`;
  return parseItemLink(text) ? text : null;
}

/** A name or a value as a query writes it, or null for one with half a character in it. */
const plain = (v: string): string | null => { try { return decodeURIComponent(v.replace(/\+/g, " ")); } catch { return null; } };

/** The item a link names, or null when the text is anything else, in whole or in part. Never throws. */
export function parseItemLink(text: unknown): ItemLink | null {
  if (typeof text !== "string" || text.length > LINK_MAX_LENGTH) return null;
  const m = PREFIX.exec(text);
  if (!m) return null;
  const query = text.slice(m[0].length);
  // `%` without two hex digits would be read as text, which would hide what the sender meant.
  if (/[\s#]/.test(query) || LINK_UNSEEN.test(query) || /%(?![0-9A-Fa-f]{2})/.test(query)) return null;
  const said = new Map<string, string>();
  // Read by hand: an app's worker has no `URLSearchParams`, and makes these links too (Platform tools).
  for (const part of query.split("&")) {
    if (!part) continue;
    const at = part.indexOf("="), k = plain(at < 0 ? part : part.slice(0, at)), v = plain(at < 0 ? "" : part.slice(at + 1));
    if (k === null || v === null || said.has(k)) return null;
    said.set(k, v);
  }
  const app = said.get("app"), view = said.get("view"), key = parseLinkKey(said.get(ITEM_LINK_PARAM)), workspace = said.get("ws"), project = said.get("prj");
  for (const k of ["app", "view", ITEM_LINK_PARAM, "ws", "prj"]) said.delete(k);
  if (said.size || app === undefined || !LINK_APP_ID.test(app) || !key) return null;
  if (view !== undefined && !LINK_VIEW_ID.test(view)) return null;
  if (workspace !== undefined ? !ITEM_LINK_PLACE.ws.test(workspace) : project !== undefined) return null;
  if (project !== undefined && !ITEM_LINK_PLACE.prj.test(project)) return null;
  return { app, key, ...(view === undefined ? {} : { view }), ...(workspace === undefined ? {} : { workspace }), ...(project === undefined ? {} : { project }) };
}

const IN_TEXT = /mini:\/\/open\/?\?[^\s<>"'`{}|\\^]+/gi;
/** What may stand right before a link in a sentence. Part of another address or word is not a link. */
const BEFORE = /[\s([{<>"'“‘«:;,.!?]/;

/**
 * `text` without the marks at its end that belong to the sentence around it. Counted from the end by hand: `/[.,]+$/` starts again
 * at every mark, and one comment full of them would hold up the window of everyone who reads it.
 */
export function withoutEnd(text: string, marks: string): string {
  let end = text.length;
  while (end > 0 && marks.includes(text.charAt(end - 1))) end--;
  return text.slice(0, end);
}

export type ItemLinkPart = { text: string } | { link: ItemLink; raw: string };
/** Text and the links to items in it, in order. Whatever is not a whole, right link stays text, exactly as it was written. */
export function itemLinkParts(text: string): ItemLinkPart[] {
  const out: ItemLinkPart[] = [];
  let last = 0;
  for (const m of text.matchAll(IN_TEXT)) {
    if (m.index > 0 && !BEFORE.test(text.charAt(m.index - 1))) continue;
    const raw = withoutEnd(m[0], ".,;:!?)]"), link = parseItemLink(raw);
    if (!link) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ link, raw });
    last = m.index + raw.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** What an item is where its app puts that at the front of the key (`task:`, `project:`, `message:`, and `record:` in an app made in Builder): the same word for everyone, whoever may open it. */
const KIND: Readonly<Record<string, string>> = { task: "task", project: "project", message: "message", record: "record" };
const kindOf = (key: string | undefined): string => { if (key?.startsWith("form.")) return "request form"; const k = key?.slice(0, key.indexOf(":")) ?? ""; return (Object.hasOwn(KIND, k) && KIND[k]) || "item"; };

/**
 * What a link is called: the item's name and its app, or only what it is and the app where nobody here knows the name. `label` is for
 * a button. `key` is the link's own, for "A task in Board" in place of "An item in Board".
 */
export function itemLinkWords(title: string | null | undefined, app: string, key?: string): { words: string; label: string } {
  if (title) return { words: `${title} · ${app}`, label: `Open ${title} in ${app}` };
  const it = unnamed(key, app);
  return { words: `A${it.slice(1)}`, label: `Open ${it}` };
}
const unnamed = (key: string | undefined, app: string): string => { const kind = kindOf(key); return `${kind === "item" ? "an" : "a"} ${kind} in ${app}`; };

/** Text with its links to items in words, for one line that cannot be pressed. */
export const withoutItemLinks = (text: string): string =>
  itemLinkParts(text).map((p) => ("link" in p ? unnamed(p.link.key, appWords(p.link.app)) : p.text)).join("");
