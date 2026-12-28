// "Add to an app": opening it (frame/AddToAppDialog.tsx) from the launcher, the island and the command bar, and what those three know
// before it opens. Small, for it is in every window from the start: reading and writing is in addPlaces.ts, loaded when it is needed.
import { effect, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { workspaceOf } from "./collabScope";
import { activeTeamScope } from "./itemDiscussions";
import type { AddPlaces } from "./addPlacesModel";
import { activeWorkspaceId, apps, contexts, eventTaps } from "./store";

/** The workspace in front. `scope` is missing in a personal one, and in a team's while its account is not signed in. */
export interface AddFront { id: string; scope: CollabScope | null; personal: boolean }
export const addFront = (): AddFront | null => {
  const tree = contexts.value, id = activeWorkspaceId.value, scope = activeTeamScope.value;
  return tree && id ? { id, scope: scope && workspaceOf(scope), personal: !scope && tree.local.some((w) => w.id === id) } : null;
};

/** `app` and `table`: a list that was chosen already. `name`: what was typed for it. `n`: which opening it is. */
export interface AddAt { app?: string; table?: string; name?: string; n: number; front: AddFront }
export const addSheet = signal<AddAt | null>(null);
let n = 0;
export function openAdd(how: { app?: string; table?: string; name?: string } = {}): boolean {
  const front = untracked(addFront);
  if (!front) return false;
  addSheet.value = { ...how, front, n: ++n };
  return true;
}
export const closeAdd = (): void => { addSheet.value = null; };

/** Where something can be added, as last read for this workspace. */
export const placesHere = signal<(AddPlaces & { id: string }) | null>(null);
/** The same for the workspace in front only. */
export const placesNow = (): AddPlaces | null => { const p = placesHere.value; return p && p.id === activeWorkspaceId.value ? p : null; };
/** There may be somewhere to add to: the island and the command bar offer it. Exact once the places have been read. */
export const mayAddHere = signal(false);
/** Goes up when what was read may be another by now. Whoever shows places asks again then. */
export const placesTurn = signal(0);
/** Read the places of the workspace in front, unless they are known. */
export const wantPlaces = (): Promise<void> => import("./addPlaces").then((m) => m.readHere()).catch(() => undefined);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const SHARING = /^(?!core\/|dev\.mini\.)[^/]+\/[a-z0-9]{2,16}\.sharing$/;
function onEvent(ev: MiniEvent): void {
  const said = ev.type === "portal.collab.ops" && isObj(ev.target) && typeof ev.target.id === "string" && SHARING.test(ev.target.id);
  // After madeRecords.ts has heard it too, which forgets the old lists.
  if (said || ev.type === "apps.changed" || ev.type === "portal.resync" || ev.type === "events.lagged") setTimeout(() => { placesTurn.value++; }, 0);
}
/** Only an app somebody made can be added to: with none here, nothing is loaded or asked. */
const anyMade = (): boolean => apps.value.some((a) => a.enabled && !a.id.startsWith("dev.mini."));

let wired = false;
/** Once in every window. The dialog closes with its workspace. */
export function wireAdd(): void {
  if (wired) return;
  wired = true;
  eventTaps.add(onEvent);
  effect(() => {
    const front = addFront(), id = front?.id, any = anyMade();
    void placesTurn.value;
    untracked(() => {
      if (addSheet.peek() && addSheet.peek()?.front.id !== id) closeAdd();
      if (!front || !any) { mayAddHere.value = false; return; }
      void import("./addPlaces").then((m) => m.lookQuick()).catch(() => undefined);
    });
  });
}
