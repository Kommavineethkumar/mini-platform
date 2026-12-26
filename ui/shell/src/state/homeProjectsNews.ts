// "Your projects" on the home page (frame/HomeProjects.tsx, docs/design/home.md): which of the person's projects have something for
// them since they were last in each. Pure: no signals, no DOM, no storage. Which things changed is homeVisit.ts.
// Everything is read from rows Mini already has (the sidebar's, and those of "Right now"), so nothing is fetched and no app is asked.
//
// What is news: a row of "Right now" the project holds, and a thing whose app says it changed. Not news: a time from before the mark or
// from when the thing was last in front of the person, a page (its time is when it was last looked at), a Board task (its time is
// when it is due) and a thing with a set time. Putting a thing in is the person's own doing, so it is no news by itself.
import { entryTitle, STATE_WORDS, type NowList, type NowRow } from "./home";
import { isWorkOf } from "./homeProject";
import type { Look } from "./homeTeam";
import { changesIn, seenAt } from "./homeVisit";
import { stripesOf, type Project, type Stripe } from "./projects";
import type { SbEntry } from "./sidebarModel";

/** Projects in sight before "Show more". */
export const PROJECTS_SHOWN = 4;
/** Changed things a row names. */
export const NAMED = 2;

export interface ProjectNews {
  project: Project;
  /** "Waiting on you: Approve the budget · 1 changed". */
  words: string;
  /** The newest change; 0 when no row says when. */
  at: number;
  /** The apps it is in, for the band. */
  apps: Stripe[];
  waits: boolean;
  /** There is more than what waits, so "Mark as seen" has something to do. */
  clears: boolean;
}

export interface NewsInput {
  projects: readonly Project[];
  entries: readonly SbEntry[];
  now: NowList;
  /** The mark of each project, by its id. Without one nothing in it is news. */
  marks: Readonly<Record<string, Look>>;
  /** When each thing (`thingKey`) was last in front of the person. */
  front: Look | null;
  time: number;
  /** The row a request belongs to, and what it asks. */
  asks(r: Extract<NowRow, { kind: "request" }>): { entry: SbEntry | undefined; words: string };
}

interface Bit { appId: string; title: string; at: number }
const KINDS = ["needs", "stopped", "done", "working", "changed", "new"] as const;
type Kind = (typeof KINDS)[number];
/** The kinds that are said by their count alone: what comes after the first. */
const COUNT: Record<Kind, string> = { needs: "waiting on you", stopped: "stopped early", done: "finished", working: "working", changed: "changed", new: "new" };

function wordsOf(bits: Record<Kind, Bit[]>): string {
  const first = KINDS.slice(0, 4).find((k) => bits[k].length) as Exclude<Kind, "changed" | "new"> | undefined;
  const counts = KINDS.filter((k) => k !== first && bits[k].length).map((k) => `${bits[k].length} ${COUNT[k]}`).join(", ");
  if (first) {
    const [one, ...more] = bits[first];
    return [`${STATE_WORDS[first]}: ${one?.title}${more.length ? ` and ${more.length} more` : ""}`, counts].filter(Boolean).join(" · ");
  }
  const names = [...bits.changed, ...bits.new].sort((a, b) => b.at - a.at).slice(0, NAMED).map((b) => b.title);
  return `${counts}: ${names.join(", ")}`;
}

/** The projects with something to say: the ones that wait on the person first, then by the newest change. */
export function projectsNews(i: NewsInput): ProjectNews[] {
  return i.projects.flatMap((project): ProjectNews[] => {
    const from = project.items.length ? i.marks[project.id]?.from : undefined;
    if (from === undefined) return [];
    const bits: Record<Kind, Bit[]> = { needs: [], stopped: [], done: [], working: [], changed: [], new: [] };
    for (const r of i.now.rows) {
      if (r.kind === "request") {
        const { entry, words } = i.asks(r);
        if (entry && !entry.private && !entry.redacted && isWorkOf(project, entry)) bits.needs.push({ appId: entry.appId, title: words, at: r.at });
      } else if (r.kind !== "live" && r.kind !== "soon" && isWorkOf(project, r.entry)) {
        // What waits is said until it is answered. The rest is news once, also a run, which is seen in its chat.
        const e = r.entry, seen = Math.max(seenAt(i.front, e), e.parentId ? seenAt(i.front, { appId: e.appId, id: e.parentId }) : 0);
        if (r.kind === "needs" || (r.at > from && r.at > seen)) bits[r.kind].push({ appId: e.appId, title: entryTitle(e), at: r.at });
      }
    }
    for (const { e, at, fresh } of changesIn(project, from, { ...i, covers: i.now.covers })) bits[fresh ? "new" : "changed"].push({ appId: e.appId, title: entryTitle(e), at });
    const all = KINDS.flatMap((k) => bits[k]);
    if (!all.length) return [];
    return [{
      project, words: wordsOf(bits), at: Math.min(i.time, Math.max(...all.map((b) => b.at))), apps: stripesOf({ items: all }),
      waits: bits.needs.length > 0, clears: all.length > bits.needs.length,
    }];
  }).sort((a, b) => Number(b.waits) - Number(a.waits) || b.at - a.at);
}

/** Inside a project, one line for the others: "New in Pricing and 2 other projects", and the one with the newest change. */
export function elsewhere(news: readonly ProjectNews[], here: string): { words: string; id: string } | null {
  const others = news.filter((n) => n.project.id !== here).sort((a, b) => b.at - a.at), first = others[0]?.project, more = others.length - 1;
  return first ? { id: first.id, words: `New in ${first.name}${more > 0 ? ` and ${more} other ${more === 1 ? "project" : "projects"}` : ""}` } : null;
}
