// Change code by saying so (Labs, `labsSayEdit`): which lines are meant. The selected ones, each in full; with nothing selected the
// function the caret is in, told from its indentation as the names around are (../guides), so it is the same for every language; else the
// line itself. An empty line is a place to write at. Pure.
import { leadOf } from "../indent/convert";
import { hasNames, nameOf, type LineAt } from "../guides/model";
import type { Lang } from "../langs/names";
import { MAX_LINES } from "./context";

export interface Target { kind: "change" | "write"; first: number; last: number; /** The function's name, when that is what is meant. */ part?: string }

const CLOSES = /^[)\]}]|^(?:end|fi|done|esac)\b/;
const COMMENT = /^(?:\/\/|\/?\*|#(?!include|define|if|end|else|region)|--|@|"""|'''|#\[)/;
/** A class or a module holds functions; only the function itself is meant by "the function here". */
const HOLDS = /^(?:[\w()]+\s+)*?(?:class|interface|struct|enum|union|trait|impl|module|namespace|mod|protocol|extension|defmodule|object|type)\b(?!.*=>)/;

/** The function around line `n`: its first and last line, with the comment and the marks right above it. */
export function functionAt(line: LineAt, last: number, n: number, lang: Lang, tab: number): { first: number; last: number; name: string } | null {
  if (!hasNames(lang)) return null;
  const cols = (i: number): number => { const t = line(i), l = leadOf(t, tab); return l.chars === t.length ? -1 : l.cols; };
  const code = (i: number): string => line(i).trim();
  /** Where the block that starts at `i` ends; `i` itself when it has none. */
  const endOf = (i: number): number => {
    const own = cols(i);
    let end = i, k = i + 1;
    for (; k <= last && k - i < 4 * MAX_LINES; k++) {
      const c = cols(k);
      if (c < 0) continue;
      if (c > own) { end = k; continue; }
      // `) {` goes on, `}` closes; anything else as far in is the next thing.
      if (c === own && CLOSES.test(code(k))) { end = k; if (/[{([:]\s*$/.test(code(k))) continue; }
      else if (c === own && /^\{\s*$/.test(code(k)) && end === i) { end = k; continue; }
      break;
    }
    return end;
  };
  const start = (i: number): number => { let at = i; while (at > 1 && i - at < 40 && cols(at - 1) === cols(i) && COMMENT.test(code(at - 1))) at--; return at; };
  /** The line a block's head begins on, when its own is only `) {` or `{`. */
  const headOf = (i: number): number => { let at = i; while (at > 1 && i - at < 40 && (/^[)\]}{]/.test(code(at)) || cols(at) < 0)) { const c = cols(at) < 0 ? cols(i) : cols(at); at--; while (at > 1 && (cols(at) < 0 || cols(at) > c)) at--; } return at; };
  let at = n, limit = Number.POSITIVE_INFINITY;
  for (let left = 60; at >= 1 && left > 0; left--) {
    const own = cols(at);
    if (own >= 0 && own < limit) {
      const head = headOf(at), tail = code(at), text = code(head), name = COMMENT.test(text) ? null : nameOf(text, tail);
      const end = name ? endOf(head) : 0;
      if (name && !HOLDS.test(text) && end >= n && (end > head || /[;}]\s*$/.test(text))) return { first: start(head), last: end, name };
      // The comment above a function is part of it.
      if (at === n && COMMENT.test(tail)) { let k = n; while (k < last && COMMENT.test(code(k))) k++; if (cols(k) === own) { const below = nameOf(code(k)); if (below && !HOLDS.test(code(k)) && endOf(k) > k) return { first: start(k), last: endOf(k), name: below }; } }
      limit = own;
      if (!own) return null;
    }
    at--;
    for (let far = 3_000; at >= 1 && far > 0 && !(cols(at) >= 0 && cols(at) < limit); far--) at--;
  }
  return null;
}

export function targetAt(line: LineAt, last: number, sel: { first: number; last: number; empty: boolean }, lang: Lang, tab: number): Target {
  if (!sel.empty) {
    let { first, last: to } = sel;
    while (first < to && !line(first).trim()) first++;
    while (to > first && !line(to).trim()) to--;
    return line(first).trim() ? { kind: "change", first, last: to } : { kind: "write", first, last: first };
  }
  const n = sel.first;
  if (!line(n).trim()) return { kind: "write", first: n, last: n };
  const f = functionAt(line, last, n, lang, tab);
  return f && f.last - f.first < MAX_LINES ? { kind: "change", first: f.first, last: f.last, part: f.name } : { kind: "change", first: n, last: n };
}
