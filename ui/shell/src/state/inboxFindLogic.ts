// Finding a row of the inbox, as pure functions (no signals, no fetch): words over who, what, where and what was written, and the kinds
// and places a person can narrow it to. The rows are the inbox's own (`InboxView`); frame/InboxFind.tsx draws the box and the chips.
import { isAppNotification } from "@mini/types";
import { askedOf, asksHowOf, handedOver, isQuestion, outcomeOf, requestIn } from "./inboxAnswerLogic";
import { bare, type InboxGroup, type InboxItem, type InboxView } from "./inboxLogic";

export const KINDS = [
  { id: "mentions", label: "Mentions" }, { id: "tasks", label: "Tasks" }, { id: "reviews", label: "Reviews" }, { id: "questions", label: "Questions" },
  { id: "messages", label: "Messages" }, { id: "apps", label: "Apps" },
] as const;
export type Kind = (typeof KINDS)[number]["id"];

/** What sort of thing a notification is. Each has one kind: what it asks of the person comes before where it came from. */
export function kindOf(it: InboxItem, me: string | undefined): Kind {
  const n = it.note;
  if (isAppNotification(n)) return "apps";
  if (n.kind !== "message" && n.kind !== "task") return n.kind === "task_assigned" || n.kind === "task_work" ? "tasks" : "reviews";
  const asks = askedOf(n, me)?.asks;
  if (asks === "review" || asks === "look" || asks === "decision" || requestIn(n)) return "reviews";
  if (asks || handedOver(n, me) || (outcomeOf(n, me) && !isQuestion(n))) return "tasks";
  if (asksHowOf(n, me) || isQuestion(n)) return "questions";
  return n.kind === "message" && n.why ? "messages" : "mentions";
}
/** Where a row happened, as one key: a project apart from its workspace. */
export const placeKey = ({ account, org, note: n }: InboxItem): string => [account, bare(org), bare(n.workspaceId), bare(n.projectId)].join("|");

export interface Find { words: string; kind: Kind | null; place: string | null }
export const NO_FIND: Find = { words: "", kind: null, place: null };
export const finding = (f: Find): boolean => !!f.words.trim() || f.kind !== null || f.place !== null;

/** Lower case, without accents, so "jose" finds José. */
const plain = (s: string): string => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
/** Whether every word typed is somewhere in these. */
export function hasWords(typed: string, ...texts: (string | undefined)[]): boolean {
  const all = plain(texts.filter(Boolean).join(" \n "));
  return plain(typed).split(/\s+/).filter(Boolean).every((w) => all.includes(w));
}
const wordsIn = (v: InboxView, typed: string): boolean => hasWords(typed, v.by, v.what, v.title, v.said, v.where, v.due?.words);

type Me = (account: string) => string | undefined;
const fits = (v: InboxView, f: Find, me: Me): boolean =>
  (f.kind === null || kindOf(v.item, me(v.item.account)) === f.kind) && (f.place === null || placeKey(v.item) === f.place) && wordsIn(v, f.words);
/** The groups with only the rows that fit. One left empty goes. */
export const findIn = (groups: readonly InboxGroup[], f: Find, me: Me): InboxGroup[] =>
  finding(f) ? groups.map((g) => ({ ...g, items: g.items.filter((v) => fits(v, f, me)) })).filter((g) => g.items.length) : [...groups];

export type FindChip = { count: number; label: string; on: boolean } & ({ kind: Kind; place?: undefined } | { place: string; kind?: undefined });
/** Chips in sight before the rest wait behind "More". */
export const CHIPS = 5;
/**
 * The kinds and the places to narrow to, each with how many rows it would leave, given what else is chosen. A chip with nothing behind it
 * is left out unless it is the one chosen, and so is a choice with only one answer.
 */
export function chipsOf(rows: readonly InboxView[], f: Find, me: Me): FindChip[] {
  const count = <K extends string>(of: (v: InboxView) => K, except: Partial<Find>) => {
    const n = new Map<K, number>(), all = new Set(rows.map(of));
    for (const v of rows) if (fits(v, { ...f, ...except }, me)) n.set(of(v), (n.get(of(v)) ?? 0) + 1);
    return { n, all };
  };
  const kinds = count((v) => kindOf(v.item, me(v.item.account)), { kind: null }), places = count((v) => placeKey(v.item), { place: null });
  const names = new Map(rows.map((v) => [placeKey(v.item), v.where]));
  const kind = KINDS.map((k): FindChip => ({ kind: k.id, label: k.label, count: kinds.n.get(k.id) ?? 0, on: f.kind === k.id }));
  const place = [...places.all].map((p): FindChip => ({ place: p, label: names.get(p) ?? "", count: places.n.get(p) ?? 0, on: f.place === p })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const shown = (chips: FindChip[], many: boolean) => (many ? chips.filter((c) => c.count > 0 || c.on) : chips.filter((c) => c.on));
  return [...shown(kind, kinds.all.size > 1), ...shown(place, places.all.size > 1)];
}
/** What is in sight: the first ones, with the chosen ones always among them, and how many wait behind "More". */
export function chipsInSight(chips: readonly FindChip[], all: boolean): { shown: FindChip[]; more: number } {
  if (all || chips.length <= CHIPS) return { shown: [...chips], more: 0 };
  const on = chips.filter((c) => c.on), room = CHIPS - on.length, first = new Set([...chips.filter((c) => !c.on).slice(0, room), ...on]);
  return { shown: chips.filter((c) => first.has(c)), more: chips.length - first.size };
}
/** A press on a chip: it is the one of its sort, or none is. */
export const pressChip = (f: Find, c: FindChip): Find => (c.kind ? { ...f, kind: c.on ? null : c.kind } : { ...f, place: c.on ? null : c.place });

// ------------------------------------------------------------------ ticking several

/** The rows ticked, by their work, and the one a range starts from. */
export interface Ticked { on: ReadonlySet<string>; from: string | null }
export const NONE: Ticked = { on: new Set(), from: null };
export function tick(t: Ticked, id: string): Ticked {
  const on = new Set(t.on);
  if (!on.delete(id)) on.add(id);
  return { on, from: id };
}
/** From the last one ticked to this one, as they are listed. With no start in sight, this one alone. */
export function tickTo(t: Ticked, id: string, order: readonly string[]): Ticked {
  const a = t.from === null ? -1 : order.indexOf(t.from), b = order.indexOf(id);
  if (a < 0 || b < 0) return { on: new Set([...t.on, id]), from: id };
  return { on: new Set([...t.on, ...order.slice(Math.min(a, b), Math.max(a, b) + 1)]), from: t.from };
}
/** What is ticked and still listed: nothing is done to a row the person cannot see. */
export const tickedIn = (t: Ticked, rows: readonly InboxView[]): InboxView[] => (t.on.size ? rows.filter((v) => t.on.has(v.id)) : []);
