/** Pure domain logic. Imported rows keep all original fields, including fields Capital does not understand. */
export const categories = ["Learning", "Artifact Creation", "Opportunity Development", "Automation & Leverage", "Work & Domain Depth", "Reflection & Optimization"] as const;
export type Category = typeof categories[number];
/** What an hour is until the person says otherwise: most are, and a page of "Learning" would say something nobody chose. */
export const USUAL_CATEGORY: Category = "Work & Domain Depth";
/** What a person reads for each. The names above are what is kept, exported and given by agents, so those never change. */
const CATEGORY_NAMES: Record<string, string> = {
  Learning: "Learning", "Artifact Creation": "Making things", "Opportunity Development": "Finding new work",
  "Automation & Leverage": "Saving time later", "Work & Domain Depth": "Main work", "Reflection & Optimization": "Thinking and improving",
} satisfies Record<Category, string>;
/** A category as it shows on screen; one from an old backup that Capital does not know shows as it is. */
export const categoryName = (category: unknown): string => {
  const kept = typeof category === "string" ? category : "";
  return Object.hasOwn(CATEGORY_NAMES, kept) ? CATEGORY_NAMES[kept] ?? kept : kept;
};
export type Row = Record<string, unknown> & { id: string };
/** Run one of Capital's actions and read the lists again: whether it worked. With `note`, a change that can be taken back says so with Undo. */
export type Act = (action: string, input: object, note?: string) => Promise<boolean>;
/** Run several in order, stopping at the first that fails, and answer how many were saved. They share one note and one Undo. */
export type ActAll = (steps: { action: string; input: object }[], note: string) => Promise<number>;
export function filterBacklog(rows: Row[], duration: string, energy: string): Row[] {
  return rows.filter(row => row.status === "open" && (duration === "All" || Number(row.minutes) <= Number(duration)) && (energy === "All" || row.energy === energy));
}
export interface Backup {
  version: 1;
  hours: Row[];
  backlog: Row[];
  tasks: Row[];
  /** Weekly reviews; a backup from before there were any has none. */
  reviews?: Row[];
  /** Usual days and repeating hours (usual/): a backup from before they were there has neither. */
  usualdays?: Row[];
  repeats?: Row[];
  /** Projects, likewise. */
  projects?: Row[];
  [key: string]: unknown;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Validate the complete envelope before persisting anything; never silently drop malformed rows. */
export function parseBackup(value: unknown): Backup {
  if (!object(value) || value.version !== 1) throw Object.assign(new Error("Unsupported Capital backup version."), { code: "invalid_input" });
  for (const name of ["hours", "backlog", "tasks", "reviews", "usualdays", "repeats", "projects"] as const) {
    const rows = value[name];
    if (rows === undefined && (name === "reviews" || name === "usualdays" || name === "repeats" || name === "projects")) continue;
    if (!Array.isArray(rows) || rows.some((row) => !object(row) || typeof row.id !== "string" || !row.id)) {
      throw Object.assign(new Error(`Invalid ${name} in Capital backup.`), { code: "invalid_input" });
    }
    const ids = rows.map((row: Row) => row.id);
    if (new Set(ids).size !== ids.length) throw Object.assign(new Error(`Duplicate ${name} IDs in Capital backup.`), { code: "invalid_input" });
  }
  // The checks above validate the envelope and every row without altering unknown fields.
  return value as Backup;
}

export interface Weekly {
  count: number;
  categoryCounts: Record<string, number>;
  averageValue: number | null;
  outputCount: number;
  interruptions: number;
  modes: { human: number; agent: number; oversight: number };
  timeBands: { morning: number; afternoon: number; evening: number };
  /** The seven days, oldest first: closed hours, and how many of them compound (scored 4 or 5). */
  days: { date: string; hours: number; leverage: number }[];
  recommendation: string;
}

/** Inclusive seven local calendar days, ending on `today` (YYYY-MM-DD). */
export function weeklyAnalytics(hours: Row[], today: string): Weekly {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw Object.assign(new Error("Expected a calendar date."), { code: "invalid_input" });
  const date = new Date(`${today}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== today) throw Object.assign(new Error("Expected a valid calendar date."), { code: "invalid_input" });
  date.setUTCDate(date.getUTCDate() - 6);
  const cutoff = date.toISOString().slice(0, 10);
  const days: { date: string; hours: number; leverage: number }[] = new Array(7);
  const dayMap = new Map<string, { date: string; hours: number; leverage: number }>();
  for (let i = 0; i < 7; i++) {
    const day = date.toISOString().slice(0, 10);
    const bucket = { date: day, hours: 0, leverage: 0 };
    days[i] = bucket;
    dayMap.set(day, bucket);
    date.setUTCDate(date.getUTCDate() + 1);
  }
  const categoryCounts: Record<string, number> = {
    Learning: 0,
    "Artifact Creation": 0,
    "Opportunity Development": 0,
    "Automation & Leverage": 0,
    "Work & Domain Depth": 0,
    "Reflection & Optimization": 0,
  };
  const modes = { human: 0, agent: 0, oversight: 0 };
  const timeBands = { morning: 0, afternoon: 0, evening: 0 };
  let count = 0, sum = 0, scored = 0, outputCount = 0, interruptions = 0, reactive = 0;
  for (let i = 0; i < hours.length; i++) {
    const h = hours[i];
    if (h.status !== "completed" || typeof h.date !== "string" || h.date < cutoff || h.date > today) continue;
    count++;
    const bucket = dayMap.get(h.date);
    if (bucket) {
      bucket.hours++;
      if (typeof h.score === "number" && h.score >= 4) bucket.leverage++;
    }
    if (typeof h.category === "string" && Object.hasOwn(categoryCounts, h.category)) categoryCounts[h.category]++;
    if (h.workMode === "human" || h.workMode === "agent" || h.workMode === "oversight") modes[h.workMode]++;
    if (typeof h.startTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(h.startTime)) {
      const hour = Number(h.startTime.slice(0, 2));
      timeBands[hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening"]++;
    }
    if (typeof h.score === "number" && Number.isFinite(h.score)) { sum += h.score; scored++; }
    if (typeof h.output === "string" && h.output.trim()) outputCount++;
    const n = typeof h.interruptions === "number" && h.interruptions > 0 ? h.interruptions : 0;
    interruptions += n;
    if (n > 0 || h.score === 1) reactive++;
  }
  let strongest: Category = categories[0];
  for (let i = 1; i < categories.length; i++) {
    const c = categories[i];
    if (categoryCounts[c] > categoryCounts[strongest]) strongest = c;
  }
  const recommendation = count < 3
    ? `Close ${3 - count} more ${count === 2 ? "hour" : "hours"} and a suggestion for your next one shows here.`
    : reactive > Math.max(1, count / 3)
      ? "Protect the next hour from interruptions: choose one thing you can finish and close everything else."
      : categoryCounts[strongest] === 0
        ? "Choose one thing you can finish in the next hour."
        : strongest === "Learning" && outputCount < count * .45
          ? "End your next hour of learning with something you can keep: a note, a try-out or an explanation."
          : `You spent the most hours on ${categoryName(strongest).toLowerCase()}. Your next one could go there too.`;
  return { count, categoryCounts, averageValue: scored ? sum / scored : null, outputCount, interruptions, modes, timeBands, days, recommendation };
}

/** Whether that advice only names the most frequent category: it steps back when the person has said where they want their hours to go. */
export const namesFrequent = (recommendation: string): boolean => recommendation.startsWith("You spent the most hours on ");

/** RFC 4180-style quoting; include every field in the original backup rows. */
export function hoursCsv(hours: Row[]): string {
  const fieldSet = new Set<string>();
  for (let i = 0; i < hours.length; i++) {
    for (const key in hours[i]) {
      if (Object.hasOwn(hours[i], key)) fieldSet.add(key);
    }
  }
  const fields = [...fieldSet];
  const cell = (value: unknown): string => {
    const text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
    return text.indexOf('"') < 0 ? `"${text}"` : `"${text.replaceAll('"', '""')}"`;
  };
  const lines: string[] = new Array(hours.length + 1);
  lines[0] = fields.map(cell).join(",");
  for (let i = 0; i < hours.length; i++) {
    const row = hours[i];
    const cols: string[] = new Array(fields.length);
    for (let j = 0; j < fields.length; j++) cols[j] = cell(row[fields[j]]);
    lines[i + 1] = cols.join(",");
  }
  return lines.join("\r\n");
}

export function closeHourFromParams(params: unknown): string | undefined {
  if (params && typeof params === "object" && "closeHourId" in params && typeof params.closeHourId === "string" && params.closeHourId) return params.closeHourId;
  return undefined;
}

/** One row Capital is opened at, and the section that lists it. */
export interface ShownRow { list: "Today" | "Backlog" | "Agent queue"; id: string }
/** `{ backlogId }` or `{ taskId }` in the view params: Mini's launcher found that row and opens Capital at it. */
export function rowFromParams(params: unknown): ShownRow | undefined {
  if (!params || typeof params !== "object") return undefined;
  const { backlogId, taskId } = params as { backlogId?: unknown; taskId?: unknown };
  if (typeof backlogId === "string" && backlogId) return { list: "Backlog", id: backlogId };
  return typeof taskId === "string" && taskId ? { list: "Agent queue", id: taskId } : undefined;
}

/** The hour of today a widget's row names, or the section it belongs to. */
export function placeFromParams(params: unknown): { hourId?: string; section?: string } {
  if (!params || typeof params !== "object") return {};
  const { hourId, section } = params as { hourId?: unknown; section?: unknown };
  return { ...(typeof hourId === "string" && hourId ? { hourId } : {}), ...(typeof section === "string" && section ? { section } : {}) };
}

/** What a person reads when a call fails: the message itself, never an `Error: ` string. */
export function explain(e: unknown): string {
  return e instanceof Error && e.message ? e.message : "Something went wrong. Try again.";
}
