// Reads JSON while it is still being written, one piece at a time, and says which part of it is still open. Every piece
// is read once, so a long answer costs no more per piece at its end than at its start. For drawing only: what is
// finally used is parsed and checked whole, elsewhere.
import type { Json, JsonObject } from "./types";

type Node = Json[] | JsonObject;
interface Frame {
  node: Node;
  /** Where the value being written goes: a key of an object, an index of a list. */
  at: string | number;
  /** What may come next here. */
  want: "key" | "colon" | "value" | "comma";
  /** Nothing in it yet: `]` or `}` may close it without a value. */
  empty: boolean;
}

export interface JsonReader {
  /** Read the next piece. False once the text can no longer be JSON, or the JSON has ended. */
  write(piece: string): boolean;
  /**
   * What is there so far. Lists and objects appear as they open, and a text grows in place; a number, true, false or
   * null appears only once it has ended, since "1" may become "12". The value is the reader's own: read it, never change it.
   */
  readonly value: Json | undefined;
  /** Whether `node`, a list or an object inside `value`, is still being written. */
  isOpen(node: unknown): boolean;
  /** The key (or index) in `node` whose value is still being written, or undefined. */
  openAt(node: unknown): string | number | undefined;
  readonly state: "open" | "ended" | "broken";
}

/** Where the run of ordinary characters from `i` ends: at a quote, a backslash or a control character. */
function plainEnd(s: string, i: number): number {
  let at = i;
  for (; at < s.length; at++) {
    const c = s.charCodeAt(at);
    if (c === 34 || c === 92 || c < 32) break;
  }
  return at;
}
const SCALAR = /[-+.0-9A-Za-z]/;
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?$/;
const ESCAPES: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
/** Deeper than any surface gets. A text nested past this is not one Mini would draw. */
const MAX_NESTING = 64;

export function createJsonReader(): JsonReader {
  const stack: Frame[] = [];
  let root: Json | undefined;
  let state: "open" | "ended" | "broken" = "open";
  /** The text or bare word being read: a key, a text value, or a number/true/false/null. */
  let mode: "" | "key" | "text" | "word" = "";
  let held = "";
  /** An escape that has not all arrived ("\\", "\\u00"). */
  let half = "";

  const top = (): Frame | undefined => stack[stack.length - 1];
  const put = (v: Json) => {
    const f = top();
    if (!f) root = v;
    // "__proto__" is only ever a trick here: what is drawn early leaves it out, and the final check reads it as data.
    else if (Array.isArray(f.node)) f.node[f.at as number] = v;
    else if (f.at !== "__proto__") f.node[f.at] = v;
  };
  const valueDone = () => {
    const f = top();
    if (f) f.want = "comma";
    else state = "ended";
  };
  const open = (node: Node) => {
    if (stack.length >= MAX_NESTING) return false;
    put(node);
    stack.push({ node, at: Array.isArray(node) ? 0 : "", want: Array.isArray(node) ? "value" : "key", empty: true });
    return true;
  };
  const close = (list: boolean): boolean => {
    const f = top();
    if (!f || Array.isArray(f.node) !== list || !(f.want === "comma" || f.empty)) return false;
    stack.pop();
    valueDone();
    return true;
  };
  const endWord = (): boolean => {
    const v = held === "true" ? true : held === "false" ? false : held === "null" ? null : NUMBER.test(held) ? Number(held) : undefined;
    mode = "";
    held = "";
    if (v === undefined) return false;
    put(v);
    valueDone();
    return true;
  };
  const endText = () => {
    const f = top();
    if (mode === "key" && f) {
      f.at = held;
      f.want = "colon";
    } else {
      put(held);
      valueDone();
    }
    mode = "";
    held = "";
  };

  /** Reads on inside a text from `i`; the index after what was read, or -1 when it is not JSON. */
  function readText(s: string, i: number): number {
    let at = i;
    while (at < s.length) {
      if (half) {
        half += s[at++];
        if (half[1] === "u") {
          if (half.length < 6) continue;
          const code = half.slice(2);
          if (!/^[0-9a-fA-F]{4}$/.test(code)) return -1;
          held += String.fromCharCode(Number.parseInt(code, 16));
        } else {
          const c = ESCAPES[half[1]];
          if (c === undefined) return -1;
          held += c;
        }
        half = "";
        continue;
      }
      const end = plainEnd(s, at);
      if (end > at) {
        held += s.slice(at, end);
        at = end;
        continue;
      }
      const c = s[at++];
      if (c === "\\") half = "\\";
      else if (c === '"') {
        endText();
        return at;
      } else {
        if (mode === "text") put(held);
        return -1;
      }
    }
    if (mode === "text") put(held);
    return at;
  }

  function step(c: string): boolean {
    if (c === " " || c === "\n" || c === "\r" || c === "\t") return true;
    const f = top();
    if (c === "]" || c === "}") return close(c === "]");
    if (f?.want === "comma") {
      if (c !== ",") return false;
      if (Array.isArray(f.node)) {
        f.at = (f.at as number) + 1;
        f.want = "value";
      } else f.want = "key";
      f.empty = false;
      return true;
    }
    if (f?.want === "colon") {
      f.want = "value";
      return c === ":";
    }
    if (f?.want === "key") {
      if (c !== '"') return false;
      f.empty = false;
      mode = "key";
      return true;
    }
    if (f) f.empty = false;
    if (c === "{") return open({});
    if (c === "[") return open([]);
    if (c === '"') {
      mode = "text";
      put("");
      return true;
    }
    if (!SCALAR.test(c)) return false;
    mode = "word";
    held = c;
    return true;
  }

  return {
    write(piece) {
      let i = 0;
      while (i < piece.length && state === "open") {
        if (mode === "key" || mode === "text") {
          i = readText(piece, i);
          if (i < 0) state = "broken";
        } else if (mode === "word") {
          if (SCALAR.test(piece[i]) && held.length < 64) held += piece[i++];
          else if (!endWord()) state = "broken";
        } else if (!step(piece[i++])) state = "broken";
      }
      return state === "open";
    },
    get value() {
      return root;
    },
    get state() {
      return state;
    },
    isOpen: (node) => stack.some((f) => f.node === node),
    openAt: (node) => {
      const f = stack.find((x) => x.node === node);
      return f && (f.want === "value" || mode === "text" || mode === "word" || f !== top()) && f.want !== "comma" ? f.at : undefined;
    },
  };
}
