// The org chart from the people directory: who reports to whom, as a tree. Pure data, no UI imports (unit-tested).
import type { Person } from "./types";

export interface ChartNode {
  person: Person;
  reports: ChartNode[];
  /** Everyone below, at any depth. */
  below: number;
}

const byName = (a: Person, b: Person) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.userId.localeCompare(b.userId);

/**
 * Each person's manager among `people`, after dropping what cannot be drawn: a manager who is not in the list, and in a
 * loop (which the portal refuses, but an old row could hold) the link of the loop's first id. Everyone appears once.
 */
export function managerLinks(people: Person[]): Map<string, string> {
  const ids = new Set(people.map((p) => p.userId));
  const up = new Map<string, string>();
  for (const p of people) if (p.managerUserId && p.managerUserId !== p.userId && ids.has(p.managerUserId)) up.set(p.userId, p.managerUserId);
  for (const p of people) {
    const path: string[] = [];
    for (let at: string | undefined = p.userId; at !== undefined; at = up.get(at)) {
      const i = path.indexOf(at);
      if (i >= 0) { up.delete([...path.slice(i)].sort()[0]!); break; }
      path.push(at);
    }
  }
  return up;
}

/** The reporting tree: people with no manager in the list at the top, everyone under their manager, by name. */
export function buildChart(people: Person[]): ChartNode[] {
  const up = managerLinks(people);
  const kids = new Map<string, Person[]>();
  const roots: Person[] = [];
  for (const p of people) {
    const m = up.get(p.userId);
    if (m) kids.set(m, [...(kids.get(m) ?? []), p]);
    else roots.push(p);
  }
  const node = (p: Person): ChartNode => {
    const reports = (kids.get(p.userId) ?? []).sort(byName).map(node);
    return { person: p, reports, below: reports.reduce((n, r) => n + 1 + r.below, 0) };
  };
  return roots.sort(byName).map(node);
}

/** The managers above `id`, nearest first, as drawn (a loop or a missing manager ends the line). */
export function chainAbove(people: Person[], id: string): Person[] {
  const up = managerLinks(people);
  const byId = new Map(people.map((p) => [p.userId, p]));
  const out: Person[] = [];
  for (let m = up.get(id); m !== undefined; m = up.get(m)) out.push(byId.get(m)!);
  return out;
}

/** Ids of everyone who reports to `id`, directly or not. */
export function everyoneBelow(people: Person[], id: string): Set<string> {
  const up = managerLinks(people);
  const out = new Set<string>();
  for (const p of people) {
    for (let m = up.get(p.userId); m !== undefined; m = up.get(m)) {
      if (m === id) { out.add(p.userId); break; }
    }
  }
  return out;
}

/** Who `id` may report to without a loop: everyone but themself and the people below them, by name. */
export function managerChoices(people: Person[], id: string): Person[] {
  const below = everyoneBelow(people, id);
  return people.filter((p) => p.userId !== id && !below.has(p.userId)).sort(byName);
}

/** Does the person match the search: name, email, title or one of their teams. */
export function matches(p: Person, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return [p.name, p.email, p.title, ...(p.teams ?? []).map((t) => t.name)].some((v) => !!v && v.toLowerCase().includes(s));
}

/** With a search, the people to show: those who match and the managers above them, so each match keeps its place. */
export function shownFor(roots: ChartNode[], q: string): Set<string> | null {
  if (!q.trim()) return null;
  const out = new Set<string>();
  const walk = (n: ChartNode): boolean => {
    let hit = matches(n.person, q);
    for (const r of n.reports) hit = walk(r) || hit;
    if (hit) out.add(n.person.userId);
    return hit;
  };
  roots.forEach(walk);
  return out;
}
