// Quit Mini from the command bar (flow SRC-13), the store side: what the island and the sidebar say is running now, and the
// shell's own confirm dialog when something is. The rules are state/quitAsk.ts.
import { activityNow } from "../../state/islandActivities";
import { everything } from "../../state/islandPresented";
import { runsFrom } from "../../state/pointerTail";
import { quitOrAsk, runningWorkFrom } from "../../state/quitAsk";
import { entries } from "../../state/sidebar";
import { confirmDlg } from "../../state/store";

/**
 * Quit, or first ask: with an Agent run, a download or an app's tracked job running, the shell's confirm dialog names them
 * with Quit anyway and Cancel, and only the person's press of Quit anyway runs `quit`. With nothing running, `quit` runs now.
 */
export function quitFromBar(quit: () => void): "quit" | "asked" {
  const work = runningWorkFrom(everything(), runsFrom(entries.peek()), activityNow.peek());
  return quitOrAsk(work, quit, (q) => {
    confirmDlg.value = { title: q.title, body: q.body, list: q.list, confirm: q.confirm, danger: q.danger, run: quit };
  });
}
