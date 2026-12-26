// "Start a session about this…" in a note's More menu, and the same for picked notes: what they hold as cards for a live
// session in Creative (docs/design/cross-app-flow.md). Creative asks which cards and which session before it adds anything.
// A note gives its open to-dos, else its list, else its headings, else its paragraphs; picked notes give a title each.
import { useEffect, useState } from "preact/hooks";
import { mini, sendToSession, sessionCardsHere, SESSION_CARDS_LIMITS, type SessionCardsSend } from "@mini/sdk";
import { extractActionItemLines, isPictureLine, plainLine, scanLines, TASK_LINE, titleOf, withoutPictures, type NoteView } from "./core";
import { headingsOf } from "./outline/headings";
import { noteName, plainWords } from "./todos/model";

/** The same words, and Creative's own icon, in every app that sends to a session. */
export const SESSION_ONE_LABEL = "Start a session about this…";
export const SESSION_MANY_LABEL = "Talk about these in a session";
export const SESSION_ICON = "users";

/** Whether Creative is here and on. Asked once there is a note to send, for each workspace, and again when the apps change. */
export function useCreativeHere(want: boolean, workspace: string | undefined): boolean {
  const [here, setHere] = useState<string | undefined | null>(null);
  useEffect(() => {
    if (!want) return;
    let live = true;
    const ask = () => void Promise.resolve().then(() => sessionCardsHere(mini)).then((a) => a === "on", () => false).then((yes) => { if (live) setHere(yes ? workspace : null); });
    ask();
    const off = mini.on("apps.changed", ask);
    return () => { live = false; off(); };
  }, [want, workspace]);
  return want && here !== null && here === workspace;
}

const LIST_ITEM = /^\s*(?:>\s*)*(?:[-*+]|\d{1,9}[.)])\s+\S/;
const HEADING = /^\s{0,3}#{1,6}\s/;

/** Runs of lines that are neither a heading, a list, code nor a picture alone, each as one plain text. */
function paragraphsOf(text: string): string[] {
  const out: string[] = [];
  let run: string[] = [];
  const end = () => { const words = run.join(" ").trim(); if (words) out.push(words); run = []; };
  for (const { text: line, code } of scanLines(text)) {
    if (code || !line.trim() || HEADING.test(line) || LIST_ITEM.test(line) || isPictureLine(line)) end();
    else run.push(plainLine(withoutPictures(line)));
  }
  end();
  return out;
}

/** What a note says that is worth a card each, in the order written. The title is what they are from, so it is not one of them. */
export function pointsOf(text: string): string[] {
  const todos = extractActionItemLines(text).map((t) => plainWords(withoutPictures(t.text) || t.text));
  if (todos.length) return todos;
  const lines = scanLines(text).filter((l) => !l.code).map((l) => l.text), title = plainLine(titleOf(text));
  const items = lines.filter((l) => LIST_ITEM.test(l) && !TASK_LINE.test(l)).map((l) => plainLine(withoutPictures(l)).replace(/^\d{1,9}[.)] /, "")).filter(Boolean);
  if (items.length) return items;
  const [first, ...more] = headingsOf(text).map((h) => h.title), headings = first === title ? more : [first, ...more].flatMap((h) => h ?? []);
  if (headings.length) return headings;
  const said = paragraphsOf(text), rest = said[0] === title && said.length > 1 ? said.slice(1) : said;
  return rest.length ? rest : text.trim() ? [title] : [];
}

type Named = Pick<NoteView, "id" | "text">;
/** One note as Creative takes it: its points, each with the note as where it came from. */
export function aboutNote(note: Named): SessionCardsSend {
  const title = noteName(note.text);
  return { from: "notes", title, cards: pointsOf(note.text).map((text) => ({ text, from: { kind: "note", id: note.id, title } })), back: { view: "main", params: { noteId: note.id } } };
}
/** Several notes as Creative takes them: a card for each, its title. */
export function aboutNotes(notes: readonly Named[]): SessionCardsSend {
  const cards = notes.map((note) => { const title = noteName(note.text); return { text: title, from: { kind: "note" as const, id: note.id, title } }; });
  const more = cards.length - 1;
  return { from: "notes", title: `${cards[0]?.text ?? "Notes"}${more > 0 ? ` and ${more} more ${more === 1 ? "note" : "notes"}` : ""}`, cards };
}

/** Opens Creative with these. Says when some stayed behind, or why it did not open. */
export async function startSession(send: SessionCardsSend): Promise<void> {
  const most = SESSION_CARDS_LIMITS.cards, sent = await sendToSession(mini, send);
  if (!sent.ok) mini.ui.toastError(sent.message);
  else if (send.cards.length > most) void mini.ui.toast(`The first ${most} of ${send.cards.length} went to Creative.`);
}
