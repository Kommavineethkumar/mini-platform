// Who may use People's actions. Contacts are the person's own, so there are three callers and no more: People itself (its
// view, its worker, its widget: the host runs a widget as the app), the person (the shell draws the launcher's screens and the
// CLI asks as them), and Mini. An agent, another app or an outside program is refused by every action, and so is any of the
// three while an agent run is behind the call (`task`). docs/design/people.md, rule 3. Pure: no SDK, no DOM.
import { PEOPLE_APP } from "./types";

type Actor = { kind?: string; appId?: string } | null | undefined;

/** `app`: People's own code. `person`: the person or Mini. `other`: refused. */
export type Caller = "app" | "person" | "other";

export function callerOf(actor: Actor, task: unknown): Caller {
  if (task !== undefined && task !== null && task !== "") return "other";
  if (actor?.kind === "app") return actor.appId === PEOPLE_APP ? "app" : "other";
  return actor?.kind === "user" || actor?.kind === "system" ? "person" : "other";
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
  problem("forbidden", "Contacts are only for the person who keeps them, so agents and other apps cannot use them. Open People yourself and copy what you want to share.", "person_only");
