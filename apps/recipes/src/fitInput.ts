// A choice or a text a person fills in is text, also when it reads "7", and an action that takes a number refuses text. So a
// step's input is fitted to what its action says it takes (the host's list): text that reads as a number becomes one where the
// action wants a number, and an empty one is left out where the action does without it. Nothing else is touched. Pure.
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function fitInput<T>(input: T, schema: unknown): T {
  if (!isRecord(input) || !isRecord(schema) || !isRecord(schema.properties)) return input;
  const required = Array.isArray(schema.required) ? schema.required : [];
  let out: Record<string, unknown> = input;
  for (const [key, raw] of Object.entries(schema.properties)) {
    const v = input[key];
    if (typeof v !== "string" || !isRecord(raw)) continue;
    const type = Array.isArray(raw.type) ? raw.type.filter((t) => t !== "null") : [raw.type];
    if (type.length !== 1 || (type[0] !== "number" && type[0] !== "integer")) continue;
    const s = v.trim();
    if (!s && !required.includes(key)) { const { [key]: _empty, ...rest } = out; out = rest; }
    else if (/^-?\d{1,16}(?:\.\d+)?$/.test(s)) out = { ...out, [key]: Number(s) };
  }
  return out as T;
}
