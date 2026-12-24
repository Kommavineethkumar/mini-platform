// Who may use People's actions. Contacts are the person's own, so there are three callers and no more: People itself (its
// view and its worker), the person (the shell draws the launcher's screen and the CLI asks as them), and Mini. An agent, another
// app or an outside program is refused by every action but one, and so is any of the three while an agent run is behind the
// call (`task`). The one is `people.lookup.v1`, which also takes Mini's own Agent (`agentAsks`). docs/design/people.md, rule 3.
// Pure: no SDK, no DOM.
import { PEOPLE_APP } from "./types";

type Actor = { kind?: string; appId?: string; runId?: string } | null | undefined;
const AGENT_APP = "dev.mini.agent";

/** `app`: People's own code. `person`: the person or Mini. `other`: refused. */
export type Caller = "app" | "person" | "other";

export function callerOf(actor: Actor, task: unknown): Caller {
  if (task !== undefined && task !== null && task !== "") return "other";
  if (actor?.kind === "app") return actor.appId === PEOPLE_APP ? "app" : "other";
  return actor?.kind === "user" || actor?.kind === "system" ? "person" : "other";
}

/**
 * Mini's own Agent, in the person's chat, answering what they just asked. `unattended` is filled in by the Agent and never by
 * the model (apps/agent/src/core/asked.ts): true in a run nobody is in, false in the person's own chat, and absent in anything
 * else, such as a bot's chat, a sub-agent, or a call that a recipe or another app passed on. Only the false will do.
 */
export function agentAsks(actor: Actor, task: unknown, input: unknown): boolean {
  return actor?.kind === "agent" && actor.appId === AGENT_APP && !!actor.runId && task === actor.runId
    && (input as { unattended?: unknown } | null | undefined)?.unattended === false;
}

/** An error with the contract's code; `detail.reason` is for the view. */
export const problem = (code: string, message: string, reason?: string): Error =>
  Object.assign(new Error(message), { code, ...(reason ? { detail: { reason } } : {}) });

/** Failures of the host that say, in words for a person, what to do about them: "Your data is locked. Unlock Mini to …". */
const TELLING = ["conflict", "denied_by_rule", "capability_not_granted"];

/** What did not happen, and why when the host said something a person can act on. */
export function failed(what: string, cause: unknown, reason: string): Error {
  const { code, message } = (cause ?? {}) as { code?: unknown; message?: unknown };
  return typeof code === "string" && TELLING.includes(code) && typeof message === "string" && message
    ? problem(code, `${what} ${message}`, reason)
    : problem("internal", `${what} Try again.`, reason);
}

export const refused = (): Error =>
  problem("forbidden", "Contacts are only for the person who keeps them, so agents and other apps cannot use them. The one exception is Mini's Agent, which can look one person up when you ask it in a chat.", "person_only");
/** What everyone else hears of a lookup, for the Agent to pass on. */
export const notAsked = (): Error => problem("forbidden", "Contacts can only be looked up in a chat, when you ask.", "not_asked");
export const turnedOff = (): Error => problem("forbidden", "Looking people up is turned off. It can be turned on in People, under More.", "turned_off");
/**
 * The host lends `storage.person` to a lookup only when the Agent's own window made the call (personscope.rs `lend`). It did not
 * here: something passed the call on, or this Mini is older (docs/design/people.md, "Asked by the Agent").
 */
export const cannotOpen = (): Error => problem("forbidden", "Contacts can only be looked up by the Agent itself, in its own window. Open People to look it up.", "host");
