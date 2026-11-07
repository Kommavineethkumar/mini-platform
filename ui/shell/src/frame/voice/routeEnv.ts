// What the person's actions on an activity do in the real shell (state/islandActivities.ts `routeAct` takes this as a parameter).
import type { RouteEnv } from "../../state/islandActivities";
import { applyIsland } from "../../state/island";
import { focusView, islands, layout, navigate, openView, reviewRequestId, livePending, toast } from "../../state/store";
import { getPages } from "../../state/pages";
import { appCommand } from "../appCommand";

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
};
