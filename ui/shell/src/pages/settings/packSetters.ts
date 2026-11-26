// A pack's layout goes through the same signals and setter as the Sidebar and Density rows. The Theme pack row and the Themes gallery
// both choose a pack, so they share these (state/packLayout.ts stays a leaf module and takes the setters from its caller).
import { setDensity } from "../../state/appearance";
import type { LayoutSetters } from "../../state/packLayout";
import { sidebarCollapsed, sidebarHidden } from "../../state/store";

export const liveLayout: LayoutSetters = {
  sidebar: (mode) => { sidebarHidden.value = mode === "hidden"; sidebarCollapsed.value = mode === "rail"; },
  density: setDensity,
};
