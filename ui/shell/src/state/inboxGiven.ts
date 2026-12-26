// What the reader gave teammates or asked them to look at, and still waits for: read when the inbox is open, and again when something happened on the
// team's boards. Nothing here rings, counts on the bell or is read out. The rules are in inboxGivenLogic.ts.
import { computed, effect, signal } from "@preact/signals";
import { api } from "../api/client";
import { inboxItems, inboxOpen, inboxTeam } from "./inbox";
import { parseGiven, type GivenTask } from "./inboxGivenLogic";

const read = signal<{ team: string; tasks: GivenTask[]; more?: boolean }>({ team: "", tasks: [] });
const teamKey = (t: { account: string; org: string } | null): string => (t ? `${t.account}|${t.org}` : "");
/** Of the team the inbox shows. */
export const inboxGiven = computed(() => (read.value.team === teamKey(inboxTeam.value) ? read.value.tasks : []));
/** The list is full, so older tasks are not in it. */
export const inboxGivenMore = computed(() => inboxGiven.value.some((t) => !t.look) && !!read.value.more);

let asked = 0;
/** False when it could not be read: what was there stays. A Portal that does not have this list yet answers that it does not know the path. */
export async function refreshGiven(): Promise<boolean> {
  const team = inboxTeam.peek();
  if (!team) return false;
  const seq = ++asked;
  try {
    const r = await api.portal<{ more?: unknown } | null>(team.account, "GET", `orgs/${encodeURIComponent(team.org)}/tasks/given`, undefined, { cache: "no-store" });
    if (seq === asked) read.value = { team: teamKey(team), tasks: parseGiven(r, team.account, team.org, team.orgName), more: r?.more === true };
    return true;
  } catch { return false; }
}

let wired = false;
/** Safe to call again. */
export function wireGiven(): void {
  if (wired) return;
  wired = true;
  // The rows are read again whenever the team's events say something changed (inbox.ts): this follows them while someone looks.
  effect(() => { if (inboxOpen.value && inboxTeam.value && inboxItems.value) void refreshGiven(); });
}
