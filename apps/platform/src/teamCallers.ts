// Who may use the team's actions. They read the person's own conversations and write in their name with Platform tools' own
// `portal.api`, and the host asks the person about an agent's call but not about another app's, so another app is refused here.
import type { WorkerCtx } from "@mini/sdk/worker";
import { coded } from "./core";

/** The apps of Mini's own that call for the person: this one (their launcher), the Agent (its search) and Recipes (steps they made). */
const OURS: readonly string[] = ["dev.mini.platform", "dev.mini.agent", "dev.mini.recipes"];

// biome-ignore lint/suspicious/noExplicitAny: every action has its own input and output
type Handler = (input: any, ctx: WorkerCtx) => unknown;

/** The same handlers, with every `platform.team.*` one closed to other apps. */
export function notForOtherApps<T extends object>(handlers: T): T {
  const guarded = Object.entries(handlers as Record<string, Handler>).map(([id, run]) => [id, !id.startsWith("platform.team.") ? run : async (input: unknown, ctx: WorkerCtx) => {
    if (ctx.actor?.kind === "app" && !OURS.includes(ctx.actor.appId ?? "")) throw coded("forbidden", "Only you and your assistants can use what your team has here.");
    return run(input, ctx);
  }]);
  return Object.fromEntries(guarded) as T;
}
