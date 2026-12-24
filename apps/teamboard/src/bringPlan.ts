// An import before it happens: where each list goes, which tasks would be added, which are here already, what is left out and
// why, and what does not come along. The preview and the import both come from here, so what the person was shown is what is
// added. Pure.
import { type Brought, type Item, type Left, type LeftReason, type Lost, type LostKind, TOOL_NAMES } from "./bringBasket";
import { guessPlace, NOWHERE, type Places } from "./bringStatus";
import { columnWords, count, fitLabels, LABEL_MAX, listed, tasksWord } from "./bringText";
import { visibleFields } from "./core";
import type { Board, FieldDef, FieldValues } from "./core";

/** The board the tasks go to. */
export interface Target extends Places { personal: boolean; fields: readonly FieldDef[] }
export const targetOf = (board: Pick<Board, "columns" | "fields" | "personal" | "reviewWorkflow">): Target => ({
  columns: board.columns, doneColumn: board.reviewWorkflow?.doneColumn ?? board.columns[board.columns.length - 1]?.id,
  reviewed: !!board.reviewWorkflow, personal: !!board.personal, fields: visibleFields(board.fields),
});

export interface PlanChoices {
  /** Where a list goes, by its name: a column's id, or NOWHERE. Left out, it is guessed. */
  to?: ReadonlyMap<string, string>;
  /** Add what the other tool had put away, too. */
  archived?: boolean;
  /** Keep the name of a list that is no state ("Kitchen") as a label. On unless the person says no. */
  keepNames?: boolean;
}

/** Finished tasks that sit in a list which does not say so. */
export const FINISHED = "\u0000finished";
export interface Group { key: string; name: string; tasks: number; to: string; sure: boolean }
/** Which group a task is in. Each list is looked at once, since a file may hold thousands of tasks. */
function groupKeys(t: Target, b: Brought): (i: Item) => string {
  const finished = new Set(["", ...b.lists].filter((l) => guessPlace(l, b.kinds.get(l), t).to === t.doneColumn));
  return (i) => (i.done && !finished.has(i.list) ? FINISHED : i.list);
}

/** The lists of the file with what is in them, and where each goes. What is put away counts only when it is wanted. */
export function groupsOf(b: Brought, t: Target, c: PlanChoices): Group[] {
  const sizes = new Map<string, number>(), keyOf = groupKeys(t, b);
  for (const i of b.items) if (c.archived || !i.archived) { const k = keyOf(i); sizes.set(k, (sizes.get(k) ?? 0) + 1); }
  return ["", ...b.lists, FINISHED].flatMap((key) => {
    const tasks = sizes.get(key);
    if (!tasks) return [];
    const guess = guessPlace(key === FINISHED ? "" : key, key === FINISHED ? "done" : b.kinds.get(key), t), said = c.to?.get(key);
    const to = said !== undefined && (said === NOWHERE || t.columns.some((x) => x.id === said && !(t.reviewed && x.id === t.doneColumn))) ? said : guess.to;
    return [{ key, name: key === FINISHED ? "Finished tasks" : key || (b.lists.length ? "No list" : "All tasks"), tasks, to, sure: guess.sure }];
  });
}
/** The lists whose names say what a task is about and not how far it is. */
export function topicLists(groups: readonly Group[], b: Brought, t: Target): string[] {
  const placed = new Set(groups.filter((g) => g.to !== NOWHERE).map((g) => g.key)), finished = groups.some((g) => g.key === FINISHED);
  return b.lists.filter((l) => (finished || placed.has(l)) && !guessPlace(l, b.kinds.get(l), t).sure);
}

export interface NewCard { key: string; title: string; notes: string; column: string; due: string | null; labels: string[]; fields: FieldValues; lost: Lost }

const LEVELS: readonly (readonly [string, RegExp])[] = [
  ["urgent", /^(urgent|highest|critical|blocker|p0|very high|asap)$/i], ["high", /^(high|major|p1|important|hoch|alta|haute)$/i],
  ["medium", /^(medium|moderate|p2|mid|mittel|media|moyenne)$/i], ["low", /^(low|lowest|minor|trivial|p3|p4|niedrig|baja|basse|baixa)$/i],
];
const levelOf = (words: string): string | null => LEVELS.find(([, r]) => r.test(words))?.[0] ?? null;
/** The board's own Priority field with the option a word means, if it has both. */
function priorityOf(words: string, fields: readonly FieldDef[]): FieldValues | null {
  const def = fields.find((f) => f.type === "select" && f.name.trim().toLowerCase() === "priority");
  const level = levelOf(words), options = def?.options ?? [];
  const option = options.find((o) => o.label.toLowerCase() === words.toLowerCase()) ?? options.find((o) => level !== null && levelOf(o.label) === level);
  return def && option ? { [def.id]: option.id } : null;
}

/** The tasks as this board would have them, in the order of the file, and what is left out before the board is looked at. */
export function cardsOf(b: Brought, t: Target, c: PlanChoices): { cards: NewCard[]; left: Left[] } {
  const groups = groupsOf(b, t, c), to = new Map(groups.map((g) => [g.key, g.to])), topics = new Set(c.keepNames === false ? [] : topicLists(groups, b, t));
  const cards: NewCard[] = [], left: Left[] = [...b.left], keyOf = groupKeys(t, b);
  for (const i of b.items) {
    if (i.archived && !c.archived) { left.push({ title: i.title, reason: "archived" }); continue; }
    const column = to.get(keyOf(i)) ?? NOWHERE;
    if (column === NOWHERE) { left.push({ title: i.title, reason: "list" }); continue; }
    const named = topics.has(i.list) ? [i.list, ...i.labels] : i.labels;
    // Board's own file on a personal board: the labels go back exactly as they were.
    const fit = b.tool === "mini" && t.personal ? { labels: i.labels, over: 0 } : fitLabels(named);
    const fields = i.priority ? priorityOf(i.priority, t.fields) : null;
    const lost: Lost = { ...i.lost, ...(fit.over ? { labels: fit.over } : {}), ...(i.priority && !fields ? { priority: 1 } : {}) };
    cards.push({ key: i.key, title: i.title, notes: i.notes, column, due: i.due, labels: fit.labels, fields: fields ?? {}, lost });
  }
  return { cards, left };
}

export interface Plan { add: NewCard[]; known: number; left: Left[] }
/** What is new here. `fits` says whether there is still room for one more; the first that does not fit ends the list, for the reason in `over`. */
export function planOf(cards: readonly NewCard[], left: readonly Left[], known: (card: NewCard) => boolean, fits: (card: NewCard) => boolean = () => true, over: LeftReason = "full"): Plan {
  const plan: Plan = { add: [], known: 0, left: [...left] };
  let full = false;
  for (const card of cards) {
    if (known(card)) { plan.known++; continue; }
    full ||= !fits(card);
    if (full) plan.left.push({ title: card.title, reason: over });
    else plan.add.push(card);
  }
  return plan;
}

// ------------------------------------------------------------------ in words

const REASONS: Record<LeftReason, readonly [one: string, many: string]> = {
  untitled: ["has no name", "have no name"], twice: ["is in the file twice", "are in the file twice"], pull: ["is a pull request", "are pull requests"],
  archived: ["is archived", "are archived"], list: ["is in a list that is left out", "are in lists that are left out"],
  full: ["does not fit on this board", "do not fit on this board"], later: ["waits until you import the file again", "wait until you import the file again"],
};
/** "3 are archived." for each reason, the most tasks first. */
export function leftWords(left: readonly Left[]): string[] {
  const counts = new Map<LeftReason, number>();
  for (const l of left) counts.set(l.reason, (counts.get(l.reason) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([reason, n]) => `${n.toLocaleString("en")} ${REASONS[reason][n === 1 ? 0 : 1]}.`);
}
export const reasonWords = (l: Left): string => REASONS[l.reason][0];

const LOST: readonly (readonly [LostKind, (n: number) => string])[] = [
  ["comments", (n) => count(n, "comment", "comments")], ["files", (n) => count(n, "attached file", "attached files")],
  ["times", () => "the time of day of due dates"], ["starts", () => "start dates"], ["fields", () => "custom fields"], ["priority", () => "priorities, which this board has no place for"],
  ["labels", (n) => `${count(n, "label", "labels")} past 8 on a task or ${LABEL_MAX} letters`], ["cut", (n) => `the end of ${count(n, "very long note", "very long notes")}`],
];
/** What the tasks to be added had that stays behind. */
export function lostWords(b: Brought, add: readonly NewCard[]): string[] {
  const sum = (kind: LostKind): number => add.reduce((n, c) => n + (c.lost[kind] ?? 0), 0);
  return [...LOST.flatMap(([kind, say]) => { const n = sum(kind); return n ? [say(n)] : []; }), ...(add.length && b.columnsLeft.length ? [`${b.columnsLeft.length === 1 ? "the column" : "the columns"} ${columnWords(b.columnsLeft)}`] : [])];
}

/** "from “Trip” in Trello", "from Trello", "from a spreadsheet". */
export const sourceWords = (b: Pick<Brought, "tool" | "name">): string =>
  !b.name || b.tool === "mini" ? `from ${b.tool === "mini" ? "a Board file" : TOOL_NAMES[b.tool]}` : b.tool === "table" ? `from “${b.name}”` : `from “${b.name}” in ${TOOL_NAMES[b.tool]}`;
export const addWords = (n: number, b: Brought): string => (n ? `${tasksWord(n)} to add ${sourceWords(b)}.` : "Nothing to add.");
export const knownWords = (n: number): string | null => (!n ? null : n === 1 ? "1 task is already here, so it is not added again." : `${n.toLocaleString("en")} tasks are already here, so they are not added again.`);

/** Everything else a person should know before they press the button, one line each. */
export function otherWords(b: Brought, add: readonly NewCard[]): string[] {
  const lost = lostWords(b, add);
  return [
    ...(b.damagedFrom !== null ? [`This file is damaged from line ${b.damagedFrom} on, so nothing after that was read.`] : []),
    ...(b.more ? ["This file has more than 10,000 tasks. The ones after that were not read."] : []),
    ...(lost.length ? [`Does not come along: ${listed(lost)}.`] : []),
    ...(b.people && add.length ? ["Names of people are kept in the notes. Nobody is given a task."] : []),
    ...(b.dateWords && add.length ? [`${b.dateWords === 1 ? "1 date is not one day, so it is" : `${b.dateWords} dates are not one day, so they are`} kept in the notes.`] : []),
  ];
}

// ------------------------------------------------------------------ taking it back

/** What is kept about an import, for "Take them back". */
export interface ImportRecord { id: string; /** Where the tasks came from, in words: “Trip” in Trello. */ from: string; at: number; count: number }
export const fromWords = (b: Pick<Brought, "tool" | "name">): string => sourceWords(b).slice(5);
export interface TakenBack { removed: number; /** Changed since or linked to something, so they stay. */ kept: number }
export function takenBackWords(r: TakenBack, from: string): string {
  const main = r.removed ? `Took back ${tasksWord(r.removed)} from ${from}.` : "Nothing was taken back.";
  return r.kept ? `${main} ${r.kept === 1 ? "1 task was changed or linked to something since, so it stays." : `${r.kept} tasks were changed or linked to something since, so they stay.`}` : main;
}
