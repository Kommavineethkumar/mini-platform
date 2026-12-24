// Who has not answered a poll or written in a look back yet, for whoever asked (docs/design/collaboration-framework.md, "A poll for
// everyone" and "A look back"). Pure.
//
// It counts the people the place itself lists who can answer: a viewer or a guest can not, and somebody who only runs the
// organisation was not asked by name. Without those lists nothing is said, since "everyone" would be a guess.
import type { CollabScope } from "@mini/types";
import type { Looked } from "@mini/types/lookBacks";
import type { Counted } from "@mini/types/teamPolls";
import { namesOf, whoSees, type Lists } from "./whoCanSee";

const listed = new Intl.ListFormat("en");
/** More names than this are a number. */
const NAMED = 3;

export interface Asked { id: string; name: string }

/** Everybody but this person who can answer in the place. A project with nobody else added to it is open to its workspace. */
export function whoCanAnswer(lists: Lists, scope: CollabScope): Asked[] {
  const me = scope.self?.id, own = lists.project?.some((m) => m.userId !== me) ? lists.project : lists.workspace;
  const here = new Set((own ?? []).map((m) => m.userId));
  return whoSees(lists, namesOf(scope), null, true).people.flatMap((p) => (p.id !== me && p.reach === "change" && here.has(p.id) ? [{ id: p.id, name: p.name }] : []));
}

/** "Ben and Vic have not answered yet.", or that everyone has. Empty when there is nobody else to wait for. */
export function waitsWords(c: Counted, asked: readonly Asked[], me: string | undefined): string {
  if (!c.tally.open || !asked.length) return "";
  return waitWords(new Set(c.tally.picked.flat()), asked, me, "answered");
}

/** "Ben and Vic have not written yet." Nothing while nobody has written, since the look back says that itself. */
export function writesWords(l: Looked, asked: readonly Asked[], me: string | undefined): string {
  return l.open && asked.length && l.people.length ? waitWords(new Set(l.people), asked, me, "written") : "";
}

function waitWords(said: ReadonlySet<string>, asked: readonly Asked[], me: string | undefined, did: "answered" | "written"): string {
  const wait = asked.filter((p) => !said.has(p.id));
  if (!wait.length) return me && !said.has(me) ? `Everyone else has ${did}.` : `Everyone has ${did}.`;
  const who = wait.length > NAMED ? `${wait.length} people` : listed.format(wait.map((p) => p.name));
  return `${who} ${wait.length === 1 ? "has" : "have"} not ${did} yet.`;
}
