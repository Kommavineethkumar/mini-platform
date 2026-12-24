// Discussions of items in Messages (docs/design/collaboration-framework.md, "Discussions"): Mini keeps the comments on a note, a
// board or a file in an open channel whose title is written for Mini. Here such a channel gets the item's own name, its app, and
// the way back to it.
//
// All of it is a teammate's word. The channel's title and the index of names are checked field by field, a name counts only
// under its own item's id, and opening an item passes its key and nothing else.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Conversation } from "@mini/types";
import { appWords, conversationWords, discussionEntryId, discussionTitle, parseDiscussionTitle, type DiscussionRef } from "@mini/types/itemDiscussion";
import { parseSharedItem, type SharedItem } from "@mini/types/sharedItem";
import * as api from "./portal";
import { appsAt, mini } from "./host";
import { boardContext } from "./projects";
import type { Session } from "./session";
import { bare } from "./util";

const PREFIX = "comments:";
/** An app updates the index right after its message: give it that long before reading again. */
const SETTLE_MS = 1_200;

type Channel = Pick<Conversation, "kind" | "open" | "title" | "scope">;
type Place = Extract<Conversation["scope"], { kind: "workspace" | "project" }>;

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

export interface AppHere { name: string; on: boolean }
/** The apps of a workspace by id, or null for an answer that is no list. */
export function appsIn(raw: unknown): ReadonlyMap<string, AppHere> | null {
  if (!Array.isArray(raw)) return null;
  return new Map(raw.flatMap((a): [string, AppHere][] => (isObj(a) && typeof a.id === "string" ? [[a.id, { name: typeof a.name === "string" ? a.name.trim().slice(0, 80) : "", on: a.enabled !== false }]] : [])));
}

/** What is known of a workspace or project; null for what could not be read yet. */
export interface Known { items: ReadonlyMap<string, SharedItem> | null; apps: ReadonlyMap<string, AppHere> | null }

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
  const here = known?.apps?.get(ref.appId), app = here?.name || appWords(ref.appId);
  // A name that itself reads as one of Mini's own titles is no name for a person.
  const name = item && conversationWords(item.title) === null ? item.title : null;
  const where = ref.place.kind;
  const closed = known?.apps && !here ? `${app} is not installed in this ${where}, so this item cannot be opened here.`
    : here && !here.on ? `${app} is turned off in this ${where}, so this item cannot be opened here.`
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
export function openItem(s: Pick<Session, "account" | "org">, a: About): void {
  if (!a.key) return;
  const p = a.place;
  mini.shared.openItem({ app: a.appId, key: a.key, context: boardContext(s.account, s.org.id, p.kind === "project" ? p.workspaceId : p.id, p.kind === "project" ? p.id : null) });
}

const placeId = (p: Place): string => `${p.kind}/${p.id}`;

/**
 * What each channel in `convs` is about. The names of a workspace are read when one of its discussions is first listed, again
 * soon after one of them changes, and when one is opened.
 */
export function useItemDiscussions(s: Pick<Session, "account" | "org">, convs: readonly Conversation[], openId: string | null): (c: Channel) => About | null {
  const org = bare(s.org.id), base = `${s.account}/${org}/`;
  const [known, setKnown] = useState<ReadonlyMap<string, Known>>(new Map());
  const seen = useRef(new Map<string, string>());
  const turns = useRef(new Map<string, number>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const live = useRef(true);
  useEffect(() => () => { live.current = false; for (const t of timers.current.values()) clearTimeout(t); }, []);

  const read = useCallback(async (p: Place) => {
    const id = base + placeId(p), turn = (turns.current.get(id) ?? 0) + 1;
    turns.current.set(id, turn);
    const context = boardContext(s.account, org, p.kind === "project" ? p.workspaceId : p.id, p.kind === "project" ? p.id : null);
    const [items, apps] = await Promise.all([
      (async () => itemsIn(await api.discussedItems(s.account, org, { kind: p.kind, id: bare(p.id) })))().catch(() => null),
      (async () => appsIn(await appsAt(context)))().catch(() => null),
    ]);
    if (!live.current || turns.current.get(id) !== turn) return;
    // What could not be read this time stays as it was.
    setKnown((was) => { const old = was.get(id); return new Map(was).set(id, { items: items ?? old?.items ?? null, apps: apps ?? old?.apps ?? null }); });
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

  return useCallback((c) => {
    const ref = itemRefOf(c);
    return ref && aboutChannel(c, known.get(base + placeId(ref.place)));
  }, [known, base]);
}
