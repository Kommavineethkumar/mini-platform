// "How your notes connect" (labs): reads the notes already here into a library, in small pieces, a moment after they change.
// Only a note whose text changed is read again. Nothing is kept or sent. Off: it reads nothing.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api } from "../api";
import type { NotesRoom } from "../collab";
import { LISTED, extractWikiLinks, findNoteByTitle, isTrashed, kindOf, type NoteView } from "../core";
import { digestOf, relatedTo, type Digest, type Known } from "../related/model";
import type { Ref } from "../ui/types";
import { buildLibrary, canLink, loneNotes, readNote, type Library, type Near, type OldTitle, type Read } from "./model";

const PAUSE_MS = 500, SLICE_MS = 8;
/** The most notes the list action gives: the same bound as To-dos in one place. */
const MOST = 500;
/** Titles looked for past those notes, at most, so a very large library is not searched all day. */
const CHECKS = 40;
/** Suggestions for notes on their own, at most: more than this is not a list to tidy. */
const LONE_MOST = 20;

/** Do `work` for each item in pieces of a few milliseconds, then `done`. Answers how to stop. */
export function inSlices<T>(items: readonly T[], work: (item: T) => boolean | undefined, done: () => void, wait = 0): () => void {
  let next = 0, timer = setTimeout(function step() {
    const until = performance.now() + SLICE_MS;
    while (next < items.length) {
      if (performance.now() > until) { timer = setTimeout(step, 0); return; }
      const item = items[next++];
      if (item !== undefined && work(item) === false) break;
    }
    done();
  }, wait);
  return () => clearTimeout(timer);
}

/** The notes listed here and, in a library past the listed 200, the older ones (up to 500). `more`: there are still others. */
export function useAllNotes({ on, again, notes, workspace, roomRef }: {
  on: boolean; /** Read the older ones again when this changes. */ again: unknown;
  notes: readonly NoteView[] | null; workspace: Ref<string | undefined>; roomRef: Ref<NotesRoom | null>;
}): { notes: readonly NoteView[] | null; more: boolean } {
  const [older, setOlder] = useState<{ ws: string | undefined; notes: NoteView[]; more: boolean } | null>(null);
  const wide = on && !roomRef.current && (notes?.length ?? 0) >= LISTED;
  useEffect(() => {
    if (!wide) { setOlder(null); return; }
    let live = true;
    const ws = workspace.current;
    api.list(undefined, MOST).then((all) => {
      if (live && ws === workspace.current && ws === mini.context?.workspace && !roomRef.current) setOlder({ ws, notes: all, more: all.length >= MOST });
    }, () => { if (live) setOlder({ ws, notes: [], more: true }); /* the listed notes are still shown */ });
    return () => { live = false; };
  }, [wide, again, workspace.current]);
  const kept = useRef<{ notes: readonly NoteView[] | null; older: typeof older; all: readonly NoteView[] | null }>({ notes: null, older: null, all: null });
  if (!on || !notes) return { notes: null, more: false };
  if (!wide) return { notes, more: false };
  // Until the older ones are here, a link to one of them would look like it leads nowhere.
  if (!older || older.ws !== workspace.current) return { notes: null, more: false };
  if (kept.current.notes !== notes || kept.current.older !== older) {
    const listed = new Set(notes.map((n) => n.id));
    kept.current = { notes, older, all: [...notes, ...older.notes.filter((n) => !listed.has(n.id))] };
  }
  return { notes: kept.current.all, more: older.more };
}

/** The library of `notes`. `soon`: the page is being looked at, so a change shows at once. */
export function useLibrary({ on, soon, notes, old }: { on: boolean; soon: boolean; notes: readonly NoteView[] | null; old: readonly OldTitle[] }): Library | null {
  const [lib, setLib] = useState<Library | null>(null);
  const known = useRef(new Map<string, { text: string; at: number; read: Read }>());
  const active = on && !!notes;
  const wait = soon ? 0 : PAUSE_MS;
  useEffect(() => {
    if (!active || !notes) { known.current.clear(); setLib(null); return; }
    const live = notes.filter((n) => !isTrashed(n));
    return inSlices(live, (n) => {
      const k = known.current.get(n.id);
      if (k?.text !== n.text) known.current.set(n.id, { text: n.text, at: n.updatedAt, read: readNote(n) });
      else if (k.at !== n.updatedAt || k.read.kind !== kindOf(n)) known.current.set(n.id, { ...k, at: n.updatedAt, read: { ...k.read, kind: kindOf(n), updatedAt: n.updatedAt } });
      return undefined;
    }, () => {
      const here = new Set(live.map((n) => n.id));
      for (const id of known.current.keys()) if (!here.has(id)) known.current.delete(id);
      setLib(buildLibrary(live.flatMap((n) => known.current.get(n.id)?.read ?? []), old));
    }, wait);
  }, [active, notes, old, wait]);
  return active ? lib : null;
}

/** In a library past the 500 notes read here, a title may belong to an older note: it is looked for before it is called missing. */
export function useChecked(lib: Library | null, more: boolean, workspace: Ref<string | undefined>): Library | null {
  const [found, setFound] = useState<ReadonlyMap<string, boolean>>(new Map());
  const ws = workspace.current;
  useEffect(() => { setFound(new Map()); }, [ws, more]);
  const next = more ? lib?.missing.slice(0, CHECKS).find((m) => !found.has(m.key)) : undefined;
  useEffect(() => {
    if (!next) return;
    let live = true;
    const say = (there: boolean) => { if (live && ws === workspace.current) setFound((f) => new Map(f).set(next.key, there)); };
    api.search(next.title).then((l) => say(!!findNoteByTitle(l, next.title)), () => say(true));
    return () => { live = false; };
  }, [next?.key, ws]);
  const kept = useRef<{ lib: Library | null; found: unknown; out: Library | null }>({ lib: null, found: null, out: null });
  if (!lib || !more) return lib;
  if (kept.current.lib !== lib || kept.current.found !== found) kept.current = { lib, found, out: { ...lib, missing: lib.missing.filter((m) => found.get(m.key) === false) } };
  return kept.current.out;
}

/** What each written note is about, for the notes that belong together without a link (related/model.ts). Null until all are read. */
export function useBelongs(on: boolean, notes: readonly NoteView[] | null): readonly Known[] | null {
  const [found, setFound] = useState<Known[] | null>(null);
  const known = useRef(new Map<string, { text: string; digest: Digest }>());
  const active = on && !!notes;
  useEffect(() => {
    if (!active || !notes) { setFound(null); if (!notes) known.current.clear(); return; }
    const written = notes.filter((n) => !isTrashed(n) && kindOf(n) === "note");
    return inSlices(written, (n) => {
      if (known.current.get(n.id)?.text !== n.text) known.current.set(n.id, { text: n.text, digest: digestOf({ title: n.title, text: n.text, tags: readNote(n).tags, links: extractWikiLinks(n.text) }) });
      return undefined;
    }, () => setFound(written.flatMap((n) => { const k = known.current.get(n.id); return k ? [{ id: n.id, updatedAt: n.updatedAt, digest: k.digest }] : []; })));
  }, [active, notes]);
  return active ? found : null;
}

/** A note on its own, and the one it clearly belongs with. */
export interface Lone { note: Read; with: Near }

/** The notes on their own that clearly belong with another one. `looking`: not all of them have been looked at yet. */
export function useLone(on: boolean, lib: Library | null, about: readonly Known[] | null, left: ReadonlySet<string>): { list: Lone[]; looking: boolean } {
  const [state, setState] = useState<{ list: Lone[]; looking: boolean }>({ list: [], looking: true });
  useEffect(() => {
    if (!on || !lib || !about) return;
    const list: Lone[] = [], digests = new Map(about.map((k) => [k.id, k.digest])), paired = new Set<string>();
    return inSlices(loneNotes(lib), (note) => {
      const digest = digests.get(note.id);
      if (!digest || paired.has(note.id) || left.has(`alone:${note.id}`)) return undefined;
      const best = relatedTo(note.id, digest, about)[0], other = best && lib.byId.get(best.id);
      if (!best || !other || !canLink(other.title)) return undefined;
      paired.add(other.id);
      list.push({ note, with: best });
      return list.length < LONE_MOST;
    }, () => setState({ list, looking: false }));
  }, [on, lib, about, left]);
  return state;
}
