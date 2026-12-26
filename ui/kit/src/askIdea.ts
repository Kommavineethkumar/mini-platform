// "Ask the Agent …" in an app: one of the Agent's shared ideas (@mini/types agentIdeas.ts), or words of the app's own, handed over as a
// draft (`ask.agent`, CONTRACT § 3.8). The Agent opens in a chat of its own with the words in its message box; the person changes
// them, and sends them or not. An app is not told which others are installed, so the row is always there and says so when nothing answers.
import { agentIdea } from "@mini/types";

type Send = (ask: { intent: "ask.agent"; data: { prompt: string; chat: string } }) => Promise<{ ok?: boolean; status?: string; error?: { message?: string } }>;
const FAILED = "The Agent could not be opened. Try again.";

/** `what` is the id of an idea, or the words themselves. `send` is the app's `mini.intents.send`, `tell` says what went wrong. */
export async function askTheAgent(send: Send, what: string, tell: (message: string) => void): Promise<void> {
  try {
    const r = await send({ intent: "ask.agent", data: { prompt: agentIdea(what)?.prompt ?? what, chat: "new" } });
    if (r.status === "none") tell("The Agent is not installed. You can add it from the Library.");
    else if (!r.ok && r.status !== "cancelled") tell(r.error?.message ?? FAILED);
  } catch { tell(FAILED); }
}
