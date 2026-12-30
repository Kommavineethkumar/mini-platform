// A form from an action's JSON schema: descriptors for the fields, the raw text the person types, and the input to send.
// Only top-level properties become fields; anything nested (objects, arrays of objects) is a small JSON box.
import { dayNumber } from "./dates";
import type { JsonSchema } from "./types";

export type FieldKind = "string" | "text" | "number" | "integer" | "boolean" | "enum" | "date" | "stringList" | "json";
export interface Field {
  key: string; label: string; hint?: string; required: boolean; kind: FieldKind;
  options?: string[]; min?: number; max?: number; maxLength?: number; placeholder?: string; defaultValue?: unknown;
}
export type Raw = Record<string, string | boolean>;

const humanize = (k: string) => { const s = k.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
const types = (s: JsonSchema): string[] => (Array.isArray(s.type) ? s.type : s.type ? [s.type] : []).filter((t) => t !== "null");
const constOptions = (s: JsonSchema): string[] | undefined => {
  const alts = s.oneOf ?? s.anyOf;
  if (alts?.length && alts.every((a) => a.const !== undefined)) return alts.map((a) => String(a.const));
  return undefined;
};

export function fieldsOf(schema: JsonSchema | undefined | null): Field[] {
  const props = schema && typeof schema === "object" && schema.properties && typeof schema.properties === "object" ? schema.properties : {};
  const required = new Set(Array.isArray(schema?.required) ? schema.required : []);
  const out: Field[] = [];
  for (const [key, raw] of Object.entries(props)) {
    const s: JsonSchema = raw && typeof raw === "object" ? raw : {};
    const t = types(s);
    const f: Field = { key, label: s.title || humanize(key), hint: s.description, required: required.has(key), kind: "json", defaultValue: s.default };
    const opts = (Array.isArray(s.enum) && s.enum.length ? s.enum.map(String) : undefined) ?? constOptions(s);
    if (opts) { f.kind = "enum"; f.options = opts; }
    else if (t[0] === "boolean") f.kind = "boolean";
    else if (t[0] === "integer" || t[0] === "number") { f.kind = t[0]; f.min = s.minimum; f.max = s.maximum; }
    else if (t[0] === "string" && s.format === "date") f.kind = "date";
    else if (t[0] === "string") { f.kind = s.format === "textarea" || (s.maxLength ?? 0) > 300 || /^(text|body|content|prompt|markdown)$/i.test(key) ? "text" : "string"; f.maxLength = s.maxLength; }
    else if (t[0] === "array" && s.items && types(s.items)[0] === "string" && !(s.items.enum)) { f.kind = "stringList"; f.placeholder = "One per line"; }
    else f.kind = "json";
    out.push(f);
  }
  // Required fields first, then declared order.
  return out.sort((a, b) => Number(b.required) - Number(a.required));
}

export function rawText(v: unknown): string | boolean {
  if (typeof v === "boolean") return v;
  if (v === undefined || v === null) return "";
  if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v.join("\n");
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** The form's starting values: schema defaults, or an earlier input. */
export function initialValues(fields: Field[], current?: Record<string, unknown>): Raw {
  const raw: Raw = {};
  for (const f of fields) {
    const v = current && f.key in current ? current[f.key] : f.defaultValue;
    raw[f.key] = f.kind === "boolean" ? v === true : rawText(v) as string;
  }
  return raw;
}

export interface Built { value: Record<string, unknown>; errors: Record<string, string> }

/** The input object to send, and what is wrong in plain words. Empty optional fields are left out. */
export function buildInput(fields: Field[], raw: Raw): Built {
  const value: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const r = raw[f.key];
    if (f.kind === "boolean") { if (r === true || f.required || f.defaultValue !== undefined) value[f.key] = r === true; continue; }
    const text = typeof r === "string" ? r : "";
    if (!text.trim()) { if (f.required) errors[f.key] = `${f.label} is needed.`; continue; }
    switch (f.kind) {
      case "string": case "text": value[f.key] = text; if (f.maxLength && text.length > f.maxLength) errors[f.key] = `${f.label} can be at most ${f.maxLength} characters.`; break;
      case "enum": value[f.key] = text; break;
      case "date": value[f.key] = text; if (dayNumber(text) === null) errors[f.key] = `${f.label} should be a day, like 2026-12-31.`; break;
      case "number": case "integer": {
        const n = Number(text);
        if (!Number.isFinite(n)) { errors[f.key] = `${f.label} should be a number.`; break; }
        if (f.kind === "integer" && !Number.isInteger(n)) { errors[f.key] = `${f.label} should be a whole number.`; break; }
        if (f.min !== undefined && n < f.min) { errors[f.key] = `${f.label} should be at least ${f.min}.`; break; }
        if (f.max !== undefined && n > f.max) { errors[f.key] = `${f.label} should be at most ${f.max}.`; break; }
        value[f.key] = n; break;
      }
      case "stringList": value[f.key] = text.split("\n").map((x) => x.trim()).filter(Boolean); break;
      case "json": try { value[f.key] = JSON.parse(text); } catch { errors[f.key] = `${f.label} should be valid JSON, like {"a": 1}.`; } break;
    }
  }
  return { value, errors };
}

/**
 * The settings to save: what the widget has `now`, with what the form changed since it opened (`was`, then `built`). A setting that has no
 * field here (a choice made in "Choose what it shows") stays, and so does one that another window changed meanwhile.
 */
export function formInput(fields: readonly Field[], was: Record<string, unknown> | undefined, built: Record<string, unknown>, now: Record<string, unknown> | undefined): Record<string, unknown> {
  const before = buildInput([...fields], initialValues([...fields], was)).value, out = { ...now };
  for (const { key } of fields) {
    if (JSON.stringify(before[key]) === JSON.stringify(built[key]) && key in out) continue;
    if (key in built) out[key] = built[key]; else delete out[key];
  }
  return out;
}
