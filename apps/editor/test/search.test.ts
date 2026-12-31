import { describe, expect, it, vi } from "vitest";
import { fsx, walkFiles } from "../src/files";
import { matchInSight, MAX_HITS, MAX_HITS_PER_FILE, MAX_SCAN_FILE_BYTES, findInText, flatten, groupResults, searchWorkspace, snippet, type SearchDeps } from "../src/search";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

describe("matchInSight", () => {
  it("leaves a row whose match fits, and cuts the start of one whose match does not", () => {
    expect(matchInSight("a needle here", [[2, 8]], 30)).toEqual({ text: "a needle here", ranges: [[2, 8]] });
    const text = `${"word ".repeat(12)}needle here`;
    const r = matchInSight(text, [[60, 66]], 30);
    expect(r.text.startsWith("…")).toBe(true);
    expect(r.text.slice(...r.ranges[0])).toBe("needle");
    expect(r.ranges[0][1]).toBeLessThanOrEqual(30);
  });
});

describe("findInText", () => {
  const text = "const a = 1;\n  let Foo = foo();\nnone";
  it("finds matching lines with 1-based line and column and highlight ranges", () => {
    expect(findInText(text, "foo").hits).toEqual([{ line: 2, col: 7, text: "let Foo = foo();", ranges: [[4, 7], [10, 13]] }]);
  });
  it("can match case", () => {
    expect(findInText(text, "foo", { caseSensitive: true }).hits).toEqual([{ line: 2, col: 13, text: "let Foo = foo();", ranges: [[10, 13]] }]);
  });
  it("treats the query as plain text, not a pattern", () => {
    expect(findInText("a.b\naxb\n(x)", ".").hits.map((h) => h.line)).toEqual([1]);
    expect(findInText("a.b\naxb\n(x)", "(x)").hits.map((h) => h.line)).toEqual([3]);
  });
  it("stops at the per-file limit and says there are more", () => {
    const r = findInText(Array.from({ length: 80 }, () => "hit").join("\n"), "hit");
    expect(r.hits).toHaveLength(MAX_HITS_PER_FILE);
    expect(r.more).toBe(true);
    expect(findInText("hit\r\nhit", "hit")).toEqual({ hits: [expect.objectContaining({ line: 1 }), expect.objectContaining({ line: 2 })], more: false });
  });
});

describe("snippet", () => {
  it("shortens a long line around the match and moves the ranges with it", () => {
    const line = "x".repeat(300) + "needle" + "y".repeat(300);
    const s = snippet(line, [[300, 306]]);
    expect(s.text.startsWith("…")).toBe(true);
    expect(s.text.endsWith("…")).toBe(true);
    expect(s.text.length).toBeLessThan(190);
    expect(s.ranges).toHaveLength(1);
    expect(s.text.slice(s.ranges[0][0], s.ranges[0][1])).toBe("needle");
  });
});

it("uses original columns and highlight ranges after Unicode lowercase expansion", () => {
  const line = "İ 🧭 target TARGET";
  const first = must(findInText(line, "target").hits[0]);
  expect(first.col).toBe(line.indexOf("target") + 1);
  expect(first.ranges.map(([start, end]) => first.text.slice(start, end))).toEqual(["target", "TARGET"]);
  const dotted = must(findInText(line, "i").hits[0]);
  expect(dotted.col).toBe(1);
  expect(dotted.ranges.map(([start, end]) => dotted.text.slice(start, end))).toEqual(["İ"]);
});

it("matches both Greek sigma forms without changing exact-case results or their columns", () => {
  const line = "İ ΟΣ — οσ — ος";
  const hit = must(findInText(line, "Σ").hits[0]);
  expect(hit.col).toBe(line.indexOf("Σ") + 1);
  expect(hit.ranges.map(([start, end]) => hit.text.slice(start, end))).toEqual(["Σ", "σ", "ς"]);
  const exact = must(findInText(line, "Σ", { caseSensitive: true }).hits[0]);
  expect(exact.ranges.map(([start, end]) => exact.text.slice(start, end))).toEqual(["Σ"]);
  expect(groupResults([{ path: "docs/ΟΣ-plan.md", text: "body" }], "Σ-plan").groups).toMatchObject([
    { path: "docs/ΟΣ-plan.md", nameOnly: true },
  ]);
});

describe("groupResults", () => {
  const files = [
    { path: "src/b.ts", text: "x foo\nbar\nfoo again" },
    { path: "src/a.ts", text: "nothing here" },
    { path: "docs/foo.md", text: "bar" },
    { path: "img/foo.png", text: null },
    { path: "bin/tool", text: "foo\0binary" },
    { path: "src/b.ts", text: "duplicate foo" },
  ];
  it("groups matches by file in path order, with name-only matches", () => {
    const r = groupResults(files, "foo");
    expect(r.groups.map((g) => [g.path, g.nameOnly, g.hits.map((h) => h.line)])).toEqual([
      ["docs/foo.md", true, []],
      ["img/foo.png", true, []],
      ["src/b.ts", false, [1, 3]],
    ]);
    expect(r.total).toBe(2);
    expect(r.truncated).toBe(false);
  });
  it("respects Match case for filename-only matches as well as contents", () => {
    const candidates = [
      { path: "docs/Needle.md", text: "No matching body" },
      { path: "docs/needle.md", text: "No matching body" },
      { path: "src/other.ts", text: "needle in body" },
    ];
    expect(groupResults(candidates, "Needle", { caseSensitive: true }).groups.map(g => g.path)).toEqual(["docs/Needle.md"]);
    expect(groupResults(candidates, "Needle", { caseSensitive: false }).groups.map(g => g.path).sort()).toEqual(["docs/Needle.md", "docs/needle.md", "src/other.ts"]);
  });
  it("flattens to one target per row", () => {
    expect(flatten(groupResults(files, "foo").groups)).toEqual([
      { path: "docs/foo.md", line: 1, column: 1 },
      { path: "img/foo.png", line: 1, column: 1 },
      { path: "src/b.ts", line: 1, column: 3 },
      { path: "src/b.ts", line: 3, column: 1 },
    ]);
  });
  it("caps the total and reports that it was cut", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ path: `f${String(i).padStart(2, "0")}.txt`, text: Array.from({ length: 40 }, () => "hit").join("\n") }));
    const r = groupResults(many, "hit");
    expect(r.total).toBe(MAX_HITS);
    expect(r.truncated).toBe(true);
    expect(r.groups).toHaveLength(13);
    expect(r.groups[12].hits).toHaveLength(20);
  });
});

describe("searchWorkspace", () => {
  const deps = (over: Partial<SearchDeps> = {}): SearchDeps => ({
    remote: async () => ({ paths: ["a.ts", "gone.ts"], truncated: false }),
    walk: async () => ({ files: [], truncated: false }),
    read: async (p) => { if (p === "a.ts") return "foo on disk\n"; throw new Error("not_found"); },
    buffers: new Map(),
    ...over,
  });

  it("uses files.search.v1 for candidates, reads them, and prefers unsaved buffers", async () => {
    const walk = vi.fn(async () => ({ files: [], truncated: false }));
    const r = await searchWorkspace("foo", {}, deps({ walk, buffers: new Map([["a.ts", "edited\nfoo unsaved"], ["b.ts", "foo in a new tab"]]) }));
    expect(walk).not.toHaveBeenCalled();
    expect(r).toMatchObject({ source: "files", total: 2, truncated: true });
    expect(r!.groups.map((g) => [g.path, g.hits[0].line, g.hits[0].text])).toEqual([["a.ts", 2, "foo unsaved"], ["b.ts", 1, "foo in a new tab"]]);
  });

  it("looks for the text with the spaces around it, and asks Files for the words", async () => {
    const remote = vi.fn(async () => ({ paths: ["a.ts"], truncated: false }));
    const r = await searchWorkspace("foo ", {}, deps({ remote, read: async () => "foo bar\nfood\nfoo" }));
    expect(remote).toHaveBeenCalledWith("foo");
    expect(r?.groups[0]?.hits.map((h) => h.line)).toEqual([1]);
  });

  it("falls back to scanning the workspace when the Files app is not available", async () => {
    const read = vi.fn(async (p: string) => (p === "big.log" ? "foo" : `foo in ${p}`));
    for (const remote of [async () => null, async () => { throw new Error("capability_not_granted"); }]) {
      const r = await searchWorkspace("foo", {}, deps({
        remote, read,
        walk: async () => ({ files: [{ path: "x.ts", size: 10 }, { path: "big.log", size: MAX_SCAN_FILE_BYTES + 1 }, { path: "y.ts", size: 10 }], truncated: true }),
      }));
      expect(r).toMatchObject({ source: "scan", total: 2, truncated: true });
      expect(r!.groups.map((g) => g.path)).toEqual(["x.ts", "y.ts"]);
    }
    expect(read).not.toHaveBeenCalledWith("big.log");
  });

  it("marks a search incomplete if a candidate cannot be read or a large file is skipped", async () => {
    const unreadable = await searchWorkspace("needle", {}, deps());
    expect(unreadable).toMatchObject({ groups: [], truncated: true });
    const big = { path: "big.log", size: MAX_SCAN_FILE_BYTES + 1 };
    const walk = async () => ({ files: [big], truncated: false });
    const remote = async () => null;
    const skipped = await searchWorkspace("needle", {}, deps({ remote, walk }));
    expect(skipped).toMatchObject({ groups: [], truncated: true });
    const buffered = await searchWorkspace("needle", {}, deps({ remote, walk, buffers: new Map([[big.path, "needle in memory"]]) }));
    expect(buffered).toMatchObject({ total: 1, truncated: false });
  });

  it.each([false, true])("does not let an older Files prefilter hide sigma matches (Match case: %s)", async caseSensitive => {
    const remote = vi.fn(async () => ({ paths: [], truncated: false }));
    const walk = vi.fn(async () => ({ files: [{ path: "docs/ΟΣ-plan.md", size: 10 }], truncated: false }));
    const result = await searchWorkspace("ΟΣ", { caseSensitive }, deps({ remote, walk, read: async () => "A Greek ΟΣ" }));
    expect(result).toMatchObject({ source: "scan", total: 1, truncated: false, groups: [{ path: "docs/ΟΣ-plan.md" }] });
    expect(remote).not.toHaveBeenCalled();
    expect(walk).toHaveBeenCalledOnce();
  });

  it("does not search for a query shorter than two characters", async () => {
    const remote = vi.fn(async () => null);
    expect(await searchWorkspace(" f ", {}, deps({ remote }))).toEqual({ groups: [], total: 0, truncated: false, source: "scan" });
    expect(remote).not.toHaveBeenCalled();
  });

  it("does not query Files when the search was already cancelled", async () => {
    const remote = vi.fn(async () => null);
    expect(await searchWorkspace("foo", {}, deps({ remote }), () => true)).toBeNull();
    expect(remote).not.toHaveBeenCalled();
  });

  it("does not scan after a late Files failure on a cancelled query", async () => {
    let cancelled = false;
    let fail!: (error: Error) => void;
    const remote = vi.fn(() => new Promise<null>((_, reject) => { fail = reject; }));
    const walk = vi.fn(async () => ({ files: [], truncated: false }));
    const read = vi.fn(async () => "foo");
    const pending = searchWorkspace("foo", {}, deps({ remote, walk, read }), () => cancelled);
    expect(remote).toHaveBeenCalledExactlyOnceWith("foo");
    cancelled = true;
    fail(new Error("fixture Files unavailable"));
    expect(await pending).toBeNull();
    expect(walk).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
});

describe("workspace walk fallback", () => {
  const entry = (name: string, kind: "dir" | "file") => ({ name, kind, size: 1, mtime: 1 });

  it("reports incomplete coverage when a folder cannot be listed, while finding accessible files", async () => {
    const list = vi.spyOn(fsx, "list").mockImplementation(async (path) => {
      if (!path) return [entry("unavailable", "dir"), entry("docs", "dir")];
      if (path === "unavailable") throw new Error("folder no longer available");
      return [entry("release.md", "file")];
    });
    try {
      const res = await searchWorkspace("schedule", {}, { remote: async () => null, walk: () => walkFiles(), read: async () => "Schedule the release", buffers: new Map() });
      expect(res).toMatchObject({ source: "scan", truncated: true, groups: [{ path: "docs/release.md" }] });
      expect(list.mock.calls.map(([path]) => path)).toEqual(["", "unavailable", "docs"]);
    } finally { list.mockRestore(); }
  });

  it("reports the depth cap without treating deliberately ignored folders as missed results", async () => {
    const list = vi.spyOn(fsx, "list").mockResolvedValue([entry("README.md", "file"), entry("node_modules", "dir"), entry("docs", "dir")]);
    try {
      expect(await walkFiles(100, 0)).toMatchObject({ files: [{ path: "README.md", size: 1 }], truncated: true });
      list.mockResolvedValue([entry("README.md", "file"), entry("node_modules", "dir")]);
      expect(await walkFiles(100, 0)).toMatchObject({ truncated: false });
    } finally { list.mockRestore(); }
  });
});
