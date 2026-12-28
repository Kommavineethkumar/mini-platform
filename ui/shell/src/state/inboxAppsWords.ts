// The words of the choice "what an app sends you", in one place for the window, the inbox, the menu, the command bar and Settings.
import type { Level } from "./inboxAppsLogic";

export const APP_LEVELS: readonly { id: Level; label: string; sub: string }[] = [
  { id: "mine", label: "Only what is for you", sub: "When someone names you, answers you, hands you something or needs your yes." },
  { id: "all", label: "Everything", sub: "Also what your team adds, and every comment." },
  { id: "none", label: "Nothing", sub: "It waits under Muted in your inbox, without a count. Reminders come only for records you asked to be reminded of." },
];
/** What a person is told once they chose. */
export const levelLine = (name: string, level: Level): string =>
  level === "all" ? `${name} now sends you everything your team adds.` : level === "none" ? `${name} now sends you nothing. What comes waits under Muted.` : `${name} now sends you only what is for you.`;
export const chooseWords = (name: string): string => `Choose what ${name} sends you…`;
