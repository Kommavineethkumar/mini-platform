// Bringing somebody into a team's workspace: the way to the Portal's own invite dialog, and the line on Home for a person who is the
// only one there. Nothing is sent from here. Who comes, as what and for how long is picked in the Portal, which makes the invite.
import { computed, signal } from "@preact/signals";
import { mayInvite, placeOf, readInvited } from "./comingStore";
import { PORTAL_APP, bare } from "./inboxLogic";
import { activeTeamScope } from "./itemDiscussions";
import { offerKnown } from "./starters";
import { appById, connection, openView } from "./store";
import { alone } from "./teamSize";

/** An owner or admin of the organisation, in one of its workspaces, with the Portal here and in reach. */
export const canInvite = computed(() => {
  const s = activeTeamScope.value;
  return s?.kind === "workspace" && !!s.self && mayInvite(s) && connection.value === "online" && appById.value.get(PORTAL_APP)?.enabled === true;
});
/** Bring up the Portal's invite dialog with this workspace ticked, and `mail` as the one it is for. False when it did not open. */
export function openInvite(mail?: string): boolean {
  const s = activeTeamScope.peek();
  if (!s || !canInvite.peek()) return false;
  return openView({ appId: PORTAL_APP, viewId: "main", params: { section: "members", workspace: bare(s.workspaceId), invite: String(Date.now()), ...(mail ? { mail } : {}) } }) !== null;
}

// ------------------------------------------------------------------ on Home

const KEY = "mini.invite.no.v1", KEPT = 100;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const read = (): string[] => { try { const v: unknown = JSON.parse(ls?.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v.filter((i): i is string => typeof i === "string") : []; } catch { return []; } };
/** The places this person said "Not now" in, on this computer. */
const no = signal<readonly string[]>(read());
/** The place whose invites were read, and whether one of theirs still waits for its person. */
const asked = signal<{ place: string; waiting: boolean } | null>(null);

/** The workspace in front, while this person is alone in it, has invited nobody and may. */
export const inviteOffer = computed(() => {
  const s = activeTeamScope.value, place = placeOf(s), a = asked.value;
  return s && place && canInvite.value && alone.value && a?.place === place && !a.waiting && !no.value.includes(place) ? s : null;
});
export function noInviteNow(): void {
  const place = placeOf(activeTeamScope.peek());
  if (!place) return;
  no.value = [...new Set([...read(), ...no.peek(), place])].slice(-KEPT);
  try { ls?.setItem(KEY, JSON.stringify(no.peek())); } catch { /* kept for this window */ }
}
/** Read whom this person invited here. Only for somebody the line could be for. */
export async function lookInvites(): Promise<void> {
  const s = activeTeamScope.peek(), place = placeOf(s);
  if (!s || !place || !canInvite.peek() || !alone.peek() || no.peek().includes(place)) return;
  try {
    const waiting = (await readInvited(s)).length > 0;
    // Starting an empty place with a set comes first, so this line does not show for a moment before it.
    await offerKnown();
    if (place === placeOf(activeTeamScope.peek())) asked.value = { place, waiting };
  } catch { /* the line waits until it is known */ }
}

/** For tests: forget everything this window holds. */
export function resetInviteForTests(): void { asked.value = null; no.value = read(); }
