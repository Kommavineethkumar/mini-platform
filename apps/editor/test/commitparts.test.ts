// Review and commit (Labs, `labsCommit`), parts of a file: which there are, how a choice follows them, taking one back, and staging
// exactly the chosen ones, all against git itself.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Change, changesOf, choiceOf, forgetTicks, NO_TICKS, setParts, setTicks } from "../src/commit/model";
import { carry, lineOf, type Part, partsOf, patchWith, pick, picked, type Picks, sizeOf, withoutPart, withParts } from "../src/commit/parts";
import { type PartsGit, PartsRefused, stagedPicks, stageExactly } from "../src/commit/stageParts";
import { gitHost } from "./gitHost";

const LINES = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`);
const text = (lines: readonly string[]) => `${lines.join("\n")}\n`;
const edited = (at: Record<number, string | null>) => text(LINES.flatMap((l, i) => { const to = at[i + 1]; return to === undefined ? [l] : to === null ? [] : [to]; }));
let h: ReturnType<typeof gitHost>;
beforeEach(() => { h = gitHost(); h.run("init", "-q", "-b", "main"); h.put("a.txt", text(LINES)); h.put("b.txt", text(LINES)); h.put("c.txt", "c\n"); h.commit(); });
afterEach(() => h.end());

const parts = async (path: string, o: object = { base: "HEAD" }): Promise<Part[]> => partsOf((await h.git.diff({ paths: [path], ...o })).patch ?? "", path) ?? [];
const all = async (): Promise<Change[]> => changesOf(await h.git.status());
const only = (ps: readonly Part[], ...n: number[]): Picks => ({ parts: ps.map(({ id, a, an }) => ({ id, a, an })), off: ps.flatMap((p, i) => (n.includes(i) ? [] : [p.id])) });
const git = () => h.git as unknown as PartsGit;
const stage = async (o: { whole?: string[]; some?: Record<string, Picks> }) => {
  const changes = await all(), of = (p: string) => { const c = changes.find((x) => x.path === p); if (!c) throw new Error(`no ${p}`); return c; };
  return stageExactly(git(), { repo: "", all: changes, whole: (o.whole ?? []).map(of), some: Object.entries(o.some ?? {}).map(([p, picks]) => ({ change: of(p), picks })), there: async (p) => { try { h.text(p); return true; } catch { return false; } } });
};
const index = () => h.run("diff", "--cached");

describe("the parts of a file's change", { timeout: 60_000 }, () => {
  it("each has its place, its size and the first line it is about", async () => {
    h.put("a.txt", edited({ 5: "FIVE", 20: null, 40: "forty\nand more" }));
    const ps = await parts("a.txt");
    expect(ps.map((p) => [lineOf(p), sizeOf(p)])).toEqual([[5, { added: 1, removed: 1 }], [20, { added: 0, removed: 1 }], [39, { added: 2, removed: 1 }]]);
    expect(new Set(ps.map((p) => p.id)).size).toBe(3);
  });
  it("there are none to pick in a file that is new, gone, renamed, not text or cut", async () => {
    h.put("new.txt", "x\n"); h.run("add", "new.txt"); h.remove("c.txt"); h.put("b.txt", "a\0b");
    for (const p of ["new.txt", "c.txt", "b.txt"]) expect(partsOf((await h.git.diff({ base: "HEAD", paths: [p] })).patch ?? "", p)).toBeNull();
    h.put("a.txt", edited({ 5: "x", 40: "y" }));
    const patch = (await h.git.diff({ base: "HEAD", paths: ["a.txt"] })).patch ?? "";
    expect([partsOf(patch, "a.txt", true), partsOf(patch.replace("y", "\uFFFD"), "a.txt"), partsOf(patch, "other.txt")]).toEqual([null, null, null]);
  });
  it("taken back one at a time, or put in one at a time, for made-up edits of every kind", async () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let round = 0; round < 30; round++) {
      await new Promise((r) => { setTimeout(r); }); // the git commands block, and the runner wants a word now and then
      const crlf = round % 5 === 4, last = round % 3 === 0 ? "" : "\n", nl = crlf ? "\r\n" : "\n", before = LINES.join(nl) + last;
      h.put("a.txt", before); h.run("add", "a.txt"); h.run("commit", "-qm", `r${round}`, "--allow-empty");
      const now = LINES.flatMap((l) => (rnd(9) ? [l] : rnd(3) ? [`${l} ${rnd(99)}`, ...(rnd(4) ? [] : ["more"])] : []));
      const after = now.join(nl) + (rnd(5) ? last : last ? "" : "\n");
      h.put("a.txt", after);
      const ps = await parts("a.txt");
      if (!ps.length) continue;
      // Every one back, in any order, is the file as it was; and the ones put in, one more each time, end in the file as it is.
      let left: string | null = after;
      for (const p of [...ps].reverse()) left = left === null ? null : withoutPart(left, p);
      expect(left).toBe(before);
      expect(withParts(before, ps, new Set(ps.map((p) => p.id)))).toBe(after);
      const one = ps[rnd(ps.length)] as Part, gone = withoutPart(after, one);
      expect(gone).toBe(withParts(before, ps, new Set(ps.filter((p) => p !== one).map((p) => p.id))));
    }
  });
  it("a line that comes back gets the line breaks the file has on disk, and a text that moved on is left alone", async () => {
    h.put("a.txt", edited({ 5: null, 40: "y" }));
    const [first] = await parts("a.txt");
    if (!first) throw new Error("no part");
    const windows = h.text("a.txt").replaceAll("\n", "\r\n");
    expect(withoutPart(windows, first)).toBe(edited({ 40: "y" }).replaceAll("\n", "\r\n"));
    expect(withoutPart(h.text("a.txt").replace("line 4", "LINE 4"), first)).toBeNull();
    expect(withoutPart("", first)).toBeNull();
  });
  it("a patch with only the parts that go in", async () => {
    h.put("a.txt", edited({ 5: "five", 40: "forty" }));
    const patch = (await h.git.diff({ base: "HEAD", paths: ["a.txt"] })).patch ?? "", ps = await parts("a.txt"), some = patchWith(patch, "a.txt", new Set([ps[0]?.id ?? ""]));
    expect(some).toContain("+forty"); expect(some).not.toContain("+five"); expect(some.startsWith("diff --git ")).toBe(true);
    expect(patchWith(patch, "b.txt", new Set([ps[0]?.id ?? ""]))).toBe(patch);
  });
});

describe("the choice", () => {
  const c = (over: Partial<Change> = {}): Change => ({ path: "a.txt", paths: ["a.txt"], kind: "changed", untracked: false, staged: "no", ...over });
  const marks = [{ id: "x", a: 1, an: 7 }, { id: "y", a: 20, an: 7 }, { id: "z", a: 40, an: 7 }];
  it("all in or all out is the file's own tick; in between it is the parts", () => {
    const half = setParts(NO_TICKS, c(), { parts: marks, off: ["x"] });
    expect(choiceOf(c(), half)).toEqual({ parts: marks, off: ["x"] });
    expect(choiceOf(c(), setParts(half, c(), { parts: marks, off: [] }))).toBe("all");
    expect(choiceOf(c(), setParts(half, c(), { parts: marks, off: ["x", "y", "z"] }))).toBe("none");
    expect(choiceOf(c(), setTicks(half, [c()], true))).toBe("all");
    expect(choiceOf(c(), forgetTicks(half, [c()]))).toBe("all");
    expect(choiceOf(c(), half, "merge")).toBe("all"); // git takes no parts there
  });
  it("a partly staged file starts with what is staged, and the person's own choice comes first", () => {
    const p = c({ staged: "part", picked: { parts: marks, off: ["z"] } });
    expect(choiceOf(p, NO_TICKS)).toEqual(p.picked);
    expect(choiceOf(p, setTicks(NO_TICKS, [p], true))).toBe("all");
    expect(choiceOf(p, setTicks(NO_TICKS, [p], false))).toBe("none");
    expect(choiceOf(c({ staged: "part" }), NO_TICKS)).toBe("none");
  });
  it("what was kept out stays out when it was edited since; a new part goes in", () => {
    const was: Picks = { parts: marks, off: ["y"] };
    expect(carry(was, [{ id: "x", a: 1, an: 7 }, { id: "y2", a: 21, an: 8 }, { id: "new", a: 60, an: 7 }]).off).toEqual(["y2"]);
    expect(carry(was, marks)).toEqual(was);
    expect(carry(undefined, marks).off).toEqual([]);
    expect(picked(pick(was, "y", true))).toEqual(["x", "y", "z"]);
    expect(picked(pick(was, "x", false))).toEqual(["z"]);
  });
});

describe("staging exactly the chosen parts", { timeout: 40_000 }, () => {
  it("only those go in, few or most of them, beside a whole and a new file", async () => {
    h.put("a.txt", edited({ 5: "five", 20: "twenty", 40: "forty" })); h.put("b.txt", edited({ 5: "five", 20: "twenty", 40: "forty" })); h.put("c.txt", "C\n"); h.put("new.txt", "n\n");
    const back = await stage({ whole: ["c.txt", "new.txt"], some: { "a.txt": only(await parts("a.txt"), 1), "b.txt": only(await parts("b.txt"), 0, 2) } });
    h.run("commit", "-qm", "some");
    expect(await back(true)).toEqual([]);
    expect(h.run("show", "HEAD:a.txt")).toBe(edited({ 20: "twenty" }));
    expect(h.run("show", "HEAD:b.txt")).toBe(edited({ 5: "five", 40: "forty" }));
    expect(h.run("show", "--name-only", "--format=", "HEAD").trim().split("\n")).toEqual(["a.txt", "b.txt", "c.txt", "new.txt"]);
    expect(h.run("status", "--porcelain")).toBe(" M a.txt\n M b.txt\n");
    expect(h.text("a.txt")).toBe(edited({ 5: "five", 20: "twenty", 40: "forty" }));
  });
  it("what somebody staged outside stays out of it, and is staged again after a commit or none", async () => {
    h.put("a.txt", edited({ 5: "five", 40: "forty" })); h.put("b.txt", edited({ 5: "five", 20: "twenty", 40: "forty" })); h.put("c.txt", "C\n"); h.run("add", "c.txt");
    const [one] = await parts("b.txt"), d = await h.git.diff({ paths: ["b.txt"] });
    await h.git.stageHunk({ path: "b.txt", hunkHeader: one?.head ?? "", patchHash: d.patchHash ?? "" });
    const was = index();
    const none = await stage({ some: { "a.txt": only(await parts("a.txt"), 0) } });
    expect(h.run("diff", "--cached", "--name-only")).toBe("a.txt\n");
    expect(await none(false)).toEqual([]);
    expect(index()).toBe(was);
    const back = await stage({ some: { "a.txt": only(await parts("a.txt"), 0) } });
    h.run("commit", "-qm", "a"); expect(await back(true)).toEqual([]);
    expect(index()).toBe(was);
  });
  it("of a partly staged file the staged parts are the choice, and one of them left out stays staged", async () => {
    h.put("b.txt", edited({ 5: "five", 20: "twenty", 40: "forty" }));
    for (const n of [0, 2]) { const ps = await parts("b.txt"), d = await h.git.diff({ paths: ["b.txt"] }), left = partsOf(d.patch ?? "", "b.txt") ?? [], p = left.find((x) => x.b === ps[n]?.b); await h.git.stageHunk({ path: "b.txt", hunkHeader: p?.head ?? "", patchHash: d.patchHash ?? "" }); }
    const ps = await parts("b.txt");
    expect(await stagedPicks(git(), "", "b.txt")).toEqual(only(ps, 0, 2));
    const back = await stage({ some: { "b.txt": only(ps, 0) } });
    h.run("commit", "-qm", "b"); expect(await back(true)).toEqual([]);
    expect(h.run("show", "HEAD:b.txt")).toBe(edited({ 5: "five" }));
    expect(h.run("show", ":b.txt")).toBe(edited({ 5: "five", 40: "forty" }));
  });
  it("refuses, before git is touched, when the file moved on or a staged version is nowhere on disk", async () => {
    h.put("a.txt", edited({ 5: "five", 40: "forty" }));
    const picks = only(await parts("a.txt"), 0);
    h.put("a.txt", edited({ 5: "FIVE", 40: "forty" }));
    h.asked.length = 0;
    await expect(stage({ some: { "a.txt": picks } })).rejects.toMatchObject({ path: "a.txt" });
    expect(h.asked.filter((a) => /^(?:un)?stage/.test(a))).toEqual([]);
    h.put("c.txt", "staged\n"); h.run("add", "c.txt"); h.put("c.txt", "other\n");
    const was = index();
    await expect(stage({ some: { "a.txt": only(await parts("a.txt"), 0) } })).rejects.toBeInstanceOf(PartsRefused);
    expect(await stagedPicks(git(), "", "c.txt")).toBeNull();
    expect(index()).toBe(was);
  });
  it("a file staged to be no longer followed stops it too", async () => {
    h.run("rm", "-q", "--cached", "c.txt"); h.put(".gitignore", "c.txt\n"); h.put("a.txt", edited({ 5: "five", 40: "forty" }));
    await expect(stage({ some: { "a.txt": only(await parts("a.txt"), 0) } })).rejects.toBeInstanceOf(PartsRefused);
    expect(h.run("status", "--porcelain")).toContain("D  c.txt");
  });
  it("changed while it is being staged: all is put back as it was, and nothing says it went in", async () => {
    h.put("a.txt", edited({ 5: "five", 20: "twenty", 40: "forty" })); h.put("c.txt", "C\n"); h.run("add", "c.txt");
    const was = index(), picks = only(await parts("a.txt"), 0), real = h.git.stageHunk;
    h.git.stageHunk = async (o) => { h.git.stageHunk = real; h.put("a.txt", edited({ 5: "FIVE!", 20: "twenty", 40: "forty" })); return real(o); };
    await expect(stage({ some: { "a.txt": picks } })).rejects.toThrow();
    expect(index()).toBe(was);
  });
});
