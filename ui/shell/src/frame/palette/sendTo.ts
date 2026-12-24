// "Send to…" in the launcher's Actions menu (⌘K on a row) and on its key: gives what the row holds to another app through the
// chooser (frame/IntentChooser.tsx), without opening either app first. What is sent is read in sendContent.ts.
//
// A thing an app holds is sent as that app (`CrossHit.appId`), and text selected in an app as the app it was selected in, as the
// Lasso card does; the host checks that sender as for any send. Typed and copied words have no app: `sendOwn`.
import { api } from "../../api/client";
import type { PaletteItem } from "../../state/rank";
import { protection, showsLock } from "../../state/lock";
import type { CrossHit } from "../../state/crossSearch";
import { contexts, failToast, toast } from "../../state/store";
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
  /** Mini is locked. */
  off: boolean;
  /** The floating launcher: it has no window for the chooser, so the main window is asked to send it (`runSendPayload`). False: too long for that message. */
  post?: (payload: Record<string, unknown>) => boolean;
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
    run: () => {
      if (s.post) { if (s.post(sendPayload(source))) s.close(); return; }
      s.close(); setTimeout(() => { void send(source, s.actions); }, 0);
    },
  };
}

// ---------------------------------------------------------------- from the floating launcher

/** What the floating launcher tells the main window: which thing, never what is in it, or the words themselves. */
export function sendPayload(source: SendSource): Record<string, unknown> {
  if (source.kind === "words") return { kind: "send", words: { text: source.text, from: source.from, ...(source.appId ? { appId: source.appId } : {}) } };
  const { id, kind, title, appId, url, ref, workspace } = source.hit;
  return { kind: "send", hit: { id, kind, title, appId, ...(url ? { url } : {}), ...(ref ? { ref } : {}), ...(workspace !== undefined ? { workspace } : {}) } };
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const isText = (v: unknown): v is string => typeof v === "string";
/** In the main window. Everything is worked out again here: whether it can be sent, by which action it is read, and its content. */
export async function runSendPayload(p: Record<string, unknown>): Promise<void> {
  if (showsLock(protection.peek())) return;
  let actions: ActionInfo[];
  try { actions = await api.actions(); } catch (e) { failToast(e); return; }
  const w = rec(p.words), h = rec(p.hit);
  if (isText(w.text) && w.text.trim()) { await send({ kind: "words", text: w.text, label: "", from: isText(w.from) ? w.from : "the launcher", ...(isText(w.appId) ? { appId: w.appId } : {}) }, actions); return; }
  if (![h.id, h.kind, h.title, h.appId].every(isText)) return;
  const hit = h as unknown as CrossHit;
  const source = sendSource({ id: hit.id, kind: hit.kind, title: hit.title, data: hit }, { typed: "", selection: null }, actions);
  if (source?.kind !== "hit") { toast("That cannot be sent to another app any more.", { icon: "warn" }); return; }
  await send(source, actions);
}

/** Always asks which app, a remembered one included: the person asked to choose. */
export async function send(source: SendSource, actions: readonly ActionInfo[]): Promise<void> {
  const got = source.kind === "hit" ? await gatherHit(source.hit, { actions, invoke: api.invoke, context: () => contexts.peek()?.active }) : wordsData(source.text);
  if (showsLock(protection.peek())) return; // locked while its app was answering: nothing is shown or sent
  if (!got.ok) { toast(got.message, { icon: "warn" }); return; }
  const from = source.kind === "hit" ? source.hit.appId : source.appId;
  const back = source.kind === "hit" ? hitBack(source.hit) : null;
  if (from) { await sendIntent(from, got.intent, { ...got.data, ...(back ? { back } : {}) }, true); return; }
  const r = await sendOwn(source.kind === "words" ? source.from : "", got.intent, { ...got.data });
  if (r.ok) focusFrontView();
}
