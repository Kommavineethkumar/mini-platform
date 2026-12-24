// The part of JSON Schema the manifest uses, strictly: a field the schema does not name is a problem too. Null when it fits.
export type Schema = { type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; enum?: unknown[] };
export function misfit(value: unknown, schema: Schema, at = "output"): string | null {
  if (schema.enum && !schema.enum.includes(value)) return `${at} is ${JSON.stringify(value)}`;
  if (Array.isArray(schema.type)) {
    const all = schema.type.map((type) => (type === "null" ? (value === null ? null : `${at} is not null`) : misfit(value, { ...schema, type }, at)));
    return all.includes(null) ? null : all[0] ?? null;
  }
  switch (schema.type) {
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return `${at} is not an object`;
      const missing = schema.required?.find((k) => !(k in value));
      if (missing) return `${at}.${missing} is missing`;
      if (!schema.properties) return null;
      for (const [k, v] of Object.entries(value)) {
        const own = schema.properties[k];
        const bad = own ? misfit(v, own, `${at}.${k}`) : `${at}.${k} is not in the schema`;
        if (bad) return bad;
      }
      return null;
    }
    case "array": return Array.isArray(value) ? value.reduce<string | null>((bad, v, i) => bad ?? misfit(v, schema.items ?? {}, `${at}[${i}]`), null) : `${at} is not a list`;
    case "integer": return Number.isInteger(value) ? null : `${at} is not a whole number`;
    case "string": case "boolean": return typeof value === schema.type ? null : `${at} is not a ${schema.type}`;
    default: return null;
  }
}
