// "What next" in the recap (WhatNext.tsx): a session's result as words another app can take, sent with the standard intents to an
// app the person picks. Send to… gives the recap as clean Markdown (keep it as a note, ask the Agent), Make tasks gives the picked
// cards, Plan a follow-up gives a new event the open points. Pure: the board handed in is the one on this screen.
//
// Private state stays here, as for Put on a board (handoff.ts): nobody's name, no id of a person and never who voted; while
// the votes are hidden, no count and no order made from them. The way back is the session's id alone.
import type { IntentDataMap } from "@mini/types";
import { byVotes, byWritten, cut } from "./handoff";
import { isLabel, KIND_LABEL, LABEL_TEXT, LIMITS, laneText, oneLine, tallyOf, veil, type Board, type CardView, type Kind } from "./model";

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

/** Send to…: the recap as Markdown, without its title (the send names it) and without the lanes nothing was put in. `extra` is what the labs add. */
export function recapShare(s: SessionRef, board: Board, veiled: boolean, day: string, extra = ""): Share {
  const b = shown(board, veiled);
  const lanes = b.lanes.flatMap(({ lane }) => laneText(b, lane.id) ?? []);
  const head = [KIND_LABEL[s.kind], day.trim(), tallyOf(b)].filter(Boolean).join(" · ");
  return { intent: "share.text", data: { text: `${[head, ...lanes].join("\n\n").replace(/\n{3,}/g, "\n\n").trim()}\n${extra}`, title: name(s), back: back(s) } };
}

export interface NextCard { id: string; text: string }
/** The cards Make tasks offers: the lane of actions or decisions, then cards labelled Action in the other lanes that are not finished. */
export function taskCards(kind: Kind, board: Board, veiled: boolean): NextCard[] {
  const lane = ACTION_LANE[kind];
  const own = board.lanes.find((l) => l.lane.id === lane)?.cards ?? [];
  const labelled = board.lanes.filter((l) => l.lane.id !== lane && !FINISHED.has(l.lane.id)).flatMap((l) => l.cards.filter((c) => c.card.label === "action"));
  return [...ordered(own, veiled), ...ordered(labelled, veiled)].slice(0, NEXT_LIMITS.tasks).map((c) => ({ id: c.id, text: words(c) }));
}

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

/** Plan a follow-up: a new event named for the session, with what is still open as its notes. Schedule asks when. */
export function followUpShare(s: SessionRef, board: Board, veiled: boolean): Share {
  const lanes = OPEN_LANES[s.kind];
  const open = lanes.flatMap((id) => ordered(board.lanes.find((l) => l.lane.id === id)?.cards ?? [], veiled));
  const asked = board.lanes.filter((l) => !lanes.includes(l.lane.id) && !FINISHED.has(l.lane.id)).flatMap((l) => ordered(l.cards.filter((c) => c.card.label === "question" || c.card.label === "action"), veiled));
  const points = [...open, ...asked].slice(0, NEXT_LIMITS.points).map((c) => `- ${isLabel(c.card.label) && c.card.label !== "action" ? `${LABEL_TEXT[c.card.label]}: ` : ""}${words(c)}`);
  let notes = points.length ? "Still open:" : "";
  for (const p of points) { if (notes.length + p.length + 1 > NEXT_LIMITS.notes) break; notes += `\n${p}`; }
  return { intent: "create.event", data: { title: `Follow-up: ${name(s)}`, ...(notes ? { notes } : {}), back: back(s) } };
}
