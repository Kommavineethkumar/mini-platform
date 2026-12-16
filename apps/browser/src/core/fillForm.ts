// Whole-form fill with one approval, the rule: whether a batch of fields may be typed, and the card lines the person approves.
//
// Pure. It decides on the fields and the page it is given and touches nothing. The action that asks first and then types is a
// later step; this only checks and words the card.
//
// The whole batch is refused, never half filled: it names the first field that fails and returns nothing to type. A field the
// agent never fills (password, payment, one-time code) is refused through `sensitiveField`, the same check the single fill makes.
// The card shows what is typed: text with characters a person cannot see is refused, so `fields[i].text` is the text on the card
// apart from collapsed whitespace, and a long value is clipped with a count of what is hidden. A refusal never repeats a value.
// The action must type `fields` and show `lines` as returned, not rebuild either from its own input.
import { sensitiveField, type SnapNode } from "./automation";

/** Most fields one call may fill. */
export const FILL_FORM_MAX = 20;
/** Longest text for one field (the single fill allows more). */
export const FILL_FORM_TEXT_MAX = 2000;
/** Longest value shown on the card; the rest is counted, not shown. */
export const FILL_FORM_LINE_MAX = 200;
const LABEL_MAX = 60;

export interface FillFormField { ref: string; text: string }

/** The codes are the ones the single fill throws, so the action can throw `plan.code` with `plan.message` as they are. */
export type FillFormPlan =
  | { ok: true; fields: FillFormField[]; lines: string[] }
  | { ok: false; code: "invalid_input" | "denied_by_rule"; message: string };

// Control and format characters (bidi overrides, zero-width): not shown by a page or a card. HIDDEN has no `g`, so `test` keeps no state.
const HIDDEN = /[\p{Cc}\p{Cf}]/u;
const HIDDEN_ALL = /[\p{Cc}\p{Cf}]/gu;
const refuse = (code: "invalid_input" | "denied_by_rule", message: string): FillFormPlan => ({ ok: false, code, message });
const clip = (s: string, max: number) => Array.from(s).slice(0, max).join("");

/** Page text as a person sees it: one line, nothing hidden. Not clipped, so the guard can read all of it. */
function plain(s: unknown): string {
  return typeof s === "string" ? s.replace(/\s+/g, " ").replace(HIDDEN_ALL, "").trim() : "";
}

/** Page text made safe to show: `plain`, and short. */
function clean(s: unknown): string {
  return clip(plain(s), LABEL_MAX).trim();
}

/** The value as the card shows it. The count of a clipped value is of typed characters, not of collapsed ones. */
function shown(text: string): string {
  if (text === "") return "(cleared)";
  const one = text.replace(/\s+/g, " ").trim();
  // Text that is only spaces or line breaks is typed as it is, so the card must not call it cleared.
  if (one === "") return "(blank space only)";
  const chars = Array.from(one);
  if (chars.length <= FILL_FORM_LINE_MAX) return one;
  // Walk the typed text, collapsing as `one` does, to see how many typed characters the shown part uses up.
  const typed = Array.from(text);
  let used = 0;
  let count = 0;
  let afterSpace = true;
  for (const c of typed) {
    used++;
    if (/\s/.test(c)) {
      if (afterSpace) continue;
      afterSpace = true;
    } else {
      afterSpace = false;
    }
    if (++count === FILL_FORM_LINE_MAX) break;
  }
  const more = typed.length - used;
  return `${chars.slice(0, FILL_FORM_LINE_MAX).join("")}… (and ${more} more character${more === 1 ? "" : "s"})`;
}

export function fillFormPlan(fields: unknown, nodeOf: (ref: string) => Pick<SnapNode, "role" | "name" | "placeholder"> | undefined): FillFormPlan {
  if (!Array.isArray(fields) || fields.length === 0) return refuse("invalid_input", "Give at least one field to fill.");
  if (fields.length > FILL_FORM_MAX) return refuse("invalid_input", `A form can have at most ${FILL_FORM_MAX} fields filled at once.`);
  // A Set, so a ref such as "__proto__" or "constructor" never reaches an object's own keys.
  const seen = new Set<string>();
  const out: FillFormField[] = [];
  const lines: string[] = [];
  for (const entry of fields as unknown[]) {
    const e = typeof entry === "object" && entry !== null && !Array.isArray(entry) ? (entry as Record<string, unknown>) : null;
    if (!e || typeof e.ref !== "string" || e.ref === "" || typeof e.text !== "string") return refuse("invalid_input", "Each field needs a ref and the text to put in it.");
    const { ref, text } = e as { ref: string; text: string };
    const node = nodeOf(ref);
    // A missing node would pass the guard (it has nothing to test), so it is refused here.
    if (!node) return refuse("invalid_input", "A field is no longer on the page. Look at the page again.");
    const label = clean(node.name) || clean(node.placeholder) || "Unnamed";
    // The guard reads the name as the page wrote it and as the card shows it: "Pass​word" is a password field to a person.
    if (sensitiveField(node) || sensitiveField({ role: node.role, name: plain(node.name), placeholder: plain(node.placeholder) })) return refuse("denied_by_rule", `The ${label} field is not filled by the agent.`);
    if (text.length > FILL_FORM_TEXT_MAX) return refuse("invalid_input", `The text for the ${label} field is too long (at most ${FILL_FORM_TEXT_MAX} characters).`);
    if (HIDDEN.test(text.replace(/[\n\r\t]/g, ""))) return refuse("invalid_input", `The text for the ${label} field has characters that cannot be seen. Remove them and try again.`);
    if (seen.has(ref)) return refuse("invalid_input", `The ${label} field is listed twice.`);
    seen.add(ref);
    out.push({ ref, text });
    lines.push(`${label}: ${shown(text)}`);
  }
  return { ok: true, fields: out, lines };
}
