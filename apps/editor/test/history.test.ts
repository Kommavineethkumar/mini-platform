// See how a file got here (Labs, `labsHistory`), without a view: the words, the parts of a change, bringing lines back, and what is
// asked of git, the last over real repositories.
import { afterEach, expect, it } from "vitest";
import { changesBetween } from "../src/changes/model";
import { collapse, diffLines, type DiffRow } from "../src/diff";
import { Late, makeAsks } from "../src/history/asks";
import { broughtBack, commitIdIn, covers, dayStarts, fits, initialOf, lineBefore, linesBefore, lineToday, lineWords, partsFrom, partsOf, rowsAbout } from "../src/history/model";
import { lineAt, stepAt, traceLines, type TraceAsk } from "../src/history/trace";
import { historyGit } from "./historyGit";

const open: { end(): void }[] = [];
afterEach(() => { for (const g of open.splice(0)) g.end(); });
const repo = () => { const g = historyGit(); open.push(g); g.init(); return { g, asks: makeAsks(g.git, g.fs) }; };
const askOf = (asks: ReturnType<typeof makeAsks>): TraceAsk => ({ blame: (rev, path, from, to) => asks.blame("", path, { rev, from, to }), change: (to, from) => asks.change("", to.sha, [to.path, from.path], from.sha) });
const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);
const text = (lines: string[]) => `${lines.join("\n")}\n`;

it("the end of a line in words", () => {
  const c = { sha: "a", author: "Priya", at: 0, subject: "Fix the rota's totals" };
  expect(lineWords(c, "3 weeks ago")).toBe("Priya, 3 weeks ago: Fix the rota's totals");
  expect(lineWords({ ...c, author: "", subject: "" }, "Yesterday")).toBe("Unknown, yesterday");
  expect(lineWords(null, "")).toBe("Not committed yet");
  expect(lineWords({ ...c, subject: "x".repeat(500) }, "Yesterday").length).toBeLessThan(150);
  expect(["Priya N", "éa", "[bot]", "", "山田", "🙂"].map(initialOf)).toEqual(["P", "É", "B", "?", "山", "?"]);
});

it("days are headed once each, from today back", () => {
  const now = new Date(2026, 11, 24, 10).getTime(), at = (d: number, h = 9, y = 2026, m = 11) => ({ at: new Date(y, m, d, h).getTime() });
  expect([...dayStarts([at(24), at(24, 1), at(23, 23), at(21), at(21, 3), at(2, 9, 2025, 2)], now, "en-GB")].map(([i, w]) => [i, w.replace(",", "")])).toEqual([[0, "Today"], [2, "Yesterday"], [3, "Monday 21 December"], [5, "Sunday 2 March 2025"]]);
});

it("a commit's id is told from anything else that is typed", () => {
  expect(commitIdIn(" 4DFAEBA67 ")).toBe("4dfaeba67");
  expect(commitIdIn("https://github.com/a/b/commit/4dfaeba67c0?diff=split")).toBe("4dfaeba67c0");
  expect(commitIdIn("https://gitlab.com/a/b/-/commit/4dfaeba67c0")).toBe("4dfaeba67c0");
  for (const no of ["", "4dfaeb", "src/deadbeef.ts", "deadbeef.ts", "a b", "main", "https://x.y/4dfaeba67c0", "g".repeat(9), "a".repeat(65)]) expect([no, commitIdIn(no)]).toEqual([no, null]);
});

it("words find a commit by its first line, its person or the start of its id", () => {
  const c = { sha: "4dfaeba67c", author: "Priya Narayanan", at: 0, subject: "Fix the rota's totals" };
  expect(["rota fix", "PRIYA totals", "4dfa", ""].map((q) => fits(c, q))).toEqual([true, true, true, true]);
  expect(["rota tomas", "faeb", "4df"].map((q) => fits(c, q))).toEqual([false, false, false]);
});

it("the parts of a change, whole or cut down to what changed", () => {
  const a = numbered(20), b = [...a]; b[4] = "FIVE"; b.splice(9, 2); b.splice(14, 0, "new", "newer");
  const whole = diffLines(a.join("\n"), b.join("\n")), want = [[5, 1, 5, 1], [10, 2, 10, 0], [17, 0, 15, 2]];
  for (const rows of [whole, collapse(whole)]) expect(partsOf(rows).map((p) => [p.a, p.an, p.b, p.bn])).toEqual(want);
  expect(partsFrom(changesBetween(a, b), a, b).map((p) => [p.a, p.an, p.b, p.bn])).toEqual(want);
  expect(partsOf(whole)[1]?.was).toEqual(["line 10", "line 11"]);
  expect(partsOf(collapse(diffLines("a", "b")))).toMatchObject([{ a: 1, an: 1, b: 1, bn: 1 }]);
});

it("where lines were before a change", () => {
  const a = numbered(20), b = [...a]; b[4] = "FIVE"; b.splice(9, 2); b.splice(14, 0, "new", "newer");
  const parts = partsOf(collapse(diffLines(a.join("\n"), b.join("\n"))));
  const before = (from: number, to = from) => { const r = linesBefore(parts, [{ from, to }]); return [r.spans.map((s) => [s.from, s.to]), r.touched.length]; };
  expect(before(1, 3)).toEqual([[[1, 3]], 0]);
  expect(before(5)).toEqual([[[5, 5]], 1]);
  expect(before(8, 10)).toEqual([[[8, 12]], 1]); // the two that went from between
  expect(before(10)).toEqual([[[12, 12]], 0]);
  expect(before(15, 16)).toEqual([[], 1]);
  expect(before(20)).toEqual([[[20, 20]], 0]);
  expect(before(1, 20)).toEqual([[[1, 20]], 3]);
  expect([5, 9, 10, 15, 17].map((n) => lineBefore(parts, n).line)).toEqual([5, 9, 12, undefined, 17]);
});

it("the rows about one part leave the others out, and count what they leave", () => {
  const a = numbered(40), b = [...a]; b[4] = "FIVE"; b[29] = "THIRTY";
  const rows = collapse(diffLines(a.join("\n"), b.join("\n"))), parts = partsOf(rows), about = rowsAbout(rows, parts.slice(1));
  expect(about.filter((r) => r.kind === "add").map((r) => (r as { text: string }).text)).toEqual(["THIRTY"]);
  const shown = (r: DiffRow[]) => r.reduce((n, x) => n + (x.kind === "gap" ? x.count : x.kind === "del" ? 0 : 1), 0);
  expect(shown(about)).toBe(40);
});

it("lines that went come back where their neighbours still stand, and nowhere else", () => {
  const then = numbered(10), now = then.filter((_, i) => i !== 4 && i !== 5), part = { a: 5, an: 2, now: [] as string[] }, lines = ["line 5", "line 6"];
  expect(broughtBack(then, ["top", ...now], part)).toEqual({ from: 6, to: 5, text: lines });
  // What was written there since stays.
  expect(broughtBack(then, [...now.slice(0, 4), "other", ...now.slice(4)], part)).toEqual({ from: 5, to: 4, text: lines });
  expect(broughtBack(then, then, part)).toBe("there");
  expect(broughtBack(then, ["line 1", "line 2", "line 3", "line 8"], part)).toBe("unsure");
  expect(broughtBack(["a", "b"], ["b"], { a: 1, an: 1, now: [] })).toEqual({ from: 1, to: 0, text: ["a"] });
  expect(broughtBack(["a", "b"], ["a"], { a: 2, an: 1, now: [] })).toEqual({ from: 2, to: 1, text: ["b"] });
  // Two empty lines, and either could be the one that went.
  expect(broughtBack(["}", "", "f", "}", ""], ["}", ""], { a: 2, an: 3, now: [] })).toEqual({ from: 2, to: 1, text: ["", "f", "}"] });
  // Lines that were replaced: by what the commit put there, by what that became since, and by something that can't be told.
  const swap = { a: 5, an: 2, now: ["five"] }, into = (...mid: string[]) => [...then.slice(0, 4), ...mid, ...then.slice(6)];
  expect(broughtBack(then, into("five"), swap)).toEqual({ from: 5, to: 5, text: lines });
  expect(broughtBack(then, into("FIVE again"), swap)).toEqual({ from: 5, to: 5, text: lines });
  expect(broughtBack(then, into("mine", "five", "too"), swap)).toEqual({ from: 6, to: 6, text: lines });
  expect(broughtBack(then, into("mine", "and more"), swap)).toBe("unsure");
  expect(lineToday(then, ["top", ...now], 9)).toBe(8);
});

it("an answer that is about another text is seen", () => {
  const b = (n: number) => ({ path: "a", rev: null, sha: null, state: "ok" as const, commits: [], truncated: false, ranges: [{ start: 1, count: n, sha: null }] });
  expect([covers(b(3), 3, false), covers(b(3), 4, true), covers(b(3), 4, false), covers(b(5), 3, false)]).toEqual([true, true, false, false]);
});

// ------------------------------------------------------------------ over real repositories

it("a file's history through its renames, a page at a time, with nothing left out or shown twice", async () => {
  const { g, asks } = repo(), all: string[] = [];
  let lines = numbered(30);
  g.put("old.txt", text(lines)); all.unshift(g.commit("start"));
  for (let i = 0; i < 75; i++) {
    if (i === 20) g.run(["mv", "old.txt", "mid.txt"]);
    if (i === 50) g.run(["mv", "mid.txt", "new.txt"]);
    const name = i >= 50 ? "new.txt" : i >= 20 ? "mid.txt" : "old.txt";
    lines = [...lines]; lines[i % 30] = `edit ${i}`;
    if (i % 3 === 0) { g.put("other.txt", `${i}`); g.commit(`other ${i}`); }
    g.put(name, text(lines)); all.unshift(g.commit(`edit ${i}`, { hours: 1 }));
  }
  let page = await asks.ofFile("", "new.txt", null);
  expect([page.list.length, page.more]).toEqual([60, true]);
  expect(page.list.map((c) => c.sha)).toEqual(all.slice(0, 60));
  page = await asks.ofFile("", "new.txt", page);
  expect([page.list.map((c) => c.sha), page.more]).toEqual([all, false]);
  expect([page.list[0]?.path, page.list[30]?.path, page.list[75]?.path]).toEqual(["new.txt", "mid.txt", "old.txt"]);
  expect(page.list.filter((c) => c.oldPath).map((c) => [c.oldPath, c.path])).toEqual([["mid.txt", "new.txt"], ["old.txt", "mid.txt"]]);
  // A word that is only in the message's body, of a commit from before the renames.
  g.commit("One more\n\nBecause of the zebra", { hours: 1 });
  expect((await asks.saying("", "new.txt", "edit 7")).has(all[all.length - 9] ?? "")).toBe(true);
}, 60_000);

it("every commit, page by page, and by words or person", async () => {
  const { g, asks } = repo();
  for (let i = 0; i < 70; i++) g.commit(`note ${i}`, { who: i % 10 ? "Tomas" : "Aiko" });
  const first = await asks.commits("", null), all = await asks.commits("", first);
  expect([first.list.length, first.more, all.list.length, all.more, new Set(all.list.map((c) => c.sha)).size]).toEqual([60, true, 70, false, 70]);
  expect((await asks.found("", "aiko")).list.length).toBe(7);
  expect((await asks.found("", "note 6")).list.map((c) => c.subject)).toEqual(["note 69", "note 68", "note 67", "note 66", "note 65", "note 64", "note 63", "note 62", "note 61", "note 60", "note 6"]);
}, 60_000);

it("a repository inside a bigger folder, and one that was not downloaded whole", async () => {
  const g = historyGit(); open.push(g);
  g.init("work/shop"); g.put("work/shop/src/a.txt", "one\n");
  const sha = g.commit("start", { repo: "work/shop" }), asks = makeAsks(g.git, g.fs), at = await asks.where("work/shop/src/a.txt");
  expect(at).toEqual({ repo: "work/shop", path: "src/a.txt" });
  expect((await asks.ofFile(at.repo, at.path, null)).list.map((c) => c.sha)).toEqual([sha]);
  expect((await asks.cutOff(at.repo)).size).toBe(0);
  g.put("work/shop/.git/shallow", `${sha}\n`);
  expect([...(await asks.cutOff(at.repo))]).toEqual([sha]);
});

it("what a commit did to a file: a rename with edits, only a rename, a picture, and deleted", async () => {
  const { g, asks } = repo();
  g.put("a.txt", text(numbered(20))); g.put("b.txt", text(numbered(9))); g.put("p.bin", "a\0b"); g.commit("start");
  g.run(["mv", "a.txt", "c.txt"]); g.put("c.txt", text([...numbered(20), "more"])); g.run(["mv", "b.txt", "d.txt"]); g.put("p.bin", "a\0c");
  const sha = g.commit("move");
  g.run(["rm", "-q", "c.txt"]);
  const last = g.commit("drop");
  expect(await asks.change("", sha, ["c.txt", "a.txt"])).toMatchObject({ added: 1, removed: 0, oldPath: "a.txt" });
  expect(await asks.change("", sha, ["d.txt", "b.txt"])).toMatchObject({ rows: [], none: "renamed" });
  expect(await asks.change("", sha, ["p.bin"])).toMatchObject({ rows: [], none: "binary" });
  expect((await asks.change("", last, ["c.txt"])).rows.length).toBe(21);
  expect(await asks.old("", last, "c.txt")).toMatchObject({ kind: "missing" });
});

it("a commit is asked about once, a look that failed is tried again, and an answer for a folder that was left never lands", async () => {
  const { g, asks } = repo();
  g.put("a.txt", "one\n"); const sha = g.commit("start");
  await asks.info("", sha); await asks.info("", sha);
  expect(g.asked.filter((o) => o === "commitInfo").length).toBe(1);
  g.refused.error = new Error("busy");
  await expect(asks.old("", sha, "a.txt")).rejects.toThrow("busy");
  g.refused.error = undefined;
  expect((await asks.old("", sha, "a.txt")).lines).toEqual(["one", ""]);
  const late = asks.blame("", "a.txt"), log = asks.commits("", null);
  asks.clear();
  await expect(late).rejects.toBeInstanceOf(Late); await expect(log).rejects.toBeInstanceOf(Late);
});

const collect = async (gen: AsyncIterable<{ commit: { sha: string } }>): Promise<string[]> => { const out: string[] = []; for await (const p of gen) out.push(p.commit.sha); return out; };

it("a line walked back: what it was, through a rename, to where it began", async () => {
  const { g, asks } = repo(), ask = askOf(asks);
  g.put("rota.ts", text(["const hours = 7;", ...numbered(12)])); const s0 = g.commit("Start the rota");
  g.put("rota.ts", text(["// The rota", "const hours = 8;", ...numbered(12)])); const s1 = g.commit("Longer days");
  g.run(["mv", "rota.ts", "week.ts"]); g.put("week.ts", text(["// The rota", "const hours = 8.5;", ...numbered(12), "end"])); const s2 = g.commit("Half an hour more");
  const at = await lineAt(ask, { sha: s2, path: "week.ts", line: 2 });
  expect(at).toMatchObject({ commit: { sha: s2 }, path: "week.ts", line: 2 });
  if (!at) return;
  const one = await stepAt(ask, at.commit, at.path, at.line);
  expect([one.was, one.before]).toEqual([["const hours = 8;"], { sha: s1, path: "rota.ts", line: 2 }]);
  const two = await lineAt(ask, one.before ?? { sha: "", path: "", line: 1 });
  expect(two?.commit.sha).toBe(s1);
  const back = two && await stepAt(ask, two.commit, two.path, two.line);
  expect([back?.was, back?.before]).toEqual([["const hours = 7;"], { sha: s0, path: "rota.ts", line: 1 }]);
  const first = await lineAt(ask, { sha: s0, path: "rota.ts", line: 1 });
  expect(first && await stepAt(ask, first.commit, first.path, first.line)).toMatchObject({ was: [], commit: { sha: s0 } });
  const comment = await lineAt(ask, { sha: s2, path: "week.ts", line: 1 });
  expect(comment && await stepAt(ask, comment.commit, comment.path, comment.line)).toEqual({ commit: comment?.commit, path: "rota.ts", line: 1, was: ["const hours = 7;"] }); // new, in the place of it
  expect(await collect(traceLines(ask, { sha: s2, path: "week.ts" }, [{ from: 1, to: 2 }]))).toEqual([s2, s1, s0]);
});

it("the history of a few lines agrees with git's own", async () => {
  const { g, asks } = repo(), ask = askOf(asks);
  let seed = 11, lines = numbered(40);
  const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >> 8) % n; };
  g.put("a.txt", text(lines)); g.commit("start");
  for (let i = 0; i < 45; i++) {
    lines = [...lines];
    const at = next(lines.length), kind = next(4);
    if (kind === 0) lines.splice(at, 0, `put in ${i}`); else if (kind === 1) lines.splice(at, 1); else lines[at] = `edit ${i} ${lines[at]?.slice(0, 20)}`;
    g.put("a.txt", text(lines)); g.commit(`edit ${i}`, { hours: 1 });
  }
  const head = g.run(["rev-parse", "HEAD"]).trim();
  for (const [from, to] of [[1, 3], [10, 10], [12, 20], [30, 36], [1, 38]] as const) {
    const gits = new Set(g.run(["log", `-L${from},${to}:a.txt`, "-s", "--format=%H"]).split("\n").filter(Boolean)), ours = await collect(traceLines(ask, { sha: head, path: "a.txt" }, [{ from, to }]));
    expect(ours.filter((s) => !gits.has(s)), `${from}-${to}: none that git does not name`).toEqual([]);
    // git also names commits whose own lines are gone since, and ones that only took lines out: no line that is left tells of those.
    const named = new Set(g.run(["blame", "--porcelain", `-L${from},${to}`, "a.txt"]).split("\n").map((l) => /^([0-9a-f]{40}) \d+ \d+/.exec(l)?.[1]).filter(Boolean));
    expect([...named].filter((s) => !ours.includes(s ?? "")), `${from}-${to}`).toEqual([]);
    expect(ours.length, `${from}-${to}`).toBeGreaterThanOrEqual(gits.size * 0.5);
  }
}, 60_000);
