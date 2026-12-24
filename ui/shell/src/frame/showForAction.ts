// A command the person runs from the search bar that puts something on screen in an app ("Start a new note", "Open Trash",
// "Find a workspace file", "Open a new tab") brings that app to the front. The app's own page answers such a command, and
// with the app closed or behind another one it answered from a page nobody could see: a toast said it was done, the note
// was open somewhere out of sight, and the next keys went to the app in front.
//
// Which commands: the ones the app's page handles (`handler: "ui"`) whose id ends in a verb that shows something. The rest
// (copy a link, clear a screen, mute a site) keep the person where they are, as before.
import type { ActionInfo } from "@mini/types";
import { appById, openView } from "../state/store";
import { focusFrontView } from "./focusReturn";

const SHOWS = /\.(?:open|new|start|goto)(?:\.picker)?\.v\d+$/;

/** Whether running `actionId` of `appId` is about seeing that app's own view. A command for another view of the app (Voice's session) is not. */
export function showsItsApp(appId: string, actionId: string): boolean {
  const a = SHOWS.test(actionId) ? appById.peek().get(appId)?.manifest.actions?.find((x) => x.id === actionId) as { handler?: string; view?: string } | undefined : undefined;
  return a?.handler === "ui" && !a.view;
}

/** Bring the app of a command the person just ran to the front, with the keyboard in it, when the command is one that shows something there. */
export function showForAction(a: Pick<ActionInfo, "id" | "appId">): void {
  if (!showsItsApp(a.appId, a.id)) return;
  if (openView({ appId: a.appId })) focusFrontView();
}
