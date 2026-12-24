// "How your notes connect" (labs): what the card beside a link (LinkPeek.tsx) can do, and its code, which comes once the switch
// is on. Off, nothing listens and nothing is drawn.
import type { ComponentType, ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { LISTED, TASK_LINE, plainLine, type NoteView } from "../core";
import { lineStart, showSpot } from "../placeView";
import { setTodo } from "../todos/model";
import type { NotesRefs } from "../ui/types";
import type { LinkPeekProps } from "./LinkPeek";
import { targetOf } from "./peek";
import type { Writer } from "./write";

/** The note a link means, looked for in the whole library; by the part before a "#" when no note has all of it. */
async function find(link: string): Promise<NoteView | undefined> {
  const whole = targetOf(await api.search(link), link)?.note, part = link.split("#")[0]?.trim();
  return whole ?? (part && part !== link ? targetOf(await api.search(part), link)?.note : undefined);
}

let Peek: ComponentType<LinkPeekProps> | undefined;

export function usePeek({ selRef, draftRef, taRef, previewRef }: NotesRefs, { on, notes, room, readOnly, here, openId, composing, openNote, followLink, writer, say, onUndo }: {
  on: boolean; notes: readonly NoteView[] | null; room: boolean; readOnly: boolean; here: string; openId: string | null;
  composing: () => boolean; openNote: (id: string) => Promise<boolean>;
  /** What pressing a link does (App.tsx). */
  followLink: (title: string) => void;
  writer: Writer; say: (words: string, change?: { id: string; title: string; before: string; after: string }) => void; onUndo: () => void;
}): ComponentChildren {
  const [, drawn] = useState(false);
  useEffect(() => {
    if (!on || Peek) return;
    let live = true;
    import("./LinkPeek").then((m) => { Peek = m.LinkPeek; if (live) drawn(true); }, () => { /* links still open as they always did */ });
    return () => { live = false; };
  }, [on]);
  if (!on || !notes || !Peek) return null;

  const open = async (note: NoteView, line?: number) => {
    if (!await openNote(note.id) || line === undefined) return;
    setTimeout(() => {
      const s = selRef.current, text = draftRef.current;
      if (s.kind !== "note" || s.id !== note.id || text !== note.text) return;
      const at = lineStart(text, line);
      showSpot(text, at, at, taRef.current, previewRef.current);
    }, 0);
  };
  // By the to-do's words and not only its line, so one that moved meanwhile is still the one that is ticked.
  const tick = async (note: NoteView, line: number, done: boolean) => {
    const raw = note.text.split(/\r?\n/)[line] ?? "", m = raw.match(TASK_LINE);
    if (!m) return;
    const words = plainLine(raw), r = await writer.change(note.id, note.title, (text) => setTodo(text, { line, text: (m[3] ?? "").slice(1).trim() }, done)?.text ?? null);
    if ("why" in r) say(r.why);
    else say(`${done ? "Ticked" : "Unticked"} ${words ? `“${words.length > 60 ? `${words.slice(0, 59).trimEnd()}…` : words}”` : "a to-do"} in “${note.title}”.`, { ...r, title: note.title });
  };
  return (
    <Peek notes={notes} here={here} openId={openId} taRef={taRef} composing={composing}
      find={!room && notes.length >= LISTED ? find : undefined}
      onOpen={(note, line) => void open(note, line)} onMake={readOnly ? undefined : followLink} onTick={readOnly ? undefined : (note, line, done) => void tick(note, line, done)} onUndo={onUndo} />
  );
}
