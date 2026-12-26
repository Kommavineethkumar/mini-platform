// "What next" and "Send or save" in the recap (WhatNext.tsx): a session's result as words another app can take, sent with the standard intents to an
// app the person picks. Send to… gives the recap as clean Markdown (keep it as a note, ask the Agent), Make tasks gives the picked
// cards, Plan a follow-up gives a new event the open points. Pure: the board handed in is the one on this screen.
//
// Private state stays here, as for Put on a board (handoff.ts): nobody's name, no id of a person and never who voted; while
// the votes are hidden, no count and no order made from them. The way back is the session's id alone.
import type { IntentDataMap } from "@mini/types";
import { byVotes, byWritten, cut } from "./handoff";
import { isLabel, LABEL_TEXT, LIMITS, oneLine, veil, type Board, type CardView, type Kind } from "./model";
import { outlineText, type Says } from "./recapOrder";

/** The host takes at most 500 bytes of title, and a letter can be three. */
export const NEXT_LIMITS = { tasks: 40, task: 300, title: 160, notes: 4000, points: 40 } as const;

/** The lane whose cards say what somebody should do after this kind of session. */
export const ACTION_LANE: Record<Kind, string> = { meeting: "actions", brainstorm: "decided", build: "todo", review: "change" };
/** The lanes with what is still open after it, most pressing first: what a follow-up is about. */
const OPEN_LANES: Record<Kind, readonly string[]> = { meeting: ["actions"], brainstorm: ["decided", "shortlist"], build: ["doing", "todo"], review: ["change", "question"] };
/** Lanes that are finished: an Action card there is done. */
const FINISHED: ReadonlySet<string> = new Set(["done", "good"]);

export interface SessionRef { session: string; title: string; kind: Kind }
export type Share = { [K in "share.text" | "create.task" | "create.event"]: { intent: K; data: IntentDataMap[K] } }["share.text" | "create.task" | "create.event"];
const back = (s: SessionRef) => ({ view: "main", params: { session: s.session } });
const name = (s: SessionRef) => oneLine(s.title, LIMITS.title) || "Session";
const words = (c: CardView, max: number = NEXT_LIMITS.task) => cut(c.card.text.replace(/\s+/g, " ").trim(), max);
const ordered = (cards: readonly CardView[], veiled: boolean) => [...cards].sort(veiled ? byWritten : byVotes).filter((c) => c.card.text.trim() !== "");
/** The board as it may leave: with the votes hidden, one with no votes in it at all. */
const shown = (board: Board, veiled: boolean) => (veiled ? veil(board) : board);

/** Send to…: the recap as Markdown (recapOrder.ts), without its title (the send names it). Who has a task stays here; whether it is done goes. */
export function recapShare(s: SessionRef, board: Board, veiled: boolean, day: string, says: Says = {}): Share {
  const { tasks } = says;
  const nameless: Says = tasks ? { ...says, tasks: (card) => { const mark = tasks(card); return mark && { done: mark.done, column: mark.column }; } } : says;
  return { intent: "share.text", data: { text: outlineText(s.kind, shown(board, veiled), veiled, day, nameless), title: name(s), back: back(s) } };
}

export interface NextCard { id: string; text: string; /** It asks for something to be done, so it comes ticked. */ on: boolean }
/**
 * The cards Make tasks offers. Ticked: the lane of actions or decisions, then cards labelled Action in the other lanes. After them, not
 * ticked, every other card of a lane that is not finished: what got the most votes is often the thing to do, though nobody moved it.
 */
export function taskCards(kind: Kind, board: Board, veiled: boolean): NextCard[] {
  const lane = ACTION_LANE[kind];
  const own = board.lanes.find((l) => l.lane.id === lane)?.cards ?? [];
  const others = board.lanes.filter((l) => l.lane.id !== lane && !FINISHED.has(l.lane.id)).flatMap((l) => l.cards);
  const rows = (cards: readonly CardView[], on: boolean) => ordered(cards, veiled).map((c) => ({ id: c.id, text: words(c), on }));
  const asks = (c: CardView) => c.card.label === "action";
  return [...rows(own, true), ...rows(others.filter(asks), true), ...rows(others.filter((c) => !asks(c)), false)].slice(0, NEXT_LIMITS.tasks);
}

/** The same for the cards selected on the board (PickedBar.tsx): only those, from any lane, all ticked. */
export const pickedTaskCards = (board: Board, ids: ReadonlySet<string>, veiled: boolean): NextCard[] =>
  board.lanes.flatMap((l) => ordered(l.cards.filter((c) => ids.has(c.id)), veiled)).map((c) => ({ id: c.id, text: words(c), on: true }));

/**
 * Make tasks: one card is one task (`create.task`). Several go together as a list of tasks in one send, since every send asks
 * where it goes: Board makes a task of each line, and any app that takes words keeps the list.
 */
export function tasksShare(s: SessionRef, cards: readonly NextCard[]): Share | null {
  const [only] = cards;
  if (!only) return null;
  if (cards.length === 1) {
    const title = cut(only.text, NEXT_LIMITS.title), from = `From the session "${name(s)}".`;
    return { intent: "create.task", data: { title, notes: title === only.text ? from : `${only.text}\n\n${from}`, back: back(s) } };
  }
  return { intent: "share.text", data: { text: `${cards.map((c) => `- [ ] ${c.text}`).join("\n")}\n`, title: `Tasks from ${name(s)}`, back: back(s) } };
}

/** Send to… on one card: its words, with its label, then its notes and checklist (`more`, cardDetails.ts), under the session's name and the lane it is in. Never who wrote or voted for it. The way back is to that card. */
export function cardShare(s: SessionRef, lane: string, c: CardView, more = ""): Share | null {
  const text = c.card.text.trim();
  if (!text) return null;
  const label = isLabel(c.card.label) ? `${LABEL_TEXT[c.card.label]}: ` : "";
  return { intent: "share.text", data: { text: `${label}${text}\n${more ? `\n${more}\n` : ""}`, title: `${name(s)} · ${lane}`, back: { view: "main", params: { session: s.session, card: c.id } } } };
}

/**
 * Send to, for the cards selected on the board: a list, as they stand on it, with the lanes as headings when they are from several. Board
 * makes a task of each line, a note keeps the list, Canvas makes a sticky of each. A card's label goes with it; who wrote or voted for it never does.
 */
export function pickedShare(s: SessionRef, board: Board, ids: ReadonlySet<string>): Share | null {
  const lanes = board.lanes.map(({ lane, cards }) => ({ lane, cards: cards.filter((c) => ids.has(c.id) && c.card.text.trim() !== "") })).filter((l) => l.cards.length > 0);
  const [first, second] = lanes;
  if (!first) return null;
  const list = (cards: readonly CardView[]) => cards.map((c) => `- ${isLabel(c.card.label) ? `${LABEL_TEXT[c.card.label]}: ` : ""}${words(c, LIMITS.text)}`).join("\n");
  const text = second ? lanes.map((l) => `## ${l.lane.title}\n\n${list(l.cards)}`).join("\n\n") : list(first.cards);
  return { intent: "share.text", data: { text: `${text}\n`, title: second ? name(s) : `${name(s)} · ${first.lane.title}`, back: back(s) } };
}

/** The same weekday and time as `at`, in the first week after `now`, to the half hour, as local time without a zone. */
export function weekOn(at: number, now: number): string {
  const d = new Date(at);
  d.setMinutes(d.getMinutes() < 30 ? 0 : 30, 0, 0);
  const days = Math.floor((now - d.getTime()) / 86_400_000);
  d.setDate(d.getDate() + 7 * Math.max(1, Math.ceil((days + 1) / 7)));
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Plan a follow-up: a new event named for the session, with what it is about as its notes, lane by lane under the lane's name, at `start` (`weekOn`). Schedule opens it filled in, and the person says when it is. */
export function followUpShare(s: SessionRef, board: Board, veiled: boolean, start: string): Share {
  const lanes = OPEN_LANES[s.kind];
  const parts = lanes.flatMap((id) => { const l = board.lanes.find((x) => x.lane.id === id); return l ? [{ title: l.lane.title, cards: ordered(l.cards, veiled) }] : []; });
  const asked = board.lanes.filter((l) => !lanes.includes(l.lane.id) && !FINISHED.has(l.lane.id)).flatMap((l) => ordered(l.cards.filter((c) => c.card.label === "question" || c.card.label === "action"), veiled));
  const point = (c: CardView) => `- ${isLabel(c.card.label) && c.card.label !== "action" ? `${LABEL_TEXT[c.card.label]}: ` : ""}${words(c)}`;
  let notes = "", room: number = NEXT_LIMITS.points;
  for (const { title, cards } of [...parts, { title: "Also open", cards: asked }]) {
    const points = cards.slice(0, room).map(point);
    if (!points.length) continue;
    let part = `${title}:`;
    for (const p of points) { if (notes.length + part.length + p.length + 3 > NEXT_LIMITS.notes) { room = 0; break; } part += `\n${p}`; room--; }
    if (part.includes("\n")) notes += `${notes ? "\n\n" : ""}${part}`;
  }
  return { intent: "create.event", data: { title: `Follow-up: ${name(s)}`, ...(notes ? { notes } : {}), start, back: back(s) } };
}
