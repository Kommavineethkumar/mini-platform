// A run that another app started (`agent.ask.v1`, a sub-agent, a bot it fires), with words of its own choosing.
//
// The host takes what a run calls as the agent's, so a read goes through without a question. What answers only the person and
// their agents does not answer for such a run: the app gets the run's words back. The team's actions refuse another app by
// themselves (apps/platform/src/teamCallers.ts) and the host asks the person before another app is given private content
// (crates/mini-host/src/release.rs), so an app that wants either calls it itself. The agent's memory stays out for the same reason.
// Everything else is as in any run.
import { K } from "./store";
import type { ActionInfo, AgentPlatform, InvokeResponse, KvStore } from "./types";

/** Private content whatever the app's manifest says: the host's own list (`BUILTIN_SEALED` in crates/mini-host/src/release.rs), and what quotes a chat. */
const PRIVATE: ReadonlySet<string> = new Set(["agent.conversations.search.v1", "agent.memory.recall.v1", "agent.memory.files.v1", "agent.conversations.read.v1", "agent.chat.export.v1", "terminal.output.v1", "browser.history.search.v1", "browser.widget.recent.v1"]);

/** An app that is not Mini's own. The host keeps the `dev.mini.` ids for the apps that come with Mini (mini-contract namespace.rs). */
export const isAnotherApp = (actor: { kind?: string; appId?: string } | undefined): boolean => actor?.kind === "app" && !(actor.appId ?? "").startsWith("dev.mini.");

/**
 * Is this chat one that the calling app started itself? It may go on in that one and have its answers. Any other chat is the
 * person's, and its words are asked for with `agent.conversations.read.v1`, which the host asks them about.
 */
export async function startedChat(kv: Pick<KvStore, "get">, actor: { appId?: string } | undefined, conversationId: string): Promise<boolean> {
  return !!actor?.appId && (await kv.get<unknown>(K.askedBy(conversationId))) === actor.appId;
}

/** What a run another app started goes without. */
export const notForApps = (a: Pick<ActionInfo, "id" | "reads">): boolean => a.id.startsWith("platform.team.") || a.reads === "sealed" || PRIVATE.has(a.id);

/** The two ways a run reaches actions, without those: they are not listed, and a call of one is answered instead of sent. */
export function forAnotherApp(base: Pick<AgentPlatform, "listTools" | "invoke">): Pick<AgentPlatform, "listTools" | "invoke"> {
  const { listTools, invoke } = base, left = new Set<string>();
  return {
    async listTools() {
      const all = await listTools.call(base);
      for (const a of all) if (notForApps(a)) left.add(a.id);
      return all.filter((a) => !left.has(a.id));
    },
    async invoke(action, ...rest): Promise<InvokeResponse> {
      if (left.has(action) || notForApps({ id: action })) return { status: "denied", error: { code: "forbidden", message: "Another app started this task, so it goes without what your team has here and your private content." }, invocation: "" };
      return invoke.call(base, action, ...rest);
    },
  };
}
