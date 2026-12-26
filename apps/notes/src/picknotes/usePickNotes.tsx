// Pick several notes (Labs, `labsPickNotes`): App hands this what the list shows and the guards it already keeps; it answers with
// what the rows, the keyboard and the foot of the list need. With the switch off nothing is listened for and nothing is drawn.
import type { ComponentChildren, ComponentType, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Dispatch, StateUpdater } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Icon } from "@mini/kit";
import { api, explain } from "../api";
import { CHANGED_SINCE, LISTED, type NoteView } from "../core";
import { useLabSwitch } from "../labSwitch";
import { saveTextFile } from "../noteFiles";
import { placesKey, spotKey } from "../place";
import { aboutNote, aboutNotes, startSession, useCreativeHere } from "../sessionAbout";
import type { Announce, NotesRefs, Sel } from "../ui/types";
import { noteFiles, zipName } from "./files";
import { countNotes, leftWords, resultWords, runJoin, runPins, runTags, runTrash, type Item, type JobKind, type JobResult, type JobSteps, type JobWatch } from "./job";
import { joinNotes } from "./join";
import type { JoinChoice } from "./JoinSheet";
import { JobLine, JobProgress, PickBar } from "./PickFoot";
import { TagPicker } from "./TagPicker";
import { changesTags, type TagChange } from "./tags";
import { useJob } from "./useJob";
import { useRecipeThese } from "../runs/recipeThis";
import { usePicks } from "./usePicks";
import "./pick.css";

export const PICK_KEY = "labsPickNotes";
/** The most a search answers (App asks for the best 100). */
const FOUND = 100;

export interface PickHost {
  /** The rows as the list draws them, top to bottom, or null while they are being read. */
  rows: readonly NoteView[] | null;
  /** Trash or another app's things are in the list's place: nothing there is picked. */
  blocked: boolean;
  /** What makes this another list: the search and the filters. */
  view: string;
  query: string;
  /** A kept list (lists/) looks through more than the listed notes: how many of the newest, or null when it is every one. */
  through?: number | null | undefined;
  sel: Sel;
  tags: readonly { tag: string }[];
  /** The notes are the person's own on this device. In a shared space they can only be saved as files. */
  own: boolean;
  /** The rows are every note there is, not only the listed ones (the cards, once they have read the older ones). */
  whole?: boolean;
  compact: boolean;
  composing: () => boolean;
  flush: () => Promise<boolean>;
  /** Save and close the open note; false when it stays open. */
  back: () => Promise<boolean>;
  openNote: (id: string, byId?: boolean) => Promise<boolean>;
  setNotes: Dispatch<StateUpdater<NoteView[] | null>>;
  order: (list: NoteView[]) => NoteView[];
  setDraft: (text: string) => void;
  load: () => Promise<void>;
  loadTrash: () => Promise<void>;
  announce: Announce;
  /** A pin is a place: keeps where the person is in the open note. */
  keepSpot: (id: string) => Promise<unknown>;
  /** A note went to Trash, for what followed it elsewhere. */
  trashed: (id: string) => void;
}

export interface Picking {
  /** On the region that scrolls the rows: presses and keys that pick are taken here, every other one goes on to the row. */
  listen: Pick<JSX.HTMLAttributes<HTMLDivElement>, "onClickCapture" | "onMouseDownCapture" | "onKeyDownCapture" | "onKeyUpCapture"> & { "data-picking"?: string };
  has: (id: string) => boolean;
  box: (note: NoteView) => ComponentChildren;
  /** Everything from `from` (or where the last range started) to `id`: the cards' own Shift with an arrow key. */
  range: (id: string, from: string) => void;
}

export interface PickNotes {
  /** For the rows; absent while nothing can be picked. */
  list: Picking | undefined;
  /** Under the list; `summary` is what stands there while nothing is picked. */
  foot: (summary: ComponentChildren) => ComponentChildren;
  layers: ComponentChildren;
}

const ROW = "button.item[data-row]:not([data-exit])";
const rowId = (el: Element | null | undefined) => (el as HTMLElement | null | undefined)?.dataset.row;

export function usePickNotes(refs: NotesRefs, host: PickHost): PickNotes {
  const { selRef, draftRef, taRef, workspace, store, pending, saving, listVersion, notesRef } = refs;
  const on = useLabSwitch(PICK_KEY);
  const active = on && !host.blocked;
  const ws = workspace.current;
  const scope = JSON.stringify([ws, host.own, host.blocked, host.view]);
  const picks = usePicks(active, scope, host.rows);
  const [tagging, setTagging] = useState<{ x: number; y: number; from: HTMLElement }>();
  const [joining, setJoining] = useState(false);
  const [JoinSheet, setJoinSheet] = useState<ComponentType<{ notes: readonly NoteView[]; all: readonly NoteView[] | null; onJoin: (choice: JoinChoice) => void; onClose: () => void }>>();
  useEffect(() => { setTagging(undefined); setJoining(false); }, [scope, on]);
  const foot = useRef<HTMLDivElement>(null);
  const focusRow = () => setTimeout(() => foot.current?.closest(".list")?.querySelector<HTMLElement>('button.item[tabindex="0"]')?.focus(), 0);

  /** What the running job did, shown at its end all at once: rows do not hop about while it runs. */
  const changed = useRef({ saved: new Map<string, NoteView>(), gone: new Set<string>() });
  const holds = () => {
    const from = workspace.current, account = mini.context?.account;
    return () => from === workspace.current && from === mini.context?.workspace && account === mini.context?.account && store.current === api;
  };
  const isOpen = (id: string) => selRef.current.kind === "note" && selRef.current.id === id;
  const keep = (note: NoteView) => { changed.current.gone.delete(note.id); changed.current.saved.set(note.id, note); return note; };
  /** The open note's words, changed under the person: what is shown follows, and the caret stays where it was. */
  const show = (text: string) => {
    const box = taRef.current, at = box && document.activeElement === box ? [box.selectionStart, box.selectionEnd] as const : null;
    draftRef.current = text;
    host.setDraft(text);
    if (box && at) setTimeout(() => box.setSelectionRange(Math.min(at[0], text.length), Math.min(at[1], text.length)), 0);
  };
  const steps: JobSteps = {
    read: async (id) => {
      // Words still on their way from the open note are saved before the note is read.
      if (isOpen(id) && (pending.current !== null || saving.current) && !await host.flush()) throw new Error("It is open, and its latest words could not be saved first.");
      return api.get(id, ws);
    },
    write: async (id, text, updatedAt, before) => {
      if (isOpen(id) && (pending.current !== null || saving.current || draftRef.current !== before)) throw new Error(CHANGED_SINCE);
      const saved = await api.update(id, { text }, ws, updatedAt);
      if (saved?.id !== id || saved.text !== text) throw new Error("Notes could not confirm this change. Open the note to check it.");
      keep(saved);
      if (isOpen(id)) {
        // Typed in while this was being saved: those words win, so it is read again with them.
        if (pending.current !== null || draftRef.current !== before) throw new Error(CHANGED_SINCE);
        show(text);
      }
      return saved;
    },
    pin: async (id, pinned, spots) => {
      let kept: unknown;
      if (!pinned) kept = await Promise.all([mini.kv.get(spotKey(id), ws), mini.kv.get(placesKey(id), ws)]).catch(() => undefined);
      else if (Array.isArray(spots)) { if (spots[0]) await mini.kv.set(spotKey(id), spots[0], ws); if (spots[1]) await mini.kv.set(placesKey(id), spots[1], ws); }
      else if (isOpen(id)) await host.keepSpot(id);
      const saved = await api.update(id, { pinned }, ws);
      if (saved?.id !== id || saved.pinned !== pinned) throw new Error("Notes could not confirm this pin. Open the note to check it.");
      keep(saved);
      return kept;
    },
    trash: async (id, updatedAt) => {
      if (isOpen(id)) throw new Error("It was opened while this ran, so it was left alone.");
      const out = await api.toTrash(id, ws, updatedAt);
      if (out?.deleted !== true || typeof out.trashedAt !== "number") throw new Error("Notes could not confirm the move to Trash. Open Trash to check.");
      changed.current.saved.delete(id); changed.current.gone.add(id);
      host.trashed(id);
      return out.trashedAt;
    },
    restore: async (id, trashedAt) => {
      const note = await api.fromTrash(id, ws, trashedAt);
      if (note?.id !== id) throw new Error("Notes could not confirm this was put back. Open Trash to check.");
      keep(note);
    },
    create: async (text) => keep((await api.create(text, false, ws)).note),
  };

  const recipe = useRecipeThese(picks.picked, (n) => n.title, !host.own);
  const job = useJob({
    workspace: ws, holds, steps, shows: () => active,
    finished: (result) => {
      const { saved, gone } = changed.current;
      changed.current = { saved: new Map(), gone: new Set() };
      listVersion.current++;
      host.setNotes((cur) => {
        const newer = new Map((cur ?? []).filter((note) => note.updatedAt > (saved.get(note.id)?.updatedAt ?? Number.POSITIVE_INFINITY)).map((note) => [note.id, note]));
        return host.order([...(cur ?? []).filter((note) => !gone.has(note.id) && !saved.has(note.id)), ...[...saved.values()].map((note) => newer.get(note.id) ?? note)]);
      });
      void host.load();
      if (result.kind === "trash" || result.kind === "join") void host.loadTrash();
    },
  });

  const refuse = (words: string) => { host.announce(words); mini.ui.toastError(words); return false; };
  /** Before a job: the open note's words are saved, and it is closed first when its note is about to leave the list. */
  const settle = async (closing: (id: string) => boolean): Promise<boolean> => {
    if (host.composing()) return refuse("Finish typing in the open note first.");
    // A job that ended in another workspace never showed what it did: none of its notes belong in this list.
    changed.current = { saved: new Map(), gone: new Set() };
    const s = selRef.current;
    if (await (s.kind === "note" && closing(s.id) ? host.back() : host.flush())) return true;
    return refuse("The open note could not be saved, so nothing was changed. Look at that note first.");
  };
  /** Start a job over `notes`. The note that was open is read again once its last words are saved. */
  const start = async (kind: JobKind, notes: readonly NoteView[], closing: boolean, total: number, work: (items: Item[], steps: JobSteps, watch: JobWatch) => Promise<JobResult>) => {
    if (!notes.length) return;
    let items: Item[] = notes.map(({ id, title, text, updatedAt }) => ({ id, title, text, updatedAt }));
    const ids = new Set(notes.map((note) => note.id)), open = selRef.current.kind === "note" ? selRef.current.id : "";
    const dirty = ids.has(open) && (pending.current !== null || saving.current);
    return job.run(kind, total, false, async () => {
      if (!await settle((id) => closing && ids.has(id))) return false;
      if (dirty) try {
        const now = await api.get(open, ws);
        items = items.map((item) => (item.id === open ? { ...item, title: now.title, text: now.text, updatedAt: now.updatedAt } : item));
      } catch (e) { return refuse(explain(e)); }
      setTagging(undefined); setJoining(false);
      if (kind !== "join") picks.clear();
      return true;
    }, (run, watch) => work(items, run, watch));
  };

  const pinned = picks.picked.length > 0 && picks.picked.every((note) => note.pinned);
  const pin = () => { const some = picks.picked.filter((note) => note.pinned === pinned); void start(pinned ? "unpin" : "pin", some, false, some.length, (items, run, watch) => runPins(items, !pinned, run, watch)); };
  const trash = () => void start("trash", picks.picked, true, picks.picked.length, runTrash);
  const tag = (change: TagChange) => { const some = picks.picked.filter((note) => changesTags(note.text, change)); void start("tag", some, false, some.length, (items, run, watch) => runTags(items, change, run, watch)); };
  const join = async ({ notes, title, tidy }: JoinChoice) => {
    const out = await start("join", notes, tidy, notes.length * (tidy ? 2 : 1), (items, run, watch) => runJoin(items, (texts) => ({ title, text: joinNotes(texts.map((text) => ({ text })), title) }), tidy, run, watch));
    if (!out?.made) return;
    picks.clear();
    // In a narrow pane the note would cover the line with Undo; there it is opened from that line.
    if (!host.compact && holds()()) void host.openNote(out.made.id, true);
  };
  const undo = async () => {
    const last = job.ended;
    if (!last || last.undo) return;
    const leaving = new Set(last.done.filter((d) => d.did === "made").map((d) => d.id));
    await job.undo(async () => { const ok = await settle((id) => leaving.has(id)); if (ok) picks.clear(); return ok; });
    focusRow();
  };
  const save = async () => {
    if (!await host.flush()) { refuse("The open note could not be saved first, so no file was made."); return; }
    const s = selRef.current;
    const files = noteFiles(picks.picked.map((note) => (s.kind === "note" && s.id === note.id ? { ...note, text: draftRef.current } : note)));
    const [one] = files;
    if (!one) return;
    const failed = "Notes could not save a file here.";
    if (files.length === 1) { if (saveTextFile(one)) mini.ui.toast(`Saving as ${one.fileName}`); else mini.ui.toastError(failed); return; }
    try {
      const { zip } = await import("@mini/deck/zip");
      const url = URL.createObjectURL(new Blob([zip(files.map((file) => [file.fileName, file.text] as const))], { type: "application/zip" })), a = document.createElement("a");
      a.href = url; a.download = zipName(new Date()); a.rel = "noopener"; a.style.display = "none";
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      mini.ui.toast(`Saving ${countNotes(files.length)} as ${a.download}`);
    } catch { mini.ui.toastError(failed); }
  };
  const openJoin = () => {
    setJoining(true);
    if (!JoinSheet) import("./JoinSheet").then((m) => setJoinSheet(() => m.default), () => { setJoining(false); refuse("Notes could not open this. Try again."); });
  };
  const all = () => {
    const n = host.rows?.length ?? 0, newest = host.through === undefined ? (!host.whole && (notesRef.current?.length ?? 0) >= LISTED ? LISTED : null) : host.through;
    picks.all(host.query.trim() ? (n >= FOUND ? `The best ${FOUND} matches are listed. There may be more.` : "") : host.own && newest ? `Notes lists the newest ${newest}. Search to reach older ones.` : "");
  };
  const clear = () => { picks.clear(); focusRow(); };

  const any = picks.picked.length > 0, openId = host.sel.kind === "note" ? host.sel.id : null;
  const listen: Picking["listen"] = {
    "data-picking": any ? "" : undefined,
    onMouseDownCapture(e) {
      // The keyboard stays with the rows, and a range picks notes, not the words between them.
      if (e.target instanceof Element && (e.target.closest("[data-pick-box]") || (e.shiftKey && e.target.closest(ROW)))) e.preventDefault();
    },
    onClickCapture(e) {
      if (!(e.target instanceof Element)) return;
      const box = e.target.closest<HTMLElement>("[data-pick-box]"), row = box ? box.parentElement?.querySelector<HTMLElement>(ROW) : e.target.closest<HTMLElement>(ROW), id = rowId(row);
      if (!row || !id) return;
      if (!box && !e.shiftKey && !e.metaKey && !e.ctrlKey) { picks.startAt(id); return; }
      e.preventDefault(); e.stopPropagation();
      if (e.shiftKey) picks.range(id, openId); else picks.toggle(id);
      row.focus({ preventScroll: true });
    },
    onKeyDownCapture(e) {
      const row = e.target instanceof Element ? e.target.closest<HTMLElement>(ROW) : null, id = rowId(row);
      if (!row || !id || e.isComposing || e.altKey) return;
      const mine = () => { e.preventDefault(); e.stopPropagation(); };
      if (e.metaKey || e.ctrlKey) { if (!e.shiftKey && e.key.toLowerCase() === "a") { mine(); all(); } return; }
      if (e.key === " ") { mine(); if (!e.repeat) { if (e.shiftKey) picks.range(id, id); else picks.toggle(id); } return; }
      if (e.key === "Escape" && any) { mine(); picks.clear(); return; }
      // Cards stand in rows and columns, and not all of them are drawn: they know the way themselves.
      if (row.closest("[data-card]")) return;
      if (!e.shiftKey || !["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
      mine();
      const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(ROW)], at = rows.indexOf(row);
      const next = rows[e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : at + (e.key === "ArrowDown" ? 1 : -1)], to = rowId(next);
      if (next && to) { picks.range(to, id); next.focus(); }
    },
    // Some engines press a button when Space comes up, whatever became of it going down.
    onKeyUpCapture(e) { if (e.key === " " && e.target instanceof Element && e.target.closest(ROW)) e.preventDefault(); },
  };

  const { running } = job;
  const canSession = useCreativeHere(any && host.own, ws);
  const session = () => {
    const s = host.sel, notes = picks.picked.map((note) => (s.kind === "note" && s.id === note.id ? { id: note.id, text: draftRef.current } : note)), [one] = notes;
    if (one) void startSession(notes.length === 1 ? aboutNote(one) : aboutNotes(notes));
  };
  const result = active ? job.ended : undefined, made = result && !result.undo ? result.made : undefined;
  return {
    list: active ? { listen, has: picks.has, range: picks.range, box: (note) => <PickBox id={note.id} title={note.title} picked={picks.has(note.id)} /> } : undefined,
    foot: (summary) => {
      if (!active && !running) return summary;
      // Said once per change: how many are picked, and how a job ended. Its steps are the progress bar's to say.
      const said = running ? "" : any ? `${countNotes(picks.picked.length)} picked. ${picks.note}` : result ? resultWords(result) + (result.left.length ? ` ${leftWords(result)}.` : "") : "";
      return <div ref={foot} class="pick-foot">
        <span class="sr-only" role="status">{said}</span>
        {result && !running && <JobLine job={result} busy={!!running} onUndo={() => void undo()} onDismiss={() => { job.dismiss(); focusRow(); }}
          onOpen={made && openId !== made.id ? () => void host.openNote(made.id, true) : undefined} />}
        {running ? <JobProgress job={running} onStop={job.stop} />
          : any ? <PickBar count={picks.picked.length} note={picks.note} busy={!!running} pinned={pinned} shared={!host.own} onPin={pin} onTrash={trash} onSave={() => void save()} onAll={all} onClear={clear} onSession={canSession ? session : undefined}
            onTag={(from) => { const at = from.getBoundingClientRect(); setTagging({ x: at.left, y: at.top - 4, from }); }} onJoin={openJoin}
            // The open note's last words are saved before a recipe reads it.
            recipe={recipe && { label: recipe.label, run: () => void host.flush().then((ok) => { if (ok) recipe.run(); else refuse("The open note could not be saved first, so nothing was sent."); }) }} />
          : summary}
      </div>;
    },
    layers: <>
      {tagging && any && <TagPicker at={tagging} texts={picks.picked.map((note) => note.text)} tags={host.tags} onChange={tag}
        onClose={() => { tagging.from.focus({ preventScroll: true }); setTagging(undefined); }} />}
      {joining && any && JoinSheet && <JoinSheet notes={picks.picked} all={notesRef.current} onJoin={(choice) => void join(choice)} onClose={() => setJoining(false)} />}
    </>,
  };
}

/** The box of a row, beside the row and not in it, so each is a control of its own. The keyboard picks with Space on the row. */
function PickBox({ id, title, picked }: { id: string; title: string; picked: boolean }) {
  // biome-ignore lint/a11y/useSemanticElements: its press is taken by the list (Shift makes a range), which a native input would tick on its own
  return <button type="button" role="checkbox" class="pick-box" data-pick-box={id} aria-checked={picked} aria-label={`Pick “${title}”`} tabIndex={-1}><i class="pick-tick" aria-hidden="true" data-on={picked ? "" : undefined}>{picked && <Icon name="check" size={11} />}</i></button>;
}

