import type { portfolioApi } from "./portfolio-model";

export interface PortfolioScheduleInput { portfolioId?: string; weekStart?: string }
interface PortfolioChoice { id: string; name: string }
interface SharedMilestone { shareId: string; title: string; projectLabel: string; day: string }
export type PortfolioScheduleView =
  | { kind: "choices"; portfolios: PortfolioChoice[] }
  | { kind: "week"; portfolioId: string; weekStart: string; milestones: SharedMilestone[] };

const BOUND = 250;
const dayMs = 86_400_000;
const portfolioIdPattern = /^pf_[a-z0-9]{1,64}$/;
const shareIdPattern = /^pfs_[a-z0-9]{1,64}$/;
const object = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
const label = (v: unknown): v is string => typeof v === "string" && !!v.trim() && v.length <= 256;
const exactId = (v: unknown, pattern: RegExp): v is string => typeof v === "string" && pattern.test(v);
const unavailable = () => Object.assign(new Error("Could not verify the shared Portfolio dates."), { code: "upstream_error" });
const badInput = () => Object.assign(new Error("Choose a listed Portfolio and a valid first day of the week."), { code: "invalid_input" });

function localDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v.startsWith("0000-")) return false;
  const date = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === v;
}

function selection(input: unknown) {
  const row = object(input);
  if (!row || Object.keys(row).some(key => key !== "portfolioId" && key !== "weekStart")) throw badInput();
  const { portfolioId, weekStart } = row;
  if (portfolioId === undefined && weekStart === undefined) return null;
  if (!exactId(portfolioId, portfolioIdPattern) || !localDay(weekStart)) throw badInput();
  const through = new Date(Date.parse(`${weekStart}T00:00:00Z`) + 6 * dayMs).toISOString().slice(0, 10);
  if (!localDay(through)) throw badInput();
  return { portfolioId, weekStart, through };
}

function choices(value: unknown): PortfolioChoice[] {
  if (!Array.isArray(value) || value.length > BOUND) throw unavailable();
  const seen = new Set<string>();
  return value.map(raw => {
    const row = object(raw);
    if (!row || !exactId(row.id, portfolioIdPattern) || !label(row.name) || seen.has(row.id) ||
        (row.role !== "lead" && row.role !== "viewer")) throw unavailable();
    seen.add(row.id);
    return { id: row.id, name: row.name };
  });
}

function sharedMilestones(value: unknown, range: NonNullable<ReturnType<typeof selection>>): SharedMilestone[] {
  const record = object(value);
  if (!record || object(record.portfolio)?.id !== range.portfolioId ||
      !Array.isArray(record.items) || !Array.isArray(record.projects)) throw unavailable();

  const projects = new Map<string, string>();
  for (const raw of record.projects) {
    const p = object(raw);
    if (!p || typeof p.id !== "string" || !p.id || !label(p.name) || projects.has(p.id)) throw unavailable();
    projects.set(p.id, p.name);
  }
  const result: SharedMilestone[] = [];
  const seen = new Set<string>();
  // Portal's items are live shares only. Never project the lead's review, dependency or withdrawal history.
  for (const raw of record.items) {
    const row = object(raw);
    if (!row || (row.kind !== "task" && row.kind !== "milestone") || typeof row.done !== "boolean") throw unavailable();
    if (row.kind !== "milestone" || row.done || row.due === null) continue;
    const day = row.due;
    if (!localDay(day)) throw unavailable();
    if (day < range.weekStart || day > range.through) continue;
    const projectLabel = typeof row.projectId === "string" ? projects.get(row.projectId) : undefined;
    if (!projectLabel || !exactId(row.shareId, shareIdPattern) || !label(row.title) || seen.has(row.shareId) ||
        result.length === BOUND) throw unavailable();
    seen.add(row.shareId);
    result.push({ shareId: row.shareId, title: row.title, projectLabel, day });
  }
  return result.sort((a, b) => a.day.localeCompare(b.day) || a.projectLabel.localeCompare(b.projectLabel) || a.shareId.localeCompare(b.shareId));
}

/** A fresh list both supplies choices and binds each detail read to the caller's current organization. */
export async function readPortfolioSchedule(
  api: Pick<ReturnType<typeof portfolioApi>, "list" | "read">, input: PortfolioScheduleInput,
): Promise<PortfolioScheduleView> {
  const range = selection(input);
  const portfolios = choices(await api.list());
  if (!range) return { kind: "choices", portfolios };
  const { portfolioId, weekStart } = range;
  if (!portfolios.some(choice => choice.id === portfolioId)) {
    throw Object.assign(new Error("That Portfolio is not available in this organisation."), { code: "forbidden" });
  }
  return { kind: "week", portfolioId, weekStart, milestones: sharedMilestones(await api.read(portfolioId), range) };
}
