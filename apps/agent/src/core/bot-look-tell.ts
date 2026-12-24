// How an update comes to its person: one small card that opens the bot, never on Do Not Disturb. Unlike a failure alert (a
// declared activity the host gates, run-health-alerts.ts) this carries the finding itself, so Do Not Disturb is asked first
// and what waits stays with the bot until it is off.
import type { BotUpdate } from "./bot-updates";
import type { LookDeps } from "./bot-look-run";
import type { Conversation } from "./types";

type Cap = <T>(cap: string, op: string, args: Record<string, unknown>) => Promise<T>;

/** The words on the card: the finding itself when there is one, else how many wait. */
export const updateCardText = (title: string, due: readonly Pick<BotUpdate, "title">[]): string => (due.length === 1 ? `${title}: ${due[0]!.title}` : `${title} has ${due.length} things for you`);

export function lookTeller(cap: Cap, bot: Pick<Conversation, "id" | "title">): Pick<LookDeps, "mayTell" | "tell"> {
  return {
    // a host too old to say has no Do Not Disturb of its own to break: its cards are held by the views
    mayTell: async () => !(await cap<{ on?: boolean } | undefined>("notify", "dnd", {}).catch(() => undefined))?.on,
    tell: async (due) => {
      await cap("notify", "toast", { text: updateCardText(bot.title, due), action: "Open", view: { viewId: "main", params: { conversationId: bot.id } }, deliver: true });
    },
  };
}
