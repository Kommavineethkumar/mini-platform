// Live board: the whole picture of a task (goal, parts, checks, thoughts). The board kit says what a picture may hold, puts small slips
// right, answers mistakes in words and takes a change into it; this file keeps it in the doc, beside the steps, which come from the plan.
import { type BoardKit, cardsOf, drawn, fromScene, guide, isId, stillScene, tidy, withEdit } from "@mini/boardkit";
import { currentStep } from "./current";
import type { BoardEdit, LiveBoardDoc, LivePicture } from "./types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
/** Who is drawing: kept on each card, so that a later version can show the step behind it. */
export interface Drawer { run: string; now: number }

/** What a description says of the steps, as `board_draw` takes them. The board's own states are not an agent's to set. */
function stepsOf(raw: unknown): Obj[] {
  const list = isObj(raw) ? raw.items : raw;
  return (Array.isArray(list) ? list : []).filter(isObj).map((s) => ({
    id: s.id,
    ...(s.title !== undefined ? { text: s.title } : {}),
    ...(typeof s.state === "string" ? { status: s.state === "doing" || s.state === "done" ? s.state : "todo" } : {}),
    ...(s.note !== undefined ? { detail: [s.note], expanded: true } : {}),
    ...(s.why !== undefined ? { changed: s.why } : {}),
    ...(s.remove === true ? { remove: true } : {}),
  }));
}

/** Takes a description, or a change to one, into `doc`. Mistakes come back as sentences, and then `doc` is as it was. */
export function drawPicture(doc: LiveBoardDoc, raw: unknown, by: Drawer, kit?: BoardKit): { fixed: string[]; steps: Obj[]; /** What on the board is still a scene's, in words for the agent. */ scene?: string } | { error: string } {
  if (!isObj(raw)) return { error: "board must be an object: the picture, or only what changed in it." };
  if (!doc.board && !raw.goal && !raw.picture && !raw.diagram && !raw.scene) return { error: guide({ steps: false, kit }) };
  const { board, fixed } = tidy(raw), start = fromScene(board, kit);
  if ("wrong" in start) return { error: start.wrong.join(" ") };
  const { steps, title: _title, ...sent } = start.board as Obj, step = currentStep(doc);
  const out = drawn(doc.title, doc.board, sent, { ...by, ...(step ? { step } : {}) }, kit);
  if ("wrong" in out) return { error: `The board was not changed. Put this right and send it again:\n${out.wrong.slice(0, 12).map((w) => `- ${w}`).join("\n")}` };
  doc.board = out.next as LivePicture;
  const scene = start.scene && stillScene(start.scene, out.next);
  return { fixed, steps: stepsOf(steps), ...(scene ? { scene } : {}) };
}

const taken = (doc: LiveBoardDoc, e: BoardEdit) => (doc.board ? withEdit(doc.title, doc.board, e) : undefined);
/** Why the picture cannot hold a person's edit as it is, in words; nothing when it can, or when the edit is not about it. */
export const cannotHold = (doc: LiveBoardDoc, e: BoardEdit): string[] => taken(doc, e)?.wrong ?? [];
/** Takes a person's edit into the description, as it stands. False when it names nothing there, or would not make a sound picture. */
export function applyPicture(doc: LiveBoardDoc, e: BoardEdit): boolean {
  const t = taken(doc, e);
  if (!t || t.wrong.length) return false;
  doc.board = t.next as LivePicture;
  return true;
}

/** Whether an edit is about the picture and not about a step. */
export const aboutPicture = (doc: LiveBoardDoc, e: BoardEdit): boolean => {
  if (e.card) return true;
  const steps = new Set(doc.steps.map((s) => s.id)), ids = new Set(doc.board ? cardsOf(doc.board).map((c) => c.id) : []);
  return !e.step && !!e.near?.length && e.near.every((n) => isId(n) && ids.has(n) && !steps.has(n));
};
/** The title of a card, for telling the model which one is meant. */
export const cardTitle = (doc: LiveBoardDoc, id: string): string | undefined =>
  id === "goal" ? doc.board?.goal : id === "decision" ? doc.board?.decision?.title : doc.board && cardsOf(doc.board).find((c) => c.id === id)?.title;
