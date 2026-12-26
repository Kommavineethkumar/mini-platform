// Labels: a name and a colour the person gives to events, such as "Work", "School run" or "Money". Pure. useLabels.ts keeps them,
// LabelViews.tsx draws them, labelAction.ts lets the Agent set one.
//
// Labels are the person's own, all of it: the names, the colours and which event has which. They are kept on this device
// (storage.kv) and never written into an event, because an event in a team's schedule is read by everyone there: "Job hunt" on a
// call, or "Waste of time" on a meeting, is nobody else's to know. It also lets a person label a team's event that their role cannot
// change, and two people file the same meeting each in their own way. So a label can go on any event a person sees, and putting one
// on, changing or deleting it tells nobody.
import { cut, oneLine } from "./talk";

export const LABELS_KEY = "schedule.labels.v1";
/** The most labels a person has: past this a list of colours tells nothing any more. */
export const LABELS_MAX = 24;
export const LABEL_NAME_MAX = 32;
/** The most events that are remembered: past that, those of deleted labels go first and then the ones labelled longest ago. */
export const LABELLED_MAX = 6000;

/** The colours, each with the word that says it. All of them carry 3:1 as a stripe on the light and the dark ground (labels.test.ts). */
export const LABEL_COLORS = {
  blue: { name: "Blue", hex: "#3578d8" }, green: { name: "Green", hex: "#3d8f45" }, orange: { name: "Orange", hex: "#c96a12" }, purple: { name: "Purple", hex: "#9352cc" }, red: { name: "Red", hex: "#d9483b" }, // style-ok: a colour the person picks, the same in light and dark
  teal: { name: "Teal", hex: "#16888a" }, pink: { name: "Pink", hex: "#cf4690" }, yellow: { name: "Yellow", hex: "#a67c00" }, brown: { name: "Brown", hex: "#96694a" }, grey: { name: "Grey", hex: "#76767f" }, // style-ok: as above
} as const;
export type LabelColor = keyof typeof LABEL_COLORS;
export const COLOR_IDS = Object.keys(LABEL_COLORS) as LabelColor[];
/** What a colour of a newer Schedule is drawn as. */
const UNKNOWN: LabelColor = "grey"; // style-ok: the name of a label colour
export const isColor = (x: unknown): x is LabelColor => typeof x === "string" && Object.hasOwn(LABEL_COLORS, x);
/** The style that gives an element its label's colour (`.labelled` in labels.css draws the rest from it). */
export const paint = (l: Pick<Label, "color"> | undefined): Record<string, string> => (l ? { "--label": LABEL_COLORS[l.color].hex } : {});

export interface Label {
  id: string; name: string; color: LabelColor;
  /** How many minutes a week the person wants to spend on it ("Where the week went"). */
  goal?: number;
}
/** What is kept: the labels in the order they were made, and the label of each event by the event's id. A series has one for all its dates. */
export interface Kept { labels: readonly Label[]; on: ReadonlyMap<string, string> }
export const NO_LABELS: Kept = { labels: [], on: new Map() };

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const ID_MAX = 200;
const isId = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= ID_MAX;
export const GOAL_MAX = 168 * 60;
const isGoal = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= GOAL_MAX;
export const nameOf = (x: unknown): string => (typeof x === "string" ? cut(oneLine(x), LABEL_NAME_MAX) : "");
const same = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase();

function readLabel(x: unknown): Label | null {
  const r = rec(x), name = nameOf(r?.name);
  // A colour of a newer Schedule is not known here: the label stays, in grey, and what is stored keeps its own.
  return r && isId(r.id) && name ? { id: r.id, name, color: isColor(r.color) ? r.color : UNKNOWN, ...(isGoal(r.goal) ? { goal: r.goal } : {}) } : null;
}
/** What is stored, checked: an older, a newer or a broken Schedule may have written it. */
export function readLabels(stored: unknown): Kept {
  const r = rec(stored);
  if (r?.v !== 1) return NO_LABELS;
  const seen = new Set<string>();
  const labels = (Array.isArray(r.labels) ? r.labels : []).flatMap((x): Label[] => {
    const l = readLabel(x);
    if (!l || seen.has(l.id)) return [];
    seen.add(l.id);
    return [l];
  });
  return { labels, on: new Map(Object.entries(rec(r.on) ?? {}).filter((e): e is [string, string] => isId(e[1]))) };
}
export const NOT_READ = "Your labels could not be read. Nothing was changed, and what was kept is still there. An update of Schedule, or a backup, may bring them back.";
/** What to store in place of `stored`. What this version cannot read stays with the rest; when it can read none of it, it throws, so nothing is lost. */
export function writeLabels(kept: Kept, stored?: unknown): unknown {
  const r = rec(stored);
  if (stored !== undefined && stored !== null && (r?.v !== 1 || (r.labels !== undefined && !Array.isArray(r.labels)))) throw new Error(NOT_READ);
  const rows: unknown[] = Array.isArray(r?.labels) ? r.labels : [], before = new Map(readLabels(stored).labels.map((l) => [l.id, l]));
  const row = (l: Label): unknown => {
    const raw = rows.map(rec).find((x) => x?.id === l.id), was = before.get(l.id);
    if (!raw || !was) return l;
    const { goal: _goal, ...rest } = raw;
    return { ...rest, ...l, ...(was.color === l.color && raw.color !== undefined ? { color: raw.color } : {}) };
  };
  return { ...r, v: 1, labels: [...kept.labels.map(row), ...rows.filter((x) => readLabel(x) === null)], on: Object.fromEntries(fits(kept)) };
}
function fits({ labels, on }: Kept): Iterable<[string, string]> {
  if (on.size <= LABELLED_MAX) return on;
  const there = new Set(labels.map((l) => l.id)), rows = [...on];
  return [...rows.filter(([, l]) => !there.has(l)), ...rows.filter(([, l]) => there.has(l))].slice(-LABELLED_MAX);
}

// ------------------------------------------------------------------ changes

export const labelById = (k: Kept, id: string | undefined): Label | undefined => (id === undefined ? undefined : k.labels.find((l) => l.id === id));
export const labelNamed = (k: Kept, name: string): Label | undefined => { const n = nameOf(name); return n ? k.labels.find((l) => same(l.name, n)) : undefined; };
/** The label of an event; undefined when it has none, or one that was deleted. */
export const labelOf = (k: Kept, event: string): Label | undefined => labelById(k, k.on.get(event));

/** Why a name cannot be used, in words, or null. `but`: the label being renamed. */
export function nameProblem(k: Kept, name: string, but?: string): string | null {
  const n = nameOf(name);
  if (!n) return "Give the label a name.";
  if (oneLine(name).length > LABEL_NAME_MAX) return `Keep the name under ${LABEL_NAME_MAX + 1} characters.`;
  const there = k.labels.find((l) => l.id !== but && same(l.name, n));
  return there ? `You already have a label called ${there.name}.` : null;
}
export const FULL = `You have ${LABELS_MAX} labels, which is as many as fit. Delete one first.`;
/** The first colour no label has yet, or the one that is used least. */
export function nextColor(k: Kept): LabelColor {
  const used = (c: LabelColor) => k.labels.filter((l) => l.color === c).length;
  return COLOR_IDS.reduce((best, c) => (used(c) < used(best) ? c : best));
}

export function addLabel(k: Kept, l: Label): Kept {
  const problem = k.labels.length >= LABELS_MAX ? FULL : nameProblem(k, l.name);
  if (problem) throw new Error(problem);
  return { ...k, labels: [...k.labels, { ...l, name: nameOf(l.name) }] };
}
/** `goal: 0` takes the goal away. */
export function changeLabel(k: Kept, id: string, to: Partial<Omit<Label, "id">>): Kept {
  if (!labelById(k, id)) throw new Error("That label is gone.");
  const problem = to.name === undefined ? null : nameProblem(k, to.name, id);
  if (problem) throw new Error(problem);
  return { ...k, labels: k.labels.map((l) => {
    if (l.id !== id) return l;
    const { goal, ...next } = { ...l, ...to };
    return { ...next, name: nameOf(next.name), ...(isGoal(goal) ? { goal } : {}) };
  }) };
}
/** Only the label goes. Which events had it stays written down until its room is needed, so putting it back brings all of it back. */
export const removeLabel = (k: Kept, id: string): Kept => ({ ...k, labels: k.labels.filter((l) => l.id !== id) });
export function putBack(k: Kept, l: Label, at: number): Kept {
  if (labelById(k, l.id)) return k;
  // Its name was given to another one meanwhile: both stay, told apart.
  let name = l.name;
  for (let n = 2; nameProblem(k, name); n++) name = `${cut(l.name, LABEL_NAME_MAX - 3)} ${n}`;
  return { ...k, labels: [...k.labels.slice(0, at), { ...l, name }, ...k.labels.slice(at)] };
}
/** Puts a label on events, or with null takes theirs off. */
export function setLabel(k: Kept, events: readonly string[], label: string | null): Kept {
  const on = new Map(k.on);
  // Last again, so that what was labelled longest ago is what goes when the room is up.
  for (const e of events) { on.delete(e); if (label !== null) on.set(e, label); }
  return { ...k, on };
}
/** Events that came of others (a date changed by itself, a copy) have the label of the one they came from. */
export function follow(k: Kept, pairs: readonly (readonly [from: string, to: string])[]): Kept {
  const on = new Map(k.on);
  for (const [from, to] of pairs) { const l = k.on.get(from); if (l !== undefined && from !== to) on.set(to, l); }
  return { ...k, on };
}

/** These events as they were labelled in `was`. */
export function relabel(k: Kept, was: Kept, events: readonly string[]): Kept {
  const on = new Map(k.on);
  for (const e of events) { const l = was.on.get(e); if (l === undefined) on.delete(e); else on.set(e, l); }
  return { ...k, on };
}

// ------------------------------------------------------------------ showing only some

/** What stands for the events without a label among the ones to show. */
export const UNLABELLED = "";
export type Only = ReadonlySet<string>;
export const SHOW_ALL: Only = new Set();
/** Whether an event is among those to show; with nothing chosen, all of them are. */
export const passes = (k: Kept, only: Only, event: string): boolean => only.size === 0 || only.has(labelOf(k, event)?.id ?? UNLABELLED);
export const toggled = (only: Only, id: string): Only => { const next = new Set(only); if (!next.delete(id)) next.add(id); return next; };
/** Without the labels that are gone, so that a deleted one never leaves an empty screen behind. */
export const stillThere = (k: Kept, only: Only): Only => {
  const left = [...only].filter((id) => (id === UNLABELLED ? k.labels.length > 0 : !!labelById(k, id)));
  return left.length === only.size ? only : new Set(left);
};
export interface LabelCount { id: string; label: Label | undefined; count: number }
/** How many of these events each label has, in the order of the labels, the ones without a label last. A series counts for each date on screen. */
export function countLabels(k: Kept, events: readonly string[]): LabelCount[] {
  const n = new Map<string, number>();
  for (const e of events) { const id = labelOf(k, e)?.id ?? UNLABELLED; n.set(id, (n.get(id) ?? 0) + 1); }
  return [...k.labels.map((label) => ({ id: label.id, label, count: n.get(label.id) ?? 0 })), { id: UNLABELLED, label: undefined, count: n.get(UNLABELLED) ?? 0 }];
}
const listed = (l: readonly string[]): string => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
/** "Work and Family": what is shown, in words. */
export const onlySaid = (k: Kept, only: Only): string => listed([...k.labels.filter((l) => only.has(l.id)).map((l) => l.name), ...(only.has(UNLABELLED) ? ["events without a label"] : [])]);

/** The label as a word in the name of an event, for who does not see its colour. */
export const labelSaid = (l: Label | undefined): string => (l ? `label ${l.name}` : "");
/** After a label was put on an event or taken off, beside Undo. */
export const putSaid = (l: Label | null | undefined): string => (l ? `Labelled ${l.name}` : "Label taken off");
