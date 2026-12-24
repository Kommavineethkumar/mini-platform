// What Terminal's actions are about, in the order of More, of the list of keys and of "Find any action" (App.tsx `everyAction`).
import type { ActionGroup } from "@mini/kit/src/actions/model";

export const GROUPS: readonly ActionGroup[] = [
  { id: "open", name: "Find and open" },
  { id: "bring", name: "Commands", menu: "Run something…", icon: "play" },
  { id: "last", name: "The last command", menu: "The last command…", icon: "refresh" },
  { id: "session", name: "This session", menu: "This session…", icon: "term" },
  { id: "panes", name: "Tabs and panes", menu: "Tabs and panes…", icon: "columns" },
  { id: "look", name: "How it looks" },
  { id: "help", name: "Settings and help", menu: "Settings and help…", icon: "gear" },
];
/** Where More draws a line. */
export const BREAKS: readonly string[] = ["bring", "last", "help"];
