// A list of changes and a script may put a value of one app's answer into the next app's input, `{{1.trip.id}}`, and are refused when
// the first app's manifest says that there is no such value (src/core/together.ts). So what an app says has to be so.
import { knownToLack, pathsOf } from "../../../src/core/together";

type Schema = { type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; enum?: unknown[] };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const kind = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);

/** What the manifest says otherwise: a field that is another kind of thing, or that is always there and is not. */
function wrong(s: Schema | undefined, v: unknown, at: string): string[] {
  const types = s?.type === undefined ? [] : [s.type].flat(), is = kind(v);
  if (types.length && !types.includes(is) && !(is === "integer" && types.includes("number"))) return [`${at || "the answer"} is ${is}, not ${types.join(" or ")}`];
  if (s?.enum && !s.enum.includes(v)) return [`${at} is ${JSON.stringify(v)}, which is not one of those named`];
  if (Array.isArray(v)) return v.flatMap((x) => wrong(s?.items, x, `${at}[]`));
  if (!isObj(v)) return [];
  return [
    ...(s?.required ?? []).filter((k) => v[k] === undefined).map((k) => `${at}.${k} is not there`),
    ...Object.entries(v).flatMap(([k, x]) => (x === undefined ? [] : wrong(s?.properties?.[k], x, `${at}.${k}`))),
  ];
}
/** The ids, names and titles in an answer: what the next change asks for. */
const names = (v: unknown, at: string[] = []): string[][] =>
  isObj(v) ? Object.entries(v).flatMap(([k, x]) => (k === "undo" ? [] : typeof x === "string" && /^(id|name|title)$/.test(k) ? [[...at, k]] : names(x, [...at, k]))) : [];

export function notAsSaid(action: { output?: unknown } | undefined, answer: unknown): string[] {
  const said = action?.output;
  if (!pathsOf(said)?.length) return ["the manifest names nothing that the answer holds"];
  return [...wrong(said as Schema, answer, ""), ...names(answer).filter((path) => knownToLack(said, path)).map((path) => `${path.join(".")} is in the answer, and the manifest says it is not`)];
}
