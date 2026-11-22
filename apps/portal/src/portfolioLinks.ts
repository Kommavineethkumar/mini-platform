// What a project's home says about work in other projects (docs/PORTAL_API.md § Portfolios). Everything here is a view
// over `GET /portfolios/{id}`, the one source of truth: which of a project's items wait on another project's commitment,
// which other projects wait on this one, and who decides when it slips. Nothing is stored or recomputed here, and a
// person who may not read a portfolio containing the project gets no rows (and no hint that one exists).
import { bare } from "./util";

export interface LinkItem { shareId: string; projectId: string; kind: string; itemId: string; title: string; due: string | null; done: boolean; late: boolean }
export interface LinkDependency { id: string; shareId: string; dependentKind: string; dependentId: string; dependentProjectId: string; blockerDone?: boolean; blockerVisible?: boolean }
export interface LinkRisk { dependencyId: string; reasons: string[]; decisionOwner: { name: string | null } }
export interface LinkData {
  portfolio: { id: string; name: string };
  projects: { id: string; name: string }[];
  items: LinkItem[];
  dependencies: LinkDependency[];
  view: "lead" | "limited";
  risks?: LinkRisk[];
}
export interface LinkListing { id: string; name: string; role: string }

/** At most this many portfolios are read for one project home. */
export const MAX_PORTFOLIOS_READ = 8;
export const LINK_LIMIT = 6;

export interface LinkRow {
  key: string;
  portfolioId: string;
  portfolioName: string;
  /** `waits_on`: this project's work waits on someone else's commitment. `blocks`: someone else waits on this project. */
  direction: "waits_on" | "blocks";
  /** The commitment on the other side: title, project and date; the title is `null` when that commitment is no longer shared. */
  otherTitle: string | null;
  otherProject: string;
  due: string | null;
  done: boolean;
  late: boolean;
  /** Lead view only: the reasons the link is at risk, and who decides what happens next. */
  reasons: string[];
  owner: string | null;
}

const REASON: Record<string, string> = {
  late_blocker: "Blocker is late",
  reopened_blocker: "Blocker was reopened",
  blocker_due_after_dependent: "Blocker is due after the work waiting on it",
};

export function projectLinks(projectId: string, data: LinkData[]): LinkRow[] {
  const pid = bare(projectId);
  const rows: LinkRow[] = [];
  for (const d of data) {
    // A portfolio that does not include this project is not about it.
    if (!d.projects.some((p) => bare(p.id) === pid)) continue;
    const name = (id: string) => d.projects.find((p) => bare(p.id) === bare(id))?.name ?? "Another project";
    const item = (shareId: string) => d.items.find((i) => i.shareId === shareId);
    const risk = new Map((d.risks ?? []).map((r) => [r.dependencyId, r]));
    for (const dep of d.dependencies) {
      const blocker = item(dep.shareId);
      const dependentProject = bare(dep.dependentProjectId);
      const blockerProject = blocker ? bare(blocker.projectId) : null;
      const waitsOn = dependentProject === pid && blockerProject !== pid;
      const blocks = blockerProject === pid && dependentProject !== pid;
      if (!waitsOn && !blocks) continue;
      const r = risk.get(dep.id);
      const other = waitsOn ? blocker : d.items.find((i) => i.kind === dep.dependentKind && i.itemId === dep.dependentId);
      rows.push({
        key: `${d.portfolio.id}:${dep.id}`,
        portfolioId: d.portfolio.id,
        portfolioName: d.portfolio.name,
        direction: waitsOn ? "waits_on" : "blocks",
        otherTitle: other?.title ?? null,
        otherProject: name(waitsOn ? (blockerProject ?? "") : dependentProject),
        due: other?.due ?? null,
        done: waitsOn ? !!(dep.blockerDone ?? blocker?.done) : !!other?.done,
        late: !!other?.late,
        reasons: (r?.reasons ?? []).map((x) => REASON[x] ?? x),
        owner: r ? (r.decisionOwner.name ?? "Unknown person") : null,
      });
    }
  }
  // What is holding this project up first, then what holds others up; open before finished; the latest dates last.
  return rows.sort((a, b) =>
    Number(a.done) - Number(b.done) || Number(b.direction === "waits_on") - Number(a.direction === "waits_on")
    || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.key.localeCompare(b.key));
}

export function linkLine(r: LinkRow): string {
  const what = r.otherTitle ?? "a commitment that is no longer shared";
  const state = r.done ? "done" : r.late ? "late" : r.due ? `due ${r.due}` : "no date";
  return r.direction === "waits_on" ? `Waiting on “${what}” in ${r.otherProject} (${state})` : `${r.otherProject} is waiting on this project for “${what}” (${state})`;
}
