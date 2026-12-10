// RFC 6901 JSON Pointer get and set, and `{"@path": …}` binding resolution. Nothing here mutates its input.
import type { Binding, Json, JsonObject } from "./types";

const INDEX = /^(0|[1-9]\d*)$/;

export const isObject = (v: unknown): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);

/** The pointer's reference tokens, or null when it is not a pointer. "" and "/" (the A2UI spelling) both mean the root. */
export function parsePointer(path: string): string[] | null {
  if (path === "" || path === "/") return [];
  if (!path.startsWith("/")) return null;
  return path.slice(1).split("/").map((t) => t.replace(/~1/g, "/").replace(/~0/g, "~"));
}

/** The value at `path`, or undefined when the path is not a pointer or leads nowhere. */
export function getAt(doc: Json, path: string): Json | undefined {
  const tokens = parsePointer(path);
  if (!tokens) return undefined;
  let node: Json | undefined = doc;
  for (const t of tokens) {
    if (Array.isArray(node)) node = INDEX.test(t) ? node[Number(t)] : undefined;
    else if (isObject(node)) node = Object.hasOwn(node, t) ? node[t] : undefined;
    else return undefined;
  }
  return node;
}

function setIn(node: Json | undefined, tokens: string[], i: number, value: Json): Json | undefined {
  if (i === tokens.length) return value;
  const key = tokens[i];
  if (Array.isArray(node)) {
    const at = key === "-" ? node.length : INDEX.test(key) ? Number(key) : -1;
    if (at < 0 || at > node.length) return undefined;
    const child = setIn(node[at], tokens, i + 1, value);
    if (child === undefined) return undefined;
    const copy = node.slice();
    copy[at] = child;
    return copy;
  }
  const from = node === undefined || node === null ? {} : node;
  if (!isObject(from)) return undefined;
  if (i === tokens.length - 1 && value === null) {
    const copy = { ...from };
    delete copy[key];
    return copy;
  }
  const child = setIn(Object.hasOwn(from, key) ? from[key] : undefined, tokens, i + 1, value);
  if (child === undefined) return undefined;
  // A computed key defines an own property, so "__proto__" is stored as data and never reaches a prototype.
  return { ...from, [key]: child };
}

/**
 * A copy of `doc` with `value` at `path`; missing objects on the way are created. `null` deletes an object key
 * (A2UI v1.0) and is stored as null in a list, so the indexes after it keep their meaning. Undefined when the
 * path is not a pointer or runs through a text, a number or past the end of a list.
 */
export function setAt(doc: Json, path: string, value: Json): Json | undefined {
  const tokens = parsePointer(path);
  return tokens ? setIn(doc, tokens, 0, value) : undefined;
}

export const isBinding = (v: unknown): v is Binding => isObject(v) && typeof v["@path"] === "string";

/** A bound value read from the data model; anything else as it is. */
export const resolve = (value: Json | undefined, data: Json): Json | undefined => (isBinding(value) ? getAt(data, value["@path"]) : value);
