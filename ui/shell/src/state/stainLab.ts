// Labs Stain outside the approval card: whether the lab (the Agent's `labsStain`) is on, for the surfaces that list or announce
// a pending request before its card is open (the request toasts, the island's card, the Requests list, the inbox's Agents tab,
// and the glance model the menu bar and the notch island draw). They show a short Stain hint (`stainHint` in trustModel.ts)
// only while this is on. Display only: no surface decides anything differently because of it.
import { effect, signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { AGENT_APP, labById, labOn, readLab } from "./labs";
import { appById, eventTaps, pendingRequests } from "./store";
import { stainOf } from "./trustModel";

/** The Stain lab is on. Off until read, and off when the host can't be asked or the Agent is not installed. */
export const stainLabOn = signal(false);

let wired = false;
let undo: (() => void) | null = null;

/**
 * Follow the Stain lab while a pending request carries Stain values and the Agent is installed: read it then, and again when the
 * Agent's settings change. Nothing is read while no request would show a hint. Idempotent. Main window only.
 */
export function wireStainLab(): void {
  if (wired) return;
  wired = true;
  let seq = 0;
  let live = false;
  const pull = () => {
    const lab = labById("stain");
    if (!lab) return;
    const mine = ++seq;
    readLab(lab).then((v) => { if (mine === seq && live) stainLabOn.value = v; }, () => { /* the host is away: stays as it was */ });
  };
  const tap = (ev: MiniEvent) => {
    if (!live || ev.appId !== AGENT_APP || ev.type !== "app.settings") return;
    if (ev.settings && typeof ev.settings === "object") { seq++; stainLabOn.value = labOn((ev.settings as Record<string, unknown>).labsStain); }
    else pull();
  };
  eventTaps.add(tap);
  const stop = effect(() => {
    const wanted = appById.value.has(AGENT_APP) && pendingRequests.value.some((r) => !!stainOf(r)?.values?.length);
    if (wanted === live) return;
    live = wanted;
    if (wanted) pull();
    else { seq++; stainLabOn.value = false; }
  });
  undo = () => { stop(); eventTaps.delete(tap); };
}

/** Test hook: stop following and turn the switch off. */
export function resetStainLabForTest(): void {
  undo?.();
  undo = null;
  wired = false;
  stainLabOn.value = false;
}
