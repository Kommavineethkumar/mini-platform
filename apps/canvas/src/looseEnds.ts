// The loose ends of a workshop on a team's board (OutcomesPanel.tsx "Nothing came of these yet"): what people voted for that has become
// no task and no question. Votes are read where they are already kept: the frozen result of the board's last published workshop
// (workshop.ts), a dot vote whose votes are shown (vote.ts), and the count on the last line of a note that came from Creative. While a
// workshop's vote is closed and nothing is published yet, the workshop itself is where its tasks are made, so the list only leads there.
//
// An idea of a workshop is no shape, but its task is kept in the same room of links, under the idea's own id: two people who press at
// once then make one task, as they do from a sticky. Pure: no DOM, no host.
import { taskWords, TITLE_MAX, NOTES_MAX, type NewTask, type ShapeTask } from "./boardTasks";
import type { ThreadView } from "./feedback";
import { votesOf, withoutVotes } from "./handoff";
import { isBox, type Doc, type Shape, type ShapeId } from "./model";
import { ownSession, readSession, type Session, type Stored } from "./workshop";

/** The most that is offered at once: the top of a vote, not all of it. */
export const LEADS_MAX = 5;

/** The workshop an idea's id names, `i:<session>:<draft>`, or null for a shape's id, which has two parts. */
export const ideaSession = (id: string): string | null => /^i:([a-z0-9]{12}):[a-z0-9]{12}$/.exec(id)?.[1] ?? null;
/** What the workshop with this id was called, while it is still kept. */
export function workshopName(entries: readonly Stored<unknown>[], id: string): string {
  for (const e of entries) { const s = ownSession(e); if (s?.id === id) return oneLine(s.title); }
  return "";
}

export interface Lead {
  /** The shape, or the idea of a workshop: what its task is linked to. */
  key: ShapeId;
  title: string; votes: number;
  /** The workshop it was an idea of; null for a shape on the board. */
  workshop: string | null;
  /** The task it would become, for nobody yet. */
  input: NewTask;
}

const oneLine = (a: string): string => a.replace(/\s+/g, " ").trim();
const same = (a: string): string => oneLine(a).toLowerCase();

export function leadsOf(o: {
  doc: Doc; workshop: readonly Stored<unknown>[];
  /** The dots on each shape, while a dot vote's votes are shown. */
  dots: ReadonlyMap<ShapeId, number> | null;
  links: ReadonlyMap<ShapeId, ShapeTask>; views: readonly ThreadView[];
}): Lead[] {
  // A question pinned to a sticky is about that sticky. One about a whole frame says nothing of the notes in it.
  const asked = new Set(o.views.flatMap((v) => (v.value.ask && v.value.shape ? [v.value.shape] : [])));
  const session = readSession(o.workshop), over = session?.stage === "published" ? session : null;
  const top: Lead[] = [];
  const add = (key: ShapeId, words: { title: string; notes: string }, votes: number, workshop: string | null) => {
    if (votes < 1 || !words.title) return;
    const notes = [words.notes, workshop ? `From the workshop “${workshop}”.` : ""].filter(Boolean).join("\n\n").slice(0, NOTES_MAX);
    top.push({ key, title: words.title, votes, workshop, input: { title: words.title.slice(0, TITLE_MAX), ...(notes ? { notes } : {}) } });
  };
  for (const r of over?.results ?? []) if (r.idea !== over?.decision?.idea) add(r.idea as ShapeId, taskWords({ kind: "sticky", text: r.text } as Shape), r.votes, oneLine(over?.title ?? ""));
  for (const [id, s] of o.doc) {
    if (!isBox(s) || s.kind === "frame" || s.hidden) continue;
    const kept = s.kind === "sticky" ? votesOf(s.text ?? "") : 0, votes = o.dots?.get(id) ?? kept;
    if (votes) add(id, taskWords(kept ? { ...s, text: withoutVotes(s.text ?? "") } : s), votes, null);
  }
  // A follow-up in an idea's own words is that idea's task, wherever it was made.
  const made = new Set([...[...o.links.values()].map((l) => l.title), ...(over?.publication?.tasks ?? []).map((t) => t.title), ...(over?.decision ? [over.decision.title] : [])].map(same));
  // The top of the vote first and what came of it after: dealing with one never brings the next one up in its place.
  return top.sort((a, b) => b.votes - a.votes).slice(0, LEADS_MAX).filter((l) => !o.links.has(l.key) && !asked.has(l.key) && !made.has(same(l.title)));
}

/** The workshop whose vote is closed and which has published nothing: its own last step makes the tasks. */
export function undecided(entries: readonly Stored<unknown>[]): Session | null {
  const s = readSession(entries);
  return s?.stage === "decide" ? s : null;
}
