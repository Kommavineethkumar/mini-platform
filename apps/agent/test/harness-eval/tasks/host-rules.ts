/**
 * What Mini's host does with an agent's call before the app gets it: which inputs it refuses, and what it asks the person about.
 * The real rules are in crates/mini-host/src/dispatch.rs (`validate_input`, `check_undeclared`, `evaluate_call`, `invoke_inner`).
 *
 * crates/mini-host/testdata/agent-calls.json holds calls and what comes of them. Both sides run it, the host in
 * crates/mini-host/src/agent_calls_tests.rs and this file in host-rules.test.ts, so a rule that changes on one side only fails a test.
 *
 * Left out, because no job here needs it: lasting rules a person made, an organisation's policy, the Stain lab, and actions
 * that ask every time (`asks`).
 */
import type { Mode } from "../../../src/core/types";
import { refuse } from "./refuse";

type Obj = Record<string, unknown>;
export interface Called { id: string; sideEffect?: string; input?: unknown }
interface Schema { type?: string; required?: string[]; properties?: Record<string, { type?: string | string[] }>; additionalProperties?: unknown }

const FITS: Record<string, (v: unknown) => boolean> = {
  string: (v) => typeof v === "string", number: (v) => typeof v === "number", integer: (v) => Number.isInteger(v), boolean: (v) => typeof v === "boolean",
  array: Array.isArray, object: (v) => typeof v === "object" && !Array.isArray(v),
};

/** Refuses an input the host would. It looks at the top level only, lets null through, and does not read a list of types. */
export function checkInput(def: Called, input: Obj): void {
  const schema = (def.input ?? {}) as Schema, props = schema.properties ?? {};
  if (schema.type === "object") {
    for (const k of schema.required ?? []) if (!(k in input)) refuse("invalid_input", `${def.id} needs ${k}.`);
    for (const [k, v] of Object.entries(input)) {
      const want = props[k]?.type;
      if (typeof want === "string" && v !== null && FITS[want] && !FITS[want](v)) refuse("invalid_input", `${k} must be a ${want}.`);
    }
  }
  if (schema.additionalProperties === true || (typeof schema.additionalProperties === "object" && schema.additionalProperties)) return;
  for (const k of Object.keys(input)) if (!(k in props)) refuse("invalid_input", `${def.id} does not take ${k}.`, { reason: "undeclared_input", key: k });
}

const RANK: Record<Mode, number> = { read: 0, ask: 1, full: 2 };

/** `mode` is the person's; `asked` is what the call brought along, which can only make it stricter. */
export function verdict(def: Called, mode: Mode, asked?: Mode): "allow" | "ask" | "deny" {
  const at = asked && RANK[asked] < RANK[mode] ? asked : mode, effect = def.sideEffect ?? "none";
  if (effect === "none") return "allow";
  if (at === "read") return "deny";
  return at === "full" && effect === "local" ? "allow" : "ask";
}

/** One input, whatever the order of its keys: a yes covers exactly the input that was asked about. */
export const inputKey = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Obj).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
