// "They finished it" in the island (docs/design/collaboration-framework.md, "Discussions"): what the person handed to a teammate is
// done, and its words. Pure; state/theyFinished.ts feeds it from the discussions' index and draws the entry.
import type { ActivityEventBody } from "@mini/sdk/activities";
import { cut, type Answered } from "./handedLogic";
import { teamLine } from "./homeTeam";
import type { DiscussionEntry } from "./itemDiscussionsLogic";
import type { Actor } from "@mini/types/discussionIndex";

export const DONE_OWNER = "core.theyfinished";
export const DONE_ID = "done";
export const DONE_KEY = `${DONE_OWNER}/${DONE_ID}`;
export const OPEN = "open", OK = "ok";

/** After this long it is no news: the item's discussion says it. */
export const DONE_FOR_MS = 2 * 86_400_000;

/** An item this person had handed over, who settled it and when. */
export interface Finished { entry: DiscussionEntry; who: Actor; via?: string; at: number; resolved: boolean }
/** Its place among the answers of handed.ts, beside the one for having been handed the same item. */
export const doneRef = (place: string, e: Pick<DiscussionEntry, "id">): string => `${place}|${e.id}|done`;

/** What a teammate did with what this person handed over, or null: it is not theirs, not settled, or they settled it themselves. */
export function finishedOf(e: DiscussionEntry, me: string): Finished | null {
  const mine = e.with ? e.with.by.id === me && e.with.to.id !== me : e.done?.from.id === me;
  const end = e.resolved ?? (e.with ? undefined : e.done);
  return mine && end && end.by.id !== me ? { entry: e, who: end.by, ...(end.via ? { via: end.via } : {}), at: end.at, resolved: !!e.resolved } : null;
}
/** What is still news, the newest first. */
export function finishedNow(entries: Iterable<DiscussionEntry>, i: { me: string; place: string; answered: Answered; now: number }): Finished[] {
  const out: Finished[] = [];
  for (const e of entries) {
    const f = finishedOf(e, i.me);
    if (f && i.now - f.at < DONE_FOR_MS && (i.answered[doneRef(i.place, e)] ?? -1) < f.at) out.push(f);
  }
  return out.sort((a, b) => b.at - a.at || (a.entry.id < b.entry.id ? -1 : 1));
}

const words = (f: Finished, title: string): string => {
  const who = `${cut(teamLine(f.who.name, "A teammate"), 40)}${f.via ? ` via ${cut(f.via, 24)}` : ""}`;
  return f.resolved ? `${who} finished ${title}` : `${who} is done with ${title}`;
};
/** One entry, for the newest; how many more there are stands beside it. */
export function finishedActivity(all: readonly [Finished, ...Finished[]], app: string | undefined): Extract<ActivityEventBody, { op: "start" }> {
  const [f] = all, more = all.length - 1;
  return {
    v: 1, op: "start", id: DONE_ID,
    activity: {
      id: DONE_ID, kind: "generic", title: words(f, cut(f.entry.title, 80)), subtitle: [app && `In ${app}`, more && `${more} more`].filter(Boolean).join(" · ") || undefined, icon: "check", priority: "low",
      actions: [{ id: OPEN, label: "Open" }, { id: OK, label: "OK" }],
    },
  };
}
/** The same for a screen reader. */
export const finishedSays = (f: Finished, app: string | undefined): string => `${words(f, cut(f.entry.title, 80))}${app ? ` in ${app}` : ""}.`;
