// A harmless input for an action nobody wrote one for, made from its own schema, so that a new action is called from its first day
// (host-tools-exercise.mjs and host-tools-views.mjs), and what its answer must be. A call that needs a real thing takes one that an
// earlier call of the same app made, so most of them do their work and not only refuse an id that nothing has.

/** Refusals that tell the caller what to put right. Anything else (`worker_error`, `internal`, `timeout`, no code) is a fault of the app. */
const PUT_RIGHT = new Set(["invalid_input", "not_found", "conflict", "forbidden", "unsupported_role", "capability_not_granted", "request_denied", "denied_by_rule"]);
/** Beside those, for an action that reads a site, a portal or a model: this profile has none of them. */
const NOT_REACHED = new Set(["upstream_error", "timeout"]);

const NOBODY = "exercise-none";
const DAY = new Date().toISOString().slice(0, 10);
const one = (t) => (Array.isArray(t) ? t.find((x) => x !== "null") : t);
const isId = (key) => /^id$|Ids?$|^ids$/.test(key);

/** The words of a schema's `pattern`, for the few that are common. */
const PATTERNS = [DAY, "09:00", DAY.slice(0, 7), `${DAY}T09:00`, "#336699", "exercise", "a1", "1", "USD", "https://example.com/"];

function text(key, s, ids) {
  if (isId(key) && ids.length) return ids[ids.length - 1];
  let v = s.format === "uri" || /url|href|website/i.test(key) ? "https://example.com/"
    : s.format === "date" || /date|day$|^from$|^to$|^until$|^due$|^on$/i.test(key) ? DAY
    : s.format === "date-time" ? `${DAY}T09:00:00Z`
    : /time$|^at$|^start$|^end$/i.test(key) ? "09:00"
    : /timezone/i.test(key) ? "UTC"
    : /month/i.test(key) ? DAY.slice(0, 7)
    : /email/i.test(key) ? "exercise@example.com"
    : /currency/i.test(key) ? "USD"
    : /path|folder|file/i.test(key) ? "exercise.txt"
    : isId(key) ? NOBODY : "Exercise";
  if (s.pattern) { const re = new RegExp(s.pattern, "u"); if (!re.test(v)) v = PATTERNS.find((p) => re.test(p)) ?? v; }
  if (s.minLength > v.length) v = v.padEnd(s.minLength, "e");
  return s.maxLength ? v.slice(0, s.maxLength) : v;
}

function value(key, s = {}, ids, depth = 0) {
  if (s.const !== undefined) return s.const;
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.enum)) return s.enum[0];
  const choice = s.anyOf ?? s.oneOf;
  if (choice && !s.properties) return value(key, choice.find((c) => c.type !== "null") ?? {}, ids, depth);
  switch (one(s.type) ?? (s.properties ? "object" : "string")) {
    case "integer": case "number": return Math.min(Math.max(s.minimum ?? (s.exclusiveMinimum ?? 0) + 1, 1), s.maximum ?? Infinity);
    case "boolean": return s.default ?? false;
    case "array": return depth > 6 ? [] : Array.from({ length: Math.max(s.minItems ?? 0, 1) }, () => value(key.replace(/s$/, ""), s.items, ids, depth + 1));
    case "object": return depth > 6 ? {} : Object.fromEntries((s.required ?? []).map((k) => [k, value(k, s.properties?.[k], ids, depth + 1)]));
    default: return text(key, s, ids);
  }
}

/** The input for `action`: what its schema requires, and an id it takes though it does not require it. `ids`: what the app made so far, newest last. */
export function inputFor(action, ids = []) {
  const schema = action.input ?? {}, input = value("", { ...schema, type: "object" }, ids);
  const id = Object.keys(schema.properties ?? {}).find((k) => k === "id");
  return id && !(id in input) && ids.length ? { ...input, id: value(id, schema.properties[id], ids) } : input;
}

const verbs = [/\b(create|add|new|save|make|start|import)\b/, /\b(list|find|search|get|read|widget|next|items|export)\b/];
/** Things are made first, then read and changed; what takes something away comes last. */
export const inOrder = (actions) => {
  const rank = (a) => { if (a.sideEffect === "destructive" || /\b(delete|remove|clear|forget)\b/.test(a.id)) return 9; const i = verbs.findIndex((v) => v.test(a.id.replace(/[A-Z]/g, " $&").toLowerCase())); return i < 0 ? 5 : i; };
  return actions.map((a, i) => ({ a, i, r: rank(a) })).sort((x, y) => x.r - y.r || x.i - y.i).map((x) => x.a);
};

/** Every id in an answer, in order. */
export function idsIn(v, depth = 0) {
  if (!v || typeof v !== "object" || depth > 4) return [];
  return Object.entries(v).flatMap(([k, x]) => (k === "id" && typeof x === "string" ? [x] : idsIn(x, depth + 1)));
}

const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
/** What an answer says of its own schema: the names it promises are there, each of the type it promises. "" when it keeps its word. */
export function brokenPromise(output, schema = {}) {
  if (one(schema.type) !== "object" || schema.anyOf || schema.oneOf) return "";
  if (typeOf(output) !== "object") return `the answer is ${typeOf(output)}, not an object`;
  for (const k of schema.required ?? []) if (output[k] === undefined) return `the answer has no "${k}"`;
  for (const [k, s] of Object.entries(schema.properties ?? {})) {
    if (output[k] === undefined || !s?.type) continue;
    const want = [s.type].flat(), is = typeOf(output[k]);
    if (!want.includes(is) && !(is === "number" && want.includes("integer"))) return `"${k}" in the answer is ${is}, not ${want.join(" or ")}`;
  }
  return "";
}

/** The row of one such call: `ok`, `answered` (a refusal that says what to put right), or the fault. */
export function judged(action, r) {
  if (r.kind === "ok") { const broken = brokenPromise(r.output, action.output); return broken ? { result: "wrong", error: broken } : { result: "ok" }; }
  const code = /^(\w+):/.exec(r.error ?? "")?.[1] ?? "";
  if (PUT_RIGHT.has(code) || (action.sideEffect === "external" && NOT_REACHED.has(code))) return { result: "answered", error: r.error };
  return { result: "fault", error: r.error ?? r.kind };
}
