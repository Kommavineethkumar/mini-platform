// "Part of a note, shown in another" (labs, setting `labsLiveParts`): what the cards in Preview draw from and can do, and the note
// with its parts written out for the ways it leaves Notes. Off, nothing is read and a line `![[…]]` reads as it always did.
import { useCallback, useMemo, useRef, useState } from "preact/hooks";
import { api } from "../api";
import type { NotesRoom } from "../collab";
import { useWriter } from "../connections/write";
import { targetOf } from "../connections/peek";
import { LISTED, TASK_LINE, plainLine, type NoteView } from "../core";
import { useLabSwitch } from "../labSwitch";
import { lineStart, showSpot } from "../placeView";
import { setTodo } from "../todos/model";
import type { Announce, NotesRefs, Ref, Sel } from "../ui/types";
import type { PartActs } from "./LivePart";
import { hasEmbeds, putHere, putOther, takeAway, writeOut, type Written } from "./model";

export const LIVE_PARTS_LAB = "labsLiveParts";

export interface LivePartsUse {
  notes: readonly NoteView[] | null;
  acts: PartActs;
  /** `text` with the words of its parts in place of their lines, and the titles of the notes they are from. */
  written: (text: string) => Written;
}

/** Open a note, at one of its lines when that is said. */
export async function openAtLine({ selRef, draftRef, taRef, previewRef }: NotesRefs, open: (id: string) => Promise<boolean>, note: NoteView, line?: number): Promise<void> {
  if ((selRef.current.kind !== "note" || selRef.current.id !== note.id) && !await open(note.id)) return;
  if (line === undefined) return;
  setTimeout(() => {
    const s = selRef.current, text = draftRef.current;
    if (s.kind !== "note" || s.id !== note.id || text.split("\n")[line] !== note.text.split("\n")[line]) return;
    const at = lineStart(text, line);
    showSpot(text, at, at, taRef.current, previewRef.current);
  }, 0);
}

export function useLiveParts(refs: NotesRefs, { sel, draft, notes, readOnly, fixed, roomRef, composing, upsert, onInput, flush, leaveNote, dropped, openLinked, make, change, announce, fail }: {
  sel: Sel; draft: string; notes: readonly NoteView[] | null; readOnly: boolean;
  /** The open note cannot be changed now. */
  fixed: boolean;
  roomRef: Ref<NotesRoom | null>; composing: () => boolean;
  upsert: (n: NoteView, keepNewer?: boolean) => void; onInput: (text: string) => void; flush: () => Promise<boolean>;
  leaveNote: () => Promise<boolean>; dropped: (id: string) => void;
  openLinked: (id: string) => Promise<boolean>; make: (title: string) => void;
  /** Change the open note in one step that the toast's Undo takes back. */
  change: (id: string, before: string, after: string, said: string) => boolean;
  announce: Announce; fail: (words: string) => void;
}): LivePartsUse | undefined {
  const on = useLabSwitch(LIVE_PARTS_LAB), used = on && draft.includes("![[") && hasEmbeds(draft);
  const { draftRef, workspace, selRef } = refs, room = !!roomRef.current;
  const writer = useWriter(refs, { roomRef, composing, upsert, onInput, flush, leaveNote, dropped });
  // Notes that are older than the listed ones, once a card asked for them. The note that is open is drawn as it is on screen.
  const [older, setOlder] = useState<{ ws: string | undefined; notes: readonly NoteView[] }>({ ws: undefined, notes: [] });
  const openId = sel.kind === "note" ? sel.id : null, own = used && openId ? draft : null;
  const all = useMemo(() => {
    if (!used || !notes) return used ? null : notes;
    const more = older.ws === workspace.current && !room ? older.notes.filter((o) => !notes.some((n) => n.id === o.id)) : [];
    const list = more.length ? [...notes, ...more] : notes;
    return own === null || !list.some((n) => n.id === openId && n.text !== own) ? list : list.map((n) => (n.id === openId ? { ...n, text: own } : n));
  }, [used, notes, older, own, openId, room]);

  const live = useRef({ openLinked, make, change, announce, fail, writer, all }); live.current = { openLinked, make, change, announce, fail, writer, all };
  const far = on && !room && (notes?.length ?? 0) >= LISTED;
  const acts = useMemo((): PartActs => {
    const line = (make: (text: string) => string | null, said: string) => {
      const s = selRef.current, before = draftRef.current, after = make(before);
      if (s.kind !== "note") { if (after !== null) { draftRef.current = after; onInput(after); live.current.announce(said); } return; }
      if (after === null || !live.current.change(s.id, before, after, said)) live.current.fail("The note has changed since, so it was left as it is.");
    };
    return {
      open: (note, at) => void openAtLine(refs, live.current.openLinked, note, at),
      ...(readOnly ? {} : {
        make: (title: string) => live.current.make(title),
        // By the to-do's words and not only its line, so one that moved meanwhile is still the one that is ticked.
        tick: (note: NoteView, n: number, done: boolean) => {
          const raw = note.text.split(/\r?\n/)[n] ?? "", m = raw.match(TASK_LINE);
          if (!m) return;
          const words = plainLine(raw);
          void live.current.writer.change(note.id, note.title, (text) => setTodo(text, { line: n, text: (m[3] ?? "").slice(1).trim() }, done)?.text ?? null).then((r) => {
            if ("why" in r) live.current.fail(r.why);
            else live.current.announce(`${done ? "Ticked" : "Unticked"} ${words ? `“${words.length > 60 ? `${words.slice(0, 59).trimEnd()}…` : words}”` : "a to-do"} in “${note.title}”.`);
          });
        },
      }),
      ...(readOnly || fixed ? {} : {
        line: {
          other: (n: number, raw: string, title: string, heading?: string) => line((t) => putOther(t, n, raw, title, heading), heading ? `Shows “${heading}” now` : `Shows all of “${title}” now`),
          putHere: (n: number, raw: string) => line((t) => putHere(t, n, raw, live.current.all ?? []), "The words are part of this note now"),
          takeAway: (n: number, raw: string) => line((t) => takeAway(t, n, raw), "Not shown here any more"),
        },
      }),
      ...(far ? {
        find: async (link: string) => {
          const ws = workspace.current, part = link.split("#")[0]?.trim();
          const found = [...await api.search(link), ...(part && part !== link ? await api.search(part) : [])], hit = targetOf(found, link)?.note;
          if (hit && ws === workspace.current) setOlder((o) => ({ ws, notes: [...(o.ws === ws ? o.notes.filter((x) => x.id !== hit.id) : []), hit] }));
        },
      } : {}),
    };
  }, [readOnly, fixed, far, openId]);
  const written = useCallback((text: string): Written => writeOut(text, live.current.all ?? [], openId), [openId, all]);
  return useMemo(() => (on ? { notes: all, acts, written } : undefined), [on, all, acts, written]);
}
