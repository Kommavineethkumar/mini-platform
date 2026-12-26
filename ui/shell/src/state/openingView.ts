// The command bar before anything is typed: which parts it shows, in which order, and what this person usually runs at this time of
// day. All of it stays on this device (localStorage): the order and what is hidden, and for each command how often it was run in each
// part of the day, on workdays and at the weekend. A command is kept by its row id alone, never what was typed or what it was run on.
import { signal } from "@preact/signals";

/** The parts a person arranges, in the order they come in. */
export const SECTIONS = ["next", "own", "again", "later", "kept", "usual"] as const;
export type SectionId = (typeof SECTIONS)[number];
export const SECTION_NAME: Record<SectionId, string> = { next: "Next", own: "For the app in front", again: "Pick up again", later: "Later today", kept: "Your searches", usual: "Usual around now" };
export const SECTION_SAYS: Record<SectionId, string> = {
  next: "An event about to start, or a reminder you have not answered.", own: "The first commands of the app you are in.", again: "The last things and apps you had open.",
  later: "What is still in your calendar today.", kept: "Searches you kept, with what is new.", usual: "Commands you often run at this time of day.",
};

export interface OpeningLayout { on: boolean; order: SectionId[]; hidden: SectionId[]; pinned: SectionId[] }
export const DEFAULT_LAYOUT: OpeningLayout = { on: true, order: [...SECTIONS], hidden: [], pinned: [] };
export const LAYOUT_KEY = "mini.palette.opening", HABITS_KEY = "mini.palette.habits";

const isSection = (v: unknown): v is SectionId => SECTIONS.includes(v as SectionId);
const some = (v: unknown): SectionId[] => [...new Set(Array.isArray(v) ? v.filter(isSection) : [])];
/** What was kept, made whole: a part that came later stands where it does by default. */
export function readLayout(v: unknown): OpeningLayout {
  const o = (v && typeof v === "object" ? v : {}) as Partial<OpeningLayout>, order = some(o.order);
  for (const [i, s] of SECTIONS.entries()) if (!order.includes(s)) order.splice(Math.min(i, order.length), 0, s);
  return { on: o.on !== false, order, hidden: some(o.hidden), pinned: some(o.pinned) };
}
/** Pinned ones first, each in the person's order; the hidden ones are in neither. */
export const sectionsShown = (l: OpeningLayout): SectionId[] => { const seen = l.order.filter((s) => !l.hidden.includes(s)); return [...seen.filter((s) => l.pinned.includes(s)), ...seen.filter((s) => !l.pinned.includes(s))]; };

/** One step up or down past the parts beside it that are in sight, so every press is seen to do something. */
export function movedSection(l: OpeningLayout, id: SectionId, dir: 1 | -1, among: readonly SectionId[] = sectionsShown(l)): OpeningLayout {
  const at = among.indexOf(id), other = among[at + dir];
  if (at < 0 || !other || l.pinned.includes(id) !== l.pinned.includes(other)) return l;
  const order = l.order.filter((s) => s !== id), to = order.indexOf(other) + (dir > 0 ? 1 : 0);
  order.splice(to, 0, id);
  return { ...l, order };
}
const without = (l: readonly SectionId[], id: SectionId) => l.filter((s) => s !== id);
export const shownSection = (l: OpeningLayout, id: SectionId, on: boolean): OpeningLayout => ({ ...l, hidden: on ? without(l.hidden, id) : [...without(l.hidden, id), id] });
export const pinnedSection = (l: OpeningLayout, id: SectionId, on: boolean): OpeningLayout => ({ ...l, pinned: on ? [...without(l.pinned, id), id] : without(l.pinned, id) });
export const layoutChanged = (l: OpeningLayout): boolean => JSON.stringify(l) !== JSON.stringify(DEFAULT_LAYOUT);

// ---------------------------------------------------------------- the time of day

/** Night, early, morning, midday, afternoon, evening: four hours each, from midnight. */
const PARTS = 6, SLOTS = PARTS * 2, HABITS_MAX = 60, HABIT_DAYS = 45, COUNT_MAX = 99;
export const slotOf = (t: number): number => { const d = new Date(t), weekend = d.getDay() === 0 || d.getDay() === 6; return Math.floor(d.getHours() / 4) + (weekend ? PARTS : 0); };
export interface Habit { row: string; n: number[]; at: number }
const isHabit = (v: unknown): v is Habit => { const h = v as Partial<Habit> | null; return !!h && typeof h === "object" && typeof h.row === "string" && h.row.length > 0 && h.row.length <= 200 && typeof h.at === "number" && Array.isArray(h.n) && h.n.length === SLOTS && h.n.every((x) => Number.isInteger(x) && x >= 0 && x <= COUNT_MAX); };
export const readHabits = (v: unknown, now: number): Habit[] => (Array.isArray(v) ? v.filter(isHabit) : []).filter((h) => now - h.at < HABIT_DAYS * 86_400_000).slice(0, HABITS_MAX);
/** Rows that are the same thing the next time. What was found, typed or worked out is not. */
export const canBeHabit = (row: string): boolean => /^(?:command|launch|own|action|page|app|view):/.test(row);
export function withHabit(list: readonly Habit[], row: string, now: number): Habit[] {
  const had = list.find((h) => h.row === row), n = had ? [...had.n] : Array<number>(SLOTS).fill(0), s = slotOf(now);
  n[s] = Math.min(COUNT_MAX, n[s] + 1);
  return readHabits([{ row, n, at: now }, ...list.filter((h) => h !== had)], now);
}
/** Run at least this often at this time of day before it counts as usual. */
const USUAL_FROM = 2;
/** The rows most run at this part of the day, on a day of this kind; those mostly run now before those run all day long. */
export function usualNow(list: readonly Habit[], now: number, max: number): string[] {
  const s = slotOf(now);
  return list.filter((h) => h.n[s] >= USUAL_FROM).map((h) => ({ row: h.row, at: h.at, score: h.n[s] + h.n[s] / h.n.reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.score - a.score || b.at - a.at).slice(0, max).map((x) => x.row);
}

// ---------------------------------------------------------------- this device

const load = (key: string): unknown => { try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; } };
const save = (key: string, v: unknown): void => { try { if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)); } catch { /* this window still has it */ } };

/** Taken off "Pick up again" by hand: a thing stays off until it is opened after that. */
export const OUT_KEY = "mini.palette.again.out";
interface Out { id: string; at: number }
const readOut = (v: unknown): Out[] => (Array.isArray(v) ? v.filter((o): o is Out => !!o && typeof o.id === "string" && typeof o.at === "number") : []).slice(0, 60);
export const leftOut = signal<readonly Out[]>(readOut(load(OUT_KEY)));
export function leaveOut(id: string, now = Date.now()): void { leftOut.value = [{ id, at: now }, ...readOut(load(OUT_KEY)).filter((o) => o.id !== id)].slice(0, 60); save(OUT_KEY, leftOut.peek()); }
export const isLeftOut = (list: readonly Out[], id: string, at: number): boolean => list.some((o) => o.id === id && at <= o.at);

export const openingLayout = signal<OpeningLayout>(readLayout(load(LAYOUT_KEY)));
export const habits = signal<readonly Habit[]>(readHabits(load(HABITS_KEY), Date.now()));
/** Another window (Settings, the floating launcher) may have changed them. */
export function reloadOpening(): void {
  const l = readLayout(load(LAYOUT_KEY)), h = readHabits(load(HABITS_KEY), Date.now());
  if (JSON.stringify(l) !== JSON.stringify(openingLayout.peek())) openingLayout.value = l;
  if (JSON.stringify(h) !== JSON.stringify(habits.peek())) habits.value = h;
  const o = readOut(load(OUT_KEY));
  if (JSON.stringify(o) !== JSON.stringify(leftOut.peek())) leftOut.value = o;
}
export function changeOpening(to: (l: OpeningLayout) => OpeningLayout): void {
  const next = to(readLayout(load(LAYOUT_KEY)));
  openingLayout.value = next;
  save(LAYOUT_KEY, layoutChanged(next) ? next : null);
}
/** A command was run from the command bar. Nothing is noted while the view, or the part that says it, is off. */
export function noteRun(row: string, now = Date.now()): void {
  const l = openingLayout.peek();
  if (!l.on || l.hidden.includes("usual") || !canBeHabit(row)) return;
  habits.value = withHabit(readHabits(load(HABITS_KEY), now), row, now);
  save(HABITS_KEY, habits.peek());
}
export function clearHabits(): void { habits.value = []; save(HABITS_KEY, null); }
