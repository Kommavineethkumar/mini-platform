// A board's description as it is kept between drawings: an agent's change goes into it, and so does a person's. The Agent keeps one
// for each run (without the steps, which come from its plan), and Canvas keeps one for each board of an agent outside Mini.
import { check } from "./check";
import { type BoardKit, lookOfKit } from "./kit";
import { adopt } from "./made";
import { merge } from "./merge";
import type { BoardDoc, CardBase } from "./types";

type Obj = Record<string, unknown>;
/** All of a board but its title, which is kept beside it. */
export type Description = Omit<BoardDoc, "title">;
/** What a person changed: one field of a card, a card or a step taken away, a cable drawn or cut. The texts are that person's writing. */
export interface PersonEdit {
  by: { name: string };
  kind: string;
  card?: string;
  step?: string;
  field?: string;
  after?: string;
  near?: string[];
}
/** Who is drawing: kept on each card, so that a later version can show the step behind it. */
export interface Drawer { run: string; now: number; step?: string }

export const cardsOf = (p: Description): CardBase[] => [...p.picture.parts, ...(p.checks?.items ?? []), ...(p.thinking ?? [])];
/** The card as an agent describes it: without what Mini keeps on it. */
const bare = <T extends object>(card: T): T => { const { made: _made, ...rest } = card as T & { made?: unknown }; return rest as T; };
const bareAll = ({ kit: _kit, ...p }: Description): Description => ({
  ...p,
  picture: { ...p.picture, parts: p.picture.parts.map(bare) },
  ...(p.decision ? { decision: bare(p.decision) } : {}),
  ...(p.checks ? { checks: { ...p.checks, items: p.checks.items.map(bare) } } : {}),
  ...(p.thinking ? { thinking: p.thinking.map(bare) } : {}),
});
const problems = (title: string, p: Description, kept: Description["objects"]): string[] => check({ title: title.slice(0, 60) || "Task", ...bareAll(p) }, undefined, kept);
const changed = (title: string, p: Description | undefined, change: unknown): Description => {
  const { title: _title, ...next } = merge({ title, ...(p ?? { goal: "", picture: { parts: [] } }) }, change);
  return next;
};

/** The description with an agent's change in it, each card marked with who drew it last, or what is wrong with it. With a `kit` its objects may be used; a new board takes its look and keeps it, whichever kit is in use later. */
export function drawn(title: string, had: Description | undefined, change: unknown, by: Drawer, kit?: BoardKit): { next: Description } | { wrong: string[] } {
  const next = { ...adopt(changed(title, had, change), kit?.objects), ...(kit && !had ? { kit: lookOfKit(kit) } : {}) }, wrong = problems(title, next, [...(had?.objects ?? []), ...(kit?.objects ?? [])]);
  if (wrong.length) return { wrong };
  const was = new Map(had ? cardsOf(had).map((c) => [c.id, c]) : []);
  const stamp = (card: CardBase, before: CardBase | undefined): void => {
    if (before?.made && JSON.stringify(bare(before)) === JSON.stringify(bare(card))) card.made = before.made;
    else card.made = { run: by.run, ...(by.step ? { step: by.step } : {}), at: by.now };
  };
  for (const c of cardsOf(next)) stamp(c, was.get(c.id));
  if (next.decision) stamp(next.decision as CardBase, had?.decision as CardBase | undefined);
  return { next };
}

const named = (e: PersonEdit): string => e.by.name.replace(/\s+/g, " ").trim().slice(0, 40) || "Someone";
/** "Rows: 9" lines as names and values. */
const pairs = (text: string, known: readonly string[]): [string, string][] => text.split("\n").flatMap((l): [string, string][] => { const name = known.find((k) => l.startsWith(`${k}: `)), i = name?.length ?? l.indexOf(": "); return i > 0 ? [[l.slice(0, i).trim(), l.slice(i + 2).trim()]] : []; });

/** The change to the description that a person's edit stands for, or undefined when it does not name one. */
function changeOf(p: Description, e: PersonEdit): Obj | undefined {
  const step = e.step === undefined ? undefined : p.steps?.find((s) => s.id === e.step);
  if (step && e.kind === "remove") return { steps: [{ id: step.id, remove: true }] };
  if (step && e.kind === "change") { const title = e.after?.split("\n")[0].trim(); return title ? { steps: [{ id: step.id, title, why: `${named(e)} changed this` }] } : undefined; }
  const ids = new Set(cardsOf(p).map((c) => c.id)), who = `${named(e)} changed this`;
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
export function withEdit(title: string, p: Description, e: PersonEdit): { next: Description; wrong: string[] } | undefined {
  const change = changeOf(p, e);
  if (!change) return undefined;
  const next = changed(title, p, change);
  return { next, wrong: problems(title, next, p.objects) };
}
