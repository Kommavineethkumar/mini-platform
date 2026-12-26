// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { findsHidden, FOLD, folds, glance, hiddenCount, shownLines } from "../src/glance";
import { body } from "./labsHarness";

const show = (text: string) => (glance(text) ?? []).map(p => [p.title, p.count, p.lines.map(l => `${">".repeat(l.level)}${l.text}`)]);

it("reads the three parts as lists, with set-in lines under their own, and leaves empty parts out", () => {
  expect(show(body("- One\n    - under\n        - deeper\n    - again\n* Two\n\nPlain words", "", "1. Keys"))).toEqual([
    ["Completed", 3, ["One", ">under", ">>deeper", ">again", "Two", "Plain words"]], ["Blockers", 1, ["1. Keys"]],
  ]);
  expect(glance(body("None", "n/a", "No blockers."))).toEqual([]);
});

it("is null for any other shape", () => {
  for (const other of ["Free text", "", "## Completed\nx", `Hello\n${body("a", "b", "c")}`, body("a\n## Blockers\nb", "", ""), body("a", "b", "c").replace("## Up next", "### Up next")]) expect(glance(other)).toBeNull();
});

it("keeps every line that is not blank, in order, whatever it holds", () => {
  const odd = ["- a", "- a", "-", "- - b", "None", "**bold**", "<img src=x onerror=alert(1)>", "\t\t- tabs", "   three", "#", "## Mine", "[x] ticked", "- [ ] open", "12) twelve", "•  dot", "- \u202Eright to left", "a\u2028b", "&amp; &lt;", "😀", "-no space", "--- ", "`code  two spaces`"];
  let seed = 7;
  const next = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let run = 0; run < 300; run++) {
    const part = () => Array.from({ length: next(12) }, () => ["", "  ", odd[next(odd.length)] ?? "x"][next(3)] ?? "").join(next(2) ? "\n" : "\r\n");
    const parts = [part(), part(), part()] as const, seen = glance(body(...parts));
    const bare = (l: string) => l.trim().replace(/^[-*•+]\s+/, "") || l.trim();
    // A part that holds nothing but the word None is the only thing left out.
    const want = parts.map(p => p.split(/\r\n|\n/).filter(l => l.trim())).filter(ls => ls.some(l => l.trim() !== "None")).map(ls => ls.map(bare));
    expect(seen?.map(p => shownLines(p, true).map(l => l.text))).toEqual(want);
  }
});

it("folds only when that hides more than one line, and knows what a search finds there", () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `- Item ${i + 1}`).join("\n");
  const [four] = glance(body(lines(FOLD + 1), "", "")) ?? [], parts = glance(body(lines(FOLD + 2), "- Item 9", "")) ?? [];
  expect(four && [folds(four), shownLines(four, false).length]).toEqual([false, 4]);
  expect([hiddenCount(parts), parts[0] && shownLines(parts[0], false).length]).toEqual([2, 3]);
  expect([findsHidden(parts, "ITEM 5"), findsHidden(parts, "9"), findsHidden(parts, "  ")]).toEqual([true, false, false]);
});
