// Recipes by doing, actions done inside an app's own screen (labs.recdo; CONTRACT § 5, "Actions done in an app's own screen"):
// when the person runs one of an app's own declared actions from that app's own screen (a button, a dialog), the app may say so,
// `mini.actions.did(name, input)`, so a recording can keep it as a step. Only the action's id and the same input it would take
// through `invoke`. Shared by `@mini/sdk` and the shell, which checks every message with `parseActionDid` and the input against
// the action's own schema with `checkActionInput`. Nothing here runs, sends or grants anything.

/** App → shell message type. */
export const ACTION_DID = "action.did";

/** An action id as a manifest declares one ("notes.create.v1"), at most 128 characters. */
export const ACTION_DID_ID = /^[^.\s]+(\.[^.\s]+)+\.v[^.\s]*$/;
export const ACTION_DID_ID_MAX = 128;
/** The most the input may weigh as JSON. A recording cuts long strings further. */
export const ACTION_DID_INPUT_MAX = 16_000;
/** How deep the input may nest. */
export const ACTION_DID_DEPTH_MAX = 8;

export interface ActionDid { action: string; input: Record<string, unknown> }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** Keys that would reach an object's prototype when copied: refused, so a copy is never more than plain data. */
const BAD_KEY = new Set(["__proto__", "constructor", "prototype"]);

/** A plain-data copy (strings, finite numbers, booleans, null, arrays, plain objects), or undefined when anything else is in it. */
function plain(v: unknown, depth: number): unknown {
  if (typeof v === "string" || typeof v === "boolean" || v === null) return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (depth >= ACTION_DID_DEPTH_MAX) return undefined;
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (const x of v) {
      const c = plain(x, depth + 1);
      if (c === undefined) return undefined;
      out.push(c);
    }
    return out;
  }
  if (isObj(v)) {
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return undefined;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (BAD_KEY.has(k)) return undefined;
      const c = plain(x, depth + 1);
      if (c === undefined) return undefined;
      out[k] = c;
    }
    return out;
  }
  return undefined;
}

/** The action id, or null when it is not one. */
export function parseActionDidId(raw: unknown): string | null {
  return typeof raw === "string" && raw.length <= ACTION_DID_ID_MAX && ACTION_DID_ID.test(raw) ? raw : null;
}

/**
 * The message's fields, or null: `action` must be an action id, `input` (absent: `{}`) a plain object of JSON data, at most
 * `ACTION_DID_INPUT_MAX` as JSON and `ACTION_DID_DEPTH_MAX` deep. The input is a fresh copy; any other field is dropped.
 */
export function parseActionDid(raw: unknown): ActionDid | null {
  if (!isObj(raw)) return null;
  const action = parseActionDidId(raw.action);
  if (!action) return null;
  const input = raw.input === undefined ? {} : plain(raw.input, 0);
  if (!isObj(input)) return null;
  let size: number;
  try { size = JSON.stringify(input).length; } catch { return null; }
  if (size > ACTION_DID_INPUT_MAX) return null;
  return { action, input };
}

// ---------------------------------------------------------------- the input against the action's own schema

/** Keywords that only describe: they never make a value wrong. */
const NOTES = new Set(["description", "title", "default", "examples", "format", "$comment", "deprecated", "readOnly", "writeOnly", "$schema", "$id", "contentMediaType", "contentEncoding"]);
/** Keywords this checker understands. A schema with any other (`$ref`, `oneOf`, `patternProperties` …) cannot be checked, so its input is refused. */
const KNOWN = new Set([
  "type", "properties", "required", "additionalProperties", "enum", "const", "minimum", "maximum", "exclusiveMinimum",
  "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "pattern", "items", "minItems", "maxItems", "uniqueItems",
  "minProperties", "maxProperties",
]);

const typeOk = (v: unknown, t: unknown): boolean => {
  switch (t) {
    case "string": return typeof v === "string";
    case "number": return typeof v === "number";
    case "integer": return typeof v === "number" && Number.isInteger(v);
    case "boolean": return typeof v === "boolean";
    case "null": return v === null;
    case "array": return Array.isArray(v);
    case "object": return isObj(v);
    default: return false;
  }
};

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function check(schema: unknown, v: unknown, path: string, depth: number): string | null {
  if (schema === true || (isObj(schema) && Object.keys(schema).length === 0)) return null;
  if (!isObj(schema) || depth > ACTION_DID_DEPTH_MAX) return `${path}: the schema cannot be checked`;
  for (const k of Object.keys(schema)) {
    if (!KNOWN.has(k) && !NOTES.has(k) && !k.startsWith("x-")) return `${path}: the schema uses “${k}”, which cannot be checked`;
  }
  const s = schema;
  if (s.type !== undefined) {
    const types = Array.isArray(s.type) ? s.type : [s.type];
    if (!types.some((t) => typeOk(v, t))) return `${path}: must be ${types.join(" or ")}`;
  }
  if (Array.isArray(s.enum) && !s.enum.some((e) => same(e, v))) return `${path}: is not one of its choices`;
  if ("const" in s && !same(s.const, v)) return `${path}: must be ${JSON.stringify(s.const)}`;
  if (typeof v === "number") {
    if (typeof s.minimum === "number" && v < s.minimum) return `${path}: below ${s.minimum}`;
    if (typeof s.maximum === "number" && v > s.maximum) return `${path}: above ${s.maximum}`;
    if (typeof s.exclusiveMinimum === "number" && v <= s.exclusiveMinimum) return `${path}: not above ${s.exclusiveMinimum}`;
    if (typeof s.exclusiveMaximum === "number" && v >= s.exclusiveMaximum) return `${path}: not below ${s.exclusiveMaximum}`;
    if (typeof s.multipleOf === "number" && s.multipleOf > 0 && !Number.isInteger(v / s.multipleOf)) return `${path}: not a multiple of ${s.multipleOf}`;
  }
  if (typeof v === "string") {
    const n = [...v].length;
    if (typeof s.minLength === "number" && n < s.minLength) return `${path}: too short`;
    if (typeof s.maxLength === "number" && n > s.maxLength) return `${path}: too long`;
    if (typeof s.pattern === "string") {
      let re: RegExp;
      try { re = new RegExp(s.pattern, "u"); } catch { return `${path}: the schema's pattern cannot be checked`; }
      if (!re.test(v)) return `${path}: does not match its pattern`;
    }
  }
  if (Array.isArray(v)) {
    if (typeof s.minItems === "number" && v.length < s.minItems) return `${path}: too few items`;
    if (typeof s.maxItems === "number" && v.length > s.maxItems) return `${path}: too many items`;
    if (s.uniqueItems === true && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) return `${path}: items repeat`;
    if (s.items !== undefined) {
      if (Array.isArray(s.items)) return `${path}: the schema's items cannot be checked`;
      for (let i = 0; i < v.length; i++) { const p = check(s.items, v[i], `${path}[${i}]`, depth + 1); if (p) return p; }
    }
  }
  if (isObj(v)) {
    const props = isObj(s.properties) ? s.properties : {};
    const keys = Object.keys(v);
    if (Array.isArray(s.required)) for (const r of s.required) if (typeof r === "string" && v[r] === undefined) return `${path}.${r}: missing`;
    if (typeof s.minProperties === "number" && keys.length < s.minProperties) return `${path}: too few fields`;
    if (typeof s.maxProperties === "number" && keys.length > s.maxProperties) return `${path}: too many fields`;
    for (const k of keys) {
      if (Object.hasOwn(props, k)) { const p = check(props[k], v[k], `${path}.${k}`, depth + 1); if (p) return p; continue; }
      if (s.additionalProperties === false) return `${path}.${k}: not one of the action's fields`;
      if (s.additionalProperties !== undefined && s.additionalProperties !== true) {
        const p = check(s.additionalProperties, v[k], `${path}.${k}`, depth + 1);
        if (p) return p;
      }
    }
  }
  return null;
}

/**
 * Why `input` is not what the action takes, or null when it is. The action's declared input schema decides, read strictly: the
 * top level must be an object; a schema this checker cannot fully read (a keyword it does not know, such as `$ref` or `oneOf`)
 * refuses rather than guesses; and an action that declares no input schema takes only `{}`.
 */
export function checkActionInput(schema: unknown, input: unknown): string | null {
  if (!isObj(input)) return "the input must be an object";
  if (schema === undefined || schema === null) return Object.keys(input).length ? "the action declares no input" : null;
  if (isObj(schema) && schema.type !== undefined && schema.type !== "object") return "the action's input is not an object";
  return check(schema, input, "input", 0);
}
