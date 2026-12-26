// What changed since you last read a shared note: which notes in the list a teammate changed since this person had them open,
// and, as one of those is opened, who changed it and what the text said before. A note counts as read while its shared text is
// on screen. A personal workspace and a personal copy have no teammates in them, so nothing is kept or shown there.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { frameHidden, onFrameHidden } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { NotesRoom } from "../collab";
import type { Announce } from "../ui/types";
import { createReadMarks, type ReadMarks } from "./marks";
import { changedSince, sinceSentence, wroteBy } from "./model";

/** What is said over an open note. `before` is missing when its earlier text is no longer kept. */
export interface SinceLine { id: string; words: string; at: number; before?: string }

const NONE: ReadonlySet<string> = new Set();

export function useSinceRead({ room, entries, peers, status, selId, draft, onScreen, told, announce }: {
  /** The team's room; null anywhere else. */
  room: NotesRoom | null;
  /** The room's entries, people and connection as last drawn: a new one is a reason to look again. */
  entries: unknown; peers: readonly { id: string; name: string }[]; status: string;
  selId: string | null; draft: string;
  /** The open note's text is what the pane shows, not another page over it. */
  onScreen: boolean;
  /** A viewer is already offered "View changes since opening" for what came in while they had the note open. */
  told: boolean;
  announce: Announce;
}) {
  const [marks, setMarks] = useState<ReadMarks | null>(null);
  const [line, setLine] = useState<SinceLine | null>(null);
  const [hidden, setHidden] = useState(() => frameHidden());
  const visit = useRef({ looked: false, typed: false });
  const self = room?.scope.self?.id, scopeKey = room?.scope.key;

  // Nothing is shown, or written over, until what this device remembers has been read.
  useEffect(() => {
    if (!room || !self || !scopeKey) return;
    const kept = createReadMarks({ kv: mini.kv, scopeKey, self, workspace: mini.context?.workspace });
    let here = true;
    kept.load().then(() => { if (here) setMarks(kept); }, () => { /* unread storage: Notes works as it did, without the marks */ });
    const write = () => { void kept.flush().catch(() => {}); };
    const offs = [
      room.subscribe("change", (e) => { if (e.by?.name) kept.called(e.by.id, e.by.name); }),
      onFrameHidden((now) => {
        if (now) { visit.current = { looked: false, typed: false }; write(); }
        else void kept.load().catch(() => {});
        setHidden(now);
      }),
    ];
    window.addEventListener("pagehide", write);
    return () => { here = false; for (const off of offs) off(); window.removeEventListener("pagehide", write); write(); setMarks(null); };
  }, [room, self, scopeKey]);

  useEffect(() => { for (const p of peers) marks?.called(p.id, p.name); }, [marks, peers]);

  // My own edit from another device was read as it was written; a deleted note, or a space I may no longer read, leaves no text here.
  useEffect(() => {
    if (!marks || !room || (room.status !== "live" && room.status !== "access-removed")) return;
    for (const id of marks.ids()) {
      const row = room.get(id), mark = marks.get(id);
      if (!row) marks.forget(id);
      else if (mark && !row.pending && row.by === self && row.seq > mark.seq) marks.read(id, row);
    }
  }, [marks, entries, status]);

  useLayoutEffect(() => {
    visit.current = { looked: false, typed: false };
    setLine(null);
  }, [selId, room]);

  // The shared text is on screen: say once what changed before now, then remember it as read.
  const row = marks && selId ? room?.get(selId) : undefined;
  const reading = !!row && !row.pending && onScreen && !hidden && row.value.text === draft;
  useLayoutEffect(() => {
    if (!marks || !selId || !row || !reading) return;
    const first = !visit.current.looked;
    visit.current.looked = true;
    const mark = marks.get(selId);
    if (first && !visit.current.typed && !told && changedSince(mark, row, self)) {
      const words = sinceSentence(marks.name(wroteBy(row)));
      setLine({ id: selId, words, at: row.value.updatedAt, ...(mark?.text !== undefined ? { before: mark.text } : {}) });
      announce(`${words}.`);
    }
    marks.read(selId, row, first);
  }, [marks, selId, row?.seq, reading]);

  /** The person started to write: the note is as it always is, and stays so until it is opened again. */
  const typed = useCallback(() => { visit.current.typed = true; setLine(null); }, []);
  const close = useCallback(() => setLine(null), []);

  /** The notes with the mark in the list: read here once, and changed by a teammate since. Never the one that is open. */
  const changed = useMemo(() => {
    if (!marks || !room) return NONE;
    const ids = marks.ids().filter((id) => id !== selId && changedSince(marks.get(id), room.get(id), self));
    return ids.length ? new Set(ids) : NONE;
  }, [marks, room, entries, selId, hidden]);

  return { changed, line: line && line.id === selId ? line : null, typed, close };
}
