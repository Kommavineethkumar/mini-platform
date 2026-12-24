// "Take this with me": what the pane in front shows goes to the person's paired phone, by the road "Send to my phone" has
// (state/toPhoneStore.ts). On the press the shell asks that view for it (`view.carry`, @mini/sdk/carry); the app answers with what its
// own "Send to…" would send. Nothing is asked before the press, and only of the one view.
import { parseCarry, VIEW_CARRY } from "@mini/sdk/carry";
import { livePhones, type PairedPhones } from "../../../../apps/remote/src/phones";
import { newItemId, readShare } from "../../../../apps/remote/src/tophone";
import { req } from "../api/client";
import { lockedNow } from "../state/audience";
import { CORE } from "../state/layout";
import { onTakeAlong, takeToPhone } from "../state/toPhoneStore";
import { appById, focused, layout, openView, relaySessionId, toast } from "../state/store";
import { callFrame, frameById, waitReady } from "./bridge";

export const REMOTE_APP = "dev.mini.remote";
const WAIT_MS = 6000;

interface Front { id: string; appId: string }
/** The view the person was in: the one in front, or beside Remote, whose own button this can be. */
export function frontView(): Front | null {
  const mine = (i: Front | null | undefined): i is Front => !!i && i.appId !== CORE && i.appId !== REMOTE_APP;
  const f = focused.peek();
  if (mine(f)) return { id: f.id, appId: f.appId };
  const items = layout.peek().items.filter(mine), it = items.find((i) => i.slot === "pane") ?? items[0];
  return it ? { id: it.id, appId: it.appId } : null;
}
export const canTake = (): boolean => relaySessionId.value === null && !!appById.value.get(REMOTE_APP)?.enabled && layout.value.items.some((i) => i.appId !== CORE && i.appId !== REMOTE_APP);

export interface TakeDeps { phones(): Promise<PairedPhones & { scope?: string }> }
const live: TakeDeps = { phones: () => req("GET", "/api/v1/remote/pairing") };

/** Asks the view in front, and holds what it shows for the phone. True when something went. */
export async function takeWithMe(deps: TakeDeps = live): Promise<boolean> {
  if (lockedNow.peek() || relaySessionId.peek() !== null) return false;
  const v = frontView();
  const name = v ? (appById.peek().get(v.appId)?.manifest.name ?? "This app") : "";
  const no = (why: string) => { toast(why, { icon: "info" }); return false; };
  if (!v) return no("Open a note, a page, a task list or an event first. Then take it with you.");
  const frame = frameById(v.id);
  if (!frame || !(await waitReady(frame, WAIT_MS))) return no(`${name} is still opening. Try again in a moment.`);
  const r = await callFrame(frame, VIEW_CARRY, {}, WAIT_MS), shown = r.error ? null : parseCarry(r.output);
  if (r.error?.code === "timeout") return no(`${name} did not answer. Try again in a moment.`);
  if (!shown) return no(`${name} has nothing open to take with you. Open one thing in it first.`);
  if ("no" in shown) return no(shown.no);
  const id = newItemId(), read = readShare(shown.intent, shown.data, v.appId, id);
  if (!read.ok) return no(read.reason);
  takeToPhone({ tophone: 1, kind: "send", item: { ...read.item, ...(shown.data.back ? { back: shown.data.back } : {}) } }, false);
  const paired = await deps.phones().then((p) => !!livePhones(p, Date.now()).devices?.length, () => null);
  const cut = read.item.kind === "text" && read.item.cut ? " Only the first part fits." : "";
  if (paired === false) {
    toast(`“${read.item.title}” is kept for your phone. Pair one to see it there.${cut}`, { icon: "phone", action: "Pair a phone", onAction: () => { openView({ appId: REMOTE_APP, viewId: "main", params: { pairAt: Date.now() } }); }, ttl: 12_000, private: true });
  } else {
    toast(`“${read.item.title}” goes with you: open Mini on your phone.${cut}`, { icon: "phone", action: "Undo", undo: true, onAction: () => { takeToPhone({ tophone: 1, kind: "takeback", id }, false); }, ttl: 9000, private: true });
  }
  return true;
}
onTakeAlong(() => takeWithMe());
