// The guests of an organisation and what each can open (guests.ts has the rules): read when somebody who runs it asks, kept nowhere.
import { computed, signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { HostError, api, explain } from "../api/client";
import { teamScope } from "./aboutStore";
import { membersOf } from "./firstDayStore";
import { endDone, guestsIn, placesOf, type Guest, type Place, type Stay } from "./guests";
import { bare } from "./inboxLogic";
import { contexts, toast } from "./store";
import { accessTurn } from "./whoCanSeeStore";

/** The organisation in front, for whoever runs it. The Portal lets nobody else read, or change, every place in it. */
export const guestsScope = computed<CollabScope | null>(() => {
  const s = teamScope.value, a = contexts.value?.accounts.find((x) => x.id === s?.account);
  const role = a?.orgs.find((o) => bare(o.id) === bare(s?.orgId ?? ""))?.role;
  return s && (role === "owner" || role === "admin") ? s : null;
});
export const guestsSheet = signal<CollabScope | null>(null);
export function openGuests(): void { guestsSheet.value = guestsScope.peek(); }
export const closeGuests = (): void => { guestsSheet.value = null; };

const enc = encodeURIComponent, AT_ONCE = 6;
const pathOf = (p: Place) => `${p.kind === "project" ? "projects" : "workspaces"}/${enc(p.id)}/members`;

/** Read who the guests are, then the list of every place, a few at a time. With no guest, no place is read. Any failure is thrown: a
 *  list that is missing would say that a guest is in fewer places than they are. */
export async function readGuests(scope: CollabScope): Promise<Guest[]> {
  const get = (path: string) => api.portal<unknown>(scope.account ?? "", "GET", path), org = bare(scope.orgId ?? "");
  const [guests, leaving] = await Promise.all([get(`orgs/${enc(org)}/members?role=guest`).then(membersOf), get(`orgs/${enc(org)}/members?status=offboarding`).then(membersOf)]);
  const gone = new Set(leaving.map((m) => m.userId));
  if (!guests.some((g) => !gone.has(g.userId))) return [];
  const places = placesOf(await get("me"), org), lists: { place: Place; members: ReturnType<typeof membersOf> }[] = new Array(places.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, places.length) }, async () => {
    while (next < places.length) {
      const i = next++, place = places[i];
      // Deleted a moment ago: nobody is in it any more.
      lists[i] = { place, members: await get(pathOf(place)).then(membersOf, (e: unknown) => { if (e instanceof HostError && e.status === 404) return []; throw e; }) };
    }
  }));
  return guestsIn(guests, gone, lists);
}

/** Take a guest out of these places, say so, and offer to put them back as they were. Whatever happens, the list is read again. */
export async function endStays(scope: CollabScope, g: Guest, ends: readonly Stay[]): Promise<void> {
  const account = scope.account ?? "", done: Stay[] = [];
  const back = async () => { for (const s of done) await api.portal(account, "POST", pathOf(s.place), { userId: g.id, role: s.role }); };
  const undo = () => { void back().then(() => { toast(`${g.name} has the access they had before`); }, (e) => { toast(explain(e), { icon: "warn" }); }).finally(() => { accessTurn.value++; }); };
  let why: string | null = null;
  try { for (const s of ends) { await api.portal(account, "DELETE", `${pathOf(s.place)}/${enc(g.id)}`); done.push(s); } } catch (e) { why = explain(e); }
  accessTurn.value++;
  // Ending access is not taken back because a later part of it failed: what is over stays over, and what is not is said.
  if (why) toast(done.length ? `${endDone(g, done)}, and not out of the rest. ${why}` : why, { icon: "warn" });
  else toast(endDone(g, done), { action: "Undo", undo: true, onAction: undo });
}
