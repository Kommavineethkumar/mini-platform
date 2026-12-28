// Opening "Request forms" (frame/MadeFormsDialog.tsx) from a menu, the search and a link, and the ear that tells whoever asked for
// something how it goes (madeFormsTold.ts, loaded once there is something to follow). What a form is stands in madeFormsModel.ts.
import { effect, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { workspaceOf } from "./collabScope";
import { activeTeamScope } from "./itemDiscussions";
import { PREVIEW } from "./packPreview";
import { connection, eventTaps, isRuntimeWindow } from "./store";

/** `app`: opened from this app. `form`: at one of its forms, to fill in. `asked`: at something this person asked for, `r:<table>:<id>`. `n`: which opening it is, so that the same link pressed again is heard. */
export interface FormsAt { scope: CollabScope; app?: string; form?: string; asked?: string; n: number }
export const formsSheet = signal<FormsAt | null>(null);
let n = 0;
/** The records of a made app are its workspace's, also from within a project. */
const whole = (s: CollabScope | null): CollabScope | null => (s && s.kind !== "personal" ? workspaceOf(s) : null);
export const formsScope = (): CollabScope | null => whole(activeTeamScope.value);
export function openForms(how: { app?: string; form?: string; asked?: string } = {}, scope = whole(activeTeamScope.peek())): boolean {
  if (!scope?.self) return false;
  formsSheet.value = { scope, ...how, n: ++n };
  return true;
}
export const closeForms = (): void => { formsSheet.value = null; };

/** The apps made in Builder on this computer that share records with their workspace: their View options have "Request forms…". */
export const sharing = signal<ReadonlySet<string>>(new Set());
const readSharing = (): void => { void import("./madeRecords").then((m) => m.sharedTables()).then((all) => { sharing.value = new Set(all.map((t) => t.appId).filter((id) => !id.startsWith("dev.mini."))); }).catch(() => undefined); };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** What is followed on this computer; madeFormsTold.ts keeps it. */
export const FOLLOWED = "mini.formRequests.v1";
const any = (): boolean => { try { return (localStorage.getItem(FOLLOWED) ?? "[]") !== "[]"; } catch { return false; } };
const ROOM = /^(?!core\/|dev\.mini\.)([^/]+)\/([a-z0-9]{2,16})\.(?:links|comments|t-[a-z][a-z0-9_]*)$/;
const told = () => import("./madeFormsTold");
function onEvent(ev: MiniEvent): void {
  const m = ev.type === "portal.collab.ops" && isObj(ev.target) && typeof ev.target.id === "string" ? ROOM.exec(ev.target.id) : null;
  if (m?.[1] && m[2] ? any() : (ev.type === "portal.resync" || ev.type === "events.lagged") && any()) void told().then((t) => (m?.[1] && m[2] ? t.heard(ev, m[1], m[2]) : t.lookAll())).catch(() => undefined);
}
let wired = false;
/** Once in every window: the dialog closes with its workspace. The main window alone tells how a request goes. */
export function wireForms(): void {
  if (wired) return;
  wired = true;
  let was = whole(activeTeamScope.peek())?.key;
  effect(() => {
    const now = formsScope()?.key;
    if (now === was) return;
    was = now;
    untracked(() => { const at = formsSheet.peek()?.scope.key; if (at && at !== now) closeForms(); });
  });
  let asked = false;
  effect(() => { if (formsScope() && !asked) { asked = true; untracked(readSharing); } });
  // After madeRecords.ts has heard it too, which forgets the old list.
  eventTaps.add((ev) => { if (asked && ev.type === "apps.changed") setTimeout(readSharing, 0); });
  if (PREVIEW || isRuntimeWindow) return;
  eventTaps.add(onEvent);
  let online = false;
  effect(() => {
    const now = connection.value === "online", back = now && !online;
    online = now;
    if (back) untracked(() => { if (any()) void told().then((t) => t.lookAll()).catch(() => undefined); });
  });
}
