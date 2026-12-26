// Go through a checklist (labs, setting `labsGoThrough`): App hands this the open note; it answers with the way in, and the page that
// takes the editor's place while the person goes through the note's list. The note is only read until the person has its result
// written. Switched off it reads and draws nothing. A shared list is gone through by each person for themselves (model.ts, store.ts).
import type { ComponentChildren, ComponentType } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import { titleOf, type NoteView } from "../core";
import type { NotesRoom } from "../collab";
import { useLabSwitch } from "../labSwitch";
import type { MarkdownProps } from "../markdown";
import { showTodo } from "../todos/showTodo";
import type { Announce, NotesRefs, Sel } from "../ui/types";
import type { GoPageProps } from "./GoPage";
import type { Into, Written } from "./GoResult";
import { LEAST, answersOn, atResult, begin, goKey, listOf, mayGo, placeOf, resultNote, resultTitle, resultUnder, runOf, teamGoKey, tickDone, withRun, type Going, type Step } from "./model";
import { useKept } from "./store";
import "./gothrough.css";

export const GO_LAB = "labsGoThrough";

/** The way in, as the menus and the bar over the note say it. */
export interface GoWay { label: string; /** Begun and not finished: the bar offers it too. */ begun: boolean; go: () => void }
export interface GoThrough { shown: boolean; way: GoWay | undefined; page: ComponentChildren }

let Page: ComponentType<GoPageProps> | undefined;
/** The page's code comes when it is first opened. */
function usePage(wanted: boolean): ComponentType<GoPageProps> | undefined {
  const [, drawn] = useState(false);
  useEffect(() => {
    if (!wanted || Page) return;
    let live = true;
    import("./GoPage").then((m) => { Page = m.GoPage; if (live) drawn(true); }, () => { /* the next press asks again */ });
    return () => { live = false; };
  }, [wanted]);
  return Page;
}

interface Done extends Written { noteId: string; ws: string | undefined; now: Going; at: number; before?: string; after: string; from: Pick<typeof api, "remove"> }

export function useGoThrough(refs: NotesRefs, { sel, draft, text, notes, room, personal, readOnly, readers, blocked, compact, composing, onInput, flush, openAnywhere, upsert, announce, links }: {
  sel: Sel; draft: string;
  /** The draft a moment later: whether there is a list is read from it, so typing never waits. */
  text: string;
  notes: NoteView[] | null; room: NotesRoom | null;
  /** This device's own notes are shown, not a room or one still opening. */
  personal: boolean;
  readOnly: boolean;
  /** Who can read a note made here, when others can. */
  readers: string | null;
  /** The note has something else to settle first (two versions, being deleted), or another page is in its place. */
  blocked: boolean;
  compact: boolean; composing: () => boolean;
  onInput: (text: string) => void; flush: () => Promise<boolean>;
  /** Open a note, also one of the person's own while the team's are shown. */
  openAnywhere: (id: string) => Promise<unknown>;
  upsert: (n: NoteView, keepNewer?: boolean) => void; announce: Announce; links: Pick<MarkdownProps, "onWikiLink" | "onLink" | "hasNote">;
}): GoThrough {
  const { selRef, draftRef, workspace, store, conflictRef, deletingRef, readOnlyRef } = refs;
  const on = useLabSwitch(GO_LAB), ws = workspace.current;
  const noteId = on && sel.kind === "note" ? sel.id : null;
  const [open, setOpen] = useState<{ noteId: string; ws: string | undefined } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const mine = open && open.noteId === noteId && open.ws === ws ? open : null, shown = !!mine && !blocked;
  // Another note, another workspace, or something the note has to settle first: the place is kept, and the page goes.
  useEffect(() => { if (open && !shown) setOpen(null); }, [open, shown]);
  useEffect(() => { if (!shown) setDone(null); }, [shown]);

  const read = shown ? draft : text;
  const list = useMemo(() => (noteId && (shown || mayGo(read)) ? listOf(read) : null), [noteId, read, shown]);
  const long = !!list && list.steps.length >= LEAST;
  const self = room?.scope.self?.id;
  const key = !noteId || !(long || shown) ? null : room ? (self ? teamGoKey(room.scope.key, self, noteId) : null) : personal ? goKey(noteId) : null;
  const { kept, change, failed } = useKept(key, ws);
  const PageNow = usePage(shown);

  const label = useMemo(() => {
    const going = kept?.now;
    if (!list || !going?.answers.length) return null;
    const { by } = answersOn(list.steps, going.answers);
    return atResult(going, by) ? "See the result of the list" : `Go on with step ${placeOf(list.steps, by, going) + 1}`;
  }, [list, kept]);
  const start = async () => {
    if (!noteId || !kept) return;
    if (composing()) { announce("Finish typing before you go through the list."); return; }
    const id = noteId;
    if (!await flush() || selRef.current.kind !== "note" || selRef.current.id !== id || ws !== workspace.current) return;
    setOpen({ noteId: id, ws });
  };
  const way = kept && long && !blocked && !shown ? { label: label ?? "Go through this list…", begun: !!label, go: () => void start() } : undefined;
  const leave = (step?: Step) => {
    const id = noteId;
    setOpen(null);
    if (id && step) showTodo(refs, id, step);
    else setTimeout(() => (refs.taRef.current ?? refs.previewRef.current)?.focus({ preventScroll: true }), 0);
  };
  if (!shown || !list || !noteId) return { shown, way, page: shown ? WAITING : null };

  const going = kept?.now ?? begin(Date.now());
  /** This is the note and the text that were gone through, and they may be changed. */
  const untouched = (was: string) => selRef.current.kind === "note" && selRef.current.id === noteId && draftRef.current === was && ws === workspace.current && ws === mini.context?.workspace &&
    !readOnlyRef.current && !composing() && !conflictRef.current && !deletingRef.current;
  const put = async (words: string) => { draftRef.current = words; onInput(words); return flush(); };
  const keepRun = (at: number, into?: Into) => change((k) => { const { now, ...rest } = withRun(k, runOf(list, k.now ?? going, at)); return { ...rest, ...(into === "own" || into === "under" ? { into } : {}) }; });

  const write = async (into: Into, fix: boolean): Promise<string | null> => {
    const at = Date.now(), before = draftRef.current;
    const here = () => ws === workspace.current && ws === mini.context?.workspace;
    if (!here()) return "The workspace changed, so nothing was written.";
    try {
      if (into === "own") {
        // View only: the result goes among this person's own notes, on this device.
        const from = readOnlyRef.current ? api : store.current, title = resultTitle(list.title, at, (notes ?? []).map((n) => n.title || titleOf(n.text)));
        const after = resultNote(before, list, going, title, { fix, link: !readOnlyRef.current });
        const { id, note } = await from.create(after, false, ws);
        if (!here()) return null;
        if (from === store.current) upsert(note);
        setDone({ into, note: { id, title }, noteId, ws, now: going, at, after, from });
      } else {
        // What is stored may be newer than what is on screen: it is not written over.
        const stored = store.current === api ? await api.get(noteId, ws) : room?.get(noteId)?.value;
        if (!untouched(before) || !stored || stored.text !== before) return "This note changed just now, so nothing was written. Look it over and press again.";
        const after = into === "tick" ? tickDone(before, going) : resultUnder(before, going, at, fix);
        if (!await put(after)) return "The note could not be saved. Your answers are kept here.";
        setDone({ into, noteId, ws, now: going, at, before, after, from: store.current });
      }
      keepRun(at, into);
      announce(into === "tick" ? "The steps are ticked." : "The result is written. The list is ready for next time.");
      return null;
    } catch (e) { return `Nothing was written. ${explain(e)}`; }
  };
  const undo = async (): Promise<string | null> => {
    const d = done;
    if (!d) return null;
    if (d.ws !== workspace.current || d.ws !== mini.context?.workspace) return "The workspace changed, so nothing was changed.";
    try {
      if (d.note) {
        const { id } = d.note, now = d.from === api ? await api.get(id, ws).catch(() => null) : room?.get(id)?.value ?? null;
        if (now && now.text !== d.after) return "The result was changed since, so it stays.";
        if (now) await d.from.remove(id, ws);
      } else if (!d.before || !untouched(d.after)) return "The note changed since, so it was left as it is.";
      else if (!await put(d.before)) return "The note could not be saved.";
    } catch (e) { return explain(e); }
    change((k) => ({ ...k, now: d.now, runs: k.runs.filter((r) => r.at !== d.at) }));
    setDone(null);
    announce("Undone. Your answers are here again.");
    return null;
  };
  const finish = () => {
    keepRun(Date.now());
    announce("Finished. The list is ready for next time.");
    leave();
  };
  return {
    shown, way,
    page: PageNow && kept ? (
      <PageNow key={noteId} list={list} kept={kept} change={change} failed={failed} compact={compact} announce={announce} leave={leave} links={links}
        result={{ into: kept.into ?? "own", canChange: !readOnly, readers: readOnly ? null : readers, onWrite: write, onFinish: finish, written: done,
          onSteps: () => change((k) => { const { over: _over, ...now } = k.now ?? going; return { ...k, now: { ...now, seen: Date.now() } }; }),
          onOpen: () => { const id = done?.note?.id; if (id) void openAnywhere(id); }, onUndo: undo, onClose: () => leave() }} />
    ) : WAITING,
  };
}

const WAITING = <section class="editor go" aria-label="Checklist" aria-busy="true" />;
