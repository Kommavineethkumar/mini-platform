// "Where does this come from?" on the selection card (frame/Lasso.tsx): shown when the app that reported the selection said it
// can answer for these words (`whereFrom`, CONTRACT § 5 "Selection report"), as the Agent does for an answer that read pages or
// PDFs. The press sends that one pane the command `selection.where`, with nothing in it: the app has the selection, looks in
// what it kept, and shows the passages itself. The shell sees neither the passages nor the sources.
import { SELECTION_WHERE } from "@mini/sdk/selection";
import { callFrame, frameById } from "../frame/bridge";
import type { FrameCommandReply } from "./bridgeMsg";
import { closeLasso, lassoSelection } from "./lasso";
import { toast } from "./store";

export const WHERE_FROM_LABEL = "Where does this come from?";
const ANSWER_MS = 5_000;

export interface WhereFromDeps { call(item: string, app: string): Promise<FrameCommandReply>; toast(text: string): void }
const real: WhereFromDeps = {
  call: (item, app) => {
    const ctx = frameById(item);
    return ctx?.ready && ctx.appId === app ? callFrame(ctx, SELECTION_WHERE, {}, ANSWER_MS) : Promise.resolve({ error: { code: "gone", message: "That pane is not showing it now." } });
  },
  toast: (text) => { toast(text, { icon: "warn" }); },
};

/** The person pressed the row: the card closes, and the app shows where its words come from, or a line says it could not. */
export async function askWhereFrom(d: WhereFromDeps = real): Promise<void> {
  const sel = lassoSelection.peek();
  if (sel?.kind !== "text" || !sel.whereFrom || !sel.item) return;
  closeLasso();
  const got = await d.call(sel.item, sel.app).catch((): FrameCommandReply => ({ error: { code: "failed", message: "" } }));
  const ok = !got.error && (got.output as { ok?: unknown } | null | undefined)?.ok === true;
  if (!ok) d.toast("Those words are no longer selected. Select them again to see where they come from.");
}
