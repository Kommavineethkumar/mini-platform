// What the person's actions on an activity do in the real shell (state/islandActivities.ts `routeAct` takes this as a parameter).
import type { RouteEnv } from "../../state/islandActivities";
import { applyIsland } from "../../state/island";
import { appById, focusView, islands, layout, navigate, openView, reviewRequestId, livePending, failToast, toast } from "../../state/store";
import { buttonAllowed } from "../../state/widgetsModel";
import { getPages } from "../../state/pages";
import { appCommand } from "../appCommand";
import { api } from "../../api/client";

export const routeEnv: RouteEnv = {
  command: (appId, name, args, opts) => appCommand(appId, name, args, opts),
  openRequest: (id) => { reviewRequestId.value = id; },
  openRequests: () => {
    if (getPages().some((p) => p.id === "requests")) navigate("requests");
    else if (livePending.value[0]) reviewRequestId.value = livePending.value[0].id;
  },
  openApp: (appId) => {
    const it = layout.value.items.find((i) => i.appId === appId);
    if (it) focusView(it.id); else openView({ appId });
  },
  dropLegacy: (appId) => { islands.value = applyIsland(islands.value, { appId, state: "rest" }); },
  toast: (text) => toast(text),
  declares: (appId, action) => buttonAllowed(appById.peek().get(appId), action),
  // A live entry's button that names an action, and a proactive activity's, runs an action of the app as the person (AK18); what happens next is the usual: approvals, rules.
  invoke: async (_appId, action, input) => {
    try {
      const r = await api.invoke({ action, input });
      if (r.status === "pending") toast("This needs your approval. Open Requests to decide.", { icon: "warn" });
      else if (r.status === "denied") toast(r.error.message || "That was not allowed.", { icon: "warn" });
    } catch (e) {
      failToast(e);
    }
  },
};
