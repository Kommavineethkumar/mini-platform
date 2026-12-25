// Settings › Connected agents › "What agents can do with Mini": which of Mini's own abilities the Platform tools app
// gives to agents, in plain words. Which rows exist, and their order, come from the shared capability guide
// (`@mini/types` CAPABILITY_GUIDE: every capability with a `platform.*` tool), so a new platform tool shows up here
// without a change. The guide's own sentences are written for a model, so the words a person reads are kept here,
// with the guide's title and sentence as the fallback for a capability this file does not know yet. Pure.
import { CAPABILITY_GUIDE, PLATFORM_APP_ID, type CapabilityGuide } from "@mini/types";

export { PLATFORM_APP_ID };
/** The app's name as the Library shows it. */
export const PLATFORM_APP_NAME = "Platform tools";

export interface PlatformAbility {
  /** The capability's id: a key for tests and lists, never shown. */
  id: string;
  title: string;
  sentence: string;
  /** The exact name, for a tooltip. */
  exact: string;
}

const PLAIN: Record<string, { title: string; sentence: string }> = {
  "storage.kv": { title: "Remember small things", sentence: "Keep short notes for itself between steps, such as where it stopped." },
  "host.git": { title: "Track changes to files", sentence: "See what changed in a project folder, and save a version when you ask." },
  "host.process": { title: "Run a program", sentence: "Run a program on this computer and read what it prints." },
  "net.fetch": { title: "Get things from the web", sentence: "Open a web address and read what comes back." },
  model: { title: "Ask an AI model", sentence: "Ask one of the AI models you set up. Your keys stay in Mini." },
  condense: { title: "Shorten or translate text", sentence: "Shorten a long text, or put it into another language, using one of your AI models." },
  notify: { title: "Show you a message", sentence: "Show a short message in Mini. Nothing leaves this computer." },
  "activity.read": { title: "Read the activity log", sentence: "See what was done in Mini, by whom, and how it went." },
  schedule: { title: "Set reminders", sentence: "Set a reminder for later, and list or remove reminders." },
  "channels.read": { title: "Read chat messages", sentence: "Read messages from the chat apps you connected to Mini." },
  "shell.launcher": { title: "Arrange your command bar", sentence: "Add commands, aliases and pins to your command bar. You are asked before one first runs." },
  "shell.settings": { title: "Change everyday settings", sentence: "Turn on dark mode or Do Not Disturb, and choose where Mini opens, when you ask." },
  "channels.send": { title: "Send chat messages", sentence: "Send a message through a chat app you connected to Mini." },
};

const viaPlatform = (g: CapabilityGuide) => g.tools.some((t) => t.startsWith("platform."));

/** What Platform tools lets agents do, in the guide's order. */
export function platformAbilities(guide: Readonly<Record<string, CapabilityGuide>> = CAPABILITY_GUIDE): PlatformAbility[] {
  return Object.values(guide).filter(viaPlatform).map((g) => {
    const plain = PLAIN[g.id];
    return { id: g.id, title: plain?.title ?? g.title, sentence: plain?.sentence ?? g.does, exact: g.title };
  });
}

/** `on`: installed and enabled. `off`: installed but switched off in the Library. `missing`: not installed here. */
export type PlatformToolsState = "on" | "off" | "missing";

export function platformToolsState(apps: readonly { id: string; enabled?: boolean }[]): PlatformToolsState {
  const app = apps.find((a) => a.id === PLATFORM_APP_ID);
  return !app ? "missing" : app.enabled === false ? "off" : "on";
}

export const ASKS_FIRST = "Mini still asks you first before an agent reaches outside Mini or runs a program.";

/** The words of the row, per state. */
export function platformToolsWords(state: PlatformToolsState): { title: string; sub: string; button?: string } {
  if (state === "on") return { title: `${PLATFORM_APP_NAME} is on`, sub: "Your agent, and any outside agent you connect, can use what Mini itself can do." };
  if (state === "off") return { title: `${PLATFORM_APP_NAME} is switched off`, sub: `Agents cannot use Mini's own abilities until it is on. ${ASKS_FIRST}`, button: `Turn on ${PLATFORM_APP_NAME}` };
  return { title: `${PLATFORM_APP_NAME} is not added`, sub: `Agents cannot use Mini's own abilities yet. ${ASKS_FIRST}`, button: `Add ${PLATFORM_APP_NAME}` };
}
