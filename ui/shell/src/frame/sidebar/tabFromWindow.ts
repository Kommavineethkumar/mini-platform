// A Browser tab pressed in another window's sidebar whose page this window holds (state/tabWindow.ts, commands.ts): a page can be in
// one window only, so that window brings this one forward and asks for the tab by its row's id (`RuntimeBus.pressTab`). It opens
// here as a press on its row here would. An id that is not a tab of this window's list is dropped.
import { BROWSER_APP } from "../../state/intentTile";
import { setPressTabHandler } from "../../state/runtimeBus";
import { entries } from "../../state/sidebar";
import { sidebarCommand } from "./commands";

export function pressedElsewhere(id: string): boolean {
  const e = entries.peek().find((x) => x.appId === BROWSER_APP && x.kind === "tab" && x.id === id);
  if (!e) return false;
  void sidebarCommand(e, "activate");
  return true;
}

export function startTabFromWindow(): void { setPressTabHandler(pressedElsewhere); }
