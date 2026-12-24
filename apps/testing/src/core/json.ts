// Reading one place in a JSON text without losing what a number was written as (a long id is more than a JavaScript number holds).
import type { Path } from "./types";

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export function parseJson(text: string): { value: Json } | null {
  try { return { value: JSON.parse(text) as Json }; } catch { return null; }
}

/** What is at `path`, or undefined when nothing is. */
export function getAt(value: Json | undefined, path: Path): Json | undefined {
  let v: Json | undefined = value;
  for (const k of path) {
    if (v === null || typeof v !== "object") return undefined;
    if (Array.isArray(v)) { if (typeof k !== "number") return undefined; v = v[k]; }
    else v = Object.hasOwn(v, String(k)) ? (v as { [k: string]: Json })[String(k)] : undefined;
    if (v === undefined) return undefined;
  }
  return v;
}

/** The text of what is at `path`, as it is written in `text` (which must be JSON), or undefined. */
export function rawAt(text: string, path: Path): string | undefined {
  let i = 0;
  const ws = () => { while (i < text.length && /\s/.test(text[i] as string)) i++; };
  const str = (): string => {
    const from = i++;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    return text.slice(from, ++i);
  };
  const skip = (): void => {
    ws();
    const c = text[i];
    if (c === '"') { str(); return; }
    if (c === "{" || c === "[") {
      let depth = 0;
      for (; i < text.length; i++) {
        const d = text[i];
        if (d === '"') { str(); i--; continue; }
        if (d === "{" || d === "[") depth++;
        else if ((d === "}" || d === "]") && --depth === 0) { i++; return; }
      }
      return;
    }
    while (i < text.length && !/[\s,\]}]/.test(text[i] as string)) i++;
  };
  /** Moves to the value of key `k` in the object or list that starts here. The last of two equal names wins, as in JSON.parse. */
  const enter = (k: string | number): boolean => {
    ws();
    const list = text[i] === "[";
    if (!list && text[i] !== "{") return false;
    i++;
    let found = -1;
    for (let n = 0; ; n++) {
      ws();
      const c = text[i];
      if (c === undefined || c === "]" || c === "}") break;
      if (c === ",") { i++; n--; continue; }
      let name: string | number = n;
      if (!list) { name = JSON.parse(str()) as string; ws(); i++; ws(); }
      if (name === k || (!list && name === String(k))) { found = i; if (list) break; }
      skip();
    }
    if (found < 0) return false;
    i = found;
    return true;
  };
  try {
    for (const k of path) if (!enter(k)) return undefined;
    ws();
    const from = i;
    skip();
    return text.slice(from, i);
  } catch { return undefined; }
}

const WORD = /^[A-Za-z_$][\w$-]*$/;
/** `$.items[0].id`: the place, letter for letter as the kit's `formatJsonPath` writes it, which its JsonView keys marks by. */
export const placeOf = (path: Path): string => `$${path.map((k) => (typeof k === "number" ? `[${k}]` : /^[A-Za-z_]\w*$/.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`)).join("")}`;
/** `items[0].id`: the place, for a person. The whole answer is "the answer". */
export function sayPlace(path: Path): string {
  if (!path.length) return "the answer";
  return path.map((k, i) => (typeof k === "number" ? `[${k}]` : WORD.test(k) ? `${i ? "." : ""}${k}` : `[“${k}”]`)).join("");
}
/** A text as a value to send on: a string without its quotes, anything else as it is written. */
export function plainOf(raw: string): string {
  const v = parseJson(raw);
  return typeof v?.value === "string" ? v.value : raw;
}
