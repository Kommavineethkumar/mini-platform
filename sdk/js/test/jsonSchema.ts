// A small JSON Schema checker for the keywords sdk/types/manifest.schema.json uses (no dependency): enough to prove that the
// exported schema accepts every manifest in the repository and rejects the mistakes an editor should underline.
type Json = unknown;
type Schema = Record<string, any>;

const typeOf = (v: Json): string => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const isType = (v: Json, t: string) => (t === "number" ? typeof v === "number" : typeof v === "object" && t === "object" ? v !== null && !Array.isArray(v) : typeOf(v) === t);

/** Errors as "path: message"; empty means valid. */
export function check(schema: Schema, value: Json, path = "$"): string[] {
  const out: string[] = [];
  const fail = (m: string) => out.push(`${path}: ${m}`);
  if ("const" in schema && JSON.stringify(schema.const) !== JSON.stringify(value)) fail(`must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((e: Json) => JSON.stringify(e) === JSON.stringify(value))) fail(`must be one of ${schema.enum.join(", ")}`);
  if (schema.type && !(Array.isArray(schema.type) ? schema.type : [schema.type]).some((t: string) => isType(value, t))) {
    fail(`must be ${schema.type}`);
    return out;
  }
  if (typeof value === "string") {
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail(`does not match ${schema.pattern}`);
    if (schema.minLength !== undefined && value.length < schema.minLength) fail("too short");
    if (schema.maxLength !== undefined && value.length > schema.maxLength) fail("too long");
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) fail(`must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) fail(`must be at most ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`at most ${schema.maxItems} items`);
    if (schema.items) value.forEach((v, i) => out.push(...check(schema.items, v, `${path}[${i}]`)));
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const o = value as Record<string, Json>;
    for (const r of schema.required ?? []) if (o[r] === undefined) fail(`missing ${r}`);
    for (const [k, s] of Object.entries<Schema>(schema.properties ?? {})) if (o[k] !== undefined) out.push(...check(s, o[k], `${path}.${k}`));
  }
  if (schema.allOf) for (const s of schema.allOf) out.push(...check(s, value, path));
  if (schema.anyOf && !schema.anyOf.some((s: Schema) => check(s, value, path).length === 0)) fail("matches none of anyOf");
  if (schema.oneOf && schema.oneOf.filter((s: Schema) => check(s, value, path).length === 0).length !== 1) fail("must match exactly one of oneOf");
  if (schema.not && check(schema.not, value, path).length === 0) fail("matches a forbidden shape");
  if (schema.if && check(schema.if, value, path).length === 0 && schema.then) out.push(...check(schema.then, value, path));
  return out;
}
