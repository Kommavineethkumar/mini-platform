// Which lines of a Markdown text are code between fences, or the settings at its top: nothing in them is a list, a table or
// a heading. Kept with the text it was read from, so an edit reads it once and moving the caret not at all.
import type { Text } from "@codemirror/state";

const OPEN = /^(?:[\s>]|(?:[-+*]|\d{1,9}[.)])\s)*(`{3,}|~{3,})([^`]*)$/;
const kept = new WeakMap<Text, Uint8Array>();

/** By line number, from 1: 0 for writing, 1 for a line of code, 2 for a fence itself, 3 for the settings at the top. */
export function codeLines(doc: Text): Uint8Array {
  const had = kept.get(doc);
  if (had) return had;
  const out = new Uint8Array(doc.lines + 1);
  let n = 0, fence = "", settings = false;
  for (const line of doc.iterLines()) {
    n++;
    if (n === 1 && line.trimEnd() === "---") { settings = true; out[n] = 3; continue; }
    if (settings) { out[n] = 3; if (/^(?:---|\.\.\.)\s*$/.test(line)) settings = false; continue; }
    if (fence) {
      const end = line.replace(/^[\s>]+/, "").trimEnd();
      if (end.length >= fence.length && end === (fence[0] ?? "").repeat(end.length)) { fence = ""; out[n] = 2; } else out[n] = 1;
      continue;
    }
    const m = line.includes("```") || line.includes("~~~") ? OPEN.exec(line) : null;
    if (m) { fence = m[1] ?? ""; out[n] = 2; }
  }
  // A rule on the first line with no second one after it is only a rule.
  if (settings) for (let i = 1; i <= n; i++) out[i] = 0;
  kept.set(doc, out);
  return out;
}

export const inCode = (doc: Text, line: number): boolean => (codeLines(doc)[line] ?? 0) > 0;
