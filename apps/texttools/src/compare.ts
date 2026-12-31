// Which words were added and which were taken away between two texts.
import { counted, num, oneEnding } from "./count";

export type Kind = "same" | "added" | "removed";
export interface Part { kind: Kind; text: string }
export interface Compared { parts: Part[]; added: number; removed: number; /** The texts differ too much to match word by word, so their middle counts as one change. */ rough: boolean }

/** The most differences followed one by one: more would hold up the screen. */
const STEPS = 1500;
/** An emoji with all that belongs to it, a flag or a number in a box: a half of one is a broken picture. */
const WHOLE = "\\p{RI}\\p{RI}|\\p{Extended_Pictographic}[\\uFE0F\\p{Emoji_Modifier}\\u{E0020}-\\u{E007F}]*(?:\\u200D\\p{Extended_Pictographic}[\\uFE0F\\p{Emoji_Modifier}]*)*|[\\d#*]\\uFE0F?\\u20E3";
/** Words, marks and spaces, each on its own. Chinese and Japanese letters count one by one. */
const TOKEN = new RegExp(`${WHOLE}|${/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]|\n|[^\S\n]+|(?:(?![\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}])[\p{L}\p{M}\p{N}'’\p{Join_Control}])+|[^\s\p{L}\p{M}\p{N}]/u.source}`, "gu");
export const tokens = (t: string): string[] => oneEnding(t).match(TOKEN) ?? [];
const isWord = (t: string): boolean => /[\p{L}\p{N}]/u.test(t) && !t.endsWith("\u20E3");

/** An é is one character, or an e with its accent behind it: the same word to whoever reads it. */
const alike = (a: string | undefined, b: string | undefined): boolean => a === b || (a !== undefined && b !== undefined && a.normalize("NFC") === b.normalize("NFC"));

/** Myers' shortest way from a to b, or null when it takes more than STEPS. */
function way(a: readonly string[], b: readonly string[]): Part[] | null {
  const n = a.length, m = b.length, max = Math.min(n + m, STEPS), mid = max + 1, v = new Int32Array(2 * max + 3), trail: Int32Array[] = [];
  let found = -1;
  search: for (let d = 0; d <= max; d++) {
    trail.push(v.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && (v[mid + k - 1] ?? 0) < (v[mid + k + 1] ?? 0));
      let x = down ? (v[mid + k + 1] ?? 0) : (v[mid + k - 1] ?? 0) + 1;
      while (x < n && x - k < m && alike(a[x], b[x - k])) x += 1;
      v[mid + k] = x;
      if (x >= n && x - k >= m) { found = d; break search; }
    }
  }
  if (found < 0) return null;
  const back: Part[] = [];
  let x = n, y = m;
  for (let d = found; d > 0; d--) {
    const t = trail[d] ?? v, at = (k: number) => t[k + d + 1] ?? 0, k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1)), from = down ? k + 1 : k - 1, start = at(from) + (down ? 0 : 1);
    while (x > start) { back.push({ kind: "same", text: a[--x] ?? "" }); y -= 1; }
    if (down) back.push({ kind: "added", text: b[--y] ?? "" }); else back.push({ kind: "removed", text: a[--x] ?? "" });
  }
  while (x > 0) back.push({ kind: "same", text: a[--x] ?? "" });
  return back.reverse();
}

export function compare(before: string, after: string): Compared {
  const a = tokens(before), b = tokens(after);
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && alike(a[head], b[head])) head += 1;
  while (tail < a.length - head && tail < b.length - head && alike(a[a.length - 1 - tail], b[b.length - 1 - tail])) tail += 1;
  const x = a.slice(head, a.length - tail), y = b.slice(head, b.length - tail), found = way(x, y);
  const middle = found ?? [{ kind: "removed" as const, text: x.join("") }, { kind: "added" as const, text: y.join("") }];
  const added = found ? found.filter((p) => p.kind === "added" && isWord(p.text)).length : y.filter(isWord).length;
  const removed = found ? found.filter((p) => p.kind === "removed" && isWord(p.text)).length : x.filter(isWord).length;
  return { parts: merged([{ kind: "same", text: a.slice(0, head).join("") }, ...middle, { kind: "same", text: a.slice(a.length - tail).join("") }]), added, removed, rough: !found };
}

/** Runs of one kind together. In a run of changes, all that went comes before all that came, and a space between two changed words goes with them. */
function merged(all: readonly Part[]): Part[] {
  const out: Part[] = [];
  let gone = "", came = "";
  const flush = () => { if (gone) out.push({ kind: "removed", text: gone }); if (came) out.push({ kind: "added", text: came }); gone = came = ""; };
  all.forEach((p, i) => {
    if (!p.text) return;
    if (p.kind === "removed") gone += p.text;
    else if (p.kind === "added") came += p.text;
    else if (p.text === " " && gone && came && (all[i + 1]?.kind ?? "same") !== "same") { gone += " "; came += " "; }
    else { flush(); const last = out[out.length - 1]; if (last?.kind === "same") last.text += p.text; else out.push({ kind: "same", text: p.text }); }
  });
  flush();
  return out;
}
export const comparedLine = (c: Compared): string => {
  if (c.parts.every((p) => p.kind === "same")) return "The two texts are the same";
  if (!c.added && !c.removed) return "Only spaces or marks differ";
  return `${counted(c.added, "word")} added, ${num(c.removed)} taken away`;
};
