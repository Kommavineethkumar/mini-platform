// What is said once another app has made something of what was sent to it (frame/IntentChooser.tsx): where it went, Open for the
// thing itself, and Undo when the app's own answer names the way back (CONTRACT "Undo from the bar"). Loaded on the first such send.
import type { ActionInfo, Context, IntentHandler } from "@mini/types";
import { api, explain } from "../../api/client";
import { madeParams } from "../../state/madeThing";
import { activeWorkspaceId, openView, refreshRequests, reviewRequestId, toast } from "../../state/store";
import { focusFrontView } from "../focusReturn";
import { undoOf } from "./barUndo";

const ELSEWHERE = "It is in another workspace. Go back there first.";

/** `context`: where it was made. Open and Undo work there only. `made`: the view the app's handler says shows it (bridge `r.open`). */
export async function sayMade(h: Pick<IntentHandler, "appId" | "appName">, output: unknown, context: Context | undefined, made?: { view?: string; params?: Record<string, unknown> }): Promise<void> {
  const ws = activeWorkspaceId.peek();
  const here = () => { const same = activeWorkspaceId.peek() === ws; if (!same) toast(ELSEWHERE, { icon: "warn" }); return same; };
  const params = made?.params ?? madeParams(h.appId, output), hint = undoOf(output);
  // Only one of the same app's own actions may take it back, and never one that sends data out.
  const back = hint && (await api.actions().catch((): ActionInfo[] => [])).find((a) => a.id === hint.action && a.appId === h.appId && a.sideEffect !== "external");
  const open = { label: "Open", run: () => { if (here()) { openView({ appId: h.appId, ...(made?.view ? { viewId: made.view } : {}), ...(params ? { params } : {}), ...(made ? { placement: "beside" as const } : {}) }); focusFrontView(); } } };
  const text = `Sent to ${h.appName}.`;
  // Open is for the thing itself: with nothing that names it, the notice only says where it went.
  const known = !!made || !!params;
  if (!hint || !back) { toast(text, { icon: "check", ...(known ? { action: open.label, onAction: open.run } : {}) }); return; }
  let used = false;
  const undo = async () => {
    if (used || !here()) return;
    used = true;
    try {
      const r = await api.invoke({ action: back.id, input: hint.input, ...(context ? { context } : {}) });
      if (r.status === "ok") toast(`Took it back from ${h.appName}.`, { icon: "check" });
      else if (r.status === "pending") {
        void refreshRequests().catch(() => {});
        const request = r.request;
        toast("Taking it back is waiting for approval.", { icon: "shield", action: "Review", onAction: () => { reviewRequestId.value = request; } });
      } else toast(r.error?.message ?? "It could not be taken back.", { icon: "warn" });
    } catch (e) { toast(explain(e), { icon: "warn" }); }
  };
  toast(text, { icon: "check", action: "Undo", undo: true, onAction: () => void undo(), ...(known ? { second: open } : {}) });
}
