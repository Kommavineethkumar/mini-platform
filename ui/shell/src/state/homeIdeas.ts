// The ideas under the question on Home (frame/HomeIdeas.tsx): a few things worth asking the Agent for, while the person is new to
// it. They go by themselves after a few chats, or for good on this device with their ×. Which ideas there are: @mini/types agentIdeas.ts.
import { firstIdeas, type AgentIdea } from "@mini/types";
import { signal } from "@preact/signals";
import type { SbEntry } from "./sidebarModel";

export const HOME_IDEAS_KEY = "mini.homeIdeas.v1";
/** Chats with the Agent before Home stops offering ideas: by then the person knows how to ask. */
export const IDEAS_CHATS = 3;
export const IDEAS_SHOWN = 3;

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const read = (): boolean => { try { return local?.getItem(HOME_IDEAS_KEY) === "off"; } catch { return false; } };
/** Put away for good, on this device. */
export const homeIdeasOff = signal(read());
export function putIdeasAway(): void {
  homeIdeasOff.value = true;
  try { local?.setItem(HOME_IDEAS_KEY, "off"); } catch { /* private mode or full: kept for this session */ }
}
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === HOME_IDEAS_KEY || e.key === null) homeIdeasOff.value = read(); });

/** What Home offers, for the apps that can be opened here. Empty: the row is not drawn. */
export function homeIdeas(apps: readonly string[], entries: readonly Pick<SbEntry, "appId">[], off: boolean): AgentIdea[] {
  if (off || !apps.includes("dev.mini.agent") || entries.filter((e) => e.appId === "dev.mini.agent").length >= IDEAS_CHATS) return [];
  // A web page to sum up is in front in the Browser, not here.
  return firstIdeas(apps, IDEAS_SHOWN, { skip: ["summarize-page"] });
}
