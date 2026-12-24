// A step's input as the action asks for it. Templates and a person's choices are text ("30 days", "Kind and month"), while an
// action may take a number, a yes or no, a list or one of its own words. With the action's input schema, as the host lists it,
// a run (worker.ts) and a preview (practice.ts) both turn a text into what the field takes, and only where that is certain:
//
//   a list      "{{steps.0.output.files}}" and nothing else arrives as the list itself, whole
//   a number    "30", or "30 days" for a field that names days (olderThanDays); "1 year" there is left as it is, and refused
//   a word      "Kind and month" for a field that takes kindAndMonth: the same letters, in any case and with any spaces
//   yes or no   "Yes", "No", "true", "false"
//   nothing     an optional choice left empty leaves the field out, where an empty text would be refused
//
// Everything else stays as it was filled in, so the host's own check still says what is wrong. Pure.
import { lookup } from "./core";
import { wholePath } from "./stepEach";
import { keyWords } from "./readable";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const letters = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** "30" or, for a field whose name says the unit, "30 days". */
function numberOf(key: string, text: string, whole: boolean): number | undefined {
  const m = /^(-?\d{1,15}(?:\.\d+)?)(?:\s*(\p{L}+))?$/u.exec(text);
  const unit = m?.[2]?.toLowerCase();
  if (!m || (unit && !keyWords(key).some((w) => w === unit || w === `${unit}s`))) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) && (!whole || Number.isInteger(n)) ? n : undefined;
}

/**
 * `filled`, a step's input with its templates filled in, as `schema` asks for it. The same object when nothing needs changing.
 * `from`: the input as it was written and what its templates name, for a list to arrive as a list.
 */
export function fitInput(filled: Record<string, unknown>, schema: unknown, from?: { raw: unknown; vars: Record<string, unknown> }): Record<string, unknown> {
  const fields = isRecord(schema) && isRecord(schema.properties) ? schema.properties : undefined;
  if (!fields) return filled;
  const required = isRecord(schema) && Array.isArray(schema.required) ? schema.required : [];
  const raw = from?.raw, out = { ...filled };
  let changed = false;
  for (const [key, value] of Object.entries(filled)) {
    const field = fields[key];
    if (typeof value !== "string" || !isRecord(field)) continue;
    const types = (Array.isArray(field.type) ? field.type : [field.type]).filter((t): t is string => typeof t === "string");
    const put = (v: unknown) => { out[key] = v; changed = true; };
    const leaveOut = () => { if (!required.includes(key)) { delete out[key]; changed = true; } };
    const text = value.trim();
    if (types.includes("string")) {
      if (!Array.isArray(field.enum) || field.enum.includes(value)) continue;
      if (!text) { leaveOut(); continue; }
      const same = field.enum.filter((w): w is string => typeof w === "string" && letters(w) === letters(text));
      if (same.length === 1) put(same[0]);
      continue;
    }
    const path = isRecord(raw) && typeof raw[key] === "string" ? wholePath(raw[key]) : undefined;
    if ((types.includes("array") || types.includes("object")) && from && path) {
      const v = lookup(from.vars, path);
      if (types.includes(Array.isArray(v) ? "array" : isRecord(v) ? "object" : "")) { put(v); continue; }
    }
    const number = types.includes("number") || types.includes("integer");
    if (!number && !types.includes("boolean")) continue;
    if (!text) { leaveOut(); continue; }
    if (number) { const n = numberOf(key, text, !types.includes("number")); if (n !== undefined) put(n); }
    else if (/^(?:yes|no|true|false)$/i.test(text)) put(/^(?:yes|true)$/i.test(text));
  }
  return changed ? out : filled;
}

/** The input schema of `action` in the host's list. */
export const schemaOf = (action: string, actions: readonly { id: string; input?: unknown }[]): unknown => actions.find((a) => a.id === action)?.input;
