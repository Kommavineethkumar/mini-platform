// Settle conflicts: finding conflicts, what each side did, choices, names and steps.
import { describe, expect, it } from "vitest";
import type { GitMergeState } from "@mini/types";
import { basesOf, findConflicts, holds, kept, markSize, sameSides, sidesOf, type Versions, whatItDid } from "../src/conflicts/find";
import { type FileFacts, plainName, sideNames, stepOf, stopAsk, underWay } from "../src/conflicts/words";

const t = (s: string) => s.split("\n");
const at = (lines: string[]) => (n: number) => lines[n - 1] ?? "";
const ONE = t("a\n<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> side\nb");

describe("finding them", () => {
  it("reads both styles", () => {
    expect(findConflicts(ONE)).toEqual({ conflicts: [{ start: 2, base: null, mid: 4, end: 6, first: "HEAD", original: "", second: "side" }], stray: [] });
    const three = t("<<<<<<< ours\nx\n||||||| 1a2b3c\nwas\n=======\ny\n>>>>>>> theirs");
    const c = findConflicts(three).conflicts[0];
    expect(c).toMatchObject({ start: 1, base: 3, mid: 5, end: 7, original: "1a2b3c" });
    expect(sidesOf(c as never, at(three))).toEqual({ first: ["x"], base: ["was"], second: ["y"] });
  });
  it("takes only whole marks at the start of a line", () => {
    for (const s of ["Title\n=======\nText", " <<<<<<< a\n=======\n>>>>>>> b", "<<<<<<<< a\n========\n>>>>>>>> b", "<<<<<<<a\n=======\n>>>>>>>b", "text <<<<<<< x"]) expect(findConflicts(t(s)).conflicts, s).toEqual([]);
    expect(findConflicts(t("<<<<<<<\n=======\n>>>>>>>")).conflicts).toHaveLength(1);
  });
  it("takes marks of another length when told", () => {
    const s = t(`${"<".repeat(12)} HEAD\n=======\n${"=".repeat(12)}\nb\n${">".repeat(12)} x`);
    expect(findConflicts(s).conflicts).toEqual([]);
    expect(findConflicts(s, markSize(s[0])).conflicts[0]).toMatchObject({ start: 1, mid: 3, end: 5 });
    expect([markSize(undefined), markSize("plain"), markSize("<<<<<<< a")]).toEqual([7, 7, 7]);
  });
  it("tells a mark left over from a whole conflict after it, and says where it is", () => {
    const s = t("<<<<<<< HEAD\nx\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> s\n>>>>>>> s");
    expect(findConflicts(s)).toMatchObject({ conflicts: [{ start: 3, mid: 5, end: 7 }], stray: [1, 8] });
    expect(findConflicts(t("a\n>>>>>>> s")).stray).toEqual([2]);
  });
  it("a heading underlined like a mark is told apart by the whole versions", () => {
    const first = t("Mine\n=======\nmy words"), second = t("Theirs\n=======\ntheir words"), s = ["<<<<<<< HEAD", ...first, "=======", ...second, ">>>>>>> x"];
    expect(findConflicts(s).conflicts[0]).toMatchObject({ mid: 3, unsure: true }); // without them nobody can tell, and no choice is offered
    expect(findConflicts(s, 7, { first: holds(first), second: holds(second) }).conflicts[0]).toEqual({ start: 1, base: null, mid: 5, end: 9, first: "HEAD", original: "", second: "x" });
  });
  it("is quick on a very long text", () => {
    const s = Array.from({ length: 300_000 }, (_, i) => `line ${i}`); s.splice(200_000, 0, ...ONE);
    const began = performance.now();
    expect(findConflicts(s).conflicts).toHaveLength(1);
    expect(performance.now() - began).toBeLessThan(1500);
  });
});

describe("the sides", () => {
  const sides = (first: string[], second: string[]) => ({ first, second, base: null });
  it("knows when nothing is at stake", () => {
    expect(sameSides(sides(["a b"], ["a  b", ""]))).toBe(true);
    expect(sameSides(sides(["\tx"], ["  x"]))).toBe(true);
    expect(sameSides(sides(["a"], ["b"]))).toBe(false);
    expect(sameSides(sides([], ["b"]))).toBe(false);
  });
  it("keeps one or both", () => {
    const s = sides(["a"], ["b", "c"]);
    expect([kept(s, "first"), kept(s, "second"), kept(s, "both")]).toEqual([["a"], ["b", "c"], ["a", "b", "c"]]);
  });
  it("says what a side did to the original", () => {
    const w = (base: string[] | undefined, side: string[]) => whatItDid(base, side).words;
    expect(w(["a", "b"], ["a", "c"])).toBe("changed 1 line");
    expect(w([], ["a", "b"])).toBe("added 2 lines");
    expect(w(["a"], ["a", "b"])).toBe("added 1 line");
    expect(w(["a", "b", "c"], [])).toBe("took out 3 lines");
    expect(w(["a", "b"], ["a"])).toBe("took out 1 line");
    expect(w(["a"], ["a"])).toBe("left as it was");
    expect(w(undefined, ["a"])).toBe("");
    expect(w(undefined, [])).toBe("nothing here");
    expect(whatItDid(["const TABLE = 14;"], ["const TABLE = 15;"]).lines).toEqual(new Map([[0, [14, 16]]]));
    expect(whatItDid(["a"], ["quite another"]).lines).toEqual(new Map([[0, null]]));
  });
  it("finds the original of each conflict in the whole versions, also of two that look the same", () => {
    const base = t("top\nx = 1\nm1\nm2\nx = 1\nend\ntail\n"), first = t("top\nx = 2\nm1\nm2\nx = 2\nend\ntail\n"), second = t("new line\ntop\nx = 3\nm1\nm2\nx = 3\ntail\n");
    const v: Versions = { base, first, second }, merged = t("new line\ntop\n<<<<<<< A\nx = 2\n=======\nx = 3\n>>>>>>> B\nm1\nm2\n<<<<<<< A\nx = 2\nend\n=======\nx = 3\n>>>>>>> B\ntail\n");
    expect(basesOf(findConflicts(merged).conflicts, merged.length, at(merged), v)).toEqual([["x = 1"], ["x = 1", "end"]]);
  });
  it("lines up very long texts too, and owns up where it can't tell", () => {
    const text = (w: string) => Array.from({ length: 60_000 }, (_, i) => (i % 6000 === 100 ? `row ${i} ${w}` : i % 50 === 3 ? "" : `row ${i}`)), v: Versions = { base: text("base"), first: text("ours"), second: text("theirs") };
    const m = v.first.flatMap((l, i) => (l.endsWith("ours") ? ["<<<<<<< A", l, "=======", v.second[i] as string, ">>>>>>> B"] : [l]));
    const began = performance.now();
    expect(basesOf(findConflicts(m).conflicts, m.length, at(m), v)).toEqual(Array.from({ length: 10 }, (_, i) => [`row ${i * 6000 + 100} base`]));
    expect(performance.now() - began).toBeLessThan(2000);
    const same = (w: string) => Array.from({ length: 4000 }, (_, i) => `${w}${i % 7}`), apart: Versions = { base: same("a"), first: same("b"), second: same("c") }, n = [...apart.first.slice(0, 2000), "<<<<<<< A", apart.first[2000] as string, "=======", apart.second[2000] as string, ">>>>>>> B"];
    expect(basesOf(findConflicts(n).conflicts, n.length, at(n), apart)[0]).toBeUndefined();
  });
  it("lines texts up as the plain line diff does, whatever they hold", () => {
    let seed = 7; const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (let round = 0; round < 300; round++) {
      const base = Array.from({ length: 3 + rnd(12) }, () => `l${rnd(9)}`), change = () => base.flatMap((l) => (rnd(5) ? [l] : rnd(2) ? [] : [`n${rnd(9)}`, l]));
      const first = change(), second = change(), n = ["<<<<<<< A", ...first, "=======", ...second, ">>>>>>> B"];
      expect(basesOf(findConflicts(n).conflicts, n.length, at(n), { base, first, second })).toEqual([base]); // the whole text in conflict: the whole original
    }
  });
  it("knows a side that took lines out, a file new on both sides, and one that was edited since", () => {
    const gone: Versions = { base: t("a\nb\nc"), first: t("a\nc"), second: t("a\nB\nc") }, m = t("a\n<<<<<<< A\n=======\nB\n>>>>>>> B\nc");
    expect(basesOf(findConflicts(m).conflicts, m.length, at(m), gone)).toEqual([["b"]]);
    const fresh: Versions = { base: [], first: t("mine"), second: t("theirs") }, n = t("<<<<<<< A\nmine\n=======\ntheirs\n>>>>>>> B");
    expect(basesOf(findConflicts(n).conflicts, n.length, at(n), fresh)).toEqual([[]]);
    const edited = t("<<<<<<< A\nmine, edited\n=======\ntheirs\n>>>>>>> B");
    expect(basesOf(findConflicts(edited).conflicts, edited.length, at(edited), fresh)).toEqual([undefined]);
  });
});

const st = (o: Partial<GitMergeState>): GitMergeState => ({ state: null, branch: null, incoming: null, onto: null, step: null, steps: null, ours: null, theirs: null, conflicts: [], canContinue: false, ...o });
const commit = (subject: string, name: string | null = null) => ({ sha: "a".repeat(40), short: "aaaaaaa", name, subject });
const LABELS = { first: "HEAD", second: "main" };

describe("whose is what", () => {
  const says = (s: GitMergeState | null, clash = true, labels = LABELS) => { const n = sideNames(s, clash, labels); return [`${n.first.who}, ${n.first.where}`, `${n.second.who}, ${n.second.where}`]; };
  it("names the sides of each kind", () => {
    expect(says(st({ state: "merge", branch: "rota-fix", incoming: commit("x", "main") }))).toEqual(["Yours, on rota-fix", "Theirs, from main"]);
    expect(says(st({ state: "merge", branch: "rota-fix", incoming: commit("Opening time") }), true, { first: "HEAD", second: "origin/main" })[1]).toBe("Theirs, from origin/main");
    // In a rebase the person's own commits are git's "theirs".
    expect(says(st({ state: "rebase", branch: "rota-fix", onto: commit("y", "main"), incoming: commit("Swap") }))).toEqual(["Theirs, from main", "Yours, on rota-fix, in “Swap”"]);
    expect(says(st({ state: "cherryPick", branch: "main", incoming: commit("Swap") }))[1]).toBe("Theirs, from the commit “Swap”");
    expect(says(st({ state: "revert", branch: "main", incoming: commit("Swap") }))[1]).toBe("Theirs, as it was before “Swap”");
    expect(says(st({ branch: "main" }))).toEqual(["Theirs, on main now", "Yours, put aside before"]);
  });
  it("says only what the marks say where git knows of nothing", () => {
    expect(says(null, false, { first: "HEAD", second: "1a2b3c4d (Swap Tomas)" })).toEqual(["On this side, ", "Coming in, Swap Tomas"]);
    expect(says(null, false, { first: "mine.txt", second: "" })).toEqual(["On this side, mine.txt", "Incoming, "]);
    expect(says(null, false, { first: "", second: "" })).toEqual(["Current, ", "Incoming, "]);
    expect(sideNames(null, false, { first: "HEAD", second: "x" }, "main").first).toEqual({ who: "On this side", where: "main" });
  });
  it("reads what git writes at a mark as a person would", () => {
    expect(plainName("1a2b3c4... Shorter names", null)).toBe("Shorter names");
    expect(plainName("0123456789abcdef0123456789abcdef01234567", null)).toBe("commit 0123456");
    expect([plainName("HEAD:src/old.ts", "main"), plainName("feature/x:src/new.ts", null), plainName("refs/heads/main", null)]).toEqual(["main", "feature/x", "main"]);
    expect([plainName("Updated upstream", null), plainName("Stashed changes", null), plainName("parent of 1a2b3c4 (x)", null)]).toEqual(["", "what you put aside", ""]);
  });
});

describe("the next step", () => {
  const f = (o: Partial<FileFacts>): FileFacts => ({ path: "src/rota.ts", text: true, left: 0, same: 0, stray: null, clash: false, gone: null, raw: false, ...o });
  const merge = st({ state: "merge", branch: "rota-fix", incoming: commit("x", "main") }), names = sideNames(merge, true, LABELS);
  const step = (x: FileFacts | null, clash: string[] = [], s: GitMergeState | null = merge) => stepOf(x, s, clash, names);
  it("goes from choosing to marking, to the next file, to finishing", () => {
    expect(step(f({ left: 2, same: 1, clash: true }), ["src/rota.ts"])).toEqual({ at: "choose", words: "2 conflicts left in rota.ts", same: 1 });
    expect(step(f({ clash: true }), ["src/rota.ts"])).toMatchObject({ at: "settle", stray: null });
    expect(step(f({ clash: true, stray: 40 }), ["src/rota.ts"])).toMatchObject({ at: "settle", stray: 40, words: "Line 40 of rota.ts still looks like one of git's marks." });
    expect(step(f({}), ["a.md", "b.md"])).toEqual({ at: "next", words: "2 files are left to settle.", path: "a.md" });
    expect(step(null, ["a.md"])).toMatchObject({ words: "a.md is left to settle." });
    expect(step(f({}), [], { ...merge, canContinue: true })).toEqual({ at: "finish", words: "Every file is settled.", press: "Finish the merge" });
    expect(step(f({}), [], null)).toBeNull();
  });
  it("asks plainly about a file one side deleted, and one that is not text", () => {
    expect(step(f({ clash: true, gone: "second" }), ["src/rota.ts"])).toMatchObject({ at: "either", words: "main deleted rota.ts, and you changed it." });
    expect(step(f({ clash: true, gone: "first" }), ["src/rota.ts"])).toMatchObject({ words: "You deleted rota.ts, and main changed it." });
    expect(step(f({ clash: true, text: false }), ["src/rota.ts"])).toMatchObject({ at: "binary" });
  });
  it("works for marks in a file git has nothing to say about, and leaves patches to Terminal", () => {
    expect(step(f({ left: 1 }), [], null)).toMatchObject({ at: "choose" });
    expect(step(f({ left: 1, raw: true }), [], null)).toMatchObject({ at: "raw" });
    expect(step(f({}), [], st({ state: "am", branch: "x" }))).toMatchObject({ at: "elsewhere" });
  });
  it("tells merge, rebase, cherry-pick and revert apart", () => {
    expect(underWay(merge)).toBe("Bringing main into rota-fix");
    const re = st({ state: "rebase", branch: "rota-fix", onto: commit("y", "main"), step: 2, steps: 5, canContinue: true });
    expect(underWay(re)).toBe("Putting rota-fix on top of main, commit 2 of 5");
    expect(step(null, [], re)).toMatchObject({ press: "Go on with the next commit" });
    expect(step(null, [], { ...re, step: 5 })).toMatchObject({ press: "Finish" });
    expect(stopAsk(merge, 2)).toEqual({ title: "Stop bringing main in?", body: "Every file goes back to how it was before. What you settled so far in 2 files is lost. Changes that have nothing to do with it stay." });
    expect(stopAsk(st({ state: "revert", incoming: commit("Swap") }), 0).title).toBe("Stop undoing “Swap”?");
  });
});
