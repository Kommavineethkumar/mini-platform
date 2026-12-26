// The one order a session's result is told in: what was decided or agreed and the actions, the questions still open, then the
// rest. The recap on screen, Copy summary, Save as file, Make a note, Send to… and the wrap-up all read it from here, so a
// person who read one of them knows where to look in the others. Every card is in it once.
//
// "Most votes" comes only where it says something the lanes do not: on a board with more cards than fit in sight, when the
// favourites are in more than one lane (each lane opens with its own). Its cards are told there, with their lane, and not again below.
// The board handed in is veiled already while the votes are hidden, so no count and no order made from them is in here.
import { sourceMarkdown } from "./cardSource";
import type { DetailLines } from "./cardDetailRules";
import { LEAD } from "./handoff";
import { cardLine, cardOrigin, heldBy, isLabel, isTask, KIND_LABEL, LABEL_TEXT, LIMITS, mostVotesFirst, NO_ANSWERS, NO_TASKS, oneLine, RECAP_LANE_CARDS, RECAP_TOP, tallyOf, taskBox, voteCount, type AnswersFor, type Board, type CardView, type Kind, type Lane, type RecapCard, type TaskMark, type TasksFor } from "./model";

export const ACTIONS = "Actions";
export const OPEN_QUESTIONS = "Open questions";
export const MOST_VOTES = "Most votes";
/** The most of a card's words a row of the recap shows; the board has them all. */
const ROW_WORDS = 200;

export interface RecapPart {
  id: string;
  title: string;
  stage: "agreed" | "open" | "rest";
  cards: { lane: Lane; c: CardView }[];
}
/** What is still asked, by card (answers.ts): a question somebody answered is not open. */
export type StillOpen = (card: string) => boolean;
const NONE_OPEN: StillOpen = () => false;
const NO_LINES: DetailLines = () => [];

/** What to tell beside the board itself. */
export interface Says {
  answers?: AnswersFor;
  tasks?: TasksFor;
  /** What a card's notes and checklist say, one line each (cardDetails.ts). */
  details?: DetailLines;
  open?: StillOpen;
  /** Cards something else in the same recap already tells of (action items with their owner), so they are left out here. */
  told?: ReadonlySet<string>;
  /** What the sized cards come to together (sizes.ts), beside the count of cards in the head. */
  sized?: string;
  /** When the follow-up is (plans.ts), said once in the head. */
  next?: string;
  /** Asks to look that are still open (recapLooks.ts), after the open questions. */
  looking?: string | null;
  /** Sections the labs add, as Markdown: with what was agreed, or after the lanes. */
  more?: { agreed?: string; rest?: string };
}

/** The parts with something in them, in order. */
export function recapParts(kind: Kind, board: Board, { open = NONE_OPEN, told }: Pick<Says, "open" | "told"> = {}): RecapPart[] {
  const order = LEAD[kind];
  const lanes = [...board.lanes].sort((a, b) => order.indexOf(a.lane.id) - order.indexOf(b.lane.id));
  const actions: RecapPart["cards"] = [], questions: RecapPart["cards"] = [];
  const own = lanes.map(({ lane, cards }) => ({
    lane,
    cards: mostVotesFirst(cards).filter((c) => {
      if (told?.has(c.id)) return false;
      const other = isTask(lane, c.card) ? actions : open(c.id) ? questions : null;
      other?.push({ lane, c });
      return !other;
    }),
  }));
  const [lead, ...rest] = own;
  const all = rest.flatMap(({ lane, cards }) => cards.map((c) => ({ lane, c })));
  const laneFor = new Map(all.map(({ lane, c }) => [c.id, lane]));
  const top = mostVotesFirst(all.filter((x) => x.c.votes > 0).map((x) => x.c)).slice(0, RECAP_TOP);
  const adds = all.length > RECAP_LANE_CARDS && new Set(top.map((c) => laneFor.get(c.id))).size > 1;
  const picked = new Set(adds ? top.map((c) => c.id) : []);
  const laneOf = (l: { lane: Lane; cards: CardView[] }, stage: RecapPart["stage"]): RecapPart =>
    ({ id: l.lane.id, title: l.lane.title, stage, cards: l.cards.filter((c) => !picked.has(c.id)).map((c) => ({ lane: l.lane, c })) });
  return [
    ...(lead ? [laneOf(lead, "agreed")] : []),
    { id: "actions", title: ACTIONS, stage: "agreed" as const, cards: actions },
    { id: "open", title: OPEN_QUESTIONS, stage: "open" as const, cards: questions },
    ...(adds ? [{ id: "top", title: MOST_VOTES, stage: "rest" as const, cards: top.flatMap((c) => { const lane = laneFor.get(c.id); return lane ? [{ lane, c }] : []; }) }] : []),
    ...rest.map((l) => laneOf(l, "rest")),
  ].filter((p) => p.cards.length > 0);
}

/** The lane to say beside a card: none where the heading over it says it. */
const laneBeside = (part: RecapPart, lane: Lane): string => (part.id === lane.id || (part.id === "open" && lane.id === "question") ? "" : lane.title);
/** The card's label, unless the heading over it says it. */
const labelBeside = (part: RecapPart, c: CardView) => {
  const label = isLabel(c.card.label) ? c.card.label : undefined;
  return (part.id === "actions" && label === "action") || (part.id === "open" && label === "question") ? undefined : label;
};

// ------------------------------------------------------------------ on screen

/** A part's cards as the recap draws them. */
export interface RecapGroup { id: string; title: string; stage: RecapPart["stage"]; cards: RecapCard[] }

export function recapGroups(parts: readonly RecapPart[], answers: AnswersFor = NO_ANSWERS, details: DetailLines = NO_LINES): RecapGroup[] {
  return parts.map((part) => ({
    id: part.id, title: part.title, stage: part.stage,
    cards: part.cards.map(({ lane, c }) => {
      const origin = cardOrigin(c.card), said = answers(c.id), more = details(c.id), label = labelBeside(part, c);
      return {
        id: c.id, text: oneLine(c.card.text, ROW_WORDS), lane: laneBeside(part, lane), votes: c.votes,
        ...(label ? { label } : {}), ...(origin ? { origin } : {}), ...(said.length ? { answers: [...said] } : {}), ...(more.length ? { details: [...more] } : {}),
      };
    }),
  }));
}

// ------------------------------------------------------------------ in words

/** A card out of its own lane, with the lane and its votes after its words: "- [ ] Book the venue (Decided, 2 votes)". */
function placedLine(part: RecapPart, lane: Lane, c: CardView, mark?: TaskMark): string {
  const label = labelBeside(part, c), beside = [laneBeside(part, lane), c.votes > 0 ? voteCount(c.votes) : ""].filter(Boolean).join(", ");
  return `- ${part.id === "actions" || mark ? taskBox(mark) : ""}${label ? `${LABEL_TEXT[label]}: ` : ""}${c.card.text.replace(/\s+/g, " ").trim()}${sourceMarkdown(c.card)}${beside ? ` (${beside})` : ""}${heldBy(mark)}`;
}

/** One part as Markdown: its heading, then a row for each card with what people answered under it. */
export function partText(part: RecapPart, { answers = NO_ANSWERS, tasks = NO_TASKS, details = NO_LINES }: Says = {}): string {
  const own = part.id !== "actions" && part.id !== "open" && part.id !== "top";
  const rows = part.cards.flatMap(({ lane, c }) => [own ? cardLine(c, false, tasks(c.id)) : placedLine(part, lane, c, tasks(c.id)), ...details(c.id).map((d) => `  - ${d}`), ...answers(c.id).map((a) => `  - ${a}`)]);
  return `## ${part.title}\n\n${rows.join("\n")}\n`;
}

/** The whole recap as Markdown, without a title: the kind, the day and the count on one line, then the parts in order. */
export function outlineText(kind: Kind, board: Board, veiled: boolean, day: string, says: Says = {}): string {
  const parts = recapParts(kind, board, says);
  const of = (...stages: RecapPart["stage"][]) => parts.filter((p) => stages.includes(p.stage)).map((p) => partText(p, says));
  const head = [KIND_LABEL[kind], day.trim(), tallyOf(board) || "No cards", says.sized ?? "", veiled ? "Votes hidden" : "", says.next ?? ""].filter(Boolean).join(" · ");
  return `${[head, ...of("agreed"), says.more?.agreed ?? "", ...of("open"), says.looking ?? "", ...of("rest"), says.more?.rest ?? ""].map((s) => s.trim()).filter(Boolean).join("\n\n")}\n`;
}

/** Copy summary and Save as file: the outline under the session's title. */
export function recapText(title: string, kind: Kind, board: Board, day: string, says: Says = {}, veiled = false): string {
  return `# ${oneLine(title, LIMITS.title)}\n\n${outlineText(kind, board, veiled, day, says)}`;
}
