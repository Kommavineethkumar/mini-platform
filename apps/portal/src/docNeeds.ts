// Reviews of shared documents that wait for this person, for Home's "Needs you": one they were asked for, one that is ready for
// another look, and one of their own that came back with changes to make, that everybody agrees on, or that somebody has not looked at
// in a few working days. Each opens at that document in its project.
//
// The Portal has no list of them, so each project's round is read (docRoundApi.ts), and a document only when its round names this
// person. It reads when Home shows, when the person comes back to the window, and, for the projects concerned, when a round changes.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { ReviewDetail } from "./docReview";
import { askedLine, LATE_DAYS, lateOf, workDaysSince } from "./docFinish";
import { agreed, asksIn, waitsFor, whoWords, type Room, type Standing } from "./docRound";
import { readRoom, readStanding, type ReviewTeam } from "./docRoundApi";
import { useRoundNews } from "./docRoundLive";
import * as api from "./portal";
import type { Session } from "./session";
import { bare } from "./util";
import { useReturn } from "./waiting";

export interface DocNeed {
  /** The review, and the project it is in. */
  id: string; project: string; title: string;
  why: "asked" | "again" | "changes" | "done" | "late";
  /** Asked again today or lately, by somebody who still waits. */
  reminded?: boolean;
  /** Who asks, who wants the changes, who agreed, or who has not looked. */
  who: string;
  /** More than one of them. */
  many?: boolean;
  /** What was changed, or what needs to change, in that person's words. */
  line?: string;
  at: number;
  revision: number;
  /** The day it was asked for. */
  day?: string;
}

/** What a document asks of this person, or null when it is somebody else's turn. */
export function needOf(d: ReviewDetail, st: Standing, me: string, project: string, now = Date.now()): DocNeed | null {
  const { ask } = st;
  if (!ask || st.closed) return null;
  const base = { id: d.review.id, project, title: d.review.title, revision: st.latest };
  if (waitsFor(st, me)) {
    const mine = st.reviewers.find((r) => r.id === me), before = mine?.seen;
    // To somebody who looked before, a new revision is only offered once its author says that it is ready.
    if (before && !st.told) return null;
    return { ...base, why: before ? "again" : "asked", who: ask.by.name, at: mine?.reminded ?? mine?.since ?? ask.at, ...(mine?.reminded ? { reminded: true } : {}), ...(ask.ready?.rev === st.latest ? { line: ask.ready.line } : {}), ...(ask.day ? { day: ask.day } : {}) };
  }
  if (ask.by.id !== me) return null;
  const want = st.reviewers.filter((r) => r.id !== me && r.look?.says === "changes");
  if (!want.length) {
    // The end of it is the asker's own: everybody agrees, or somebody has been quiet for some working days since they last heard of it.
    if (agreed(st)) return { ...base, why: "done", who: whoWords(st.reviewers.filter((r) => r.asked)), many: st.reviewers.filter((r) => r.asked).length > 1, at: Math.max(...st.reviewers.map((r) => r.look?.at ?? 0)) };
    const late = lateOf(st, me, now).filter((r) => !r.reminded || workDaysSince(r.reminded, now) >= LATE_DAYS);
    return late.length ? { ...base, why: "late", who: whoWords(late), at: Math.min(...late.map((r) => r.reminded ?? r.since ?? ask.at)), many: late.length > 1, ...(late.length === 1 && late[0] ? { line: `${askedLine(late[0], now)}.` } : {}) } : null;
  }
  const said = want.map((r) => r.look?.line).filter((l): l is string => !!l);
  return { ...base, why: "changes", who: whoWords(want), at: Math.max(...want.map((r) => r.look?.at ?? 0)), ...(want.length === 1 && said[0] ? { line: said[0] } : {}) };
}

/** The documents with a round that may concern this person: it names them, or it is theirs. */
export function roundsFor(room: Room, me: string): string[] {
  // Which round counts is only known with the document; here any of them may bring it in.
  return [...new Set(asksIn(room).filter(({ ask: a }) => a.closed === undefined && (a.by.id === me || a.people.some((p) => p.id === me))).map((a) => a.review))];
}

/** Projects read for one person, and how many at once. */
const PROJECTS_MAX = 40, AT_ONCE = 4;
export interface DocNeeds { items: DocNeed[]; /** Something could not be read: nobody may say that nothing waits. */ failed: boolean }

export async function readDocNeeds(teams: readonly ReviewTeam[]): Promise<DocNeeds> {
  const items: DocNeed[] = [], queue = teams.slice(0, PROJECTS_MAX);
  let failed = false;
  const one = async (t: ReviewTeam) => {
    const room = await readRoom(t);
    for (const review of roundsFor(room, t.me.id)) {
      let d: ReviewDetail;
      try { d = await api.documentReview(review); }
      // A document that was deleted or is no longer this person's waits for nobody.
      catch (e) { if ((e as { status?: number }).status === 404) continue; throw e; }
      if (d.review.id !== review || bare(d.review.projectId) !== t.project) continue;
      const need = needOf(d, await readStanding(t, d, room), t.me.id, t.project);
      if (need) items.push(need);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let t = queue.shift(); t; t = queue.shift()) try { await one(t); } catch (e) { if ((e as { status?: number }).status !== 404) failed = true; }
  }));
  return { items: items.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)), failed };
}

export const teamsOf = (s: Session): ReviewTeam[] => s.org.workspaces.flatMap((w) => w.projects.map((p) =>
  ({ account: s.account, org: bare(s.org.id), workspace: bare(w.id), project: bare(p.id), me: { id: bare(s.me.user.id), name: s.me.user.name } })));

/** What waits, read when Home shows and when the person comes back. A read that fails keeps what was known. */
export function useDocNeeds(s: Session): DocNeeds {
  const [needs, set] = useState<DocNeeds>({ items: [], failed: false });
  const teams = teamsOf(s), key = JSON.stringify(teams), now = useRef(teams), turn = useRef(0), at = useRef(0);
  now.current = teams;
  const reading = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    at.current = Date.now(); reading.current++;
    const got = await api.withFreshPortalReads(() => readDocNeeds(now.current)).finally(() => { reading.current--; });
    if (mine === turn.current) set((was) => (got.failed ? { items: got.items.length ? got.items : was.items, failed: true } : got));
  }, []);
  // Only the projects a change was in are read again; the rows of the others stay as they are.
  const some = useCallback(async (projects: ReadonlySet<string>) => {
    const mine = turn.current, got = await api.withFreshPortalReads(() => readDocNeeds(now.current.filter((t) => projects.has(t.project))));
    // A read of all that began meanwhile has it too.
    if (mine !== turn.current) return;
    if (!got.failed) set((was) => ({ ...was, items: [...was.items.filter((i) => !projects.has(i.project)), ...got.items].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)) }));
  }, []);
  // One after the other, so that an older answer never comes last.
  const line = useRef(Promise.resolve());
  useRoundNews({ account: s.account, org: bare(s.org.id) }, (projects) => { if (projects && !reading.current) line.current = line.current.then(() => some(projects)); else void load(); });
  useEffect(() => { void load(); return () => { turn.current++; }; }, [key]);
  // Coming back is said twice, by the window and by the shell.
  useReturn(() => { if (Date.now() - at.current > 5000) void load(); });
  return needs;
}
