// A small reading of JSON Schema, for tests: does a value match the schema the manifest promises? An object is held to exactly
// the fields its schema names, so an answer cannot grow one nobody declared, unless the schema says there may be more.
type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const typeOf = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);

export function mismatch(value: unknown, schema: unknown, at = "answer"): string | null {
  if (!isObj(schema)) return `${at} has no schema`;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const type = typeOf(value);
  if (!types.includes(type) && !(type === "integer" && types.includes("number"))) return `${at} is ${type}, not ${types.join(" or ")}`;
  if (Array.isArray(value)) return value.map((v, i) => mismatch(v, schema.items, `${at}[${i}]`)).find((p) => p) ?? null;
  if (!isObj(value)) return null;
  const known = isObj(schema.properties) && schema.additionalProperties !== true ? schema.properties : null;
  for (const k of Array.isArray(schema.required) ? schema.required : []) if (value[String(k)] === undefined) return `${at}.${String(k)} is missing`;
  if (!known) return null;
  return Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => (known[k] ? mismatch(v, known[k], `${at}.${k}`) : `${at}.${k} is not declared`)).find((p) => p) ?? null;
}
