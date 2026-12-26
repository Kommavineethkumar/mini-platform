import { describe, expect, it } from "vitest";
import { codePlace, isCodeSource, parseSource, placedSource, SOURCE_LIMITS, type SourceRef, sourceKey, sourceLabel, sourceOfView, sourceOpenLabel, sourcePlace, sourceUrl, sourceView } from "../src/source";

describe("sourceUrl", () => {
  it("keeps the page and the query it needs, and drops what can carry a session or a campaign", () => {
    expect(sourceUrl("https://www.youtube.com/watch?v=abc&utm_source=x&access_token=t#t=3")).toBe("https://www.youtube.com/watch?v=abc");
    expect(sourceUrl("https://ada:pw@example.org/a?sid=1")).toBe("https://example.org/a");
    expect(sourceUrl("https://s3.example.com/f.pdf?X-Amz-Signature=abc&X-Amz-Credential=c")).toBe("https://s3.example.com/f.pdf");
  });
  it("refuses anything that is not a web page", () => {
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "mini://history", "", "nope", 4, null, `https://a.b/${"x".repeat(3000)}`]) expect(sourceUrl(bad)).toBeNull();
  });
});

describe("parseSource", () => {
  it("keeps only the known fields, cut to size", () => {
    expect(parseSource({ kind: "page", url: "https://example.org/a", title: " A\npage ", quote: "one\u200b  two", tabId: "t1", private: false }))
      .toEqual({ kind: "page", url: "https://example.org/a", title: "A page", quote: "one two" });
    const long = parseSource({ kind: "page", url: "https://example.org/a", quote: "word ".repeat(400) });
    expect(long?.quote?.length).toBeLessThanOrEqual(SOURCE_LIMITS.quote);
    expect(long?.quote?.endsWith("word")).toBe(true);
  });
  it("reads a PDF by a path inside the workspace, and drops a page that is not one", () => {
    expect(parseSource({ kind: "document", path: "papers/a.pdf", page: 12 })).toEqual({ kind: "document", path: "papers/a.pdf", page: 12 });
    for (const page of [0, -1, 1.5, "3", Number.NaN, 1e9]) expect(parseSource({ kind: "document", path: "a.pdf", page })).toEqual({ kind: "document", path: "a.pdf" });
    for (const path of ["../a.pdf", "x/../../a.pdf", "a\nb.pdf", "", 3]) expect(parseSource({ kind: "document", path })).toBeNull();
    expect(parseSource({ kind: "document", path: "notes..final.pdf" })?.kind).toBe("document");
  });
  it("is null for a place it cannot name", () => {
    for (const bad of [null, "x", {}, { kind: "tab", id: "t" }, { kind: "note" }, { kind: "chat", id: "a\nb" }, { kind: "page", url: "mini://x" }]) expect(parseSource(bad)).toBeNull();
  });
});

describe("the way back", () => {
  it("opens each kind in its own app, at the passage when the words are known", () => {
    expect(sourceView({ kind: "page", url: "https://e.org/a", quote: "q" })).toEqual({ app: "dev.mini.browser", view: "main", slot: "pane", params: { url: "https://e.org/a", quote: "q" } });
    expect(sourceView({ kind: "document", path: "a.pdf", page: 3, title: "A", quote: "q" }).params).toEqual({ path: "a.pdf", page: 3, quote: "q" });
    expect(sourceView({ kind: "note", id: "n1", title: "N" }).params).toEqual({ noteId: "n1" });
    expect(sourceView({ kind: "chat", id: "c1" }).params).toEqual({ conversationId: "c1" });
  });
  it("names a source without an id or a whole address", () => {
    expect(sourceLabel({ kind: "page", url: "https://www.example.org/a/b?c=1", title: "Tides" })).toBe("Tides · example.org");
    expect(sourceLabel({ kind: "document", path: "papers/tides.pdf", page: 3 })).toBe("tides.pdf, p. 3");
    expect(sourceLabel({ kind: "note", id: "n_1" })).toBe("A note");
    expect(sourceOpenLabel({ kind: "document", path: "a.pdf", page: 3 })).toBe("Open in Reader · p. 3");
  });
  it("lists one page, or one PDF, once", () => {
    expect(sourceKey({ kind: "page", url: "http://www.example.org/a/" })).toBe(sourceKey({ kind: "page", url: "https://example.org/a", quote: "x" }));
    expect(sourceKey({ kind: "document", path: "a.pdf", page: 1 })).toBe(sourceKey({ kind: "document", path: "a.pdf", page: 9 }));
  });
});

/** One of each kind that is a thing in an app, with the view params its own app reads. */
const THINGS: [SourceRef, string, Record<string, unknown>][] = [
  [{ kind: "note", id: "n1", title: "Tap" }, "dev.mini.notes", { noteId: "n1" }],
  [{ kind: "chat", id: "c1", title: "Tap" }, "dev.mini.agent", { conversationId: "c1" }],
  [{ kind: "task", id: "tsk_1", title: "Tap" }, "dev.mini.teamboard", { task: "tsk_1" }],
  [{ kind: "event", id: "e1", day: "2026-12-24", title: "Tap" }, "dev.mini.schedule", { eventId: "e1", day: "2026-12-24" }],
  [{ kind: "file", path: "src/a.ts", line: 4, title: "Tap" }, "dev.mini.editor", { path: "src/a.ts", line: 4 }],
  [{ kind: "board", id: "copy-1", go: "a1:2,a1:3", title: "Tap" }, "dev.mini.canvas", { board: "copy-1", go: "a1:2,a1:3" }],
  [{ kind: "session", id: "s1", title: "Tap" }, "dev.mini.creative", { session: "s1", title: "Tap" }],
  [{ kind: "app", id: "p1", title: "Tap" }, "dev.mini.builder", { project: "p1" }],
];

describe("a thing in any app", () => {
  it("opens in its own app, and is read back from the view it was open in", () => {
    for (const [s, app, params] of THINGS) {
      expect(parseSource(s)).toEqual(s);
      expect(sourceView(s)).toEqual({ app, view: "main", slot: "pane", params });
      expect(sourceOfView(app, params, { title: "Tap" })).toEqual(s);
    }
  });
  it("has a name of its own, never its id", () => {
    for (const [s] of THINGS) {
      expect(sourceLabel(s)).toContain("Tap");
      const { title: _, ...bare } = s;
      const said = `${sourceLabel(bare as SourceRef)} ${sourceOpenLabel(s)}`;
      if (s.kind !== "file") expect(said).not.toContain((s as { id?: string }).id);
    }
    expect(sourceLabel({ kind: "file", path: "src/a.ts", line: 4 })).toBe("a.ts, line 4");
    expect(sourceOpenLabel({ kind: "file", path: "src/a.ts", line: 4 })).toBe("Open in Editor · line 4");
  });
  it("drops one that does not read, and a line that is not one", () => {
    for (const bad of [{ kind: "task" }, { kind: "event", id: "e" }, { kind: "event", id: "e", day: "2026-13-40" }, { kind: "file", path: "../x" }, { kind: "board", id: "a b" }, { kind: "board", go: "1" }, { kind: "session", id: "" }]) expect(parseSource(bad)).toBeNull();
    expect(parseSource({ kind: "file", path: "a.ts", line: -1 })).toEqual({ kind: "file", path: "a.ts" });
    expect(parseSource({ kind: "board" })).toEqual({ kind: "board" });
  });
  it("tells two days of a repeating event, and two places on a board, apart", () => {
    expect(sourceKey({ kind: "event", id: "e", day: "2026-12-24" })).not.toBe(sourceKey({ kind: "event", id: "e", day: "2026-12-31" }));
    expect(sourceKey({ kind: "file", path: "a.ts", line: 1 })).toBe(sourceKey({ kind: "file", path: "a.ts", line: 9 }));
  });
  it("says nothing for a view that shows no one thing", () => {
    for (const [app, params] of [["dev.mini.teamboard", {}], ["dev.mini.canvas", {}], ["dev.acme.app", { id: "x" }], ["dev.mini.notes", null], [undefined, { noteId: "n" }]] as const) expect(sourceOfView(app, params)).toBeNull();
  });
});

describe("the workspace and project a thing is in", () => {
  const there = { workspace: "acct_1/ws_2", project: "prj_3" };
  const task: SourceRef = { kind: "task", id: "t1", place: there };
  it("is opened there from anywhere else, and just opens where it is", () => {
    expect(sourceView(task, { workspace: "local:1" }).context).toEqual(there);
    expect(sourceView(task, { workspace: "acct_1/ws_2" }).context).toEqual(there);
    expect(sourceView(task, { workspace: "acct_1/ws_2", project: "acct_1/ws_2/prj_3" })).not.toHaveProperty("context");
    expect(sourceView(task).context).toEqual(there);
    expect(sourceView({ kind: "task", id: "t1" }, { workspace: "local:1" })).not.toHaveProperty("context");
  });
  it("does not leave a project for what belongs to the whole workspace", () => {
    for (const s of [{ kind: "chat", id: "c", place: there }, { kind: "file", path: "a.ts", place: there }, { kind: "document", path: "a.pdf", place: there }, { kind: "app", id: "p", place: there }] as SourceRef[]) {
      expect(sourceView(s, { workspace: "acct_1/ws_2", project: "prj_other" })).not.toHaveProperty("context");
      expect(sourceView(s, { workspace: "local:1" }).context).toEqual(there);
    }
  });
  it("is kept only when it reads, and never on a web page", () => {
    expect(parseSource({ ...task, place: { ...there, name: "Harbour" } })).toEqual(task);
    for (const place of [{ workspace: "" }, { workspace: "a b" }, "ws", { project: "p" }, { workspace: "w", project: "a b" }]) expect(parseSource({ kind: "task", id: "t1", place })).toEqual({ kind: "task", id: "t1" });
    expect(parseSource({ kind: "page", url: "https://example.org/", place: there })).toEqual({ kind: "page", url: "https://example.org/" });
    expect(sourcePlace({ account: "acct_1", org: "o", ...there })).toEqual(there);
  });
  it("is added once, by whoever first knows it", () => {
    expect(placedSource({ kind: "note", id: "n" }, there)).toEqual({ kind: "note", id: "n", place: there });
    expect(placedSource(task, { workspace: "local:1" })).toBe(task);
    const page: SourceRef = { kind: "page", url: "https://example.org/" };
    expect(placedSource(page, there)).toBe(page);
    const note: SourceRef = { kind: "note", id: "n" };
    expect(placedSource(note, undefined)).toBe(note);
  });
});

describe("lines of a file", () => {
  it("keeps the first and the last line, and drops a last one that cannot be", () => {
    expect(parseSource({ kind: "file", path: "src/prices.ts", line: 12, to: 18, title: "priceOf", text: "x" })).toEqual({ kind: "file", path: "src/prices.ts", line: 12, to: 18, title: "priceOf" });
    expect(parseSource({ kind: "file", path: "a.ts", line: 1, to: 2_001 })).toMatchObject({ to: 2_001 });
    for (const to of [4, 2_006, "9", 7.5, null]) expect(parseSource({ kind: "file", path: "a.ts", line: 5, to })).toEqual({ kind: "file", path: "a.ts", line: 5 });
    expect(parseSource({ kind: "file", path: "a.ts", to: 9 })).toEqual({ kind: "file", path: "a.ts" });
  });
  it("opens them in the Editor and says them in words", () => {
    const s = parseSource({ kind: "file", path: "src/prices.ts", line: 12, to: 18, title: "priceOf" }), one = parseSource({ kind: "file", path: "src/prices.ts", line: 12 });
    if (!isCodeSource(s) || !isCodeSource(one)) throw new Error("not lines");
    expect(sourceView(s)).toMatchObject({ app: "dev.mini.editor", params: { path: "src/prices.ts", line: 12, to: 18 } });
    expect(sourceOfView("dev.mini.editor", sourceView(s).params, { title: "priceOf" })).toEqual(s);
    expect([sourceLabel(s), sourceOpenLabel(s), codePlace(s), codePlace(one)]).toEqual(["priceOf, lines 12–18", "Open in Editor · lines 12–18", "src/prices.ts, lines 12–18", "src/prices.ts, line 12"]);
    expect(isCodeSource(parseSource({ kind: "file", path: "a.png" }))).toBe(false);
  });
});
