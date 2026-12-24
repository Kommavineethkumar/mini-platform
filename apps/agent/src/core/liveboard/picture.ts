// Live board: the whole picture of a task (goal, parts, checks, thoughts). The board kit says what a picture may hold, puts small slips
// right and answers mistakes in words; this file keeps it in the doc, marks who drew each card, and takes a person's change into it.
import { check, guide, isId, merge, tidy, type BoardDoc, type CardBase } from "@mini/boardkit";
import { currentStep } from "./current";
import type { BoardEdit, LiveBoardDoc, LivePicture } from "./types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
/** Who is drawing: kept on each card, so that a later version can show the step behind it. */
export interface Drawer { run: string; now: number }

const cardsOf = (p: LivePicture): CardBase[] => [...p.picture.parts, ...(p.checks?.items ?? []), ...(p.thinking ?? [])];
/** The card as an agent describes it: without what Mini keeps on it. */
const bare = <T extends object>(card: T): T => { const { made: _made, ...rest } = card as T & { made?: unknown }; return rest as T; };
const bareAll = (p: LivePicture): LivePicture => ({
  ...p,
  picture: { ...p.picture, parts: p.picture.parts.map(bare) },
  ...(p.decision ? { decision: bare(p.decision) } : {}),
  ...(p.checks ? { checks: { ...p.checks, items: p.checks.items.map(bare) } } : {}),
  ...(p.thinking ? { thinking: p.thinking.map(bare) } : {}),
});
const problems = (title: string, p: LivePicture): string[] => check({ title: title.slice(0, 60) || "Task", ...bareAll(p) });
const whole = (title: string, p: LivePicture | undefined): BoardDoc => ({ title, ...(p ? structuredClone(p) : { goal: "", picture: { parts: [] } }) });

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
export function drawPicture(doc: LiveBoardDoc, raw: unknown, by: Drawer): { fixed: string[]; steps: Obj[] } | { error: string } {
  if (!isObj(raw)) return { error: "board must be an object: the picture, or only what changed in it." };
  if (!doc.board && !raw.goal && !raw.picture && !raw.diagram) return { error: guide({ steps: false }) };
  const { board, fixed } = tidy(raw);
  const { steps, title: _title, ...sent } = board as Obj;
  const { title: _t, steps: _s, ...next } = merge(whole(doc.title, doc.board), sent);
  const wrong = problems(doc.title, next);
  if (wrong.length) return { error: `The board was not changed. Put this right and send it again:\n${wrong.slice(0, 12).map((w) => `- ${w}`).join("\n")}` };
  const step = currentStep(doc), was = new Map(doc.board ? cardsOf(doc.board).map((c) => [c.id, c]) : []);
  const stamp = (card: CardBase, before: CardBase | undefined): void => {
    if (before?.made && JSON.stringify(bare(before)) === JSON.stringify(bare(card))) card.made = before.made;
    else card.made = { run: by.run, ...(step ? { step } : {}), at: by.now };
  };
  for (const c of cardsOf(next)) stamp(c, was.get(c.id));
  if (next.decision) stamp(next.decision as CardBase, doc.board?.decision as CardBase | undefined);
  doc.board = next;
  return { fixed, steps: stepsOf(steps) };
}

/** "Rows: 9" lines as names and values. */
const pairs = (text: string, known: readonly string[]): [string, string][] => text.split("\n").flatMap((l): [string, string][] => { const name = known.find((k) => l.startsWith(`${k}: `)), i = name?.length ?? l.indexOf(": "); return i > 0 ? [[l.slice(0, i).trim(), l.slice(i + 2).trim()]] : []; });

/** The change to the description that a person's edit stands for, or undefined when it does not name one. */
function changeOf(p: LivePicture, e: BoardEdit): Obj | undefined {
  const ids = new Set(cardsOf(p).map((c) => c.id)), who = `${e.by.name.replace(/\s+/g, " ").trim().slice(0, 40) || "Someone"} changed this`;
  if (e.kind === "connect" || e.kind === "disconnect") {
    const [a, b] = e.near ?? [], parts = new Set(p.picture.parts.map((x) => x.id));
    // The cable from a check to the step it holds up is drawn from the check itself.
    if (e.kind === "disconnect" && p.checks?.items.some((c) => c.id === a && c.blocks === b)) return { checks: { items: [{ id: a, blocks: null, why: who }] } };
    if (!a || !b || a === b || !parts.has(a) || !parts.has(b)) return undefined;
    const kind = p.picture.links?.find((l) => l[0] === a && l[1] === b)?.[2];
    return { picture: { links: [e.kind === "disconnect" ? [a, b, "remove"] : e.after === undefined ? [a, b, ...(kind ? [kind] : [])] : [a, b, kind ?? "flow", e.after]] } };
  }
  if (!e.card || (e.card !== "goal" && e.card !== "decision" && !ids.has(e.card))) return undefined;
  if (e.card === "goal") return e.field === "title" && e.after ? { goal: e.after } : undefined;
  const at = (patch: Obj | null): Obj => {
    if (e.card === "decision") return { decision: patch };
    const card = { id: e.card, ...(patch ?? { remove: true }) };
    return p.picture.parts.some((x) => x.id === e.card) ? { picture: { parts: [card] } } : p.checks?.items.some((x) => x.id === e.card) ? { checks: { items: [card] } } : { thinking: [card] };
  };
  if (e.kind === "remove") return at(null);
  if (e.kind !== "change" || !e.field) return undefined;
  if (e.after === undefined) return e.field === "title" ? undefined : at({ [e.field]: null, why: who });
  if (e.field !== "facts" && e.field !== "object") return at({ [e.field]: e.after, why: who });
  const old = cardsOf(p).find((c) => c.id === e.card)?.[e.field] ?? {}, sent = pairs(e.after, Object.keys(old)), names = new Set(sent.map(([k]) => k));
  const gone = Object.keys(old).filter((k) => k !== "is" && !names.has(k)).map((k): [string, null] => [k, null]);
  const value = (t: string): unknown => { if (e.field === "facts") return t; try { return JSON.parse(t); } catch { return t; } };
  return at({ [e.field]: Object.fromEntries([...gone, ...sent.map(([k, v]): [string, unknown] => [k, value(v)])]), why: who });
}

/** The description with a person's edit in it, and what is wrong with it then. Undefined when the edit names nothing there. */
function taken(doc: LiveBoardDoc, e: BoardEdit): { next: LivePicture; wrong: string[] } | undefined {
  const change = doc.board && changeOf(doc.board, e);
  if (!doc.board || !change) return undefined;
  const { title: _title, steps: _steps, ...next } = merge(whole(doc.title, doc.board), change);
  return { next, wrong: problems(doc.title, next) };
}
/** Why the picture cannot hold a person's edit as it is, in words; nothing when it can, or when the edit is not about it. */
export const cannotHold = (doc: LiveBoardDoc, e: BoardEdit): string[] => taken(doc, e)?.wrong ?? [];
/** Takes a person's edit into the description, as it stands. False when it names nothing there, or would not make a sound picture. */
export function applyPicture(doc: LiveBoardDoc, e: BoardEdit): boolean {
  const t = taken(doc, e);
  if (!t || t.wrong.length) return false;
  doc.board = t.next;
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
