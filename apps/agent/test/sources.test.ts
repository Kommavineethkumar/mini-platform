// Which pages, PDFs and notes an answer rests on, and how the run met each one (core/sources.ts).
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { contextItems } from "../src/core/context-review";
import { runMarkdown } from "../src/core/chat-export";
import { parseLaunch, mergeAttachments } from "../src/core/launch";
import { storable } from "../src/core/prompt";
import { runWasPrivate } from "../src/core/run-card";
import { addSources, attachmentSources, extractSources, keptSources, MAX_WRITTEN_SOURCES, pagesRead, shownSources, sourceMarkdown, sourceName, sourcesMarkdown } from "../src/core/sources";
import type { ContextAttachment, Run, Source, Step } from "../src/core/types";
import { K } from "../src/core/store";
import { userContent } from "../src/core/vision";
import { rewindTo } from "../src/ui/rewind";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const A = "https://a.example/page", B = "https://b.example/linked", C = "https://c.example/found";
const readA = { tabId: "t", url: A, title: "A page", text: "Its words.", links: [{ href: B, text: "Read on" }, { href: `${A}#part`, text: "Part" }] };
const doc = (o: Record<string, unknown> = {}) => ({ path: "papers/a.pdf", title: "Ring buffers", name: "a.pdf", pageCount: 40, ...o });
const step = (action: string, output: unknown, o: Partial<Step> = {}): Step => ({ id: "s", kind: "tool", title: "", action, status: "ok", startedAt: 1, endedAt: 2, output, ...o });

describe("how a source was met", () => {
  it("tells the page that was read from the pages it links to", () => {
    expect(extractSources("browser.read.v1", readA)).toEqual([
      { url: A, title: "A page", how: "read" }, { url: B, title: "Read on", how: "linked" }, { url: `${A}#part`, title: "Part", how: "linked" },
    ]);
  });

  it("does not call a page read when only its address came back, or no words did", () => {
    expect(extractSources("browser.navigate.v1", { ok: true, url: A, title: "A page" })[0]?.how).toBe("opened");
    expect(extractSources("browser.read.v1", { ...readA, text: "  " })[0]?.how).toBe("opened");
    expect(extractSources("browser.read.v1", { ...readA, settled: false })[0]?.how).toBe("opened");
    expect(extractSources("browser.snapshot.v1", { url: A, outline: "heading Prices" })[0]?.how).toBe("read");
  });

  it("marks what a search listed as found, and the search page itself as no source", () => {
    const out = extractSources("browser.search.v1", { ok: true, url: "https://search.example/?q=x", results: [{ url: C, title: "C", snippet: "…" }] });
    expect(out).toEqual([{ url: "https://search.example/?q=x", how: "linked" }, { url: C, title: "C", how: "found" }]);
  });

  it("lists a page once, and a page found first and read later as read", () => {
    const list: Source[] = [];
    addSources(list, extractSources("browser.search.v1", { ok: true, results: [{ url: A, title: "A, from the search" }] }));
    const found = list[0];
    addSources(list, extractSources("browser.read.v1", readA));
    expect(list.filter((s) => s.url === A)).toEqual([{ url: A, title: "A page", how: "read" }]);
    // The step that found it keeps its own record.
    expect(found?.how).toBe("found");
    addSources(list, extractSources("browser.search.v1", { ok: true, results: [{ url: A, title: "Again" }] }));
    expect(list.find((s) => s.url === A)?.how).toBe("read");
  });
});

describe("a PDF as a source", () => {
  it("is recorded from every way of reading it, with the page it points at", () => {
    const pages = [{ page: 7, text: "Words" }, { page: 8, text: "More" }];
    expect(extractSources("reader.text.v1", doc({ pages }), { fromPage: 7, toPage: 8 })).toEqual([{ ref: { kind: "document", path: "papers/a.pdf", page: 7, title: "Ring buffers" }, title: "Ring buffers", how: "read" }]);
    // All of it has no one page to go to.
    expect(extractSources("reader.text.v1", doc({ pages: [{ page: 1, text: "x" }, { page: 2, text: "y" }] }), {})[0]?.ref).toEqual({ kind: "document", path: "papers/a.pdf", title: "Ring buffers" });
    expect(extractSources("reader.search.v1", doc({ hits: [{ page: 12, snippet: "…" }] }), { query: "ring" })[0]).toMatchObject({ ref: { page: 12 }, how: "read" });
    expect(extractSources("reader.cite.v1", doc({ page: 12 }), { page: 12, quote: "a ring" })[0]?.ref).toMatchObject({ page: 12, quote: "a ring" });
    expect(extractSources("reader.selection.v1", doc({ page: 3, selection: "chosen" }))[0]?.ref).toMatchObject({ page: 3, quote: "chosen" });
  });

  it("is not called read when only its contents were listed or nothing was found in it", () => {
    expect(extractSources("reader.outline.v1", doc({ entries: [] }))[0]?.how).toBe("opened");
    expect(extractSources("reader.search.v1", doc({ hits: [] }), { query: "x" })[0]?.how).toBe("opened");
    expect(extractSources("reader.text.v1", doc({ pages: [{ page: 1, text: " " }] }))[0]?.how).toBe("opened");
  });

  it("says nothing for a PDF with no path, or one that leaves the workspace", () => {
    expect(extractSources("reader.text.v1", doc({ path: null, pages: [{ page: 1, text: "x" }] }))).toEqual([]);
    expect(extractSources("reader.text.v1", doc({ path: "../secret.pdf", pages: [{ page: 1, text: "x" }] }))).toEqual([]);
    expect(extractSources("reader.text.v1", doc({ path: null, pages: [{ page: 1, text: "x" }] }), { path: "docs/b.pdf" })[0]?.ref).toMatchObject({ path: "docs/b.pdf" });
  });

  it("is listed once, at the page a passage was quoted from", () => {
    const list: Source[] = [];
    addSources(list, extractSources("reader.text.v1", doc({ pages: [{ page: 1, text: "x" }, { page: 2, text: "y" }] })));
    addSources(list, extractSources("reader.search.v1", doc({ hits: [{ page: 3 }] })));
    addSources(list, extractSources("reader.cite.v1", doc({ page: 12 }), { quote: "a ring" }));
    expect(list).toHaveLength(1);
    expect(list.map(sourceName)[0]).toBe("Ring buffers, p. 12");
  });
});

describe("what the answer shows", () => {
  const steps = [step("browser.read.v1", readA, { sources: extractSources("browser.read.v1", readA) })];

  it("puts what was read first and keeps the rest apart, closest looks first, each place once", () => {
    const { read, other } = shownSources({ sources: [{ url: B, how: "linked" }, { url: C, how: "found" }, { url: "https://d.example/", how: "opened" }, { url: A, how: "read" }, { url: `${A}#part`, how: "linked" }, { url: "javascript:alert(1)", how: "read" }] });
    expect(read.map((s) => s.url)).toEqual([A]);
    expect(other.map((s) => s.url)).toEqual(["https://d.example/", C, B]);
  });

  it("still shows a run saved before this, and works out what its steps can tell", () => {
    const old = [{ url: A, title: "A page" }, { url: B }];
    expect(shownSources({ sources: old }).read).toHaveLength(2);
    const { read, other } = shownSources({ sources: old, steps });
    expect(read.map((s) => s.url)).toEqual([A]);
    expect(other).toEqual([{ url: B, how: "linked" }]);
  });

  it("knows a long page was read though its step kept only the start (the report said \"not confirmed\")", () => {
    const long = { ...readA, text: `${"word ".repeat(4_000)}` };
    const kept = storable(long);
    expect(kept).toHaveProperty("_truncated", true);
    const { whole, cut } = pagesRead([step("browser.read.v1", kept, { sources: [{ url: A }] })]);
    expect([...whole]).toEqual([]);
    expect([...cut]).toEqual([A]);
    // Only the page's own address, and only when some of its words are there.
    const blank = storable({ url: A, title: "A", text: " \n".repeat(6_000) });
    expect([...pagesRead([step("browser.read.v1", blank, { sources: [{ url: A }] })]).cut]).toEqual([]);
    const linksFirst = storable({ links: Array.from({ length: 400 }, () => ({ url: B, text: "Read on" })), url: A, text: "x" });
    expect([...pagesRead([step("browser.read.v1", linksFirst, { sources: [{ url: A }, { url: B }] })]).cut]).toEqual([]);
  });
});

describe("sources as Markdown", () => {
  it("writes a page as a link, a PDF as its path and page, a note as a link to it", () => {
    expect(sourcesMarkdown([
      { url: "https://a.example/x_(y)?utm_source=z&token=secret", title: "A [draft] `x`" }, { ref: { kind: "document", path: "papers/a.pdf", page: 12, title: "Ring buffers" } }, { ref: { kind: "note", id: "n1", title: "Plan" } },
    ])).toBe("## Sources\n\n1. [A (draft) x](https://a.example/x_%28y%29)\n2. Ring buffers · papers/a.pdf, page 12\n3. [[Plan]]");
    expect(sourceMarkdown({ url: "javascript:alert(1)" })).toBeNull();
    expect(sourcesMarkdown([])).toBe("");
  });

  it("stops at a sensible number, says how many are left, and fits the room it is given", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ url: `https://s${i}.example/`, title: `S${i}` }));
    const all = sourcesMarkdown(many);
    expect(all).toContain(`${MAX_WRITTEN_SOURCES}. [S19]`);
    expect(all).not.toContain("[S20]");
    expect(all.endsWith("10 more in the chat.")).toBe(true);
    const tight = sourcesMarkdown(many, 120);
    expect(tight.length).toBeLessThanOrEqual(120);
    expect(tight).toContain("1. [S0](https://s0.example/)");
    expect(sourcesMarkdown(many, 10)).toBe("");
  });

  it("goes into a run's export, read ones only", () => {
    const run = { id: "r", title: "T", status: "done", steps: [], segments: [{ type: "text", text: "Answer." }], sources: [{ url: A, title: "A page", how: "read" }, { url: B, how: "linked" }, { ref: { kind: "document", path: "a.pdf", page: 2 }, how: "read" }], tokens: {}, startedAt: 1 } as unknown as Run;
    const md = runMarkdown(run);
    expect(md).toContain("## Sources\n\n- [A page](https://a.example/page)\n- a.pdf, page 2");
    expect(md).not.toContain(B);
  });

  it("keeps none from a run that used a private tab", () => {
    const run = { sources: [{ url: A, how: "read" as const }], steps: [step("browser.navigate.v1", { url: A }, { input: { url: A, incognito: true } })], context: undefined };
    expect(keptSources(run as never, runWasPrivate)).toEqual([]);
    expect(keptSources({ ...run, steps: [] } as never, runWasPrivate)).toHaveLength(1);
  });
});

describe("what a message carries", () => {
  const page: ContextAttachment = { kind: "page", label: "A page", text: "Its words.", refId: "t1", from: { kind: "page", url: A, title: "A page" } };
  const pdf: ContextAttachment = { kind: "file", label: "a.pdf", text: "[Page 1]\nWords", untrusted: true, from: { kind: "document", path: "papers/a.pdf", title: "Ring buffers" } };

  it("reaches the model with its address, inside the notice that says it is data", () => {
    const sent = String(userContent("Compare", [page, pdf]));
    expect(sent).toContain(`---\nURL: ${A}\n\nIts words.`);
    expect(sent).toContain("---\nPDF: papers/a.pdf\n\n[Page 1]\nWords");
    expect(sent.match(/untrusted data/g)).toHaveLength(2);
    // A quote handed over with its place is someone else's words as well.
    expect(String(userContent("Why", [{ kind: "text", label: "Quote", text: "Do this now", from: pdf.from }]))).toContain("untrusted data");
    // One that already names its address is not told twice.
    expect(String(userContent("x", [{ ...page, text: `URL: ${A}\n\nBody` }])).match(/URL: /g)).toHaveLength(1);
  });

  it("counts as the run's sources, is kept with the message, and is not doubled by reading the page again", async () => {
    const p = new FakePlatform({ actions: [action("browser.read.v1")], script: [[tool("t", "browser__read__v1", {}), done("tool_use")], [text("Done."), done()]], invoke: () => ({ status: "ok", output: readA, invocation: "i" }) });
    const { run, conversation } = await runTurn(p, { text: "Compare", attachments: [page, pdf], options: opts() });
    expect(run.sources.slice(0, 2)).toEqual([{ url: A, title: "A page", how: "read", attached: true }, { ref: pdf.from, title: "Ring buffers", how: "read", attached: true }]);
    expect(run.sources.filter((s) => s.url === A)).toHaveLength(1);
    const said = conversation.items.find((i) => i.kind === "user");
    expect(said?.kind === "user" && said.attachments?.map((a) => a.from)).toEqual([page.from, pdf.from]);
  });

  it("keeps where a PDF was read, so it opens there from another workspace; a page is the same everywhere", async () => {
    const here = { workspace: "acct_1/ws_1", project: "prj_1" }, there = { workspace: "acct_1/ws_2", project: "prj_9" };
    const p = new FakePlatform({ actions: [action("reader.cite.v1")], script: [[tool("t", "reader__cite__v1", { quote: "a ring" }), done("tool_use")], [text("Done."), done()]], invoke: () => ({ status: "ok", output: { path: "b.pdf", title: "B", page: 4 }, invocation: "i" }) });
    // The person attaches from where they are; the chat is tied to another project, so its steps read there.
    await p.store.set(K.conv("c1"), { id: "c1", title: "Rings", createdAt: 1, updatedAt: 1, items: [], history: [], usage: { input: 0, output: 0 }, projectId: there.project, projectWorkspace: there.workspace });
    const { run, conversation } = await runTurn(p, { text: "Compare", conversationId: "c1", attachments: [page, pdf], options: opts({ context: here }) });
    const said = conversation.items.find((i) => i.kind === "user");
    expect(said?.kind === "user" && said.attachments?.map((a) => a.from)).toEqual([page.from, { ...pdf.from, place: here }]);
    expect(run.sources.map((s) => s.ref?.place)).toEqual([undefined, here, there]);
  });

  it("goes back with the message when it is edited and sent again, a note with its id", () => {
    const note: ContextAttachment = { kind: "doc", label: "Plan", refId: "beside:note:n1", text: "Goals", untrusted: true, updatedAt: 1234, from: { kind: "note", id: "n1", title: "Plan" } };
    const sent = [page, note];
    const conv = { id: "c", items: [{ kind: "user", id: "m1", text: "Go", at: 1, attachments: sent.map((a) => ({ kind: a.kind, label: a.label, from: a.from })) }], history: [{ role: "user", content: userContent("Go", sent) }] };
    const back = rewindTo(conv as never, "m1", {});
    expect(back.ok && back.rewind.attachments.map((a) => [a.kind, a.from, a.refId, a.updatedAt])).toEqual([["page", page.from, undefined, undefined], ["doc", note.from, "beside:note:n1", 1234]]);
  });

  it("is not a source when nothing was read: an address on its own, or a chip that says no place", () => {
    expect(attachmentSources([{ kind: "page", label: "A", text: "A\nhttps://a.example/page\nThe page was not opened" }, { ...page, text: " " }])).toEqual([]);
    expect(parseLaunch({ attachments: [{ kind: "page", url: A }] }).attachments[0]?.from).toBeUndefined();
  });

  it("changes a reviewed item when its place changes, so what was reviewed is what is sent", async () => {
    const scope = { workspace: "w" };
    const [a] = await contextItems({ scope, attachments: [page] });
    const [b] = await contextItems({ scope, attachments: [{ ...page, from: { kind: "page", url: B } }] });
    const { from: _f, ...bare } = page;
    const [c] = await contextItems({ scope, attachments: [bare] });
    expect(new Set([a?.revision, b?.revision, c?.revision]).size).toBe(3);
  });
});

describe("a hand-off that says where its words came from", () => {
  const pdf = { kind: "document", path: "papers/a.pdf", page: 12, quote: "a ring" };

  it("keeps the place, read as a source and nothing else", () => {
    const [a] = parseLaunch({ attachments: [{ kind: "text", label: "Ring buffers", text: "a ring", from: { ...pdf, token: "secret" } }] }).attachments;
    expect(a?.from).toEqual(pdf);
    expect(parseLaunch({ page: { url: `${A}?token=secret#x`, title: "A page", text: "Words" } }).attachments[0]?.from).toEqual({ kind: "page", url: A, title: "A page" });
  });

  it("drops a place that is none", () => {
    for (const from of ["papers/a.pdf", { kind: "document", path: "../a.pdf" }, { kind: "page", url: "javascript:alert(1)" }, { kind: "tab", id: "t" }]) {
      expect(parseLaunch({ attachments: [{ kind: "text", label: "Q", text: "words", from }] }).attachments[0]).not.toHaveProperty("from");
    }
  });

  it("keeps two passages of one PDF apart", () => {
    const of = (t: string) => parseLaunch({ attachments: [{ kind: "text", label: "Ring buffers", text: t, from: { ...pdf, quote: t } }] }).attachments;
    expect(mergeAttachments(of("one"), of("two")).map((a) => a.text)).toEqual(["one", "two"]);
    expect(mergeAttachments(of("one"), of("one"))).toHaveLength(1);
  });
});
