// The part of due dates every window has (docs/design/made-app-due-dates.md): the way in to a record's reminders, and the ear for what
// changes when somebody has to be told. Reading the records and telling is loaded when there is a team (recordDue.ts).
import { signal } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { PREVIEW } from "./packPreview";
import { contexts, eventTaps, isRuntimeWindow } from "./store";

/** The record whose reminders the dialog shows; null when it is closed. */
export const remindSheet = signal<{ scope: CollabScope; app: string; key: string } | null>(null);
export const closeRemind = (): void => { remindSheet.value = null; };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const ROOM = /^(?:core\/told|(?!core\/|dev\.mini\.)[^/]+\/[a-z0-9]{2,16}\.(?:t-[a-z][a-z0-9_]*|sharing))$/;
/** Records were written, somebody chose who can see them, or this person was told on another device; or any of it while nobody listened. */
export const mayBeDue = (ev: MiniEvent): boolean => ev.type === "portal.resync" || ev.type === "events.lagged" || ev.type === "apps.changed" || (ev.type === "portal.collab.ops" && isObj(ev.target) && ROOM.test(String(ev.target.id)));

const FIRST_MS = 25_000, SETTLE_MS = 3_000, LONGEST_MS = 30 * 60_000;
let timer: ReturnType<typeof setTimeout> | undefined, at = Number.POSITIVE_INFINITY;
/** Look then, or before it when an earlier look is planned. A computer that slept may be past it: a look tells what is still news. */
function lookIn(ms: number): void {
  const then = Date.now() + Math.min(Math.max(ms, 0), LONGEST_MS);
  if (then >= at) return;
  clearTimeout(timer);
  at = then;
  timer = setTimeout(() => {
    at = Number.POSITIVE_INFINITY;
    if (!contexts.peek()?.accounts.some((a) => a.orgs.length)) { lookIn(LONGEST_MS); return; }
    void import("./recordDue").then((m) => m.tellDue()).then((next) => lookIn(next === null ? LONGEST_MS : next - Date.now()), () => lookIn(LONGEST_MS));
  }, then - Date.now());
}
let wired = false;
/** Once in the main window: the others would only tell the same again. */
export function wireRecordDue(): void {
  if (wired || PREVIEW || isRuntimeWindow) return;
  wired = true;
  eventTaps.add((ev) => {
    if (!mayBeDue(ev)) return;
    void import("./recordDue").then((m) => { if (m.dueHeard(ev)) lookIn(SETTLE_MS); }, () => undefined);
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) lookIn(SETTLE_MS); });
  lookIn(FIRST_MS);
}
