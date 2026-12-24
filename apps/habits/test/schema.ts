// Checks a value against the JSON schemas the manifest uses, and refuses keys it does not declare: what an action answers has to
// be exactly what the manifest says it answers.
export interface Schema { type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; enum?: unknown[]; minimum?: number; maximum?: number; maxLength?: number }

const typeOf = (v: unknown) => (Array.isArray(v) ? "array" : v === null ? "null" : Number.isInteger(v) ? "integer" : typeof v);

export function problems(schema: Schema, v: unknown, at = "$", open = false): string[] {
  const type = typeOf(v);
  const types = schema.type === undefined ? [] : [schema.type].flat();
  if (types.length && !types.includes(type) && !(types.includes("number") && type === "integer")) return [`${at} is ${type}, not ${schema.type}`];
  if (schema.enum && !schema.enum.includes(v)) return [`${at} is ${JSON.stringify(v)}`];
  if (Array.isArray(v)) return v.flatMap((x, i) => problems(schema.items ?? {}, x, `${at}[${i}]`, open));
  if (type !== "object") return [];
  const o = v as Record<string, unknown>, props = schema.properties ?? {};
  return [
    ...(schema.required ?? []).filter((k) => o[k] === undefined).map((k) => `${at}.${k} is missing`),
    ...Object.entries(o).filter(([, x]) => x !== undefined).flatMap(([k, x]) => (props[k] ? problems(props[k], x, `${at}.${k}`, open) : open ? [] : [`${at}.${k} is not declared`])),
  ];
}
