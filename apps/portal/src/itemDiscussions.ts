// Discussions of items in Messages (docs/design/collaboration-framework.md, "Discussions"): Mini keeps the comments on a note, a
// board or a file in an open channel whose title is written for Mini. Here such a channel gets the item's own name, its app, and
// the way back to it. A link to an item inside any message ("Links to an item") gets the same: its name, its app, and the way in.
//
// All of it is a teammate's word. The channel's title and the index of names are checked field by field, a name counts only
// under its own item's id, and opening an item passes its key and nothing else.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Conversation } from "@mini/types";
import { appWords, conversationWords, discussionEntryId, discussionTitle, parseDiscussionTitle, type DiscussionRef } from "@mini/types/itemDiscussion";
import { LINK_NOT_YOURS, itemLinkWords, type ItemLink } from "@mini/types/itemLink";
import { parseSharedItem, type SharedItem } from "@mini/types/sharedItem";
import * as api from "./portal";
import { appsAt, mini } from "./host";
import { boardContext } from "./projects";
import type { Session } from "./session";
import { bare } from "./util";

const PREFIX = "comments:";
/** Links that come on show together are looked up in one read. */
const LINKS_MS = 30;
/** An app updates the index right after its message: give it that long before reading again. */
const SETTLE_MS = 1_200;

type Channel = Pick<Conversation, "kind" | "open" | "title" | "scope">;
/** The workspace or project an item is in. */
export type Place = Extract<Conversation["scope"], { kind: "workspace" | "project" }>;

/** The item a channel is about, or null. Only an open channel counts: anyone can give a channel of their own such a title. */
export function itemRefOf(c: Channel): (DiscussionRef & { place: Place }) | null {
  if (c.kind !== "channel" || c.open !== true || c.scope.kind === "org") return null;
  const ref = parseDiscussionTitle(c.title);
  return ref && { ...ref, place: c.scope };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The names in the index, by the title of each item's channel. An entry that is not wholly right is left out. */
export function itemsIn(room: unknown): ReadonlyMap<string, SharedItem> {
  const out = new Map<string, SharedItem>();
  for (const [id, e] of Object.entries(isObj(room) && isObj(room.entries) ? room.entries : {})) {
    const v = isObj(e) && e.tomb !== true ? e.value : null;
    const item = isObj(v) && v.v === 1 && typeof v.app === "string" ? parseSharedItem(v) : null;
    if (!item || !isObj(v) || id !== discussionEntryId(v.app as string, item.key)) continue;
    const title = discussionTitle(v.app as string, item.key);
    if (parseDiscussionTitle(title)) out.set(title, item);
  }
  return out;
}

export interface AppHere { name: string; on: boolean; /** The view it opens with, where the list says so. */ view?: string }
/** The view an app opens with, from its manifest: "main", or its first when none is called that. */
function viewOf(manifest: unknown): string | undefined {
  const views = isObj(manifest) && Array.isArray(manifest.views) ? manifest.views : [];
  const ids = views.flatMap((v) => (isObj(v) && typeof v.id === "string" && /^[\w.-]{1,64}$/.test(v.id) ? [v.id] : []));
  return ids.includes("main") ? "main" : ids[0];
}
/** The apps of a workspace by id, or null for an answer that is no list. */
export function appsIn(raw: unknown): ReadonlyMap<string, AppHere> | null {
  if (!Array.isArray(raw)) return null;
  return new Map(raw.flatMap((a): [string, AppHere][] => {
    if (!isObj(a) || typeof a.id !== "string") return [];
    const view = viewOf(a.manifest);
    return [[a.id, { name: typeof a.name === "string" ? a.name.trim().slice(0, 80) : "", on: a.enabled !== false, ...(view ? { view } : {}) }]];
  }));
}

/** An item's title when it is a name for people, or null when it reads as one of Mini's own channel titles. */
export const nameOfItem = (title: string): string | null => (conversationWords(title) === null ? title : null);

/** What an app is called in a workspace or project, and why nothing opens in it there; `off` is null when it can, or when that is not known yet. */
export function appAt(appId: string, apps: ReadonlyMap<string, AppHere> | null | undefined, where: Place["kind"]): { app: string; off: string | null } {
  // Mini's own board is called Board wherever it is; its id says "teamboard".
  const here = apps?.get(appId), app = here?.name || (appId === "dev.mini.teamboard" ? "Board" : appWords(appId));
  return { app, off: apps && !here ? `${app} is not installed in this ${where}` : here && !here.on ? `${app} is turned off in this ${where}` : null };
}

/** What is known of a workspace or project; null for what could not be read yet. */
export interface Known { items: ReadonlyMap<string, SharedItem> | null; apps: ReadonlyMap<string, AppHere> | null; /** The team shelf's names, read only where a message links to an item there. */ shelf?: ReadonlyMap<string, SharedItem> | null }

export interface About {
  appId: string;
  /** Null when neither the title nor the index says which item it is. */
  key: string | null;
  /** The item's name, or null when it is not known. */
  name: string | null;
  /** What its app is called. */
  app: string;
  /** Why the item cannot be opened from here, in words; null when it can, or when that is not known yet. */
  closed: string | null;
  place: Place;
}

/** What a channel is about, in words, or null for a channel people made themselves. */
export function aboutChannel(c: Channel, known: Known | undefined): About | null {
  const ref = itemRefOf(c);
  if (!ref) return null;
  const item = known?.items?.get(c.title ?? ""), key = ref.key ?? item?.key ?? null;
  const { app, off } = appAt(ref.appId, known?.apps, ref.place.kind), name = item ? nameOfItem(item.title) : null;
  const closed = off ? `${off}, so this item cannot be opened here.`
    : !key && known?.items ? "Mini cannot tell which item this is about, so it cannot be opened from here." : null;
  return { appId: ref.appId, key, name, app, closed, place: ref.place };
}

/** "Launch plan in Canvas" */
export const aboutWords = (a: Pick<About, "name" | "app">): string => `${a.name ?? "Discussion"} in ${a.app}`;

/** The channel with the title people read. A private one that only looks like an item's discussion never reads as one. */
export function named<T extends Channel>(c: T, about: About | null): T {
  if (about) return { ...c, title: aboutWords(about) };
  if (c.kind !== "channel" || !c.title?.startsWith(PREFIX)) return c;
  const rest = c.title.slice(PREFIX.length).trim();
  return { ...c, title: rest.includes(":") ? "" : rest };
}

/** Why a person cannot give a channel this title, or null. Mini finds its own channels by such titles. */
export function titleRefusal(title: string): string | null {
  const t = title.trim();
  return conversationWords(t) === null ? null : `Mini keeps titles that start with “${t.slice(0, t.indexOf(":") + 1)}” for its own discussions. Start the title with something else.`;
}

/** Open the item in its app, in the workspace or project it is in. Mini says so when the app is not there. */
export function openItem(s: Pick<Session, "account" | "org">, a: Pick<About, "appId" | "key" | "place">): void {
  if (!a.key) return;
  const p = a.place;
  mini.shared.openItem({ app: a.appId, key: a.key, context: boardContext(s.account, s.org.id, p.kind === "project" ? p.workspaceId : p.id, p.kind === "project" ? p.id : null) });
}

export const placeId = (p: Place): string => `${p.kind}/${p.id}`;

// ---------------------------------------------------------------- links to items

type Orgs = Pick<Session, "org" | "me">;
/** Where a link says its item is, among the places this account is in; null when it is none of them, or the link does not say. */
export function linkPlace(s: Orgs, l: ItemLink): { org: string; place: Place } | null {
  if (!l.workspace) return null;
  for (const o of [s.org, ...s.me.orgs]) {
    const w = o.workspaces.find((x) => bare(x.id) === l.workspace);
    if (!w || (l.project && !w.projects.some((p) => bare(p.id) === l.project))) continue;
    return { org: bare(o.id), place: l.project ? { kind: "project", id: l.project, workspaceId: l.workspace } : { kind: "workspace", id: l.workspace } };
  }
  return null;
}

/** What a link is called here. The name is the index's or the shelf's, each checked; the link itself brings none. */
export function linkWords(l: ItemLink, known: Known | undefined): { words: string; label: string } {
  const at = discussionTitle(l.app, l.key), item = known?.items?.get(at) ?? known?.shelf?.get(at);
  return itemLinkWords(item ? nameOfItem(item.title) : null, known?.apps?.get(l.app)?.name || appWords(l.app), l.key);
}

/** Open what a link names, in the workspace or project it is in. Answers why not when that is none of this person's. */
export function openLinked(s: Orgs & Pick<Session, "account">, l: ItemLink): string | null {
  const at = linkPlace(s, l);
  if (l.workspace && !at) return LINK_NOT_YOURS;
  mini.shared.openItem({ app: l.app, key: l.key, ...(at && l.workspace ? { context: boardContext(s.account, at.org, l.workspace, l.project) } : {}) });
  return null;
}

export interface ItemNames {
  /** What a channel is about, or null for a channel people made themselves. */
  describe: (c: Channel) => About | null;
  /** What a link in a message is called. */
  words: (l: ItemLink) => { words: string; label: string };
  /** A message with this link is on show: read the names of the place it leads to, when it is one of this organisation's and the name is not known yet. */
  want: (l: ItemLink) => void;
}

/**
 * What each channel in `convs` is about, and what links in messages are called. The names of a workspace are read when one of its
 * discussions is first listed or a link to one of its items comes on show, again soon after a discussion changes, and when one is opened.
 */
export function useItemDiscussions(s: Pick<Session, "account"> & Orgs, convs: readonly Conversation[], openId: string | null): ItemNames {
  const org = bare(s.org.id), base = `${s.account}/${org}/`;
  const [known, setKnown] = useState<ReadonlyMap<string, Known>>(new Map());
  const seen = useRef(new Map<string, string>());
  const turns = useRef(new Map<string, number>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  /** The places a link on show leads to, and the links looked up already. */
  const linked = useRef(new Set<string>());
  const asked = useRef(new Set<string>());
  const live = useRef(true);
  useEffect(() => () => { live.current = false; for (const t of timers.current.values()) clearTimeout(t); }, []);

  const read = useCallback(async (p: Place) => {
    const id = base + placeId(p), turn = (turns.current.get(id) ?? 0) + 1;
    turns.current.set(id, turn);
    const context = boardContext(s.account, org, p.kind === "project" ? p.workspaceId : p.id, p.kind === "project" ? p.id : null);
    const [items, apps, shelf] = await Promise.all([
      (async () => itemsIn(await api.discussedItems(s.account, org, { kind: p.kind, id: bare(p.id) })))().catch(() => null),
      (async () => appsIn(await appsAt(context)))().catch(() => null),
      linked.current.has(id) ? (async () => itemsIn(await api.shelvedItems(s.account, org, { kind: p.kind, id: bare(p.id) })))().catch(() => null) : null,
    ]);
    if (!live.current || turns.current.get(id) !== turn) return;
    // Neither list of names could be read: a link that comes on show again asks again.
    if (!items && !shelf) for (const l of asked.current) if (l.startsWith(`${id} `)) asked.current.delete(l);
    // What could not be read this time stays as it was.
    setKnown((was) => { const old = was.get(id); return new Map(was).set(id, { items: items ?? old?.items ?? null, apps: apps ?? old?.apps ?? null, shelf: shelf ?? old?.shelf ?? null }); });
  }, [s.account, org]);

  const places = useMemo(() => {
    const out = new Map<string, { place: Place; heads: string[] }>();
    for (const c of convs) {
      const ref = itemRefOf(c);
      if (!ref) continue;
      const at = out.get(placeId(ref.place)) ?? { place: ref.place, heads: [] };
      at.heads.push(`${c.id}:${c.head}`);
      out.set(placeId(ref.place), at);
    }
    return out;
  }, [convs]);
  useEffect(() => {
    for (const [at, { place, heads }] of places) {
      const id = base + at, now = heads.sort().join(" "), was = seen.current.get(id);
      if (was === now) continue;
      seen.current.set(id, now);
      if (was === undefined) { void read(place); continue; }
      clearTimeout(timers.current.get(id));
      timers.current.set(id, setTimeout(() => { void read(place); }, SETTLE_MS));
    }
  }, [places, read, base]);
  useEffect(() => {
    const ref = openId ? convs.map((c) => (c.id === openId ? itemRefOf(c) : null)).find((r) => r) : null;
    if (ref && seen.current.has(base + placeId(ref.place))) void read(ref.place);
  }, [openId]);

  const { org: here, me } = s;
  const describe = useCallback((c: Channel) => {
    const ref = itemRefOf(c);
    return ref && aboutChannel(c, known.get(base + placeId(ref.place)));
  }, [known, base]);
  const words = useCallback((l: ItemLink) => {
    const at = linkPlace({ org: here, me }, l);
    return linkWords(l, at?.org === org ? known.get(base + placeId(at.place)) : undefined);
  }, [known, base, here, me]);
  const want = useCallback((l: ItemLink) => {
    const at = linkPlace({ org: here, me }, l), id = at && base + placeId(at.place), link = `${id} ${l.app} ${l.key}`;
    if (!at || !id || at.org !== org || asked.current.has(link)) return;
    asked.current.add(link);
    linked.current.add(id);
    const timer = `links ${id}`;
    clearTimeout(timers.current.get(timer));
    timers.current.set(timer, setTimeout(() => { void read(at.place); }, LINKS_MS));
  }, [read, base, here, me]);
  return useMemo(() => ({ describe, words, want }), [describe, words, want]);
}
