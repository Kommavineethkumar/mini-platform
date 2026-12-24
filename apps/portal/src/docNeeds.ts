// Reviews of shared documents that wait for this person, for Home's "Needs you": one they were asked for, one that is ready for
// another look, and one of their own that came back with changes to make. Each opens at that document in its project.
//
// The Portal has no list of them, so each project's round is read (docRoundApi.ts), and a document only when its round names this
// person. Nothing tells this page that a round changed: it reads when Home shows and when the person comes back to the window.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { ReviewDetail } from "./docReview";
import { asksIn, waitsFor, whoWords, type Room, type Standing } from "./docRound";
import { readRoom, readStanding, type ReviewTeam } from "./docRoundApi";
import * as api from "./portal";
import type { Session } from "./session";
import { bare } from "./util";
import { useReturn } from "./waiting";

export interface DocNeed {
  /** The review, and the project it is in. */
  id: string; project: string; title: string;
  why: "asked" | "again" | "changes";
  /** Who asks, or who wants the changes. */
  who: string;
  /** What was changed, or what needs to change, in that person's words. */
  line?: string;
  at: number;
  revision: number;
  /** The day it was asked for. */
  day?: string;
}

/** What a document asks of this person, or null when it is somebody else's turn. */
export function needOf(d: ReviewDetail, st: Standing, me: string, project: string): DocNeed | null {
  const { ask } = st;
  if (!ask || st.closed) return null;
  const base = { id: d.review.id, project, title: d.review.title, revision: st.latest };
  if (waitsFor(st, me)) {
    const before = st.reviewers.find((r) => r.id === me)?.seen;
    // To somebody who looked before, a new revision is only offered once its author says that it is ready.
    if (before && !st.told) return null;
    return { ...base, why: before ? "again" : "asked", who: ask.by.name, at: ask.at, ...(ask.ready?.rev === st.latest ? { line: ask.ready.line } : {}), ...(ask.day ? { day: ask.day } : {}) };
  }
  if (ask.by.id !== me) return null;
  const want = st.reviewers.filter((r) => r.id !== me && r.look?.says === "changes");
  if (!want.length) return null;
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
  const load = useCallback(async () => {
    const mine = ++turn.current;
    at.current = Date.now();
    const got = await api.withFreshPortalReads(() => readDocNeeds(now.current));
    if (mine === turn.current) set((was) => (got.failed ? { items: got.items.length ? got.items : was.items, failed: true } : got));
  }, []);
  useEffect(() => { void load(); return () => { turn.current++; }; }, [key]);
  // Coming back is said twice, by the window and by the shell.
  useReturn(() => { if (Date.now() - at.current > 5000) void load(); });
  return needs;
}
