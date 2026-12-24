// The actions that bring habits in from a file and take them out again. What a file means is in files.ts; its text is read here
// again, whatever the window showed. Each habit is written in one step with all of its days.
import { type Found, leftParts, short } from "@mini/bring/found";
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Habit, HABITS_MAX, howOften, readHabit, readPage, storeHabit, type YearPage } from "./core";
import { dateText, localDay } from "./days";
import { conflict, invalid, notFound } from "./edits";
import { fill, type FileHabit, type Filled, habitsCsv, HABITS_TEXT_MAX, type HabitsFile, newOf, readHabitsFile, REASONS, TEXT_MAX } from "./files";
import { LINKS } from "./together";
import { habitKey, pagesOf, pageToChange, readHabits, ticksKey, yearOver } from "./store";

export interface LastImport { id: string; name: string; what: string; at: number }
export interface Undo { action: string; input: Record<string, unknown>; title: string }
interface FileInput { text: string; /** Loop's Habits.csv, beside its Checkmarks.csv in `text`. */ habits?: string; /** `text` is Loop's Checkmarks.csv. */ loop?: boolean; dayFirst?: boolean }
export type FileActions = {
  "habits.export.v1": { input: Record<string, never>; output: { name: string; csv: string; habits: number } };
  "habits.import.preview.v1": { input: FileInput; output: Found & { made: number; days: number; dayFirst: boolean; dayExample?: { text: string; date: string } } };
  "habits.import.v1": { input: FileInput & { name?: string }; output: { id: string; added: number; days: number; message: string; undo?: Undo } };
  "habits.import.undo.v1": { input: { id: string }; output: { removed: number; message: string } };
  "habits.import.last.v1": { input: Record<string, never>; output: { last?: LastImport } };
};

const IMPORTS = "imports", CAME = "came:";
const IMPORTS_KEPT = 3;
/** `made`: habits the import added, each with a mark of how it was. `filled`: habits that were here; the days they got are under a key of their own. */
interface Kept extends LastImport { made: [string, string][]; filled: string[] }
type Values = Record<string, unknown>;

const isObj = (v: unknown): v is Values => typeof v === "object" && v !== null && !Array.isArray(v);
function readKept(v: unknown): Kept[] {
  const files: unknown[] = isObj(v) && Array.isArray(v.files) ? v.files : [];
  return files.flatMap((f) => (isObj(f) && typeof f.id === "string" && typeof f.name === "string" && typeof f.what === "string" && typeof f.at === "number" ? [{
    id: f.id, name: f.name, what: f.what, at: f.at, filled: (Array.isArray(f.filled) ? f.filled : []).filter((x): x is string => typeof x === "string"),
    made: (Array.isArray(f.made) ? f.made : []).filter((x): x is [string, string] => Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "string"),
  }] : []));
}
/** Every field in one order, so the same record gives the same mark whatever storage does with it (FNV-1a). */
function markOf(h: Habit, pages: ReadonlyMap<number, YearPage>): string {
  const text = JSON.stringify([storeHabit(h), [...pages].filter(([, p]) => Object.keys(p.days).length || p.skipped.length).sort(([a], [b]) => a - b).map(([y, p]) => [y, Object.entries(p.days).sort(([a], [b]) => (a < b ? -1 : 1)), [...p.skipped].sort()])]);
  let a = 0x811c9dc5, b = 0x2f0b4a17;
  for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 0x01000193); b = Math.imul(b ^ text.charCodeAt(i), 0x01000193); }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}
const daysWord = (n: number): string => (n === 1 ? "1 day" : `${n.toLocaleString("en")} days`);
const habitsWord = (n: number): string => (n === 1 ? "1 habit" : `${n} habits`);

const kv = <T>(ctx: WorkerCtx, op: string, args: unknown): Promise<T> => ctx.cap<T>("storage.kv", op, args);
const getMany = async (ctx: WorkerCtx, keys: string[]): Promise<Values> => (keys.length ? (await kv<{ values?: Values }>(ctx, "getMany", { keys })).values ?? {} : {});
const slot = (seen: Values, key: string) => (Object.hasOwn(seen, key) && seen[key] !== null ? { present: true, value: seen[key] } : { present: false });
const swap = async (ctx: WorkerCtx, seen: Values, keys: readonly string[], entries: Values, deleteKeys: string[] = []): Promise<boolean> =>
  (await kv<{ swapped?: boolean }>(ctx, "compareExchangeMany", { checks: Object.fromEntries(keys.map((k) => [k, slot(seen, k)])), entries, deleteKeys })).swapped === true;

export function fileActions(newId: () => string, pushWidget: (ctx: WorkerCtx, today: number) => Promise<void>) {
  function read(input: FileInput | undefined, today: number): HabitsFile {
    if (typeof input?.text !== "string") throw invalid("text must be the content of a CSV file.");
    if (input.text.length > TEXT_MAX || (typeof input.habits === "string" && input.habits.length > HABITS_TEXT_MAX)) throw invalid("This file is too large. Habits reads up to about ten years of 100 habits.");
    const file = readHabitsFile({ text: input.text, ...(typeof input.habits === "string" ? { habits: input.habits } : {}), loop: input.loop === true, ...(typeof input.dayFirst === "boolean" ? { dayFirst: input.dayFirst } : {}) }, today, newId);
    if (!file) throw invalid("This is not a file that Habits can read. It needs a day in each row and a column for each habit, or a habit, a day and a status in each row.");
    if (!file.habits.length && !file.left.length) throw invalid("There are no habits in this file.");
    return file;
  }
  interface Plan { made: FileHabit[]; filled: { file: FileHabit; habit: Habit; result: Filled }[]; known: number; left: HabitsFile["left"] }
  /** Which habits are new, and which days the ones that are here get. */
  async function planOf(ctx: WorkerCtx, file: HabitsFile, here: readonly Habit[]): Promise<Plan> {
    const plan: Plan = { made: [], filled: [], known: 0, left: [...file.left] };
    for (const f of file.habits) {
      // One still tracked comes before a stopped one of the same name.
      const same = here.filter((h) => h.name.toLowerCase() === f.name.toLowerCase()), habit = same.find((h) => h.stopped === undefined) ?? same[0];
      if (!habit) {
        if (here.length + plan.made.length >= HABITS_MAX) plan.left.push({ text: f.name, reason: "full" });
        else plan.made.push(f);
        continue;
      }
      const result = fill(f, habit, await pagesOf(ctx, habit.id));
      if (result.days) plan.filled.push({ file: f, habit, result }); else plan.known++;
    }
    return plan;
  }
  const whatOf = (plan: Plan): string => {
    const days = plan.filled.reduce((n, x) => n + x.result.days, 0);
    return [plan.made.length ? habitsWord(plan.made.length) : "", days ? `${daysWord(days)} in ${plan.made.length ? "" : `${habitsWord(plan.filled.length)} `}you have` : ""].filter(Boolean).join(" and ");
  };

  return {
    async "habits.export.v1"(_input: Record<string, never>, ctx: WorkerCtx) {
      const habits = await readHabits(ctx), all: { habit: Habit; pages: Map<number, YearPage> }[] = [];
      for (const habit of habits) all.push({ habit, pages: await pagesOf(ctx, habit.id) });
      return { name: `habits-${dateText(localDay())}.csv`, csv: habitsCsv(all), habits: habits.length };
    },

    async "habits.import.preview.v1"(input: FileInput, ctx: WorkerCtx) {
      const today = localDay(), file = read(input, today), plan = await planOf(ctx, file, await readHabits(ctx));
      const days = plan.made.reduce((n, f) => n + f.marks.size, 0) + plan.filled.reduce((n, x) => n + x.result.days, 0), adds = plan.made.length + plan.filled.length;
      const notes = [
        ...plan.filled.slice(0, 5).map((x) => `You have “${x.habit.name}” already. ${daysWord(x.result.days)} from the file ${x.result.days === 1 ? "is" : "are"} added where it has nothing yet.`),
        plan.filled.length > 5 ? `${plan.filled.length - 5} more you have already get days in the same way.` : "",
        plan.known ? `${plan.known === 1 ? "1 habit has" : `${plan.known} habits have`} nothing new in the file.` : "",
        adds && file.closest.length ? `Habits counts by the day or the week, so these get the closest it has. ${file.closest.slice(0, 4).map((c) => short(c, 60)).join("; ")}${file.closest.length > 4 ? `; and ${file.closest.length - 4} more` : ""}.` : "",
        adds && file.covered ? "Days that Loop only counts as covered, because you had done enough that week, are not ticks, so they stay empty." : "",
        file.outside ? `${file.outside === 1 ? "1 mark is" : `${file.outside.toLocaleString("en")} marks are`} from more than ten years ago or for a day to come, and left out.` : "",
        adds && file.rounded ? "Amounts are rounded to whole numbers." : "",
        adds && file.words ? "Questions, notes and colours do not come along." : "",
      ].filter(Boolean);
      return {
        adds, made: plan.made.length, days, message: adds ? `${whatOf(plan).replace(/^./, (c) => c.toUpperCase())} to add${plan.made.length ? `, with ${daysWord(days)} marked` : ""}.` : "Nothing to add.",
        sample: [...plan.made.map((f) => [f.name, howOften({ ...f.plan, from: 0 }), daysWord(f.marks.size)]), ...plan.filled.map((x) => [x.habit.name, "here already", daysWord(x.result.days)])].slice(0, 6),
        notes, ...leftParts(plan.left, REASONS, ["thing", "things"]), dayFirst: file.dayFirst, ...(file.dayUnclear ? { dayExample: file.dayUnclear } : {}),
      };
    },

    async "habits.import.v1"(input: FileInput & { name?: string }, ctx: WorkerCtx) {
      const today = localDay(), file = read(input, today), here = await readHabits(ctx), plan = await planOf(ctx, file, here), from = short(typeof input.name === "string" ? input.name : "", 80) || "a file";
      if (!plan.made.length && !plan.filled.length) return { id: "", added: 0, days: 0, message: "Nothing was added." };
      const at = Date.now(), id = `${at.toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36)}`;
      // Later than the ones there are, one after the other, so they keep the order of the file.
      const first = Math.max(at, ...here.map((h) => h.created + 1)), made = plan.made.map((f, i) => newOf(f, `${newId()}${i.toString(36)}`, first + i, today));
      const kept: Kept = { id, name: from, what: whatOf(plan), at, made: made.map((m) => [m.habit.id, markOf(m.habit, m.pages)]), filled: plan.filled.map((x) => x.habit.id) };
      // What is about to be added is written down first: were it to stop halfway, it can still be taken back.
      await record(ctx, (files) => [kept, ...files]);
      let days = 0;
      for (const m of made) {
        const entries: Values = { [habitKey(m.habit.id)]: storeHabit(m.habit) };
        for (const [year, page] of m.pages) entries[ticksKey(m.habit.id, year)] = page;
        if (!(await swap(ctx, {}, [habitKey(m.habit.id)], entries))) throw conflict("Your habits were changed from another place at the same moment. Try again.");
        days += m.days;
      }
      for (const x of plan.filled) days += await fillOne(ctx, x.file, x.habit, id);
      await pushWidget(ctx, today);
      return { id, added: made.length, days, message: `Added ${kept.what}.`, undo: { action: "habits.import.undo.v1", input: { id }, title: `Take back what came from ${from}`.slice(0, 80) } };
    },

    async "habits.import.undo.v1"(input: { id: string }, ctx: WorkerCtx) {
      const file = readKept((await getMany(ctx, [IMPORTS]))[IMPORTS]).find((f) => f.id === input?.id);
      if (!file) throw notFound("That import can no longer be taken back.");
      // A habit that is kept together with others since then is no longer only what the file brought.
      const together = new Set(LINKS.parse((await getMany(ctx, [LINKS.key]))[LINKS.key]).list.map((l) => l.habit));
      let removed = 0, days = 0, stayed = 0, missed = 0;
      for (const [id, mark] of file.made) {
        const pages = await pagesOf(ctx, id), keys = [habitKey(id), ...[...pages.keys()].map((y) => ticksKey(id, y))], seen = await getMany(ctx, keys), h = readHabit(seen[habitKey(id)]);
        const now = new Map([...pages.keys()].map((y) => [y, readPage(seen[ticksKey(id, y)])]));
        if (!h) { stayed++; continue; }
        // Ticked, renamed or paused since: it is the person's own now.
        if (together.has(id) || markOf(h, now) !== mark || !(await swap(ctx, seen, keys, {}, keys))) { stayed++; continue; }
        removed++;
      }
      for (const id of file.filled) { const r = await emptyOne(ctx, id, file.id); days += r.days; missed += r.stayed; }
      await record(ctx, (files) => files.filter((f) => f.id !== file.id));
      await pushWidget(ctx, localDay());
      const gone = [removed ? habitsWord(removed) : "", days ? daysWord(days) : ""].filter(Boolean).join(" and ");
      const left = [stayed ? `${habitsWord(stayed)} you changed or deleted since ${stayed === 1 ? "was" : "were"} left as ${stayed === 1 ? "it is" : "they are"}.` : "", missed ? `${daysWord(missed)} you changed since ${missed === 1 ? "was" : "were"} left as ${missed === 1 ? "it is" : "they are"}.` : ""].filter(Boolean).join(" ");
      return { removed, message: `${gone ? `Took back ${gone} from ${file.name}.` : "Nothing was taken back."}${left ? ` ${left}` : ""}` };
    },

    async "habits.import.last.v1"(_input: Record<string, never>, ctx: WorkerCtx) {
      const [f] = readKept((await getMany(ctx, [IMPORTS]))[IMPORTS]);
      return f ? { last: { id: f.id, name: f.name, what: f.what, at: f.at } } : {};
    },
  };
}

/** Changes the list of imports, and lets go of the days kept for imports that fall off it. */
async function record(ctx: WorkerCtx, next: (files: Kept[]) => Kept[]): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const seen = await getMany(ctx, [IMPORTS]), was = readKept(seen[IMPORTS]), files = next(was).slice(0, IMPORTS_KEPT), gone = was.filter((f) => !files.some((x) => x.id === f.id));
    if (await swap(ctx, seen, [IMPORTS], { [IMPORTS]: { v: 1, files } }, gone.flatMap((f) => f.filled.map((h) => `${CAME}${f.id}:${h}`)))) return;
  }
  throw conflict("Your habits kept changing. Try again.");
}

/** Adds the file's days to a habit that is here, on what is there at the moment of writing. */
async function fillOne(ctx: WorkerCtx, f: FileHabit, habit: Habit, importId: string): Promise<number> {
  for (let i = 0; i < 10; i++) {
    const r = fill(f, habit, await pagesOf(ctx, habit.id)), years = [...r.added.keys()], keys = years.map((y) => ticksKey(habit.id, y)), seen = await getMany(ctx, keys);
    if (!r.days) return 0;
    // Worked out again on exactly what the write is checked against.
    const now = fill(f, habit, new Map(years.map((y) => [y, pageToChange(seen[ticksKey(habit.id, y)], habit.name)])));
    const entries: Values = Object.fromEntries([...now.added.keys()].map((y) => [ticksKey(habit.id, y), yearOver(seen[ticksKey(habit.id, y)], now.pages.get(y) ?? readPage(undefined))]));
    entries[`${CAME}${importId}:${habit.id}`] = { v: 1, years: [...now.added] };
    if (now.days && (await swap(ctx, seen, keys, entries))) return now.days;
  }
  throw conflict(`${habit.name} kept changing. Try again.`);
}

/** Takes the days of one import off a habit again, except those that are marked differently now. */
async function emptyOne(ctx: WorkerCtx, id: string, importId: string): Promise<{ days: number; stayed: number }> {
  const key = `${CAME}${importId}:${id}`;
  for (let i = 0; i < 10; i++) {
    const kept = (await getMany(ctx, [key]))[key], years: [number, YearPage][] = (isObj(kept) && Array.isArray(kept.years) ? kept.years : []).flatMap((y: unknown): [number, YearPage][] => (Array.isArray(y) && Number.isInteger(y[0]) ? [[y[0] as number, readPage(y[1])]] : []));
    const keys = years.map(([y]) => ticksKey(id, y)), seen = await getMany(ctx, keys), entries: Values = {}, deleteKeys = [key];
    let days = 0, stayed = 0;
    for (const [year, came] of years) {
      const now = pageToChange(seen[ticksKey(id, year)]), left = { ...now.days }, skipped = new Set(now.skipped);
      for (const k of new Set([...Object.keys(came.days), ...came.skipped])) {
        if ((now.days[k] ?? 0) !== (came.days[k] ?? 0) || skipped.has(k) !== came.skipped.includes(k)) { stayed++; continue; }
        delete left[k];
        skipped.delete(k);
        days++;
      }
      const rest = yearOver(seen[ticksKey(id, year)], { v: 1, days: left, skipped: [...skipped] });
      if (Object.keys(rest.days as object).length || (rest.skipped as unknown[]).length) entries[ticksKey(id, year)] = rest;
      else deleteKeys.push(ticksKey(id, year));
    }
    if (await swap(ctx, seen, keys, entries, deleteKeys)) return { days, stayed };
  }
  throw conflict("Your habits kept changing. Try again.");
}
