// Under an answer about sources gathered in a note or on a board (core/askSet.ts): one press puts it back where they came from.
// Into the note it goes as text with a line for each source, where the person was writing, and Notes offers Undo; onto the board it
// goes the way "Put on a board" sends any answer. The side panel, which shows no sources otherwise, shows this answer's here.
import { Button } from "@mini/kit";
import { boardPutId, parseSource, type SourceRef } from "@mini/sdk";
import { runMayShare, runWasPrivate } from "../core/run-card";
import { keptSources } from "../core/sources";
import type { Run, Source } from "../core/types";
import { Sources } from "./AnswerSources";
import { answerBoard, sendAnswerToBoard } from "./boardFromAnswer";
import { toastError } from "./common";
import type { Controller } from "./controller";
import { replyText } from "./copy";
import { NOTES_APP } from "./notesFromChat";

/** The view that opens the note with the answer for it, once a press (apps/notes/src/askset/answer.ts reads it). The shell stamps `kinFrom` with this app. */
export function putInNoteView(note: string, chat: string, text: string, sources: readonly Source[], now: { id?: string; at?: number } = {}) {
  const from = sources.map((s) => s.ref ?? parseSource({ kind: "page", url: s.url, title: s.title })).filter((r): r is SourceRef => !!r);
  return { app: NOTES_APP, view: "main", slot: "pane", params: { noteId: note, answer: { v: 1, id: now.id ?? boardPutId(), at: now.at ?? Date.now(), text, sources: from }, kinFrom: chat } } as const;
}

export function PutBack({ c, run, showSources }: { c: Controller; run: Run; showSources?: boolean }) {
  const chat = c.state?.conv, to = run.askedIn;
  if (!to) return null;
  const reply = run.status === "done" ? replyText(run).trim() : "", mine = chat?.id === run.conversationId ? chat : undefined;
  const may = !!reply && !!mine && runMayShare(run), kept = keptSources(run, runWasPrivate);
  const put = () => {
    if (!mine) return;
    if (to.app === "canvas") {
      const board = answerBoard(mine, reply, kept, 1);
      if (board) void sendAnswerToBoard(c, board);
      return;
    }
    if (!to.id) return;
    try { c.mini.ui.openView(putInNoteView(to.id, mine.id, reply, kept) as never); } catch { toastError(c, "Notes could not be opened from here."); }
  };
  const board = to.app === "canvas", offered = may && (board || !!to.id);
  return <>
    {showSources && run.status !== "running" && <Sources sources={run.sources} steps={run.steps} c={c} />}
    {offered && (
      <div class="ag-next">
        <Button size="sm" icon={board ? "lay1" : "note"} title={board ? "Puts this answer on your board as notes, with its sources" : `Adds this answer to ${to.title ? `“${to.title}”` : "your note"}, with its sources`} onClick={put}>{board ? "Put on the board" : "Put in the note"}</Button>
      </div>
    )}
  </>;
}
