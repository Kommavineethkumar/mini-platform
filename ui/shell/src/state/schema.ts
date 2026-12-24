// JSON schema (action input) -> form fields. Handles string / number / integer / boolean / enum; anything more
// structured (object, array, oneOf …) becomes a JSON text field so no action is ever un-runnable from the palette.

export type FieldType = "string" | "number" | "integer" | "boolean" | "enum" | "json";
export interface Field {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  description?: string;
  options?: { value: string; label: string }[];
  /** Raw default from the schema. */
  default?: unknown;
  min?: number;
  max?: number;
  multiline?: boolean;
  format?: string;
  /** A list of plain words: typed on one line with commas between, instead of as JSON. */
  list?: true;
}
export type FormValues = Record<string, string | boolean>;

export const humanize = (key: string) => {
  const s = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ").trim().toLowerCase();
  return s ? s[0]!.toUpperCase() + s.slice(1) : key;
};

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);

/** What a description says beyond the label over it: "Follow up: a date" under "Follow up" is "A date". */
const hintOf = (text: unknown, label: string): string | undefined => {
  if (typeof text !== "string" || text === label) return undefined;
  const rest = text.startsWith(`${label}: `) ? text.slice(label.length + 2) : text;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
};

/** A list of words as it is typed; as JSON when one of them holds a comma itself. */
export const listText = (v: unknown): string => (Array.isArray(v) ? (v.some((x) => typeof x !== "string" || /[,\n]/.test(x)) ? JSON.stringify(v) : v.join(", ")) : "");

export function schemaToFields(schema: unknown): Field[] {
  if (!isObj(schema)) return [];
  const props = isObj(schema.properties) ? schema.properties : null;
  if (!props) return [];
  const required = new Set<string>(Array.isArray(schema.required) ? schema.required.filter((r: unknown): r is string => typeof r === "string") : []);
  const out: Field[] = [];
  for (const [key, raw] of Object.entries(props)) {
    const p = isObj(raw) ? raw : {};
    const base = { key, label: typeof p.title === "string" ? p.title : humanize(key), required: required.has(key), description: hintOf(p.description, typeof p.title === "string" ? p.title : humanize(key)), default: p.default };
    // `type` may be an array like ["string","null"].
    const t = Array.isArray(p.type) ? (p.type.find((x: unknown) => x !== "null") as string | undefined) : (p.type as string | undefined);
    if (Array.isArray(p.enum) && p.enum.length && p.enum.every((e: unknown) => ["string", "number", "boolean"].includes(typeof e))) {
      out.push({ ...base, type: "enum", options: p.enum.map((e: unknown) => ({ value: String(e), label: String(e) })) });
    } else if (t === "boolean") {
      out.push({ ...base, type: "boolean" });
    } else if (t === "number" || t === "integer") {
      out.push({ ...base, type: t, min: typeof p.minimum === "number" ? p.minimum : undefined, max: typeof p.maximum === "number" ? p.maximum : undefined });
    } else if (t === "string" || t === undefined) {
      if (t === undefined && (p.properties || p.items || p.oneOf || p.anyOf || p.allOf)) out.push({ ...base, type: "json" });
      else out.push({ ...base, type: "string", // A day has a picker, which says by itself how it is written.
        ...(p.format === "date" ? { description: undefined } : {}), multiline: (typeof p.maxLength === "number" && p.maxLength > 200) || p.format === "textarea", format: p.format === "date" ? "mini-day" : typeof p.format === "string" ? p.format : undefined });
    } else if (t === "array" && isObj(p.items) && p.items.type === "string" && !p.items.enum) {
      out.push({ ...base, type: "string", list: true, description: [base.description, "Put commas between them."].filter(Boolean).join(". ") });
    } else {
      out.push({ ...base, type: "json" });
    }
  }
  // Required fields first; otherwise schema order. The host may hand properties back in any order, so a schema can say it: `x-order`.
  const order: unknown[] = Array.isArray(schema["x-order"]) ? schema["x-order"] : [];
  const place = (f: Field, i: number) => { const at = order.indexOf(f.key); return at < 0 ? order.length + i : at; };
  return out.map((f, i) => ({ f, i: place(f, i) })).sort((a, b) => Number(b.f.required) - Number(a.f.required) || a.i - b.i).map((x) => x.f);
}

export function initialValues(fields: Field[]): FormValues {
  const v: FormValues = {};
  for (const f of fields) {
    if (f.type === "boolean") v[f.key] = typeof f.default === "boolean" ? f.default : false;
    else if (f.list) v[f.key] = listText(f.default);
    else if (f.type === "json") v[f.key] = f.default === undefined ? "" : JSON.stringify(f.default);
    else if (f.default !== undefined && f.default !== null) v[f.key] = String(f.default);
    else v[f.key] = f.type === "enum" && f.required && f.options?.length ? f.options[0]!.value : "";
  }
  return v;
}

export interface Coerced { input: Record<string, unknown>; errors: Record<string, string> }

/** Turn form strings back into a typed input object; empty optional fields are omitted. */
export function coerceInput(fields: Field[], values: FormValues): Coerced {
  const input: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const raw = values[f.key];
    if (f.type === "boolean") {
      // An untouched optional boolean is omitted so the action's own default applies.
      if (raw === true || (raw === false && (f.required || f.default !== undefined))) input[f.key] = raw === true;
      continue;
    }
    const s = typeof raw === "string" ? raw.trim() : "";
    if (!s) {
      if (f.required) errors[f.key] = "Required";
      continue;
    }
    if (f.list && !s.startsWith("[")) {
      const items = s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
      if (items.length) input[f.key] = items;
      else if (f.required) errors[f.key] = "Required";
    } else if (f.list) {
      try { input[f.key] = JSON.parse(s); } catch { errors[f.key] = "Put commas between them"; }
    } else if (f.type === "string") input[f.key] = typeof raw === "string" ? raw : s;
    else if (f.type === "enum") {
      const opt = f.options?.find((o) => o.value === s);
      if (!opt) { errors[f.key] = "Choose one of the options"; continue; }
      const orig = Number(s);
      input[f.key] = s !== "" && !Number.isNaN(orig) && /^-?\d+(\.\d+)?$/.test(s) ? orig : s === "true" ? true : s === "false" ? false : s;
    } else if (f.type === "number" || f.type === "integer") {
      const n = Number(s);
      if (!Number.isFinite(n)) { errors[f.key] = "Enter a number"; continue; }
      if (f.type === "integer" && !Number.isInteger(n)) { errors[f.key] = "Enter a whole number"; continue; }
      if (f.min !== undefined && n < f.min) { errors[f.key] = `At least ${f.min}`; continue; }
      if (f.max !== undefined && n > f.max) { errors[f.key] = `At most ${f.max}`; continue; }
      input[f.key] = n;
    } else {
      try { input[f.key] = JSON.parse(s); } catch { errors[f.key] = "Enter valid JSON"; }
    }
  }
  return { input, errors };
}

/** True when every required field already has a usable value (so Enter can run without opening the form). */
export function isReady(fields: Field[], values: FormValues): boolean {
  return Object.keys(coerceInput(fields, values).errors).length === 0;
}
