// "Add to “Harbour notes”" on the selection card (frame/Lasso.tsx): shown when the app that reported the selection said which
// note its words can go into (`addTo`, CONTRACT § 5 "Selection report"), as the Reader does for a PDF a person takes notes
// beside. The press sends that one pane the command `selection.add`, with nothing in it: the app has the selection, hands it to
// Notes and says where it went. That the note is shared is said on the row, before anything is added.
import { SELECTION_ADD, type SelectionAddTo } from "@mini/sdk/selection";
import { addToWords } from "@mini/sdk/readingNote";
import { callFrame, frameById } from "../frame/bridge";
import type { FrameCommandReply } from "./bridgeMsg";
import { closeLasso, lassoSelection } from "./lasso";
import { toast } from "./store";

export const addToLabel = (a: SelectionAddTo): string => addToWords({ title: a.name, ...(a.shared ? { team: "yes" } : {}) });
const ANSWER_MS = 10_000;

export interface AddToDeps { call(item: string, app: string): Promise<FrameCommandReply>; toast(text: string): void }
const real: AddToDeps = {
  call: (item, app) => {
    const ctx = frameById(item);
    return ctx?.ready && ctx.appId === app ? callFrame(ctx, SELECTION_ADD, {}, ANSWER_MS) : Promise.resolve({ error: { code: "gone", message: "That pane is not showing it now." } });
  },
  toast: (text) => { toast(text, { icon: "warn" }); },
};

/** The person pressed the row: the card closes and the app adds its selection. The app says what came of it; only no answer is said here. */
export async function addSelection(d: AddToDeps = real): Promise<void> {
  const sel = lassoSelection.peek();
  if (sel?.kind !== "text" || !sel.addTo || !sel.item) return;
  closeLasso();
  const got = await d.call(sel.item, sel.app).catch((): FrameCommandReply => ({ error: { code: "failed", message: "" } }));
  if (got.error) d.toast("The words could not be added. Select them and try again.");
}
