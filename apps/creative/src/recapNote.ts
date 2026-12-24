// "Make a note" in the recap: the session as a note to keep. Notes opens its own "Save to Notes" sheet (apps/notes/src/capture)
// with the title and this Markdown in it; the person chooses where it goes and presses Save there, and nothing is saved before.
//
// The note is for reading afterwards, so it is not in the board's order: what the session came to first, then the actions as a
// checklist, then the other lanes. Every card is in it once. Who wrote or voted is never in it (an answer
// under a card says who gave it, and a card's task who has it, as in Copy summary), and while the votes are hidden
// neither are the counts nor an order made from them (the board handed in is veiled already, as Copy summary's is).
import { sourceMarkdown } from "./cardSource";
import { LEAD } from "./handoff";
import { cardLine, heldBy, isLabel, isTask, KIND_LABEL, LABEL_TEXT, LIMITS, mostVotesFirst, NO_ANSWERS, NO_TASKS, oneLine, tallyOf, taskBox, voteCount, type AnswersFor, type Board, type CardView, type Kind, type Lane, type TaskMark, type TasksFor } from "./model";

export const MAKE_A_NOTE = "Make a note";
/** The most text Notes' sheet reads (apps/notes/src/capture/capture.ts MAX_PAGE_TEXT). */
export const NOTE_TEXT_MAX = 100_000;
export const NOTE_CUT = "The rest of the cards are in the session in Creative.";

/** The lane that is a list of actions by itself. */
const ACTIONS_LANE = "actions";
/** Whether a card is an action still to do: any card of a list of actions, and one labelled Action anywhere but in Done. */
export const toDo = (lane: Lane, c: CardView) => isTask(lane, c.card);

/** An action as a checklist row, saying the lane it was written in and its votes: "- [ ] Book the venue (Decided, 2 votes)". */
function actionLine(lane: Lane, c: CardView, mark?: TaskMark): string {
  const own = lane.id === ACTIONS_LANE;
  const label = isLabel(c.card.label) && c.card.label !== "action" ? `${LABEL_TEXT[c.card.label]}: ` : "";
  const about = [own ? "" : lane.title, c.votes > 0 ? voteCount(c.votes) : ""].filter(Boolean).join(", ");
  return `- ${taskBox(mark)}${label}${c.card.text.replace(/\s+/g, " ").trim()}${sourceMarkdown(c.card)}${about ? ` (${about})` : ""}${heldBy(mark)}`;
}

/** The note's text under its title. `more` is what the summary adds after the lanes (reactions, themes); `next`, when the follow-up is. */
export function recapNote(kind: Kind, board: Board, veiled: boolean, day: string, more = "", answers: AnswersFor = NO_ANSWERS, tasks: TasksFor = NO_TASKS, next = ""): string {
  const under = (c: CardView, row: string) => [row, ...answers(c.id).map((a) => `  - ${a}`)];
  const order = LEAD[kind];
  const lanes = [...board.lanes].sort((a, b) => order.indexOf(a.lane.id) - order.indexOf(b.lane.id));
  const actions = lanes.flatMap(({ lane, cards }) => mostVotesFirst(cards).filter((c) => toDo(lane, c)).flatMap((c) => under(c, actionLine(lane, c, tasks(c.id)))));
  const parts = lanes.map(({ lane, cards }) => ({ title: lane.title, lines: mostVotesFirst(cards).filter((c) => !toDo(lane, c)).flatMap((c) => under(c, cardLine(c, false, tasks(c.id)))) }));
  // The lane that says what the session came to, the actions, then the rest.
  parts.splice(1, 0, { title: "Actions", lines: actions });
  const head = [KIND_LABEL[kind], day.trim(), tallyOf(board) || "No cards", veiled ? "Votes hidden" : "", next].filter(Boolean).join(" · ");
  const sections = parts.filter((p) => p.lines.length > 0).map((p) => `## ${p.title}\n\n${p.lines.join("\n")}`);
  return `${[head, ...sections, more.trim()].filter(Boolean).join("\n\n")}\n`;
}

/** What Notes' sheet is opened with. `kinFrom` is the session's row in Mini's sidebar: with it a new note keeps a link back to here. */
export interface ToNotes { capture: { title: string; text: string; textCut?: true; app: "Creative"; prefer: "page" }; kinFrom: string }

export function toNotes(s: { session: string; title: string }, text: string): ToNotes {
  const cut = text.length > NOTE_TEXT_MAX;
  // Cut at the end of a row, and say so in the note itself.
  const start = cut ? text.slice(0, text.lastIndexOf("\n", NOTE_TEXT_MAX - NOTE_CUT.length - 3)).trimEnd() : text;
  return {
    capture: { title: oneLine(s.title, LIMITS.title) || "Untitled session", text: cut ? `${start}\n\n${NOTE_CUT}\n` : text, ...(cut ? { textCut: true as const } : {}), app: "Creative", prefer: "page" },
    kinFrom: s.session,
  };
}
