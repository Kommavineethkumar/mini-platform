// "Copy as call" (Labs: `labs.copycall`, design hub frontier.html#copy-as-call, BUILD.md row 20): hold ⌥ (Alt) in the
// palette and each action row shows the `mini call` line that runs the same action from a terminal, with Copy. The line
// uses the developer CLI's real syntax (crates/mini `call`, README "Developer CLI", developer/actions-and-agents.md):
//   mini call <action> ['<json input>'] [--as-agent NAME] [--no-wait]
// Values come from the action's input schema as placeholders (`"<title>"`, `<count>`), never from anything typed in the
// palette's form, so a copied line holds no names, paths or secrets.
import type { ActionInfo } from "@mini/types";
import { isSecretKey, looksSecret, scrubSecrets, shellWord } from "@mini/types/callLine";
import type { Field } from "../../state/schema";

/** Quote a word for a POSIX shell only when it needs it (action ids are dotted words and never do). */
export { shellWord };

/** The placeholder for one input field: strings and choices in quotes, everything else bare, so the type shows. */
export function placeholder(f: Field): string {
  if (f.type === "enum" && f.options?.length) return JSON.stringify(`<${f.options.map((o) => o.value).join("|")}>`);
  if (f.type === "string") return JSON.stringify(`<${f.key}>`);
  return `<${f.key}>`;
}

/** The input object as text with placeholders: required fields, or every field when none is required. */
export function placeholderInput(fields: readonly Field[]): string | null {
  const shown = fields.some((f) => f.required) ? fields.filter((f) => f.required) : fields;
  if (!shown.length) return null;
  return `{${shown.map((f) => `${JSON.stringify(f.key)}:${placeholder(f)}`).join(",")}}`;
}

/** The `mini call` line for `action`, its input written from `fields` (the action's input schema) as placeholders. */
export function callLine(action: Pick<ActionInfo, "id">, fields: readonly Field[]): string {
  const input = placeholderInput(fields);
  return `mini call ${shellWord(action.id)}${input ? ` ${shellWord(input)}` : ""}`;
}

/**
 * The `mini call` line for a control outside the palette (a top-bar button, a "More actions" item): exactly the input the
 * control sends, as its app declared it (`fixed`, never anything typed), plus a placeholder for each required field the
 * control does not give. A control that sends nothing gets the bare line. Unlike `callLine`, optional fields stay out:
 * the control does not send them, so the line would not be the same call.
 */
export function controlCallLine(actionId: string, fields: readonly Field[], fixed?: unknown): string {
  const given = fixed && typeof fixed === "object" && !Array.isArray(fixed) ? (fixed as Record<string, unknown>) : {};
  const parts: string[] = [];
  for (const [k, v] of Object.entries(given)) {
    // A value an app put in its control can still be a secret: it goes in as a placeholder, never as itself.
    const f = fields.find((x) => x.key === k);
    const json = isSecretKey(k) || looksSecret(v) ? (f ? placeholder(f) : JSON.stringify(`<${k}>`)) : JSON.stringify(scrubSecrets(v));
    if (json !== undefined) parts.push(`${JSON.stringify(k)}:${json}`);
  }
  for (const f of fields) if (f.required && !(f.key in given)) parts.push(`${JSON.stringify(f.key)}:${placeholder(f)}`);
  return `mini call ${shellWord(actionId)}${parts.length ? ` ${shellWord(`{${parts.join(",")}}`)}` : ""}`;
}

// The secret checks are shared with the Dashboard's own tiles (@mini/types/callLine), so every line hides the same values.
export { isSecretKey, looksSecret, scrubSecrets };
