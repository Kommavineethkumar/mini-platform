// "Arrange Home" in the command bar and from Settings: shows the home page and opens its panel. Spread into frame/commands.ts. A
// project's page keeps its own order, so from there it goes to Home itself, as "Show everything" does.
import { openArrange } from "../state/homeArrangeStore";
import { currentProject, leaveProject } from "../state/projectsStore";
import { goHome, isRuntimeWindow, paletteOpen } from "../state/store";

export function arrangeHome(): void {
  paletteOpen.value = false;
  goHome();
  if (currentProject.peek()) leaveProject();
  openArrange();
}

export const ARRANGE_COMMANDS: Record<string, () => void> = { "home.arrange": arrangeHome };

export const ARRANGE_PALETTE_COMMANDS = [
  { name: "home.arrange", title: "Arrange Home", sub: "Choose what Home shows, in which order, its cover and its apps", icon: "sliders", available: () => !isRuntimeWindow,
    keywords: ["home", "home page", "start page", "customise", "customize", "sections", "hide a section", "reorder", "move", "cover", "banner", "header picture", "background", "apps on home"] },
];
