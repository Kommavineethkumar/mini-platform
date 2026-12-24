// "Send to…" in the launcher's Actions menu (⌘K on a row) and on its key: gives what the row holds to another app through the
// chooser (frame/IntentChooser.tsx), without opening either app first. What is sent is read in sendContent.ts.
//
// A thing an app holds is sent as that app (`CrossHit.appId`), and text selected in an app as the app it was selected in, as the
// Lasso card does; the host checks that sender as for any send. Typed and copied words have no app: `sendOwn`.
import { api } from "../../api/client";
import type { PaletteItem } from "../../state/rank";
import { protection, showsLock } from "../../state/lock";
import { contexts, toast } from "../../state/store";
import type { ActionInfo } from "@mini/types";
import { focusFrontView } from "../focusReturn";
import { hitBack } from "../wentToOpen";
import { sendIntent, sendOwn } from "../IntentChooser";
import type { RowAction } from "../picker/Actions";
import type { BarSelection } from "./barRows";
import { gatherHit, sendSource, wordsData, type SendSource } from "./sendContent";

/** Free in the launcher. Outside it, away from a Mac, it groups the picked tabs, which means nothing while the launcher has the keyboard. */
export const SEND_TO_KEY = "Mod+Shift+S";

export interface SendToState {
  /** Mini is locked, or this is the floating launcher: it has no window for the chooser, and its message to the main one carries no send. */
  off: boolean;
  typed: string;
  selection: BarSelection | null;
  actions: readonly ActionInfo[];
  close: () => void;
}

/** The menu's row for `it`, or null when there is nothing to send. */
export function sendToAction(it: PaletteItem | undefined, s: SendToState): RowAction | null {
  const source = s.off ? null : sendSource(it, s, s.actions);
  if (!source) return null;
  return {
    id: "send", title: source.kind === "hit" ? "Send to…" : source.label, icon: "send", key: SEND_TO_KEY,
    // The launcher goes first and gives the keyboard back to where the person was, so that is where the chooser returns it.
    run: () => { s.close(); setTimeout(() => { void send(source, s.actions); }, 0); },
  };
}

/** Always asks which app, a remembered one included: the person asked to choose. */
export async function send(source: SendSource, actions: readonly ActionInfo[]): Promise<void> {
  const got = source.kind === "hit" ? await gatherHit(source.hit, { actions, invoke: api.invoke, context: () => contexts.peek()?.active }) : wordsData(source.text);
  if (showsLock(protection.peek())) return; // locked while its app was answering: nothing is shown or sent
  if (!got.ok) { toast(got.message, { icon: "warn" }); return; }
  const from = source.kind === "hit" ? source.hit.appId : source.appId;
  const back = source.kind === "hit" ? hitBack(source.hit) : null;
  if (from) { await sendIntent(from, got.intent, back ? { ...got.data, back } : got.data, true); return; }
  const r = await sendOwn(source.kind === "words" ? source.from : "", got.intent, got.data);
  if (r.ok) focusFrontView();
}
