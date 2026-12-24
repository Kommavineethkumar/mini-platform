// Tidy your tags (labs, setting `labsTags`): the way in from the notes list, the Tags page, and the writes behind a change. With
// the switch off it draws nothing, reads nothing and listens for nothing. As with To-dos, the page takes the editor's place only
// while no note is open, so it never sits over a draft: an open note is saved and closed first.
//
// Only for the notes on this device. A tag in a team's note belongs to everyone who reads it, so there the page says so and stops.
import type { ComponentChildren, ComponentType } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Icon } from "@mini/kit";
import { api, explain } from "../api";
import { KEY_PREFIX, LISTED, type Note, type NoteView } from "../core";
import { useLabSwitch } from "../labSwitch";
import type { NotesRefs, Sel } from "../ui/types";
import { runWrites, type JobEnd, type Write } from "./job";
import { readLibrary, readNotes, type NotesKv } from "./library";
import { entryOf, renamedBy, tagRows, type Change, type Entry, type Library } from "./model";
import type { TagsPageProps } from "./TagsPage";
import "./tags.css";

export const TAGS_LAB = "labsTags";
/** The pairs the person chose to keep apart, per workspace. */
export const APART_KEY = "tags:apart";
/** How often a running job says how far it is, at most. */
const SAY_MS = 120;

/** How far the read of the library is, or that it is whole, or why it is not. */
export type Reading = { state: "reading"; done: number; total: number } | { state: "ready" } | { state: "error"; words: string };
export interface Running { undo: boolean; done: number; total: number; stopping: boolean }
/** What the last change did, and what its Undo would put back. */
export interface Outcome extends JobEnd { ws: string | undefined; words: string; undo: boolean; back: Write[]; /** Puts back what went by the old names elsewhere (`renamed`). */ follow?: (() => void) | undefined }

export interface Tags {
  /** The page is in the editor's place. */
  shown: boolean;
  /** The way in, for the notes list. */
  row: ComponentChildren;
  page: ComponentChildren;
  close: () => void;
}

let Page: ComponentType<TagsPageProps> | undefined;
/** The page's code comes when it is first opened. */
function useTagsPage(wanted: boolean): ComponentType<TagsPageProps> | undefined {
  const [, drawn] = useState(false);
  useEffect(() => {
    if (!wanted || Page) return;
    let live = true;
    import("./TagsPage").then((m) => { Page = m.TagsPage; if (live) drawn(true); }, () => { /* the next press asks again */ });
    return () => { live = false; };
  }, [wanted]);
  return Page;
}

export function useTags(
  { selRef, draftRef, workspace, store, pending, saving }: NotesRefs,
  { sel, notes, blocked, compact, shared, other, upsert, over, setDraft, openNote, leaveNote, showInList, renamed }: {
    sel: Sel; notes: NoteView[] | null; compact: boolean;
    /** Trash or another app's source is in view. */
    blocked: boolean;
    /** A team's notes are shown, or a copy of them. */
    shared: boolean;
    /** The other page that takes the editor's place. */
    other: { shown: boolean; close: () => void };
    upsert: (n: NoteView, keepNewer?: boolean) => void; setDraft: (text: string) => void;
    /** The words typed in the open note are saved over this version of it: the change is told as not made there. */
    over: (n: NoteView) => void;
    openNote: (id: string, byId?: boolean) => Promise<boolean>;
    /** Save and close the open note; false when it could not be saved and stays open. */
    leaveNote: () => Promise<boolean>;
    showInList: (tag: string) => void;
    /** Tags have other names now, and no note has the old ones: for what else goes by them. Answers how to put that back. */
    renamed?: ((now: (tag: string) => string) => () => void) | undefined;
  },
): Tags {
  const on = useLabSwitch(TAGS_LAB);
  /** Open: the tag whose notes are shown, and the note last opened from there (Back from it returns here). */
  const [open, setOpen] = useState<{ tag?: string; from?: string } | null>(null);
  const [library, setLibrary] = useState<{ ws: string | undefined; all: Library } | null>(null);
  const [reading, setReading] = useState<Reading>(UNREAD);
  const [again, setAgain] = useState(0);
  const [apart, setApart] = useState<{ ws: string | undefined; pairs: string[] } | null>(null);
  const [running, setRunning] = useState<Running | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const working = useRef(false);
  const stop = useRef(false);
  const row = useRef<HTMLButtonElement>(null);
  const ws = workspace.current;
  const selId = sel.kind === "note" ? sel.id : null;
  const shown = on && !!open && sel.kind === "none" && !blocked && !other.shown;
  useEffect(() => {
    if (open && (!on || blocked || other.shown || (sel.kind !== "none" && selId !== open.from))) setOpen(null);
  }, [open, on, blocked, other.shown, sel.kind, selId]);
  // Another workspace, or the switch off: nothing of the last one is kept in hand. A job that runs sees it and stops.
  useEffect(() => { setLibrary(null); setApart(null); setOpen(null); setReading(UNREAD); if (!on) setOutcome(null); }, [on, ws, shared]);
  const PageNow = useTagsPage(shown);

  const kv = mini.kv as unknown as NotesKv;
  const own = shown && !shared;
  useEffect(() => {
    if (!own) return;
    let live = true;
    const at = workspace.current, over = () => !live || at !== workspace.current || at !== mini.context?.workspace;
    // What was read when the page was last open stays on it, and can be worked with, while the notes are read again.
    const first = library?.ws !== at;
    if (first) setReading(UNREAD);
    readLibrary(kv, at, (done, total) => { if (first && !over()) setReading({ state: "reading", done, total }); }, over)
      .then((all) => { if (over()) return; setLibrary({ ws: at, all }); setReading({ state: "ready" }); },
        (e) => { if (!over()) setReading({ state: "error", words: explain(e) }); });
    mini.kv.get(APART_KEY, at).then((v) => { if (!over()) setApart({ ws: at, pairs: pairsOf(v) }); }, () => { if (!over()) setApart({ ws: at, pairs: [] }); });
    return () => { live = false; };
  }, [own, ws, again]);
  // A note that is made, changed or deleted while the page is open (here, by the Agent, in another pane) is read again by itself.
  useEffect(() => {
    if (!own) return;
    const at = workspace.current, ids = new Set<string>();
    let timer = 0;
    const read = async () => {
      if (working.current) { timer = window.setTimeout(() => void read(), 500); return; }
      const asked = [...ids];
      ids.clear();
      const got = await readNotes(kv, asked, at).catch(() => null);
      if (!got || at !== workspace.current) return;
      const found = new Map(got.map((n) => [n.id, n]));
      setLibrary((cur) => {
        if (!cur || cur.ws !== at) return cur;
        const all = new Map(cur.all);
        for (const id of asked) { const n = found.get(id); if (n) all.set(id, entryOf(n)); else all.delete(id); }
        return { ws: at, all };
      });
    };
    const off = mini.on("storage.changed", (e) => {
      const { workspace: of, key } = (e ?? {}) as { workspace?: string; key?: string };
      if (typeof key !== "string" || !key.startsWith(KEY_PREFIX) || (of && of !== at)) return;
      ids.add(key.slice(KEY_PREFIX.length));
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void read(), 400);
    });
    return () => { off(); window.clearTimeout(timer); };
  }, [own, ws]);

  // Until the library is read, the notes that are listed are what there is to show; after that, a listed note that is newer wins.
  const listed = useRef(new Map<string, Entry>());
  const all = useMemo<Library | null>(() => {
    if (!on || shared || (!shown && !library && (notes?.length ?? 0) >= LISTED)) return null;
    // A small library is listed whole, so away from the page the list alone says it, and says it as it is now.
    const base = library && library.ws === ws && (shown || (notes?.length ?? 0) >= LISTED) ? library.all : null;
    if (!base && !notes) return null;
    const out = new Map(base ?? []), seen = new Map<string, Entry>();
    for (const n of notes ?? []) {
      const was = listed.current.get(n.id), there = out.get(n.id);
      if (there && there.updatedAt >= n.updatedAt) continue;
      const entry = was && was.updatedAt === n.updatedAt ? was : entryOf(n);
      seen.set(n.id, entry);
      out.set(n.id, entry);
    }
    listed.current = seen;
    return out;
  }, [on, shared, shown, library, notes, ws]);
  const rows = useMemo(() => (all ? tagRows(all) : []), [all]);
  /** Every note is in `all`: the count beside the way in is the whole truth. */
  const whole = library?.ws === ws || (notes !== null && notes.length < LISTED);

  /** The names are new only once no note has an old one: a note that was left out, or could not be written, keeps its tag in use. */
  const oldNamesLeft = async (now: (tag: string) => string, fresh: ReadonlyMap<string, Entry>, at: string | undefined) => {
    const old = (e: Entry) => [...e.tags.keys()].some((t) => now(t) !== t);
    const ids = [...new Map([...(all ?? []), ...fresh]).values()].filter(old).map((e) => e.id);
    return ids.length > 0 && await readNotes(kv, ids, at).then((notes) => notes.some((n) => old(entryOf(n))), () => true);
  };
  /** `change`: what is done, or null for the Undo of the last one. */
  const run = async (writes: readonly Write[], words: string, change: Change | null): Promise<Outcome | null> => {
    if (working.current || !writes.length) return null;
    const undo = change === null, now = change && renamedBy(change);
    let follow = undo ? outcome?.follow : undefined;
    working.current = true;
    stop.current = false;
    const at = workspace.current, source = store.current;
    const here = () => at === workspace.current && at === mini.context?.workspace && source === store.current && source === api;
    const fresh = new Map<string, Entry>();
    let said = 0;
    setOutcome(null);
    setRunning({ undo, done: 0, total: writes.length, stopping: false });
    try {
      const end = await runWrites(writes, {
        get: (id) => api.get(id, at),
        update: (id, text, expected) => api.update(id, { text }, at, expected),
        here, explain,
        // An open note is written only while nothing was typed in it since it was last saved.
        typing: (w) => { const s = selRef.current; return s.kind === "note" && s.id === w.id && (pending.current !== null || saving.current || draftRef.current !== w.before); },
        wrote: (n: Note, w) => {
          fresh.set(n.id, entryOf(n));
          const s = selRef.current;
          const mine = s.kind === "note" && s.id === n.id, typed = mine && (pending.current !== null || draftRef.current !== w.before);
          if (mine && !typed) { draftRef.current = n.text; setDraft(n.text); }
          if (typed) over(n as NoteView);
          if (notes?.some((l) => l.id === n.id)) upsert(n as NoteView, true);
          return !typed;
        },
      }, (done) => {
        const now = Date.now();
        if (now - said < SAY_MS) return;
        said = now;
        setRunning({ undo, done, total: writes.length, stopping: stop.current });
      }, () => stop.current);
      const back = end.written.map((w) => ({ id: w.id, title: w.title, before: w.after, after: w.before }));
      // What an Undo did not come to can still be put back.
      const put = new Set(end.written.map((w) => w.id));
      const rest = undo && end.ended !== "done" ? writes.filter((w) => !put.has(w.id)) : [];
      if (here() && end.written.length) {
        if (undo && end.ended === "done") { follow?.(); follow = undefined; }
        else if (now && renamed && !await oldNamesLeft(now, fresh, at) && here()) follow = renamed(now);
      }
      const result: Outcome = { ...end, ws: at, words, undo, back: undo ? rest : back, follow };
      if (at === workspace.current) setLibrary((cur) => (cur && cur.ws === at ? { ws: at, all: new Map([...cur.all, ...fresh]) } : cur));
      setOutcome(result);
      return result;
    } finally { working.current = false; setRunning(null); }
  };

  const keepApart = async (change: (pairs: string[]) => string[]) => {
    const at = workspace.current;
    try {
      const pairs = [...new Set(change(pairsOf(await mini.kv.get(APART_KEY, at))))];
      await mini.kv.set(APART_KEY, { pairs }, at);
      if (at === workspace.current) setApart({ ws: at, pairs });
      return null;
    } catch (e) { return explain(e); }
  };

  const toggle = async () => {
    if (shown) { setOpen(null); return; }
    if (selRef.current.kind !== "none" && !await leaveNote()) return;
    other.close();
    setOpen({});
  };
  if (!on) return { shown: false, row: null, page: null, close: () => {} };
  return {
    shown, close: () => setOpen(null),
    row: notes && (
      <div class="tags-way" data-mini-region="note-list/tidy-tags" data-mini-region-label="Tags">
        <button ref={row} type="button" class="rail-row" aria-pressed={shown} onClick={() => void toggle()}>
          <Icon name="tag" size={14} /><span class="rail-label">Tags</span>
          {!shared && whole && rows.length > 0 && <span class="rail-count"><span class="sr-only">, in use: </span>{rows.length.toLocaleString()}</span>}
        </button>
      </div>
    ),
    page: shown && (PageNow ? (
      <PageNow key={`${ws}:${shared}`} compact={compact} shared={shared} rows={rows} library={all ?? NONE} loading={!all} reading={reading} retry={() => setAgain((n) => n + 1)}
        tag={open?.tag} landing={open?.from} pickTag={(tag) => setOpen(tag ? { tag } : {})}
        openNote={(id) => { const was = open?.tag; setOpen({ ...(was ? { tag: was } : {}), from: id }); void openNote(id, true); }}
        showInList={(tag) => { setOpen(null); showInList(tag); }}
        listed={(tag) => { const here = new Set(notes?.map((n) => n.id)); return !!all && [...all.values()].every((e) => !e.tags.has(tag) || here.has(e.id)); }}
        apart={apart && apart.ws === ws ? apart.pairs : null} keepApart={keepApart}
        read={(ids) => readNotes(kv, ids, workspace.current)}
        running={running} stop={() => { stop.current = true; setRunning((r) => (r ? { ...r, stopping: true } : r)); }}
        run={(items, words, change) => run(items, words, change)}
        outcome={outcome?.ws === ws ? outcome : null} dismiss={() => setOutcome(null)}
        undo={() => (outcome ? run(outcome.back, outcome.words, null) : Promise.resolve(null))}
        onBack={() => { setOpen(null); setTimeout(() => row.current?.focus(), 0); }} />
    ) : <section class="editor tags-page" aria-label="Tags" aria-busy="true" />),
  };
}

const NONE: Library = new Map();
const UNREAD: Reading = { state: "reading", done: 0, total: 0 };
const pairsOf = (v: unknown): string[] => {
  const pairs = (v as { pairs?: unknown } | null | undefined)?.pairs;
  return Array.isArray(pairs) ? pairs.filter((p): p is string => typeof p === "string") : [];
};
