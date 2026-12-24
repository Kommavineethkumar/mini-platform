// Looks whether what a routine waits for in a made app has happened (recordStart.ts). A made app has no way to tell Recipes that a
// record changed, and gets none for this: Recipes reads the table's own list action, which only reads, every few minutes while Mini is
// open, and compares it with what it saw the time before. So a change counts whichever door it came through: the app's page, the
// launcher, the Agent or an import.
//
// What keeps it from going round in circles: a change one of Recipes' own steps made is taken as seen and starts nothing
// (`ownChange`), so no recipe can start itself or another one through a record, whatever each of them waits for. An agent part can't be
// told apart, so a recipe with one that may change the same table is refused (`recordItself`), and past `MOST_A_DAY` runs in a day the
// routine is paused.
import { MOST_AT_ONCE, NO, type RecordStart, YES, recordPayload, sameWatch } from "./recordStart";

export const LOOK_KEY = "record-look:", OWN_KEY = "record-own:";
/** The most runs in a day before a routine is paused. */
export const MOST_A_DAY = 100;
/** Rows read again at each look, so one saved in the very moment of the last look is not missed. */
const OVERLAP_MS = 10_000;
/** The copy of shared records on this device is brought up to date only while the app is open, a teammate's change later than one's own. */
const OVERLAP_SHARED_MS = 24 * 3_600_000;
const PAGE = 200, PAGES = 5, MOST_KNOWN = 5000;
const DAY_MS = 86_400_000;

type Row = Record<string, unknown> & { id: string; createdAt: number; updatedAt: number };
export interface LookState {
  start: RecordStart;
  /** When it last looked. */
  at: number;
  /** The latest `createdAt` (added) or `updatedAt` (becomes) seen. */
  mark: number;
  /** added: the ids around `mark`. becomes: the ids that hold the value now. due: `id day` of the ones told. */
  known: string[];
  /** due: the day of the last look. */
  day?: string;
  shared?: true;
  /** Runs still to do, oldest first. Each is taken off before it runs, so none runs twice. */
  waiting: Record<string, string>[];
  today?: { day: string; runs: number };
}
export interface Look { state: LookState; /** Too many at once: nothing was started, and this many were left. */ many?: number }

/** A change made by a recipe's step: one record, or for an import whatever changed while it ran. `set`: for a change, the fields it gave. */
export interface OwnChange { id?: string; from: number; to: number; set?: string[] }

export interface LookDeps {
  now: number;
  /** Minutes east of UTC. */
  tz: number;
  /** Reads the list action. */
  list(input: Record<string, unknown>): Promise<unknown>;
  own: readonly OwnChange[];
}

const rowOf = (v: unknown): Row | null => {
  const r = v as Partial<Row> | null;
  return typeof r === "object" && r && typeof r.id === "string" && r.id && Number.isFinite(r.createdAt) && Number.isFinite(r.updatedAt) ? (r as Row) : null;
};
async function read(d: LookDeps, input: Record<string, unknown>, skip = 0): Promise<{ rows: Row[]; full: boolean; shared: boolean }> {
  const o = (await d.list({ ...input, limit: PAGE, ...(skip ? { skip } : {}) })) as { items?: unknown; note?: unknown } | null;
  const items = Array.isArray(o?.items) ? o.items : [];
  return { rows: items.flatMap((x) => rowOf(x) ?? []), full: items.length >= PAGE, shared: typeof o?.note === "string" && !!o.note };
}
/** The latest rows by one of their times, back to `since`. */
async function readBack(d: LookDeps, by: "createdAt" | "updatedAt", since: number) {
  const rows: Row[] = [];
  let shared = false;
  for (let page = 0; page < PAGES; page++) {
    const got = await read(d, { sort: by, descending: true }, page * PAGE);
    shared ||= got.shared;
    const fresh = got.rows.filter((r) => r[by] >= since);
    rows.push(...fresh);
    if (!got.full || fresh.length < got.rows.length) break;
  }
  return { rows, shared };
}

const heldBy = (v: unknown): string => (v === true ? YES : v === false ? NO : typeof v === "string" ? v : "");
export const dayAt = (ms: number, tz: number): string => new Date(ms + tz * 60_000).toISOString().slice(0, 10);
const dayPlus = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/**
 * Did a recipe do this? A step that changed something else of the record (its date, when the stage is waited for) did not, so another
 * routine that waits for the person's change still sees it.
 */
const byRecipe = (r: Row, s: RecordStart, own: readonly OwnChange[]): boolean => {
  const at = s.kind === "added" ? r.createdAt : r.updatedAt;
  return own.some((o) => !(o.set && (s.kind === "added" || !o.set.includes(String(s.field)))) && at <= o.to && (o.id === undefined ? at >= o.from : o.id === r.id));
};

/** How the table is now, from when a start is saved or switched on: only what happens after this counts. */
export async function firstLook(start: RecordStart, d: LookDeps, before?: LookState | null): Promise<LookState> {
  const base: LookState = { start, at: d.now, mark: 0, known: [], waiting: [], ...(before?.today ? { today: before.today } : {}) };
  if (start.kind === "due") return { ...base, ...(before && sameWatch(before.start, start) && before.day === dayAt(d.now, d.tz) ? { known: before.known, day: before.day } : {}) };
  const by = start.kind === "added" ? "createdAt" : "updatedAt";
  const top = await read(d, { sort: by, descending: true });
  const mark = top.rows[0]?.[by] ?? 0;
  const state = { ...base, mark, ...(top.shared ? { shared: true as const } : {}) };
  if (start.kind === "added") return { ...state, known: top.rows.filter((r) => r.createdAt >= mark - (top.shared ? OVERLAP_SHARED_MS : OVERLAP_MS)).map((r) => r.id) };
  const known: string[] = [];
  const yesNo = start.fields.find((f) => f.name === start.field)?.type === "yesno", only = { [String(start.field)]: yesNo ? start.value === YES : start.value };
  for (let skip = 0; skip < MOST_KNOWN; skip += PAGE) {
    const got = await read(d, { ...only, sort: "updatedAt", descending: true }, skip);
    known.push(...got.rows.map((r) => r.id));
    if (!got.full) break;
  }
  return { ...state, known };
}

/** One look: what is new since the last one, as runs to do. */
export async function look(before: LookState, d: LookDeps): Promise<Look> {
  const s = before.start, state: LookState = { ...before, at: d.now };
  const fresh: Row[] = [];
  if (s.kind === "due") {
    const field = String(s.field), days = s.days ?? 0, today = dayAt(d.now, d.tz);
    const time = new Date(d.now + d.tz * 60_000).toISOString().slice(11, 16);
    if (time < (s.at ?? "")) return { state };
    // Days Mini was closed for are made up, for dates that are still to come.
    const last = dayPlus(today, days), floor = dayPlus(today, Math.min(0, days));
    const missed = before.day && before.day < today ? dayPlus(before.day, days + 1) : last;
    const [early = last] = [missed, last].sort(), [, from = last] = [floor, early].sort();
    const told = new Set(before.known.filter((k) => k.slice(-10) >= floor));
    for (let page = 0; page < PAGES; page++) {
      const got = await read(d, { [`${field}From`]: from, [`${field}To`]: last, sort: field }, page * PAGE);
      for (const r of got.rows) {
        const key = `${r.id} ${String(r[field]).slice(0, 10)}`;
        if (told.has(key) || (s.but && heldBy(r[s.but.field]) === s.but.value)) continue;
        told.add(key);
        fresh.push(r);
      }
      if (!got.full) break;
    }
    state.known = [...told].slice(-MOST_KNOWN);
    state.day = today;
  } else {
    const by = s.kind === "added" ? "createdAt" : "updatedAt";
    const overlap = before.shared ? OVERLAP_SHARED_MS : OVERLAP_MS;
    const { rows, shared } = await readBack(d, by, before.mark - overlap);
    // Shared with the workspace since, or no longer: another set of records, so what is there now is where it starts from.
    if (shared !== !!before.shared) return { state: await firstLook(s, d, { ...before, waiting: [] }) };
    const known = new Set(before.known);
    for (const r of rows.reverse()) {
      if (s.kind === "added") {
        if (!known.has(r.id) && !byRecipe(r, s, d.own)) fresh.push(r);
      } else if (heldBy(r[String(s.field)]) === s.value) {
        if (!known.has(r.id) && !byRecipe(r, s, d.own)) fresh.push(r);
        known.add(r.id);
      } else known.delete(r.id);
      state.mark = Math.max(state.mark, r[by]);
    }
    state.known = s.kind === "added" ? rows.filter((r) => r.createdAt >= state.mark - overlap).map((r) => r.id) : [...known].slice(-MOST_KNOWN);
  }
  if (fresh.length > MOST_AT_ONCE) return { state, many: fresh.length };
  state.waiting = [...before.waiting, ...fresh.map((r) => recordPayload(s, r))].slice(-50);
  return { state };
}

/** Takes the next run off, or says that there were too many today. */
export function nextRun(state: LookState, tz: number, now: number): { state: LookState; payload: Record<string, string> } | "too many" | null {
  const [payload, ...waiting] = state.waiting;
  if (!payload) return null;
  const day = dayAt(now, tz), runs = state.today?.day === day ? state.today.runs : 0;
  return runs >= MOST_A_DAY ? "too many" : { payload, state: { ...state, waiting, today: { day, runs: runs + 1 } } };
}

const CHANGES = /^(.+\..+)\.(add|update|import|change-shared)\.v1$/;
/** What a step of a recipe changed, for the looks at that table. Undefined for an action that is not of a table. */
export function ownChange(action: string, input: Readonly<Record<string, unknown>>, output: unknown, from: number, to: number): { list: string; change: OwnChange } | undefined {
  const m = CHANGES.exec(action);
  if (!m) return undefined;
  const item = (output as { item?: { id?: unknown; updatedAt?: unknown } } | null)?.item;
  const id = m[2] !== "import" && typeof item?.id === "string" ? item.id : undefined;
  return { list: `${m[1]}.list.v1`, change: { ...(id ? { id } : {}), ...(m[2] === "update" ? { set: Object.keys(input).filter((k) => k !== "id") } : {}), from, to: Math.max(to, typeof item?.updatedAt === "number" ? item.updatedAt : 0) } };
}
/** The changes worth keeping: a look comes every few minutes, a shared one's teammate much later. */
export const keepOwn = (list: readonly OwnChange[], now: number): OwnChange[] => list.filter((o) => now - o.to < 2 * DAY_MS).slice(-300);
