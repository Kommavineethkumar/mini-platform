/** Pure domain logic. Imported rows keep all original fields, including fields Capital does not understand. */
export const categories = ["Learning", "Artifact Creation", "Opportunity Development", "Automation & Leverage", "Work & Domain Depth", "Reflection & Optimization"] as const;
export type Category = typeof categories[number];
export type Row = Record<string, unknown> & { id: string };
export function filterBacklog(rows: Row[], duration: string, energy: string): Row[] {
  return rows.filter(row => row.status === "open" && (duration === "All" || Number(row.minutes) <= Number(duration)) && (energy === "All" || row.energy === energy));
}
export interface Backup {
  version: 1;
  hours: Row[];
  backlog: Row[];
  tasks: Row[];
  [key: string]: unknown;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Validate the complete envelope before persisting anything; never silently drop malformed rows. */
export function parseBackup(value: unknown): Backup {
  if (!object(value) || value.version !== 1) throw new Error("Unsupported Capital backup version.");
  for (const name of ["hours", "backlog", "tasks"] as const) {
    const rows = value[name];
    if (!Array.isArray(rows) || rows.some((row) => !object(row) || typeof row.id !== "string" || !row.id)) {
      throw new Error(`Invalid ${name} in Capital backup.`);
    }
    const ids = rows.map((row: Row) => row.id);
    if (new Set(ids).size !== ids.length) throw new Error(`Duplicate ${name} IDs in Capital backup.`);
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error("Expected a calendar date.");
  const date = new Date(`${today}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== today) throw new Error("Expected a valid calendar date.");
  date.setUTCDate(date.getUTCDate() - 6);
  const cutoff = date.toISOString().slice(0, 10);
  const records = hours.filter((h) => h.status === "completed" && typeof h.date === "string" && h.date >= cutoff && h.date <= today);
  const categoryCounts: Record<string, number> = Object.fromEntries(categories.map((category) => [category, 0]));
  const modes = { human: 0, agent: 0, oversight: 0 };
  const timeBands = { morning: 0, afternoon: 0, evening: 0 };
  let sum = 0, scored = 0, outputCount = 0, interruptions = 0, reactive = 0;
  for (const h of records) {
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
  const strongest = categories.reduce((best, category) => categoryCounts[category] > categoryCounts[best] ? category : best, categories[0]);
  const recommendation = records.length < 3
    ? "Record three closed hours to unlock a recommendation grounded in your own patterns."
    : reactive > Math.max(1, records.length / 3)
      ? "Protect the next hour from interruptions: choose one finishable output and close everything unrelated."
      : categoryCounts[strongest] === 0
        ? "Choose one finishable outcome for the next hour; there is not enough category evidence yet."
        : strongest === "Learning" && outputCount < records.length * .45
          ? "Convert the next learning block into evidence: finish with a note, experiment, or explanation."
          : `Consider ${strongest.toLowerCase()} for your next block; it is currently your most frequent category.`;
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${cutoff}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i);
    const day = d.toISOString().slice(0, 10);
    const on = records.filter((h) => h.date === day);
    return { date: day, hours: on.length, leverage: on.filter((h) => typeof h.score === "number" && h.score >= 4).length };
  });
  return { count: records.length, categoryCounts, averageValue: scored ? sum / scored : null, outputCount, interruptions, modes, timeBands, days, recommendation };
}

/** RFC 4180-style quoting; include every field in the original backup rows. */
export function hoursCsv(hours: Row[]): string {
  const fields = Array.from(new Set(hours.flatMap((row) => Object.keys(row))));
  const cell = (value: unknown): string => {
    const text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
    return `"${text.replaceAll('"', '""')}"`;
  };
  return [fields.map(cell).join(","), ...hours.map((row) => fields.map((field) => cell(row[field])).join(","))].join("\r\n");
}

export function closeHourFromParams(params: unknown): string | undefined {
  if (params && typeof params === "object" && "closeHourId" in params && typeof params.closeHourId === "string" && params.closeHourId) return params.closeHourId;
  return undefined;
}

/** What a person reads when a call fails: the message itself, never an `Error: ` string. */
export function explain(e: unknown): string {
  return e instanceof Error && e.message ? e.message : "Something went wrong. Try again.";
}
