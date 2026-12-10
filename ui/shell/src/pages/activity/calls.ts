// "Copy as call" on the Activity page (Labs: `labs.copycall`, design hub frontier.html#copy-as-call: "The Inspect list below
// shows every call, from the window and from the terminal"; flow ENG-12, "Inspect gains the call stream"). Each action call
// in the log can hand you the `mini call` line that runs the same action from a terminal, and says where the call came from
// when Mini knows: this window, or a terminal (`mini call --as-agent NAME`). Pure: no DOM, no store.
//
// The line is written from the action's input schema as placeholders, never from what the call was given: the host's row
// carries no input, and a line must never hold a name, a path or a secret.
import type { ActionDef, ActivityEvent } from "@mini/types";
import { schemaToFields, type Field } from "../../state/schema";
import { callLine } from "../../frame/palette/call";

/** An action row's line and the action's title (for the Copy button's name). */
export interface ActivityCall { line: string; title: string }

/** An action as Mini knows it: from the catalog (`GET /actions`, whole input schema) or an app's slim manifest row. */
export type KnownAction = Pick<ActionDef, "id" | "title" | "input">;

/**
 * The fields of an input schema, as placeholders take them. A slim manifest row keeps only `required` (no `properties`), so a
 * required key with no property is still named, as a bare placeholder, since its type is not known.
 */
export function callFields(input: unknown): Field[] {
  const fields = schemaToFields(input);
  const req = input && typeof input === "object" && Array.isArray((input as { required?: unknown }).required) ? (input as { required: unknown[] }).required : [];
  for (const k of req) if (typeof k === "string" && k && !fields.some((f) => f.key === k)) fields.push({ key: k, label: k, type: "json", required: true });
  return fields;
}

/**
 * The `mini call` line for an activity row, or null when the row is not an action call, or Mini no longer has the action (a
 * line is never made up for an action Mini does not have). `actionOf` finds the action its app declares.
 */
export function activityCall(e: Pick<ActivityEvent, "kind" | "action" | "appId">, actionOf: (appId: string, actionId: string) => KnownAction | undefined): ActivityCall | null {
  if (e.kind !== "action.invoke" || !e.action || !e.appId) return null;
  const def = actionOf(e.appId, e.action);
  if (!def || def.id !== e.action) return null;
  return { line: callLine({ id: def.id }, callFields(def.input)), title: def.title || def.id };
}

/** Where an action call came from, when Mini can tell. */
export interface CallOrigin {
  kind: "window" | "terminal" | "elsewhere";
  /** A short tag for the list ("This window", "Terminal"); absent when the list shows none. */
  tag?: string;
  /** One sentence for the event sheet. */
  words: string;
}

/**
 * Where an action call came from: this window (it made the call, by its invocation id), a terminal (`mini call --as-agent`,
 * which the host records as the external agent "cli"), or, for a call made as you that this window did not make, somewhere
 * else Mini cannot name. Calls by the Agent, an app or another external agent: null, since Who already says it.
 */
export function callOrigin(e: Pick<ActivityEvent, "kind" | "actor" | "detail">, mine: (invocation: unknown) => boolean): CallOrigin | null {
  if (e.kind !== "action.invoke") return null;
  if (mine(e.detail?.invocation)) return { kind: "window", tag: "This window", words: "Called from this window." };
  const a = e.actor;
  if (a.kind === "external" && a.agentId === "cli") {
    return { kind: "terminal", tag: "Terminal", words: `Called from a terminal with mini call, as ${a.name || "an agent"}.` };
  }
  if (a.kind === "user") {
    return { kind: "elsewhere", words: "Called as you, not from this window: from a terminal, another Mini window, or this window before it last opened." };
  }
  return null;
}
