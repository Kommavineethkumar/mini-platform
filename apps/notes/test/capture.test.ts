// "Save to Notes": reading what another app handed over, and what each choice writes. Pure logic (src/capture/capture.ts),
// the worker's rule for the tab a capture came from (src/capture/relay.ts) and the two places it can be kept (store.ts).
import { describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import {
  MAX_LINE, MAX_PAGE_TEXT, MAX_SELECTION, MAX_TITLE, TOO_LONG, appendBlock, appendedText, captureModes, captureTitle, createInput, defaultMode, kindFor, parseCapture, previewOf,
  sourceLine, undoOf,
} from "../src/capture/capture";
import { relayedSource } from "../src/capture/relay";
import { workerStore } from "../src/capture/store";
import { CHANGED_SINCE, MAX_TEXT } from "../src/core";
import { citesPath } from "../src/about/match";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

/** The value, or the test fails here saying it was missing. */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}

const BROWSER = "dev.mini.browser";
const AGENT_APP = "dev.mini.agent";
const URL_A = "https://github.com/acme/ring";
const direct = (capture: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ capture, ...extra });

describe("parseCapture", () => {
  it("reads a shared page: the excerpt is a passage, offered as a clip beside the bookmark", () => {
    const c = must(parseCapture({ intent: "share.url", data: { url: URL_A, title: "  Ring\n buffers ", excerpt: "A ring buffer is a queue." }, from: BROWSER }));
    expect(c).toEqual({ url: URL_A, title: "Ring buffers", selection: "A ring buffer is a queue.", pageText: "", fromApp: BROWSER });
    expect(captureModes(c)).toEqual(["clip", "bookmark"]);
    expect(defaultMode(c)).toBe("clip");
    expect(sourceLine(c)).toBe("From the Browser · github.com");
  });

  it("reads shared text with the page it came from", () => {
    const c = must(parseCapture({ intent: "share.text", data: { text: "live deliberately.", title: "Where I Lived", url: "https://www.example.org/walden", sourceTitle: "Walden", app: "Browser" }, from: BROWSER }));
    expect(c).toMatchObject({ selection: "live deliberately.", title: "Walden", url: "https://www.example.org/walden", app: "Browser" });
    expect(sourceLine(c)).toBe("From the Browser · example.org");
  });

  it("offers only what the payload supports", () => {
    const text = must(parseCapture({ intent: "share.text", data: { text: "just words" }, from: "dev.acme.pad" }));
    expect(captureModes(text)).toEqual(["page"]);
    expect(sourceLine(text)).toBe("");
    const link = must(parseCapture({ intent: "share.url", data: { url: URL_A }, from: "dev.acme.pad" }));
    expect(captureModes(link)).toEqual(["bookmark"]);
    expect(defaultMode(link)).toBe("bookmark");
    expect(sourceLine(link)).toBe("From github.com");
    const page = must(parseCapture(direct({ url: URL_A, title: "Ring", text: "The whole page." })));
    expect(captureModes(page)).toEqual(["bookmark", "page"]);
    expect(defaultMode(page)).toBe("page");
    const all = must(parseCapture(direct({ url: URL_A, title: "Ring", selection: "a quote", text: "The whole page.", prefer: "page" })));
    expect(captureModes(all)).toEqual(["clip", "bookmark", "page"]);
    expect(defaultMode(all)).toBe("page");
    // A suggestion the payload cannot support is ignored.
    expect(defaultMode(must(parseCapture(direct({ url: URL_A, selection: "a quote", prefer: "page" }))))).toBe("clip");
  });

  it("is nothing when there is nothing to save, and never throws", () => {
    for (const bad of [undefined, null, "x", 7, [], {}, { noteId: "n_1" }, { intent: "share.url" }, { intent: "share.url", data: "x" }, { intent: "share.text", data: { text: "   " } },
      { intent: "share.url", data: { url: "javascript:alert(1)" } }, { capture: { url: "file:///etc/passwd" } }, { capture: [] }, { capture: { text: 5, selection: {} } }]) {
      expect(parseCapture(bad)).toBeNull();
    }
  });

  it("keeps only known fields, cuts each to a length and drops control characters", () => {
    const c = must(parseCapture(direct({
      url: URL_A, title: `T\u0000itle  ${"t".repeat(1000)}`, selection: `one\r\ntwo\u0007${"s".repeat(MAX_SELECTION)}`, text: "p".repeat(MAX_PAGE_TEXT + 50),
      app: `Browser\n${"x".repeat(200)}`, kind: "recipe", pinned: true, id: "n_evil", __proto__: { polluted: true },
    })));
    expect(Object.keys(c).sort()).toEqual(["app", "pageCut", "pageText", "selection", "title", "url"]);
    // The sender's word that it read only the start of the page is kept, as a flag only.
    expect(parseCapture(direct({ url: URL_A, text: "start of it", textCut: true }))?.pageCut).toBe(true);
    expect(parseCapture(direct({ url: URL_A, text: "all of it", textCut: "yes" }))).not.toHaveProperty("pageCut");
    expect(c.title.length).toBe(MAX_TITLE);
    expect(c.title.startsWith("Title ")).toBe(true);
    expect(c.selection.length).toBe(MAX_SELECTION);
    expect(c.selection.startsWith("one\ntwos")).toBe(true);
    expect(c.pageText.length).toBe(MAX_PAGE_TEXT);
    expect(c.app?.length).toBe(40);
    expect(c.app).not.toContain("\n");
  });

  it("drops an address that is not a web page and keeps the text", () => {
    const c = must(parseCapture({ intent: "share.text", data: { text: "words", url: "javascript:alert(1)" } }));
    expect(c.url).toBeUndefined();
    expect(captureModes(c)).toEqual(["page"]);
    expect(parseCapture(direct({ selection: "words", url: "https://a.example/<script>" }))?.url).toBeUndefined();
  });

  it("keeps the Browser tab only when Mini said the Browser sent it (Kin)", () => {
    // The shell stamps openView params' kinFrom with the calling app.
    const stamped = must(parseCapture(direct({ url: URL_A, selection: "q" }, { kinFrom: { id: "t7", appId: BROWSER }, kinPage: `${URL_A}?token=1#x` })));
    expect(stamped.kin).toEqual({ appId: BROWSER, id: "t7", page: URL_A });
    expect(stamped.fromApp).toBe(BROWSER);
    // A bare id was never stamped; another app's entry is not a tab; a bad page is dropped and the tab kept.
    expect(parseCapture(direct({ url: URL_A, selection: "q" }, { kinFrom: "t7" }))?.kin).toBeUndefined();
    expect(parseCapture(direct({ url: URL_A, selection: "q" }, { kinFrom: { id: "t7", appId: "dev.acme.pad" } }))?.kin).toBeUndefined();
    expect(parseCapture(direct({ url: URL_A, selection: "q" }, { kinFrom: { id: "t7", appId: BROWSER }, kinPage: "ftp://x" }))?.kin).toEqual({ appId: BROWSER, id: "t7" });
    // An intent: the host's `from` says who sent it, never the data.
    expect(parseCapture({ intent: "share.text", data: { text: "q", kinFrom: "t7", kinPage: URL_A }, from: BROWSER })?.kin).toEqual({ appId: BROWSER, id: "t7", page: URL_A });
    expect(parseCapture({ intent: "share.text", data: { text: "q", kinFrom: "t7", app: "Browser" }, from: "dev.acme.pad" })?.kin).toBeUndefined();
  });
});

describe("what a choice writes", () => {
  const c = must(parseCapture(direct({ url: URL_A, title: "Ring buffers", selection: "A ring buffer\n  is a queue.", text: "All of the page.", app: "Browser" })));

  it("a clip is the title, the person's line and the quote; the worker adds the citation", () => {
    expect(createInput(c, "clip", "  for the\ncache work  ", "local:ws_1")).toEqual({
      text: "Ring buffers\n\nfor the cache work\n\n> A ring buffer\n>   is a queue.", kind: "clip", url: URL_A, sourceTitle: "Ring buffers", app: "Browser", expectedWorkspace: "local:ws_1",
    });
  });
  it("a bookmark is the title and address only", () => {
    expect(createInput(c, "bookmark", "")).toEqual({ text: "Ring buffers", kind: "bookmark", url: URL_A, sourceTitle: "Ring buffers", app: "Browser" });
    expect(kindFor(c, "bookmark")).toBe("bookmark");
  });
  it("a whole page is a clip that holds the page's text", () => {
    expect(createInput(c, "page", "")).toMatchObject({ text: "Ring buffers\n\nAll of the page.", kind: "clip" });
  });
  it("text with no web address is a plain note", () => {
    const t = must(parseCapture({ intent: "share.text", data: { text: "just words" } }));
    // With no title and no address, the note is named by the start of the text (as Lasso's old silent save named it).
    expect(createInput(t, "page", "")).toEqual({ text: "just words", kind: "note" });
    const long = parseCapture({ intent: "share.text", data: { text: `> ${"word ".repeat(30)}\nmore` } });
    const named = long ? captureTitle(long) : "";
    expect(named).toBe(`${"word ".repeat(12).trim()}…`);
    expect(named.length).toBeLessThanOrEqual(60);
  });
  it("keeps what another app made as readable text, and only words from a page or a PDF as a quote", () => {
    const note = (data: Record<string, unknown>, from?: string) => { const got = must(parseCapture({ intent: "share.text", data, ...(from ? { from } : {}) })); return createInput(got, defaultMode(got), "").text; };
    const list = "- [ ] Book the train\n- [x] Passport";
    expect(note({ title: "Trip", text: list }, AGENT_APP)).toBe(`Trip\n\n${list}`);
    expect(note({ title: "Trip", text: `# Trip\n\n${list}` }, AGENT_APP)).toBe(`# Trip\n\n${list}`);
    // A list or code with no name of its own is not called by its first item.
    expect(note({ text: list })).toBe(`Checklist\n\n${list}`);
    expect(note({ text: "- a\n- b" })).toBe("List\n\n- a\n- b");
    // Lines and columns stay as they were printed.
    expect(note({ text: "\n  PID  CPU\n    7  1.0\n" }, "dev.mini.terminal")).toBe("Terminal output\n\n```\n  PID  CPU\n    7  1.0\n```");
    expect(note({ title: "Build", text: "```\nok\n```" }, "dev.mini.terminal")).toBe("Build\n\n```\nok\n```");
    expect(note({ text: "let a = 1;", path: "src/a.ts" }, "dev.mini.editor")).toContain("```ts\nlet a = 1;\n```");
    expect(note({ text: "Some words.", path: "docs/a.md" }, "dev.mini.editor")).toContain("\n\nSome words.\n\n");
    expect(note({ title: "Walden", text: "live deliberately", url: "https://example.org/w" }, AGENT_APP)).toContain("> live deliberately");
    expect(note({ title: "Attention", text: "all you need", path: "papers/a.pdf", page: 3 }, "dev.acme.pad")).toContain("> all you need");
  });
  it("cuts the person's line to one line of a fixed length", () => {
    const text = createInput(c, "bookmark", "x".repeat(MAX_LINE + 20)).text;
    expect(text).toBe(`Ring buffers\n\n${"x".repeat(MAX_LINE)}`);
  });
  it("passes the tab on for the worker, only when there is one", () => {
    const kin = must(parseCapture(direct({ url: URL_A, selection: "q" }, { kinFrom: { id: "t7", appId: BROWSER } })));
    expect(createInput(kin, "clip", "").kinSource).toEqual({ appId: BROWSER, id: "t7" });
    expect(createInput(c, "clip", "")).not.toHaveProperty("kinSource");
  });

  it("appending adds the capture and its citation as a new block at the end", () => {
    const block = appendBlock(c, "clip", "see this");
    expect(block).toBe(`see this\n\n> A ring buffer\n>   is a queue.\n\n> — Source: [Ring buffers](${URL_A}) · via Browser`);
    expect(appendedText("Reading list\n\n- one\n\n", block)).toBe(`Reading list\n\n- one\n\n${block}`);
    expect(appendBlock(c, "bookmark", "")).toBe(`> — Source: [Ring buffers](${URL_A}) · via Browser`);
    expect(appendedText("", "x")).toBe("x");
  });
  it("refuses an append that would pass the note size limit", () => {
    expect(() => appendedText("a".repeat(MAX_TEXT - 2), "bcd")).toThrow(TOO_LONG);
  });
  it("previews what is kept", () => {
    expect(previewOf(c, "clip")).toEqual({ text: "A ring buffer\n  is a queue.", cut: false, length: 27 });
    expect(previewOf(c, "bookmark").text).toBe("");
    const long = must(parseCapture(direct({ url: URL_A, text: "p".repeat(5000) })));
    expect(previewOf(long, "page")).toMatchObject({ cut: true, length: 5000 });
  });
  it("takes only Notes' own undo actions from an undo hint", () => {
    expect(undoOf({ action: "notes.delete.v1", input: { id: "n_1" }, title: "Move to Trash" })).toEqual({ action: "notes.delete.v1", input: { id: "n_1" }, title: "Move to Trash" });
    for (const bad of [null, {}, { action: "files.delete.v1", input: {} }, { action: "notes.delete.v1" }, { action: "notes.create.v1", input: {} }]) expect(undoOf(bad)).toBeNull();
  });
});

describe("the tab a capture from the sheet came from (worker)", () => {
  const NOTES = { kind: "app", appId: "dev.mini.notes" };
  it("is kept only from Notes itself, and only for a Browser tab", () => {
    expect(relayedSource({ appId: BROWSER, id: "t7", page: `${URL_A}?q=1` }, NOTES)).toEqual({ appId: BROWSER, id: "t7", page: URL_A });
    expect(relayedSource({ appId: BROWSER, id: "t7", page: "not a page" }, NOTES)).toEqual({ appId: BROWSER, id: "t7" });
    for (const actor of [{ kind: "user" }, { kind: "app", appId: BROWSER }, { kind: "app", appId: "dev.acme.pad" }, { kind: "agent", appId: "dev.mini.notes", runId: "r" }, null, undefined]) {
      expect(relayedSource({ appId: BROWSER, id: "t7" }, actor)).toBeUndefined();
    }
    for (const bad of [null, "t7", { id: "t7" }, { appId: "dev.acme.pad", id: "t7" }, { appId: BROWSER }, { appId: BROWSER, id: "" }, { appId: BROWSER, id: "a\nb" }]) {
      expect(relayedSource(bad, NOTES)).toBeUndefined();
    }
  });

  it("notes.create.v1 keeps it from the sheet and ignores it from anyone else", async () => {
    const f = fakeCtx();
    const kinSource = { appId: BROWSER, id: "t7", page: URL_A };
    f.ctx.actor = NOTES as WorkerCtx["actor"];
    const kept = await worker["notes.create.v1"]({ text: "Ring buffers\n\n> q", kind: "clip", url: URL_A, sourceTitle: "Ring buffers", app: "Browser", kinSource }, f.ctx);
    expect(kept.note.source).toEqual(kinSource);
    expect(kept.note.text).toBe(`Ring buffers\n\n> q\n\n> — Source: [Ring buffers](${URL_A}) · via Browser`);
    for (const actor of [{ kind: "user" }, { kind: "agent", appId: "dev.mini.agent", runId: "r1" }, { kind: "app", appId: "dev.acme.pad" }]) {
      f.ctx.actor = actor as WorkerCtx["actor"];
      expect((await worker["notes.create.v1"]({ text: "x", kinSource }, f.ctx)).note).not.toHaveProperty("source");
    }
  });
});

describe("what other senders hand over (Highlights, an Agent answer, Voice)", () => {
  const AGENT = "dev.mini.agent";
  it("keeps quoted highlights as they are, only with a selection to keep", () => {
    const md = "> a passage\n\nmy thought";
    const c = must(parseCapture(direct({ url: URL_A, title: "Ring", selection: md, quoted: true, prefer: "clip" })));
    expect(c.quoted).toBe(true);
    expect(createInput(c, "clip", "").text).toBe(`Ring\n\n${md}`);
    expect(appendBlock(c, "clip", "")).toBe(`${md}\n\n> — Source: [Ring](${URL_A})`);
    // Not quoted: the selection is quoted by Notes, as before. `quoted` with nothing chosen is nothing.
    expect(createInput(must(parseCapture(direct({ url: URL_A, title: "Ring", selection: md }))), "clip", "").text).toBe("Ring\n\n> > a passage\n>\n> my thought");
    expect(parseCapture(direct({ url: URL_A, quoted: true }))).not.toHaveProperty("quoted");
    expect(parseCapture(direct({ url: URL_A, selection: "x", quoted: "yes" }))).not.toHaveProperty("quoted");
  });

  it("takes only the kinds a sender may ask for", () => {
    const voice = must(parseCapture(direct({ title: "Said to Voice", text: "the words", kind: "transcript", app: "Voice", prefer: "page" })));
    expect(voice).toMatchObject({ kind: "transcript", prefer: "page" });
    expect(kindFor(voice, "page")).toBe("transcript");
    expect(createInput(voice, "page", "")).toMatchObject({ kind: "transcript", text: "Said to Voice\n\nthe words", app: "Voice" });
    const shared = must(parseCapture({ intent: "share.text", data: { text: "w", kind: "transcript" }, from: "dev.mini.voice" }));
    expect(shared.kind).toBe("transcript");
    expect(sourceLine(shared)).toBe("From Voice");
    for (const bad of ["recipe", "notebook", "bookmark", "note", 3, null]) expect(parseCapture(direct({ text: "w", kind: bad }))).not.toHaveProperty("kind");
    // A bookmark is a bookmark, whatever was asked.
    expect(kindFor(must(parseCapture(direct({ url: URL_A, text: "w", kind: "transcript" }))), "bookmark")).toBe("bookmark");
  });

  it("cites the sender's own entry (an Agent chat) only as Mini stamped it, and never Notes' own", () => {
    const c = must(parseCapture(direct({ title: "Chat", text: "answer", app: "Agent" }, { kinFrom: { id: "conv_1", appId: AGENT } })));
    expect(c).toMatchObject({ cites: { appId: AGENT, id: "conv_1" }, fromApp: AGENT });
    expect(c).not.toHaveProperty("kin");
    expect(createInput(c, "page", "")).toMatchObject({ aboutChat: { id: "conv_1", appId: AGENT } });
    expect(createInput(c, "page", "")).not.toHaveProperty("kinSource");
    // An intent's entry comes with the host's `from`.
    expect(parseCapture({ intent: "share.text", data: { text: "w", kinFrom: "conv_2" }, from: AGENT })).toMatchObject({ cites: { appId: AGENT, id: "conv_2" } });
    // A bare id, Notes' own entry or a bad id names nothing.
    for (const kinFrom of ["conv_1", { id: "n_1", appId: "dev.mini.notes" }, { id: "", appId: AGENT }, { id: "a\nb", appId: AGENT }]) {
      expect(parseCapture(direct({ text: "w" }, { kinFrom }))).not.toHaveProperty("cites");
    }
    // The Browser's tab stays the tab (`kin`), never a cited chat.
    expect(parseCapture(direct({ url: URL_A, selection: "q" }, { kinFrom: { id: "t7", appId: BROWSER } }))).not.toHaveProperty("cites");
  });

  it("a note saved from an Agent answer is found by Kept about this for that chat", async () => {
    const f = fakeCtx();
    f.ctx.actor = { kind: "app", appId: "dev.mini.notes" } as WorkerCtx["actor"];
    const c = must(parseCapture(direct({ title: "Ring chat", text: "Use a ring buffer.", app: "Agent" }, { kinFrom: { id: "conv_1", appId: AGENT } })));
    const made = await worker["notes.create.v1"](createInput(c, "page", "", undefined) as never, f.ctx);
    expect(made.note.source).toEqual({ appId: AGENT, id: "conv_1" });
    const found = await worker["notes.about.v1"]({ chatId: "conv_1" } as never, f.ctx) as { sections: { id: string; notes: { id: string }[] }[] };
    expect(found.sections.flatMap((s) => s.notes.map((n) => n.id))).toContain(made.id);
  });
});

describe("Mine: the worker actions", () => {
  const c = must(parseCapture(direct({ url: URL_A, title: "Ring buffers", selection: "a quote", app: "Browser" })));
  /** The real worker behind `mini.call`, as Notes' own view reaches it. */
  function live() {
    const f = fakeCtx();
    f.ctx.actor = { kind: "app", appId: "dev.mini.notes" } as WorkerCtx["actor"];
    const call = vi.fn(async (action: string, input: unknown) => (worker as unknown as Record<string, (i: unknown, ctx: WorkerCtx) => Promise<unknown>>)[action]?.(input, f.ctx));
    return { f, call, store: workerStore(call, "local:ws_1") };
  }

  it("creates a note of the chosen kind and takes it back with the action's own undo", async () => {
    const { call, store } = live();
    const saved = await store.create(c, "bookmark", "read later");
    expect(saved).toMatchObject({ title: "Ring buffers", appended: false });
    const [made] = await store.recent();
    expect(made).toMatchObject({ id: saved.id, text: `Ring buffers\n\nread later\n\n> — Source: [Ring buffers](${URL_A}) · via Browser` });
    expect((await call("notes.list.v1", { kind: "bookmark" }) as { notes: unknown[] }).notes).toHaveLength(1);
    await saved.undo?.();
    expect(call).toHaveBeenLastCalledWith("notes.delete.v1", expect.objectContaining({ id: saved.id, expectedWorkspace: "local:ws_1" }));
    expect(await store.recent()).toEqual([]);
  });

  it("appends through notes.update.v1 with the expectedUpdatedAt guard, and undoes with the kept version", async () => {
    const { call, store } = live();
    const { id } = (await call("notes.create.v1", { text: "Reading list\n\n- one" })) as { id: string };
    const [target] = await store.recent();
    const saved = await store.append(must(target), c, "clip", "");
    expect(call).toHaveBeenLastCalledWith("notes.update.v1", { id, text: expect.stringContaining("- one\n\n> a quote\n\n> — Source: [Ring buffers]"), expectedUpdatedAt: target?.updatedAt, expectedWorkspace: "local:ws_1" });
    expect(saved).toMatchObject({ id, appended: true, title: "Reading list" });
    expect(saved.undo).toBeTypeOf("function");
    await saved.undo?.();
    expect((await store.recent())[0]?.text).toBe("Reading list\n\n- one");
  });

  it("leaves a note alone that changed after the picker listed it", async () => {
    const { call, store } = live();
    const { id } = (await call("notes.create.v1", { text: "Reading list" })) as { id: string };
    const [target] = await store.recent();
    await new Promise((r) => setTimeout(r, 2));
    await call("notes.update.v1", { id, text: "Reading list\n\nedited elsewhere" });
    await expect(store.append(must(target), c, "clip", "")).rejects.toThrow(CHANGED_SINCE);
    expect((await store.recent())[0]?.text).toBe("Reading list\n\nedited elsewhere");
  });

  it("searches, and lists what was edited last first", async () => {
    const { call, store } = live();
    await call("notes.create.v1", { text: "Alpha plan", pinned: true });
    await new Promise((r) => setTimeout(r, 2));
    await call("notes.create.v1", { text: "Beta notes" });
    expect((await store.recent()).map((t) => t.title)).toEqual(["Beta notes", "Alpha plan"]);
    expect((await store.search("alpha")).map((t) => t.title)).toEqual(["Alpha plan"]);
  });
});

// A document with no web address (the Reader's "Save … to Notes" for a workspace PDF): its path and page arrive with the
// capture, the note cites them in the form "Kept about this" reads, and the sheet offers the document as a bookmark.
describe("a capture from a document (path and page)", () => {
  const READER = "dev.mini.reader";
  it("reads path and page from shared text and from a direct capture; a web address wins over a path", () => {
    const shared = must(parseCapture({ intent: "share.text", data: { text: "the passage", title: "Attention", sourceTitle: "Attention", app: "Reader", path: "papers/attention.pdf", page: 3 }, from: READER }));
    expect(shared).toEqual({ title: "Attention", selection: "the passage", pageText: "", app: "Reader", fromApp: READER, doc: { path: "papers/attention.pdf", page: 3 } });
    expect(captureModes(shared)).toEqual(["clip", "bookmark"]);
    expect(defaultMode(shared)).toBe("clip");
    expect(sourceLine(shared)).toBe("From the Reader · papers/attention.pdf, page 3");
    const whole = must(parseCapture(direct({ title: "Attention", path: "papers/attention.pdf", page: 3, app: "Reader", prefer: "bookmark" })));
    expect(whole).toEqual({ title: "Attention", selection: "", pageText: "", app: "Reader", prefer: "bookmark", doc: { path: "papers/attention.pdf", page: 3 } });
    expect(captureModes(whole)).toEqual(["bookmark"]);
    expect(sourceLine(whole)).toBe("From Reader · papers/attention.pdf, page 3");
    expect(parseCapture(direct({ url: URL_A, path: "papers/a.pdf" }))?.doc).toBeUndefined();
  });
  it("leaves out a path or page it cannot trust", () => {
    expect(parseCapture(direct({ path: "a\u0000b.pdf" }))).toBeNull();
    expect(parseCapture(direct({ path: "x".repeat(1025) }))).toBeNull();
    expect(parseCapture(direct({ path: 5 }))).toBeNull();
    expect(parseCapture(direct({ path: "  a.pdf ", page: 0 }))?.doc).toEqual({ path: "a.pdf" });
    expect(parseCapture(direct({ path: "a.pdf", page: 2.5 }))?.doc).toEqual({ path: "a.pdf" });
  });
  it("a new note cites the document and page itself (the worker has no address to cite), and Kept about this finds it", () => {
    const c = must(parseCapture({ intent: "share.text", data: { text: "the passage", sourceTitle: "Attention [draft]", app: "Reader", path: "papers/attention.pdf", page: 3 }, from: READER }));
    const input = createInput(c, "clip", "Worth rereading", "ws_1");
    expect(input).toEqual({ text: "Attention [draft]\n\nWorth rereading\n\n> the passage\n\n> — Source: Attention (draft) · papers/attention.pdf, page 3 · via Reader", kind: "note", expectedWorkspace: "ws_1" });
    expect(citesPath(input.text, "papers/attention.pdf")).toBe(true);
    expect(citesPath(input.text, "attention.pdf")).toBe(false);
    const mark = createInput(must(parseCapture(direct({ title: "Attention", path: "papers/attention.pdf", page: 3, app: "Reader" }))), "bookmark", "");
    expect(mark).toEqual({ text: "Attention\n\n> — Source: Attention · papers/attention.pdf, page 3 · via Reader", kind: "bookmark" });
  });
  it("appending to a note adds the same citation", () => {
    const c = must(parseCapture({ intent: "share.text", data: { text: "q", sourceTitle: "Attention", path: "papers/attention.pdf" }, from: READER }));
    expect(appendBlock(c, "clip", "")).toBe("> q\n\n> — Source: Attention · papers/attention.pdf · via Reader");
  });
  it("notes.create.v1 keeps the citation as written and Notes' own about lookup finds the note", async () => {
    const { ctx } = fakeCtx();
    const c = must(parseCapture({ intent: "share.text", data: { text: "the passage", sourceTitle: "Attention", path: "papers/attention.pdf", page: 3 }, from: READER }));
    const made = await worker["notes.create.v1"](createInput(c, "clip", "") as never, ctx);
    expect(made.note.text).toContain("papers/attention.pdf, page 3");
    const found = await worker["notes.about.v1"]({ path: "papers/attention.pdf", page: 3, title: "Attention" } as never, ctx);
    expect(found.sections.map((s: { id: string; total: number }) => [s.id, s.total])).toEqual([["cites", 1]]);
  });
});
