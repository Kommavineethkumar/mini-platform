// "Lists you keep" (labs, setting `labsKeptLists`): keeping what the notes list is showing under a name, and going back to it in one
// press. A kept list is a search and its filters, never notes, so it is always up to date. The lists are this person's own: in
// the app's storage on this device, for this workspace (or their view of this room), never sent. Off, nothing is drawn or read.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useAllNotes } from "../connections/useLibrary";
import type { NotesRoom } from "../collab";
import { KEY_PREFIX, LISTED, newId, tagCounts, type NoteKind, type NoteView } from "../core";
import { useLabSwitch } from "../labSwitch";
import type { QuickFilter } from "../quickFilters";
import type { Announce, NotesRefs, Ref } from "../ui/types";
import { ListHead, ListMore, ListNothing, ListNotice, LookActs } from "./ListHead";
import { ListRows } from "./ListRows";
import { cleanName, freeName, isAnything, listsOf, nameOf, newestFirst, nowhere, sameLook, withTags, type KeptList, type Look } from "./model";
import "./lists.css";

export const LISTS_LAB = "labsKeptLists";
const STORE_KEY = "keptLists";
/** After the last of several changes, as a job over many notes makes. */
const AGAIN_MS = 400;
const NOT_KEPT = "Notes could not keep that on this device. Try again.";

/** What can be done with the lists, for the pieces that draw them. */
export interface ListActs {
  open: (l: KeptList) => void; keep: () => void; update: () => void;
  /** `byKey`: ended with Enter or Escape, so the keyboard stays with the list; else it is already elsewhere. */
  rename: (name: string, byKey: boolean) => void; remove: () => void; clear: () => void;
  alsoTag: (tag: string) => void;
}
/** One line at the foot of the app, with Undo. */
export interface Said { words: string; undo: () => void }

export function useLists(
  { workspace, readOnlyRef }: Pick<NotesRefs, "workspace" | "readOnlyRef">,
  { notes, every, roomRef, inTrash, query, tagsOn, kind, quick, setLook, alone, beginNew, announce, setError }: {
    notes: NoteView[] | null; /** Those are every note there is. */ every: boolean; roomRef: Ref<NotesRoom | null>; inTrash: boolean;
    query: string; tagsOn: readonly string[]; kind: NoteKind | null; quick: QuickFilter | null;
    /** Show exactly this in the notes list. */
    setLook: (look: Look) => void;
    /** Another app's source is in the list's place. */
    alone: boolean;
    beginNew: (takeFocus: boolean, text?: string) => Promise<boolean>; announce: Announce; setError: (e: string | null) => void;
  },
) {
  const enabled = useLabSwitch(LISTS_LAB);
  const [onId, setOnId] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [again, setAgain] = useState(0);
  const look: Look = { query, tags: tagsOn, kind, quick };
  const lookNow = useRef(look); lookNow.current = look;
  const anything = enabled && !inTrash && !alone && isAnything(look);

  // ---- what is kept, for these notes
  const where = roomRef.current ? `${roomRef.current.scope.key}:${roomRef.current.name}` : `ws:${workspace.current}`;
  const key = roomRef.current ? `${STORE_KEY}:${where}` : STORE_KEY;
  const [kept, setKept] = useState<{ where: string; lists: KeptList[] }>({ where: "", lists: [] });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const whereNow = useRef(where); whereNow.current = where;
  useEffect(() => {
    if (!enabled) { setKept({ where: "", lists: [] }); return; }
    let live = true;
    setOnId(null); setNaming(false); setSaid(null);
    const read = () => Promise.resolve().then(() => mini.kv.get(key, workspace.current)).then((v) => { if (live) setKept({ where, lists: listsOf(v) }); }, () => { if (live) setKept((k) => (k.where === where ? k : { where, lists: [] })); });
    void read();
    // Kept in another Notes view: it shows here too.
    const off = mini.on("storage.changed", (e) => { if ((e as { key?: unknown } | null)?.key === key) void queue.current.then(read); });
    return () => { live = false; off(); };
  }, [enabled, where]);
  const lists = enabled && kept.where === where ? kept.lists : [];
  const listsNow = useRef(lists); listsNow.current = lists;
  /** Changed on the screen at once, then on what is stored now, so two views of Notes never undo each other's lists. */
  const change = useCallback((make: (lists: readonly KeptList[]) => readonly KeptList[]) => {
    const at = whereNow.current, ws = workspace.current, to = roomRef.current ? `${STORE_KEY}:${at}` : STORE_KEY;
    setKept((k) => (k.where === at ? { ...k, lists: newestFirst(make(k.lists)) } : k));
    queue.current = queue.current.then(async () => {
      const now = listsOf(await mini.kv.get(to, ws));
      await mini.kv.set(to, { v: 1, lists: newestFirst(make(now)) }, ws);
    }).catch(async () => {
      if (at !== whereNow.current) return;
      setError(NOT_KEPT);
      const lists = listsOf(await Promise.resolve().then(() => mini.kv.get(to, ws)).catch(() => null));
      setKept((k) => (k.where === at ? { ...k, lists } : k));
    });
  }, []);

  // ---- which one is on: the one opened, or one that asks for exactly what is showing
  const opened = lists.find((l) => l.id === onId);
  const on = anything ? opened ?? lists.find((l) => sameLook(l, look)) : undefined;
  const changed = !!on && !sameLook(on, look);
  useEffect(() => { if (!anything) { setOnId(null); setNaming(false); } }, [anything]);
  // Only this lab puts a second tag on, so with the switch off there is one again.
  useEffect(() => { if (!enabled && tagsOn.length > 1) setLook({ ...lookNow.current, tags: tagsOn.slice(0, 1) }); }, [enabled]);

  // ---- the notes a list looks through: past the newest 200 too, once there is a list to fill. App reads the newest again by
  // itself; an older one that was changed, or went to Trash, is read again here.
  const looking = enabled && !roomRef.current && (lists.length > 0 || anything), listed = useRef(notes); listed.current = notes;
  useEffect(() => {
    if (!looking) return;
    let timer = 0;
    const off = mini.on("storage.changed", (e) => {
      const { workspace: of, key: k } = (e ?? {}) as { workspace?: string; key?: string };
      if ((listed.current?.length ?? 0) < LISTED || typeof k !== "string" || !k.startsWith(KEY_PREFIX) || (of && of !== workspace.current)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAgain((n) => n + 1), AGAIN_MS);
    });
    return () => { off(); window.clearTimeout(timer); };
  }, [looking]);
  const all = useAllNotes({ on: enabled && (lists.length > 0 || anything), again: `${on?.id ?? ""}:${again}`, notes, workspace, roomRef });
  const forList = (on || tagsOn.length > 1 ? all.notes : null) as NoteView[] | null;
  const root = () => document.querySelector<HTMLElement>(".notes .list");
  const focusSoon = (sel: string) => setTimeout(() => root()?.querySelector<HTMLElement>(sel)?.focus(), 0);

  const acts: ListActs = {
    open: (l) => { setLook(l); setOnId(l.id); setNaming(false); },
    keep: () => {
      const l: KeptList = { ...lookNow.current, query: lookNow.current.query.trim(), id: newId().replace(/^n_/, "l_"), name: freeName(nameOf(lookNow.current), lists), at: Date.now() };
      change((k) => [l, ...k]);
      setSaid(null); setOnId(l.id); setNaming(true);
      announce(`Kept as ${l.name}. You can type another name.`);
    },
    update: () => {
      if (!on) return;
      const before = on, next = { ...before, ...lookNow.current, at: Date.now() };
      if (before.name === nameOf(before)) next.name = freeName(nameOf(next), lists, before.id);
      change((k) => k.map((l) => (l.id === before.id ? next : l)));
      setSaid({ words: `“${next.name}” now shows what is in the list.`, undo: () => { change((k) => k.map((l) => (l.id === before.id ? before : l))); setLook(before); setOnId(before.id); setSaid(null); } });
      focusSoon(".kept-more button");
    },
    rename: (typed, byKey) => {
      setNaming(false);
      if (byKey) focusSoon(".kept-more button");
      const name = cleanName(typed);
      if (!on || !name || name === on.name) return;
      const id = on.id;
      change((k) => k.map((l) => (l.id === id ? { ...l, name, at: Date.now() } : l)));
    },
    remove: () => {
      if (!on) return;
      const gone = on;
      change((k) => k.filter((l) => l.id !== gone.id));
      setOnId(null); setNaming(false);
      setSaid({ words: `“${gone.name}” is deleted. Its notes are still here.`, undo: () => { change((k) => [gone, ...k.filter((l) => l.id !== gone.id)]); setLook(gone); setOnId(gone.id); setSaid(null); } });
      focusSoon(".look-acts button");
    },
    clear: () => { setLook({ query: "", tags: [], kind: null, quick: null }); setOnId(null); focusSoon(".list-head input"); },
    alsoTag: (tag) => { if (!lookNow.current.tags.includes(tag)) setLook({ ...lookNow.current, tags: [...lookNow.current.tags, tag] }); },
  };
  /** Leave the list that is on, with everything it asked for: "All notes" in the rail means all notes. */
  const leave = () => { if (on) { setOnId(null); setLook({ query: "", tags: [], kind: null, quick: null }); } };

  // A new note that belongs here: in a list for tags alone, it starts with those tags under an empty first line.
  const tagged = !!on && tagsOn.length > 0 && !query.trim() && (!kind || kind === "note") && !readOnlyRef.current;
  const tagLine = tagsOn.map((t) => `#${t}`).join(" ");
  const startNew = !on ? undefined : async () => {
    if (tagged) return beginNew(true, `\n\n${tagLine}`);
    // A new note clears the search, so a list for one is left whole rather than half.
    if (query.trim() && !readOnlyRef.current) leave();
    return beginNew(true);
  };
  const whole = !!roomRef.current || every || !all.more;
  const rows = (as: "rail" | "menu", done?: () => void): ComponentChildren => lists.length > 0 && (
    <ListRows as={as} lists={lists} on={on?.id ?? null} notes={all.notes} whole={whole} onPick={(l) => { done?.(); acts.open(l); }} />
  );

  return {
    enabled, on, leave,
    /** The line at the foot of the app: what was just done to a list, with Undo. */
    notice: said && <ListNotice said={said} onClose={() => setSaid(null)} />,
    /** Every note with one tag, and nothing else asked for. */
    show: (tag: string) => { setOnId(null); setLook({ query: "", tags: [tag], kind: null, quick: null }); },
    /** Another way into the list (a link, a widget) put its own filters on: they are not a change to the kept list. */
    forget: () => { setOnId(null); setNaming(false); },
    /** Every note there is to look through, where a kept list or a second tag is on; else the notes as listed. */
    notes: forList,
    /** How many of the newest that is; null when it is every note, undefined when the notes are as listed. */
    through: forList ? (whole ? null : forList.length) : undefined,
    /** In the rail, and in the menu that stands for it: under their own heading. Null with none kept. */
    rows: lists.length ? rows : null,
    /** `named`: the menu button of a narrow pane says its name already, with `beside` after it. */
    head: (count: number | undefined, named: boolean) => (on ? <ListHead list={on} count={count} changed={changed} naming={naming} setNaming={setNaming} acts={acts} named={named} /> : null),
    beside: (count: number | undefined) => (on && !naming ? <ListMore list={on} count={count} setNaming={setNaming} acts={acts} /> : null),
    looks: (shown: readonly NoteView[] | null, empty: boolean) => (anything ? <LookActs look={look} empty={empty} kept={!!on && !changed} changed={changed} acts={acts} also={tagsOn.length && shown?.length ? () => tagCounts([...shown]).filter((t) => !tagsOn.includes(t.tag)) : undefined} /> : null),
    nothing: on && !changed ? <ListNothing list={on} missing={whole && all.notes ? nowhere(on, all.notes) : []} tagLine={tagged ? tagLine : undefined} onNew={startNew} /> : null,
    startNew, newLabel: tagged ? `New note tagged ${tagLine}` : undefined,
    /** Tags have other names in every note now (`now` says which): the lists, and what is showing, look for those. A tag that was
     *  taken off everywhere is left in its lists: without it they would show other notes under the same name. Answers how to
     *  take this back, which touches only what still stands as it was left here. */
    retag: (now: (tag: string) => string): (() => void) => {
      const was = new Map(listsNow.current.map((l) => [l.id, l] as const).filter(([, l]) => withTags(l, now) !== l)), before = lookNow.current;
      const tags = [...new Set(before.tags.map(now))], moved = tags.join() !== before.tags.join();
      if (was.size) change((k) => k.map((l) => withTags(l, now)));
      if (moved) setLook({ ...before, tags });
      return () => {
        if (was.size) change((k) => k.map((l) => {
          const w = was.get(l.id), next = w && withTags(w, now);
          return w && next && l.tags.join() === next.tags.join() ? { ...l, tags: w.tags, name: l.name === next.name ? w.name : l.name } : l;
        }));
        if (moved && lookNow.current.tags.join() === tags.join()) setLook({ ...lookNow.current, tags: before.tags });
      };
    },
  };
}
export type Lists = ReturnType<typeof useLists>;
