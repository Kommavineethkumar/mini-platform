// The next one: a team that meets again goes from a session that has ended straight to the one after it. "Start the next one", beside
// "Start again", lists a session of the same name and kind that votes by the same rules (duplicate.ts) and opens it; its empty
// board then offers what this one left to do (lastTime.ts). Once a next one is listed, started by a teammate or planned on the
// Schedule, the button opens that one instead, so a team does not end up in two.
import { copyBase } from "./duplicate";
import { defaultTitle, fold, KIND_LABEL, SESSION_ID, sessionProblem, type Kind, type Opening, type SessionInfo } from "./model";

export const START_NEXT = "Start the next one";
export const OPEN_NEXT = "Open the next one";
export const NEXT_FAILED = "The next session could not be started";
export const NEXT_NO_RULES = "This session is new, but the lanes and voting rules of the last one could not be copied. Set them here. Voting is under More.";

/** Whether Creative named the session itself, by its kind and the day ("Meeting · Dec 17"). */
export const givenTitle = (title: string): boolean => Object.values(KIND_LABEL).some((k) => title.startsWith(`${k} · `));

/** The name of the session after this one: the same, or today's where the name was the day. */
export const nextTitle = (title: string, kind: Kind, now = Date.now()): string => (givenTitle(title) ? defaultTitle(kind, now) : copyBase(title));

/** The first session after this one with its name and kind, as an opening; null when none is listed. */
export function nextSession(sessions: Iterable<{ id: string; value: SessionInfo }>, of: Opening, now = Date.now()): Opening | null {
  const all = [...sessions].filter((e) => SESSION_ID.test(e.id) && sessionProblem(e.value) === null);
  const held = (s: SessionInfo) => s.starts ?? s.at, mine = all.find((e) => e.id === of.session)?.value;
  const after = of.starts ?? (mine ? held(mine) : now), title = fold(copyBase(of.title));
  const next = all.filter((e) => e.id !== of.session && e.value.kind === of.kind && held(e.value) > after && fold(copyBase(e.value.title)) === title)
    .sort((a, b) => held(a.value) - held(b.value) || (a.id < b.id ? -1 : 1))[0];
  if (!next) return null;
  const { title: named, kind, starts, ends } = next.value;
  return { session: next.id, title: named, kind, ...(starts !== undefined && ends !== undefined ? { starts, ends } : {}) };
}
