// Close the main window, or first ask (flow SHL-32), the store side: what the island and the sidebar say is running now,
// what the host says about background Mini, and the shell's own confirm dialog when the close would quit Mini with work
// running. The rules are state/closeAsk.ts. Loaded on the press (frame/closeMain.ts), so the frame's chunk keeps its graph.
import { api } from "../api/client";
import { backgroundOf, type BackgroundInfo } from "../state/backgroundLogic";
import { closeOrAsk, closeQuestion, closeQuits } from "../state/closeAsk";
import { activityNow } from "../state/islandActivities";
import { everything } from "../state/islandPresented";
import { runsFrom } from "../state/pointerTail";
import { runningWorkFrom } from "../state/quitAsk";
import { entries } from "../state/sidebar";
import { askUnsaved, confirmDlg, isRuntimeWindow, peerWindows } from "../state/store";
import { unsavedViews } from "../state/unsaved";
import { closeThisWindow, isDesktop } from "../state/popWindows";

/** How long the close waits for `GET /api/v1/background` before it closes without asking. */
export const BACKGROUND_WAIT_MS = 1500;

async function readBackground(): Promise<BackgroundInfo | null> {
  const timer = new Promise<null>((r) => setTimeout(() => r(null), BACKGROUND_WAIT_MS));
  return Promise.race([api.background().then(backgroundOf).catch(() => null), timer]);
}

/** Close this window (the main window: hide, or quit), asking first when that quits Mini while work is running. */
export async function closeWindowOrAsk(close: () => void = closeThisWindow): Promise<"closed" | "asked"> {
  if (isRuntimeWindow || !isDesktop()) { close(); return "closed"; }
  const work = runningWorkFrom(everything(), runsFrom(entries.peek()), activityNow.peek());
  if (!work.length && !unsavedViews.peek().size) { close(); return "closed"; }
  const facts = { isMain: true, background: await readBackground(), otherWindows: peerWindows.peek().length };
  // Hidden, the window keeps its pages and what is in them. Whether it hides is not always known: then it asks too.
  const quits = closeQuits(facts);
  if (quits !== false && askUnsaved(quits ? "quit" : "window", close, { also: quits ? closeQuestion(work) : null })) return "asked";
  return closeOrAsk(work, facts, close, (q) => {
    confirmDlg.value = { title: q.title, body: q.body, list: q.list, confirm: q.confirm, danger: q.danger, run: close };
  });
}
