// @vitest-environment happy-dom
// Living seams, round fifty-six: the Editor takes a quote across the seam. On the person's press of "Quote into Editor" the
// shell sends `seam.quote`; the Editor writes it after the caret's line of the file in front, in the form that kind of
// file reads (a quoted paragraph in Markdown and plain text, comment lines in code), through CodeMirror like typing, and
// answers with a landing token, so the seam's ledger can Undo it. Only the token leaves.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import type { makeSeam } from "@mini/sdk/seam";
import type { SeamQuote } from "@mini/types/seam";
import { editorQuoteRefusal, placeQuote, quoteStyleOf, quoteText } from "../src/seams";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const q: SeamQuote = { text: "Roasted within 48 hours\n\n\nof order.", title: "Tideline Coffee", url: "https://tideline.fixture.invalid/beans", from: "Browser" };
const put = (doc: string, at: number, quote: SeamQuote, path: string, to = at) => {
  const p = placeQuote(doc, { from: at, to }, quote, must(quoteStyleOf(path), "style"));
  return doc.slice(0, p.at) + p.inserted + doc.slice(p.at);
};

describe("how the Editor writes a quote, by kind of file", () => {
  it("knows Markdown, plain text, line comments, block comments and a few names without an extension", () => {
    expect(quoteStyleOf("docs/notes.md")).toEqual({ kind: "markdown" });
    expect(quoteStyleOf("a/b.TXT")).toEqual({ kind: "prose" });
    expect(quoteStyleOf("x.ts")).toEqual({ kind: "line", mark: "//" });
    expect(quoteStyleOf("tool.py")).toEqual({ kind: "line", mark: "#" });
    expect(quoteStyleOf("q.sql")).toEqual({ kind: "line", mark: "--" });
    expect(quoteStyleOf("Makefile")).toEqual({ kind: "line", mark: "#" });
    expect(quoteStyleOf("site.css")?.kind).toBe("block");
    expect(quoteStyleOf("index.html")?.kind).toBe("block");
    expect(quoteStyleOf("package.json")).toBeNull();
    expect(quoteStyleOf("LICENSE")).toBeNull();
    expect(quoteStyleOf("data.bin")).toBeNull();
  });

  it("writes Markdown as Notes does: quoted lines, one blank line kept, the source a link", () => {
    expect(quoteText(q, { kind: "markdown" })).toBe(
      "> Roasted within 48 hours\n>\n> of order.\n>\n> [Tideline Coffee · tideline.fixture.invalid](https://tideline.fixture.invalid/beans)");
    expect(quoteText({ text: "a [b]", title: "T [x]", url: "https://h.fixture.invalid/a(b)" }, { kind: "markdown" }))
      .toBe("> a [b]\n>\n> [T \\[x\\] · h.fixture.invalid](https://h.fixture.invalid/a%28b%29)");
    expect(quoteText({ text: "a", from: "Reader" }, { kind: "markdown" })).toBe("> a\n>\n> From Reader");
    expect(quoteText({ text: "a" }, { kind: "markdown" })).toBe("> a");
  });

  it("writes plain text with the address spelled out, and code as comments with a source line", () => {
    expect(quoteText({ text: "a", title: "T", url: "https://h.fixture.invalid/p" }, { kind: "prose" })).toBe("> a\n>\n> T · h.fixture.invalid (https://h.fixture.invalid/p)");
    expect(quoteText(q, { kind: "line", mark: "//" }, "  ")).toBe(
      "// Roasted within 48 hours\n  //\n  // of order.\n  //\n  // Source: Tideline Coffee · tideline.fixture.invalid (https://tideline.fixture.invalid/beans)");
    expect(quoteText({ text: "a" }, { kind: "line", mark: "#" })).toBe("# a");
  });

  it("never lets the words end a comment early", () => {
    // A line break JavaScript reads as one would end a // comment, so it starts a new comment line.
    expect(quoteText({ text: "a\u2028b();" }, { kind: "line", mark: "//" })).toBe("// a\n// b();");
    const css = must(quoteStyleOf("a.css"));
    expect(quoteText({ text: "x */ body{}" }, css)).toBe("/*\n * x * / body{}\n */");
    const html = must(quoteStyleOf("a.html"));
    const out = quoteText({ text: "a --> <script>x</script> ---" }, html);
    expect(out.slice(4, -3)).not.toContain("--");
    expect(out.startsWith("<!--\n")).toBe(true);
    expect(out.endsWith("\n-->")).toBe(true);
  });
});

describe("where the quote goes", () => {
  it("goes after the caret's line in Markdown, as a paragraph of its own, never splitting the line", () => {
    const doc = "# Beans\n\nWe buy from small roasters.\n\nNext part.";
    const out = put(doc, doc.indexOf("small"), { text: "Fresh." }, "n.md");
    expect(out).toBe("# Beans\n\nWe buy from small roasters.\n\n> Fresh.\n\nNext part.");
    // At the end of the file it ends with one line break.
    expect(put("Intro", 2, { text: "Fresh." }, "n.md")).toBe("Intro\n\n> Fresh.\n");
    // On a blank line, it takes that line's place.
    expect(put("A\n\n\nB", 2, { text: "Fresh." }, "n.md")).toBe("A\n\n> Fresh.\n\nB");
    // Into an empty file.
    expect(put("", 0, { text: "Fresh." }, "n.md")).toBe("> Fresh.\n");
  });

  it("goes after a selection's last line, not in place of the selection", () => {
    const doc = "one\ntwo\nthree";
    expect(put(doc, 0, { text: "q" }, "a.md", 4)).toBe("one\n\n> q\n\ntwo\nthree"); // ends at the start of "two": the line before
    expect(put(doc, 0, { text: "q" }, "a.md", 6)).toBe("one\ntwo\n\n> q\n\nthree");
  });

  it("goes in code as comment lines right under the caret's line, at its indent", () => {
    const doc = "function f() {\n  return 1;\n}\n";
    const out = put(doc, doc.indexOf("return"), { text: "Fresh.", title: "T" }, "a.ts");
    expect(out).toBe("function f() {\n  return 1;\n  // Fresh.\n  //\n  // Source: T\n}\n");
    expect(put("a = 1", 0, { text: "x" }, "a.py")).toBe("a = 1\n# x\n");
  });
});

describe("when the Editor says no", () => {
  const style = quoteStyleOf("a.md");
  it("says why, in words the Lasso card shows", () => {
    expect(editorQuoteRefusal({ active: null, kind: undefined, editing: false }, null)).toBe("Open a file in that pane, then quote into it.");
    expect(editorQuoteRefusal({ active: "a.png", kind: "binary", editing: true }, null)).toBe("The Editor can't write into that file.");
    expect(editorQuoteRefusal({ active: "a.md", kind: "text", editing: false }, style)).toBe("Show the file's text in that pane, then quote into it.");
    expect(editorQuoteRefusal({ active: "p.json", name: "p.json", kind: "text", editing: true }, null)).toBe("A JSON file has no comments, so the Editor can't quote into it.");
    expect(editorQuoteRefusal({ active: "LICENSE", kind: "text", editing: true }, null)).toBe("The Editor doesn't know how to write a quote in that kind of file.");
    expect(editorQuoteRefusal({ active: "a.md", kind: "text", editing: true }, style)).toBeNull();
  });
});

const fs = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const kv = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }));
const host = vi.hoisted(() => ({ handlers: new Map<string, (input: unknown) => unknown>(), crossed: [] as Record<string, unknown>[], now: 0 }));
vi.mock("@mini/sdk", async () => {
  const { makeSeam: make } = await import("@mini/sdk/seam");
  return { mini: {
    fs, kv, context: { workspace: "ws-seam-quote" }, view: { params: {} },
    handle: (name: string, fn: (input: unknown) => unknown) => { host.handlers.set(name, fn); return () => { if (host.handlers.get(name) === fn) host.handlers.delete(name); }; },
    on: () => () => {}, ui: { setTitle: () => {}, toast: () => {} },
    seam: make((p) => host.crossed.push(p), () => host.now, () => document, () => {}),
  } };
});

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

describe("a quote into the Editor, end to end in the pane", () => {
  let root: HTMLDivElement;
  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
  const editor = () => must(EditorView.findFromDOM(must(root.querySelector<HTMLElement>(".cm-editor"), ".cm-editor")), "editor view");
  const showing = (text: string) => vi.waitFor(() => {
    const el = root.querySelector<HTMLElement>(".cm-editor");
    if (!el || (EditorView.findFromDOM(el) as EditorView).state.doc.toString() !== text) throw new Error(`not showing ${text}`);
  });
  const call = async (name: string, input: unknown) => (await must(host.handlers.get(name), name)(input)) as { ok: boolean; reason?: string; landing?: string };
  const open = async (name: string, text: string) => {
    await act(async () => { root.querySelector<HTMLElement>(`.trow[title="${name}"]`)?.click(); }); await flush();
    await showing(text);
  };

  beforeEach(async () => {
    localStorage.clear();
    host.crossed.length = 0;
    fs.list.mockResolvedValue([{ name: "notes.md", kind: "file" }, { name: "package.json", kind: "file" }]);
    fs.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
    fs.read.mockImplementation(async (p: string) => (String(p).endsWith(".json") ? "{}" : "# Beans\n\nWe buy small."));
    fs.write.mockReset();
    kv.get.mockResolvedValue(undefined);
    const { App } = await import("../src/App");
    root = document.createElement("div"); document.body.appendChild(root);
    await act(async () => { render(<App />, root); }); await flush();
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it("refuses with no file in front, writes the quote after the caret's line, and Undo from the ledger takes it back out", async () => {
    expect(await call("seam.quote", { text: "Fresh." })).toEqual({ ok: false, reason: "Open a file in that pane, then quote into it." });
    await open("notes.md", "# Beans\n\nWe buy small.");
    act(() => editor().dispatch({ selection: { anchor: 12, head: 12 } }));
    const got = await call("seam.quote", { text: "Roasted within 48 hours.", title: "Tideline Coffee", url: "https://tideline.fixture.invalid/beans?s=1", from: "Browser" });
    expect(got.ok).toBe(true);
    const landing = must(got.landing, "landing");
    expect(landing).toMatch(/^el/);
    expect(landing).not.toContain("Roasted");
    const quoted = "# Beans\n\nWe buy small.\n\n> Roasted within 48 hours.\n>\n> [Tideline Coffee · tideline.fixture.invalid](https://tideline.fixture.invalid/beans)\n";
    await showing(quoted);
    // The caret stays where the person left it, and nothing is saved by the quote.
    expect(editor().state.selection.main.head).toBe(12);
    expect(fs.write).not.toHaveBeenCalled();
    // Undo from the seam's ledger takes exactly that back out.
    expect(await call("seam.undo", { landing })).toEqual({ ok: true });
    await showing("# Beans\n\nWe buy small.");
    // A quote that can't be read is refused.
    expect(await call("seam.quote", { text: "   " })).toEqual({ ok: false, reason: "The Editor could not read that quote." });
  });

  it("refuses a JSON file, and leaves it as it was", async () => {
    await open("package.json", "{}");
    expect(await call("seam.quote", { text: "Fresh." })).toEqual({ ok: false, reason: "A JSON file has no comments, so the Editor can't quote into it." });
    await showing("{}");
  });
});
