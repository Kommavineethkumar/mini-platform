// The spend overview: what the agent's runs used and cost, by day, by model and by chat, for a period the person picks.
// It reads only what each run already records (`Run.tokens`, `Run.cost`, kept on its index entry by `runSummary`), the
// same rows `mini usage` adds up. A run with no recorded cost is counted as "not recorded", never as zero.
import type { Cost } from "./pricing";
import type { RunSummary } from "./types";

export type SpendPeriod = "today" | "7d" | "30d" | "all";
export type SpendGroup = "day" | "model" | "chat";
export const SPEND_PERIODS: readonly { value: SpendPeriod; label: string }[] = [
  { value: "today", label: "Today" }, { value: "7d", label: "7 days" }, { value: "30d", label: "30 days" }, { value: "all", label: "All" },
];
export const SPEND_GROUPS: readonly { value: SpendGroup; label: string; column: string }[] = [
  { value: "day", label: "By day", column: "Day" }, { value: "model", label: "By model", column: "Model" }, { value: "chat", label: "By chat", column: "Chat" },
];

/** The most runs one overview reads. More than this are left out and counted in `leftOut`, so the work stays bounded. */
export const MAX_SPEND_RUNS = 100_000;
/** The most rows a table lists. The rest are added up in one last row ("Earlier", "Other models", "Other chats"). */
export const MAX_SPEND_ROWS = 200;

/** What the overview needs of a run: a run's index entry has all of it. */
export type SpendRun = Pick<RunSummary, "id" | "conversationId" | "title" | "startedAt" | "tokens"> & { model?: string | undefined; cost?: Cost | undefined; parentRunId?: string | undefined };

export interface SpendRow {
  key: string;
  name: string;
  runs: number;
  inputTokens: number;
  outputTokens: number;
  /** The recorded cost added up. Absent when none of the row's runs recorded one: that is "not recorded", not zero. */
  usd?: number;
  /** Some of the cost was priced from an estimate rather than a price the person configured. */
  estimated: boolean;
  /** How many of the row's runs recorded no cost. */
  unrecorded: number;
}

export interface SpendOverview {
  period: SpendPeriod;
  /** The start of the period (local midnight); absent for all time. */
  from?: number;
  total: SpendRow;
  byDay: SpendRow[];
  byModel: SpendRow[];
  byChat: SpendRow[];
  /** Runs not read because the history is longer than `MAX_SPEND_RUNS`. */
  leftOut: number;
}

const DAYS: Record<Exclude<SpendPeriod, "all">, number> = { today: 1, "7d": 7, "30d": 30 };

/**
 * When the period starts: local midnight of today for "today", and of the day 6 or 29 days before today for "7 days" and
 * "30 days" (whole calendar days in the person's own time zone, today included). All time has no start.
 */
export function periodStart(period: SpendPeriod, now: number): number | undefined {
  if (period === "all") return undefined;
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (DAYS[period] - 1)).getTime();
}

const pad = (n: number) => String(n).padStart(2, "0");
/** The local calendar day a run started on, as 2026-12-16. */
export function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const recorded = (c: Cost | undefined): c is Cost => !!c && typeof c.usd === "number" && Number.isFinite(c.usd) && c.usd >= 0;
const emptyRow = (key: string, name: string): SpendRow => ({ key, name, runs: 0, inputTokens: 0, outputTokens: 0, estimated: false, unrecorded: 0 });

function addRun(row: SpendRow, r: SpendRun): void {
  row.runs++;
  row.inputTokens += count(r.tokens?.inputTokens);
  row.outputTokens += count(r.tokens?.outputTokens);
  if (recorded(r.cost)) {
    row.usd = (row.usd ?? 0) + r.cost.usd;
    if (r.cost.unpriced) row.estimated = true;
  } else row.unrecorded++;
}

function addRow(into: SpendRow, row: SpendRow): void {
  into.runs += row.runs;
  into.inputTokens += row.inputTokens;
  into.outputTokens += row.outputTokens;
  if (row.usd !== undefined) into.usd = (into.usd ?? 0) + row.usd;
  if (row.estimated) into.estimated = true;
  into.unrecorded += row.unrecorded;
}

/** The first `MAX_SPEND_ROWS` rows, and the rest added up in one row named `rest`, so the table still sums to the total. */
function capped(rows: SpendRow[], rest: string): SpendRow[] {
  if (rows.length <= MAX_SPEND_ROWS) return rows;
  const other = emptyRow("\u0000rest", rest);
  for (const row of rows.slice(MAX_SPEND_ROWS)) addRow(other, row);
  return [...rows.slice(0, MAX_SPEND_ROWS), other];
}

const tokens = (r: SpendRow) => r.inputTokens + r.outputTokens;
/** The most spent first; rows with no recorded cost after them, the most tokens first. */
const bySpend = (a: SpendRow, b: SpendRow) =>
  (b.usd === undefined ? -1 : b.usd) - (a.usd === undefined ? -1 : a.usd) || tokens(b) - tokens(a) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

const NO_DATE = "\u0000none";
const NO_MODEL = "\u0000default";
/** A model as a person reads it: the name the app knows, else the id without its provider. */
const modelName = (key: string, names?: ReadonlyMap<string, string>) => names?.get(key) ?? (key.includes("::") ? key.slice(key.indexOf("::") + 2) : key);

/**
 * The overview for `period`. Top-level runs only: a sub-agent's tokens and cost are already part of its parent's
 * (`absorbChild` in the loop), so counting both would count them twice. One pass over at most `MAX_SPEND_RUNS` runs.
 */
export function spendOverview(runs: readonly SpendRun[], o: { period: SpendPeriod; now: number; chatTitles?: ReadonlyMap<string, string>; modelNames?: ReadonlyMap<string, string> }): SpendOverview {
  const from = periodStart(o.period, o.now);
  const total = emptyRow("total", "Total");
  const days = new Map<string, SpendRow>();
  const models = new Map<string, SpendRow>();
  const chats = new Map<string, SpendRow>();
  const row = (map: Map<string, SpendRow>, key: string, name: () => string) => {
    const have = map.get(key);
    if (have) return have;
    const made = emptyRow(key, name());
    map.set(key, made);
    return made;
  };
  const scanned = Math.min(runs.length, MAX_SPEND_RUNS);
  for (let i = 0; i < scanned; i++) {
    const r = runs[i];
    if (!r || r.parentRunId) continue;
    const dated = typeof r.startedAt === "number" && Number.isFinite(r.startedAt);
    if (from !== undefined && (!dated || r.startedAt < from)) continue;
    addRun(total, r);
    const day = dated ? dayOf(r.startedAt) : NO_DATE;
    addRun(row(days, day, () => (dated ? day : "No date")), r);
    const model = typeof r.model === "string" && r.model ? r.model : NO_MODEL;
    addRun(row(models, model, () => (model === NO_MODEL ? "Default model" : modelName(model, o.modelNames))), r);
    const chat = String(r.conversationId ?? "");
    addRun(row(chats, chat, () => o.chatTitles?.get(chat)?.trim() || (typeof r.title === "string" && r.title.trim()) || "Untitled chat"), r);
  }
  // Days newest first (the keys sort as dates); the row for runs with no date goes last.
  const byDay = [...days.values()].sort((a, b) => (a.key === NO_DATE ? 1 : b.key === NO_DATE ? -1 : a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
  return {
    period: o.period,
    ...(from === undefined ? {} : { from }),
    total,
    byDay: capped(byDay, "Earlier"),
    byModel: capped([...models.values()].sort(bySpend), "Other models"),
    byChat: capped([...chats.values()].sort(bySpend), "Other chats"),
    leftOut: runs.length - scanned,
  };
}

export const spendRows = (o: SpendOverview, group: SpendGroup): SpendRow[] => (group === "day" ? o.byDay : group === "model" ? o.byModel : o.byChat);

const cents = (usd: number) => (usd > 0 && usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`);
/** A row's cost as a person reads it: "$1.50", "about $1.50" for an estimate, and "not recorded" when no run recorded one. */
export function costText(row: Pick<SpendRow, "usd" | "estimated" | "unrecorded">): string {
  if (row.usd === undefined) return "not recorded";
  const missing = row.unrecorded ? ` (${row.unrecorded} run${row.unrecorded === 1 ? "" : "s"} not recorded)` : "";
  return `${row.estimated && row.usd >= 0.01 ? "about " : ""}${cents(row.usd)}${missing}`;
}

/**
 * One CSV cell. A text that starts with = + - @ (or a tab or carriage return) gets a leading apostrophe, so a spreadsheet
 * shows it as text instead of running it as a formula; a cell with a comma, quote or line break is quoted.
 */
export function csvCell(value: string | number): string {
  if (typeof value === "number") return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The table for `group` as CSV: a header, one line per row, and the total. Cost in US dollars, or "not recorded". */
export function spendCsv(o: SpendOverview, group: SpendGroup): string {
  const column = SPEND_GROUPS.find((g) => g.value === group)?.column ?? "Name";
  const line = (r: SpendRow) => [r.name, r.runs, r.inputTokens, r.outputTokens, r.usd === undefined ? "not recorded" : r.usd.toFixed(4), r.estimated ? "yes" : "no", r.unrecorded].map(csvCell).join(",");
  return [
    [column, "Runs", "Tokens in", "Tokens out", "Cost (USD)", "Cost is an estimate", "Runs with no recorded cost"].map(csvCell).join(","),
    ...spendRows(o, group).map(line),
    line(o.total),
    "",
  ].join("\r\n");
}
