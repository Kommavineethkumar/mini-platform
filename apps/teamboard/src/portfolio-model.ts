// A portfolio lead's view over several projects (docs/PORTAL_API.md § Portfolios): the portal's read model, the rows
// the table shows, and the timeline layout. Pure functions; the component only draws what they return.
import { bare } from "./core";
import type { Ctx } from "./core";
import { addDays, isDay, shortDay, weekStart } from "./plan";
import type { PortalClient } from "./portal";

export type ItemKind = "milestone" | "task";
export type ChangeKind = "added" | "due_changed" | "completed" | "reopened" | "retitled";
export type RiskReason = "late_blocker" | "reopened_blocker" | "blocker_due_after_dependent";

export interface PortfolioItem {
  shareId: string; projectId: string; kind: ItemKind; itemId: string; title: string;
  due: string | null; done: boolean; late: boolean;
  /** Lead only, and only once a review exists. */
  changes?: ChangeKind[]; previousDue?: string | null;
}
export interface PortfolioDependency {
  id: string; shareId: string; dependentKind: ItemKind; dependentId: string; blockerDone?: boolean; blockerVisible?: boolean;
  changes?: "added"[];
}
export interface DecisionOwner { userId: string; name: string | null; source: "project_lead" | "portfolio_lead" }
export interface PortfolioRisk {
  dependencyId: string; reasons: RiskReason[]; blockerItemId: string; blockerProjectId: string;
  dependentItemId: string; dependentProjectId: string; decisionOwner: DecisionOwner;
}
export interface PortfolioReview { id: string; reviewedBy: string; reviewedAt: number }
export interface RemovedItem { kind: ItemKind; itemId: string; projectId: string; title: string }
export interface PortfolioData {
  portfolio: { id: string; name: string; leadUserId: string };
  projects: { id: string; name: string; workspaceName: string }[];
  items: PortfolioItem[];
  dependencies: PortfolioDependency[];
  view: "lead" | "limited";
  risks?: PortfolioRisk[];
  review?: PortfolioReview | null;
  /** Lead only. The Portal records a review only for this version of the visible portfolio. */
  reviewVersion?: string;
  removedSince?: { items: RemovedItem[]; dependencies: string[] };
  withdrawn?: unknown[];
}
export interface PortfolioListing { id: string; name: string; role: "lead" | "viewer" }

const enc = encodeURIComponent;

export const portfolioApi = (c: PortalClient, ctx: Ctx) => {
  const org = bare(ctx.org);
  return {
    list: () => c.request<{ portfolios: PortfolioListing[] }>("GET", `/orgs/${enc(org)}/portfolios`).then((r) => r.portfolios),
    read: (id: string) => c.request<PortfolioData>("GET", `/portfolios/${enc(id)}`),
    review: (id: string, reviewVersion: string) => c.request<{ review: PortfolioReview }>("POST", `/portfolios/${enc(id)}/reviews`, { reviewVersion }).then((r) => r.review),
  };
};

export const CHANGE_LABEL: Record<ChangeKind, string> = {
  added: "New", due_changed: "Date moved", completed: "Completed", reopened: "Reopened", retitled: "Renamed",
};
export const REASON_LABEL: Record<RiskReason, string> = {
  late_blocker: "Blocker is late",
  reopened_blocker: "Blocker was reopened",
  blocker_due_after_dependent: "Blocker is due after the work waiting on it",
};

export function changeLabel(c: ChangeKind, previousDue?: string | null): string {
  if (c === "due_changed") return previousDue && isDay(previousDue) ? `Date moved (was ${shortDay(previousDue)})` : "Date moved";
  return CHANGE_LABEL[c];
}

export function ownerLabel(o: DecisionOwner): string {
  const who = o.name ?? "Unknown person";
  return o.source === "project_lead" ? `${who} (project lead)` : `${who} (portfolio lead; the project has none)`;
}

export interface PortfolioRow {
  key: string;
  item: PortfolioItem;
  projectName: string;
  status: "done" | "late" | "open";
  /** Titles of the commitments this one waits on. */
  waitsOn: string[];
  /** Titles of the work that waits on this one. */
  blocks: string[];
  changes: string[];
  /** Risks this item causes as a blocker; the table says why and who decides. */
  causes: { reasons: string[]; owner: string; dependentTitle: string }[];
  /** True when this item waits on something at risk. */
  exposed: boolean;
}

const rowKey = (kind: string, id: string) => `${kind}:${id}`;

/** The table rows, one per live shared item, in project then due-date order. */
export function buildRows(data: PortfolioData): PortfolioRow[] {
  const byShare = new Map(data.items.map((i) => [i.shareId, i]));
  const byItem = new Map(data.items.map((i) => [rowKey(i.kind, i.itemId), i]));
  const projectName = (id: string) => data.projects.find((p) => p.id === id)?.name ?? "Project";
  const risks = data.risks ?? [];
  const titleOf = (kind: ItemKind, id: string) => byItem.get(rowKey(kind, id))?.title ?? "an item that is not shared";
  const rows = data.items.map((item): PortfolioRow => {
    const waits = data.dependencies.filter((d) => d.dependentKind === item.kind && d.dependentId === item.itemId);
    const blocks = data.dependencies.filter((d) => d.shareId === item.shareId);
    const mine = risks.filter((r) => r.blockerItemId === item.itemId);
    return {
      key: rowKey(item.kind, item.itemId),
      item,
      projectName: projectName(item.projectId),
      status: item.done ? "done" : item.late ? "late" : "open",
      waitsOn: waits.map((d) => byShare.get(d.shareId)?.title ?? "a commitment that is no longer shared"),
      blocks: blocks.map((d) => titleOf(d.dependentKind, d.dependentId)),
      changes: (item.changes ?? []).map((c) => changeLabel(c, item.previousDue)),
      causes: mine.map((r) => ({
        reasons: r.reasons.map((x) => REASON_LABEL[x]),
        owner: ownerLabel(r.decisionOwner),
        dependentTitle: titleOf(waitsKind(data, r.dependencyId), r.dependentItemId),
      })),
      exposed: risks.some((r) => r.dependentItemId === item.itemId),
    };
  });
  const order = new Map(data.projects.map((p, i) => [p.id, i]));
  return rows.sort(
    (a, b) =>
      (order.get(a.item.projectId) ?? 0) - (order.get(b.item.projectId) ?? 0) ||
      (a.item.due ?? "9999-12-31").localeCompare(b.item.due ?? "9999-12-31") ||
      a.item.title.localeCompare(b.item.title),
  );
}

function waitsKind(data: PortfolioData, dependencyId: string): ItemKind {
  return data.dependencies.find((d) => d.id === dependencyId)?.dependentKind ?? "milestone";
}

export interface PortfolioMarker { key: string; shareId: string; title: string; offset: number; done: boolean; late: boolean; atRisk: boolean; changed: boolean; due: string }
export interface PortfolioLane { projectId: string; name: string; markers: PortfolioMarker[]; undated: PortfolioRow[] }
export interface PortfolioTimeline { start: string; days: number; todayOffset: number; weeks: { date: string; offset: number; label: string }[]; lanes: PortfolioLane[] }

export const MAX_PORTFOLIO_DAYS = 104 * 7;
const dayNumber = (day: string): number => { const [y, m, d] = day.split("-").map(Number); return Date.UTC(y, m - 1, d) / 86_400_000; };

/** One lane per project over a shared date axis. Items without a date stay off the axis and are listed under their lane. */
export function buildPortfolioTimeline(data: PortfolioData, rows: PortfolioRow[], today: string): PortfolioTimeline {
  const dated = rows.filter((r) => isDay(r.item.due));
  const days = [...dated.map((r) => r.item.due as string), today].sort();
  const last = days[days.length - 1];
  let start = weekStart(days[0]);
  // Work that goes back further than fits: what is still to come goes first, then the past as far as there is room, and always today.
  if (dayNumber(last) - dayNumber(start) + 8 > MAX_PORTFOLIO_DAYS) start = [start, [weekStart(addDays(today, -7)), addDays(last, 8 - MAX_PORTFOLIO_DAYS)].sort()[0]].sort()[1];
  const span = Math.min(MAX_PORTFOLIO_DAYS, Math.max(14, dayNumber(last) - dayNumber(start) + 8));
  const offsetOf = (day: string) => Math.min(span - 1, Math.max(0, dayNumber(day) - dayNumber(start)));
  const weeks = [];
  for (let off = 0; off < span; off += 7) { const date = addDays(start, off); weeks.push({ date, offset: off, label: shortDay(date) }); }
  const lanes = data.projects.map((p): PortfolioLane => {
    const mine = rows.filter((r) => r.item.projectId === p.id);
    return {
      projectId: p.id,
      name: p.name,
      markers: mine.filter((r) => isDay(r.item.due)).map((r) => ({
        key: r.key, shareId: r.item.shareId, title: r.item.title, offset: offsetOf(r.item.due as string), done: r.item.done, late: r.status === "late",
        atRisk: r.causes.length > 0 || r.exposed, changed: r.changes.length > 0, due: r.item.due as string,
      })),
      undated: mine.filter((r) => !isDay(r.item.due)),
    };
  });
  return { start, days: span, todayOffset: offsetOf(today), weeks, lanes };
}

/** What a lead wants first: how many things are at risk, and how many changed since the last review. */
export function summarize(data: PortfolioData): { atRisk: number; changed: number; removed: number } {
  return {
    atRisk: new Set((data.risks ?? []).map((r) => r.dependencyId)).size,
    changed: data.items.filter((i) => (i.changes ?? []).length > 0).length,
    removed: data.removedSince?.items.length ?? 0,
  };
}
