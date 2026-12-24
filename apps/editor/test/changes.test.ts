// See what you changed (Labs, `labsChanges`): which parts differ, without a view.
import { expect, it } from "vitest";
import { type Change, changesBetween, changeTitle, countLabel, stepTo } from "../src/changes/model";

const L = (s: string) => s.split("");
const brief = (cs: Change[]) => cs.map((c) => `${c.kind} ${c.was}-${c.wasTo}>${c.now}-${c.nowTo}`);
/** Putting every part back from the end gives the start again. */
const undone = (a: string[], b: string[]) => {
  const out = [...b];
  for (const c of [...changesBetween(a, b)].reverse()) out.splice(c.now - 1, c.nowTo - c.now + 1, ...a.slice(c.was - 1, c.wasTo));
  return out;
};

it("tells added, changed and removed lines apart", () => {
  expect(changesBetween(L("abc"), L("abc"))).toEqual([]);
  expect(brief(changesBetween(L("abc"), L("abxc")))).toEqual(["added 3-2>3-3"]);
  expect(brief(changesBetween(L("abc"), L("axc")))).toEqual(["changed 2-2>2-2"]);
  expect(brief(changesBetween(L("abcd"), L("ad")))).toEqual(["removed 2-3>2-1"]);
  expect(brief(changesBetween(L("abc"), L("bc")))).toEqual(["removed 1-1>1-0"]);
  expect(brief(changesBetween(L("abcdefgh"), L("aBcdXefg")))).toEqual(["changed 2-2>2-2", "added 5-4>5-5", "removed 8-8>9-8"]);
  expect(brief(changesBetween([""], ["a", "b"]))).toEqual(["changed 1-1>1-2"]);
});

it("is right for any two texts: putting every part back gives the start", () => {
  let seed = 7;
  const r = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let k = 0; k < 400; k++) {
    const a = Array.from({ length: r(14) + 1 }, () => "abcdef ".charAt(r(7))), b = [...a];
    for (let e = r(6); e >= 0; e--) { const at = r(b.length + 1); if (r(2)) b.splice(at, r(3), "xyzab ".charAt(r(6))); else b.splice(at, 1 + r(2)); }
    if (!b.length) b.push("");
    expect(undone(a, b)).toEqual(a);
  }
});

it("keeps two edits far apart in a 10,000-line file as two small parts, quickly", () => {
  const a = Array.from({ length: 10_000 }, (_, i) => (i % 3 ? `  value(${i});` : "}"));
  const b = [...a];
  b[9_990] = "changed near the end"; b.splice(12, 0, "one more line"); b.splice(5_000, 2);
  const t = performance.now();
  const got = brief(changesBetween(a, b));
  expect(performance.now() - t).toBeLessThan(150);
  expect(got).toEqual(["added 13-12>13-13", "removed 5000-5001>5001-5000", "changed 9991-9991>9990-9990"]);
  // Nothing in common at all: one part, not a long wait.
  const u = performance.now();
  expect(changesBetween(a, a.map((_, i) => `x${i}`))).toHaveLength(1);
  expect(performance.now() - u).toBeLessThan(150);
});

it("names a change in words and steps round the list", () => {
  const c = (kind: Change["kind"], was: number, wasTo: number, now: number, nowTo: number): Change => ({ kind, was, wasTo, now, nowTo });
  expect(changeTitle(c("changed", 4, 4, 5, 5))).toBe("Line 5 changed");
  expect(changeTitle(c("added", 4, 3, 5, 7))).toBe("Lines 5–7 added");
  expect(changeTitle(c("removed", 4, 5, 4, 3))).toBe("2 lines removed after line 3");
  expect(changeTitle(c("removed", 1, 1, 1, 0))).toBe("1 line removed at the top");
  expect([countLabel(1), countLabel(3)]).toEqual(["1 change", "3 changes"]);
  const list = [{ from: 10, to: 20 }, { from: 40, to: 40 }];
  expect([stepTo(list, 0, 1), stepTo(list, 10, 1), stepTo(list, 40, 1), stepTo(list, 40, -1), stepTo(list, 10, -1), stepTo([], 3, 1)]).toEqual([0, 1, 0, 0, 1, -1]);
});
