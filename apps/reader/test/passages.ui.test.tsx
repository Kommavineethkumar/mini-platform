// @vitest-environment happy-dom
// Passages in the whole Reader: another app opens a PDF at quoted words and they are lit (useArrival.ts), a selection over two
// pages is kept and cited as both, what is asked of the Agent names its PDF, and with Study on the excerpts are sent on, copied
// and searched across PDFs (study/). Real PDFs through the real engine; the drawn pages and the host are stand-ins.
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { addExcerpt, readStudy, studyKey, writeStudy, type Study } from "../src/study/model";
import type { PageScrollerHandle, PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

const fx = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, onSettings: new Set<(v: unknown) => void>(),
  listeners: new Map<string, (data: never) => void>(), appsChanged: new Set<() => void>(),
  disk: new Map<string, Uint8Array>(), stats: [] as string[],
  toasts: [] as string[], sent: [] as { intent: string; data: Record<string, unknown> }[], opened: [] as { app: string; view: string; params: Record<string, unknown> }[],
  answer: { ok: true } as { ok: boolean; status?: string }, copied: [] as string[], kv: new Map<string, unknown>(), prefs: {} as Record<string, unknown>,
  apps: [] as unknown,
}));
const stub = vi.hoisted(() => ({ props: null as PageScrollerProps | null, shown: [] as number[], lit: [] as unknown[] }));
vi.mock("@mini/sdk", async () => {
  const strip = (p: string) => p.replace(/^\$\{workspace\}\//, "");
  const gone = () => Object.assign(new Error("not found"), { code: "not_found" });
  return {
    ...(await import("../../../sdk/js/src/source")),
    ...(await import("../../../sdk/js/src/boardHandoff")), ...(await import("../../../sdk/js/src/sessionCards")),
    mini: {
      context: { workspace: "ws-a" }, theme: "light", view: { params: {}, slot: "full-page" }, get settings() { return fx.settings; },
      on: (name: string, cb: (data: never) => void) => {
        if (name === "settings") { fx.onSettings.add(cb as (v: unknown) => void); return () => { fx.onSettings.delete(cb as (v: unknown) => void); }; }
        if (name === "apps.changed") { const told = () => cb(undefined as never); fx.appsChanged.add(told); return () => { fx.appsChanged.delete(told); }; }
        fx.listeners.set(name, cb); return () => { fx.listeners.delete(name); };
      },
      handle: () => () => {}, request: async (_m: string, path: string) => (path === "/api/v1/apps?context=current" ? fx.apps : null),
      ui: { setTitle: () => {}, toast: (t: string) => { fx.toasts.push(t); }, openView: (t: never) => { fx.opened.push(t); } },
      intents: { initial: () => null, send: async (r: never) => { fx.sent.push(r); return fx.answer; } },
      typed: () => ({ call: async (id: string) => (id === "reader.library.list.v1" ? { documents: [] } : id === "reader.prefs.get.v1" ? { prefs: fx.prefs } : {}) }),
      fs: {
        stat: async (p: string) => { fx.stats.push(strip(p)); const f = fx.disk.get(strip(p)); if (!f) throw gone(); return { kind: "file", size: f.byteLength, mtime: 1 }; },
        read: async (p: string) => { const f = fx.disk.get(strip(p)); if (!f) throw gone(); return Buffer.from(f).toString("base64"); },
      },
      kv: {
        get: async (k: string) => structuredClone(fx.kv.get(k)),
        set: async (k: string, v: unknown) => { fx.kv.set(k, structuredClone(v)); },
        getPrefix: async (prefix: string) => [...fx.kv].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value: structuredClone(value) })),
      },
      sidebar: { set: async () => 0, on: () => () => {} },
    },
  };
});
vi.mock("../src/view/PageScroller", async () => {
  const { useLayoutEffect } = await import("preact/hooks");
  return {
    PageScroller: (props: PageScrollerProps) => {
      stub.props = props;
      useLayoutEffect(() => {
        const h: PageScrollerHandle = { scrollToPage: () => {}, showMark: (n) => { stub.shown.push(n); }, where: () => ({ page: 1, y: 0 }), light: (l) => { stub.lit.push(l); } };
        props.handle(h);
        return () => props.handle(null);
      }, []);
      return <div class="pages">{[1, 2, 3, 4, 5].map((n) => <div key={n} class="page" data-page={n}><div class="textLayer"><span>Words of page {n}</span></div></div>)}</div>;
    },
  };
});
vi.mock("../src/pdf", async (load) => {
  const actual = await load<typeof import("../src/pdf")>();
  const [{ pathToFileURL }, { resolve }, vendor] = await Promise.all([import("node:url"), import("node:path"), import("../vendor/pdfjs/pdf.min.mjs")]);
  const pdf = vendor as unknown as { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument> }; GlobalWorkerOptions: { workerSrc: string } };
  pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../vendor/pdfjs/pdf.worker.min.mjs")).href;
  return { ...actual, openPdf: (bytes: Uint8Array) => pdf.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise };
});

const QUOTE = "Durable queues keep every audit write until the batch is flushed.";
const page = (n: number) => ({ lines: [`Section ${n} of the paper, with words of its own for page ${n}.`] });
const PAPER = [page(1), page(2), { lines: ["Durable queues keep every audit write", "until the batch is flushed. And more."] }, page(4), page(5)];

const host = document.createElement("div");
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const ready = async () => { await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 }); await flush(); };
const open = async (params: Record<string, unknown>) => { await act(async () => { must(fx.listeners.get("params"))(params as never); }); await ready(); };
const buttons = (root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>('button, [role="menuitem"], [role="radio"]')];
const byText = (t: string, root?: ParentNode) => buttons(root).find((b) => b.textContent?.trim() === t);
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };
const label = (l: string, root: ParentNode = document) => root.querySelector<HTMLElement>(`[aria-label="${l}"]`);
const more = async (row: string) => { await press(label("More", host)); await press(buttons(host).find((b) => b.textContent?.includes(row))); };
const asked = () => must(fx.sent.at(-1)).data as { attachments: { from: { quote?: string } }[] };
const capture = () => (must(fx.opened.at(-1)).params as { capture: { title: string; selection: string } }).capture;
const spoken = () => host.querySelector('.sr[role="status"]')?.textContent;

beforeAll(async () => {
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(async () => {
  fx.settings = {}; fx.prefs = {}; fx.kv.clear(); fx.disk.clear(); fx.stats.length = 0; fx.toasts.length = 0; fx.sent.length = 0; fx.opened.length = 0; fx.copied.length = 0; fx.apps = []; fx.answer = { ok: true };
  stub.shown.length = 0; stub.lit.length = 0; stub.props = null;
  fx.disk.set("papers/paper.pdf", synthPdf(PAPER)); fx.disk.set("plants.pdf", synthPdf(2)); fx.disk.set("scan.pdf", synthPdf([{ lines: [""] }, { lines: [""] }]));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { fx.copied.push(t); } } });
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
afterEach(async () => { window.getSelection()?.removeAllRanges(); await act(async () => { render(null, host); }); host.remove(); fx.listeners.clear(); });

describe("read aloud in Voice", () => {
  it("hands Voice the words from the page in front on, with one press and the way back; the Reader's own voice (Labs) takes its place", async () => {
    await open({ path: "papers/paper.pdf", page: 3 });
    await vi.waitFor(async () => { await press(label("More", host)); try { expect((byText("Read aloud from this page") as HTMLButtonElement).disabled).toBe(false); } catch (e) { await press(label("More", host)); throw e; } });
    await press(byText("Read aloud from this page"));
    const v = must(fx.opened.at(-1)), data = v.params.data as { text: string };
    expect(v).toMatchObject({ app: "dev.mini.voice", params: { from: "dev.mini.reader", data: { back: { view: "main", params: { path: "papers/paper.pdf", page: 3 } } } } });
    expect(data.text.startsWith("Durable queues keep")).toBe(true);
    expect(data.text).toContain("Section 5 of the paper");
    expect(data.text).not.toContain("Section 2 of the paper");
    await act(async () => { fx.settings = { labsReadAloud: true }; for (const f of fx.onSettings) f(fx.settings); }); await flush();
    await press(label("More", host));
    expect(byText("Read aloud from this page")).toBeUndefined();
  });
});

describe("open at the passage", () => {
  const lit = () => stub.props?.find?.passage;
  it("opens the PDF at the page, lights the words, and says so quietly", async () => {
    await open({ path: "papers/paper.pdf", page: 3, quote: QUOTE });
    await vi.waitFor(() => expect(lit()).toMatchObject({ page: 3, text: QUOTE }));
    expect(stub.shown.at(-1)).toBe(3);
    expect(fx.toasts).toEqual([]);
    await vi.waitFor(() => expect(spoken()).toBe("Page 3. The quoted words are marked."));
    // The next press on the page puts the light out.
    await act(async () => { must(host.querySelector<HTMLElement>("main.stage")).click(); });
    expect(lit()).toBeUndefined();
  });
  it("works again in a PDF that is open already, and Escape puts the light out", async () => {
    await open({ path: "papers/paper.pdf", page: 1 });
    expect(lit()).toBeUndefined();
    for (let i = 0; i < 2; i++) {
      await open({ path: "papers/paper.pdf", page: 3, quote: QUOTE });
      await vi.waitFor(() => expect(lit()).toMatchObject({ page: 3 }));
      await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(lit()).toBeUndefined();
    }
  });
  it("finds words that moved to another page, goes there and names it", async () => {
    await open({ path: "papers/paper.pdf", page: 5, quote: QUOTE });
    await vi.waitFor(() => expect(lit()).toMatchObject({ page: 3 }));
    expect(stub.shown.at(-1)).toBe(3);
    expect(fx.toasts).toEqual(["These words are on page 3 now."]);
  });
  it("stays on the page and says one line when the words are gone, or there is no text", async () => {
    await open({ path: "papers/paper.pdf", page: 2, quote: "A sentence this paper never had in it." });
    await vi.waitFor(() => expect(fx.toasts).toEqual(["These words are not on this page any more."]));
    expect(lit()).toBeUndefined();
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Page number"], .pageno input, [role="toolbar"] input')?.value).toBe("2");
    await open({ path: "scan.pdf", page: 1, quote: QUOTE });
    await vi.waitFor(() => expect(fx.toasts.at(-1)).toBe("This PDF has no text to look in, so the words can't be marked."));
  });
  it("lights the paragraph in the reading view", async () => {
    await open({ path: "papers/paper.pdf", page: 1 });
    await press(label("Reading view", host) ?? buttons(host).find((b) => /reading view/i.test(b.getAttribute("aria-label") ?? "") || /reading view/i.test(b.title)));
    expect(host.querySelector(".reader")?.getAttribute("data-view")).toBe("reflow");
    await open({ path: "papers/paper.pdf", page: 3, quote: QUOTE });
    await vi.waitFor(() => expect(host.querySelector("[data-lit]")?.textContent).toContain("Durable queues"));
  });
  it("takes no words with a path outside the workspace", async () => {
    await act(async () => { must(fx.listeners.get("params"))({ path: "../secret.pdf", page: 1, quote: QUOTE } as never); });
    await flush();
    expect(fx.stats).toEqual([]);
    expect(lit()).toBeUndefined();
  });
});

describe("a selection over two pages", () => {
  const select = (from: number, to: number) => {
    const text = (n: number) => must(host.querySelector(`.page[data-page="${n}"] span`)?.firstChild);
    const r = document.createRange();
    r.setStart(text(from), 0); r.setEnd(text(to), 5);
    const s = must(window.getSelection()); s.removeAllRanges(); s.addRange(r);
    document.dispatchEvent(new Event("selectionchange"));
  };
  it("is saved, asked about and cited as both pages, under the first", async () => {
    await open({ path: "papers/paper.pdf", page: 4 });
    await act(async () => { select(3, 4); });
    await press(label("More", host));
    expect(byText("Save selection to Notes", host)).toBeTruthy();
    await press(byText("Save selection to Notes", host));
    expect(fx.sent.at(-1)).toMatchObject({ intent: "share.text", data: { path: "papers/paper.pdf", page: 3 } });
    expect(String(fx.sent.at(-1)?.data.text)).toMatch(/^Words of page 3/);
    await more("Copy citation");
    expect(fx.copied.at(-1)).toMatch(/^“Words of page 3.*”\npaper \(pp\. 3–4\)\. \(n\.d\.\)\.$/);
    await more("Ask the Agent");
    expect(fx.sent.at(-1)?.data).toMatchObject({ prompt: "Explain this passage from “paper” (pages 3 to 4).", attachments: [{ title: "paper, pages 3 to 4", from: { kind: "document", path: "papers/paper.pdf", page: 3, title: "paper" } }] });
    expect(asked().attachments[0]?.from.quote).toMatch(/^Words of page 3/);
  });
  it("a page asked about keeps its PDF, with no words named", async () => {
    await open({ path: "papers/paper.pdf", page: 2 });
    await more("Ask the Agent");
    expect(asked().attachments[0]).toMatchObject({ title: "paper, p. 2", from: { kind: "document", path: "papers/paper.pdf", page: 2, title: "paper" } });
    expect(JSON.stringify(fx.sent.at(-1))).not.toContain("quote");
  });
});

describe("excerpts", () => {
  const id = (c: string) => `x${c.repeat(10)}`;
  const kept = (...list: [string, number, string, string?][]): Study => ({ excerpts: list.reduce((s, [c, p, quote], i) => addExcerpt(s, { page: p, quote, chapter: "", rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }], rot: 0 }, id(c), 1000 + i), { excerpts: [] } as Study).excerpts.map((e, i) => ({ ...e, note: list[i]?.[3] ?? "" })) });
  const keep = (path: string, s: Study, title = "") => fx.kv.set(studyKey("ws-a", path), writeStudy(s, title));
  const panel = () => must(host.querySelector<HTMLElement>("aside.side.study"));
  const study = async (path = "papers/paper.pdf") => {
    await act(async () => { fx.settings = { labsStudy: true }; for (const fn of fx.onSettings) fn(fx.settings); });
    await open({ path });
    await more("udy");
  };
  const all = async () => { await press(byText("All PDFs", panel())); };
  const rows = () => [...panel().querySelectorAll<HTMLElement>("button.study-row-go")];

  it("send the study to Notes, ask about it and copy it from the panel's More", async () => {
    keep("papers/paper.pdf", kept(["a", 3, QUOTE, "Why?"], ["b", 1, "Section 1 of the paper"]));
    await study();
    expect(byText("All PDFs", panel())).toBeUndefined(); // one PDF: nothing to choose between
    await press(label("More for these excerpts", panel()));
    await press(byText("Send to Notes"));
    expect(fx.opened.at(-1)).toMatchObject({ app: "dev.mini.notes", view: "capture", params: { capture: { title: "paper", path: "papers/paper.pdf", quoted: true } } });
    expect(capture().selection).toBe(`> Section 1 of the paper\n\n> — Source: paper · papers/paper.pdf, page 1 · via Reader\n\nWhy?\n\n> ${QUOTE}\n\n> — Source: paper · papers/paper.pdf, page 3 · via Reader`);
    await press(label("More for these excerpts", panel()));
    await press(byText("Copy excerpts"));
    expect(fx.copied.at(-1)).toContain("— paper, p. 3");
    expect(fx.toasts.at(-1)).toBe("2 excerpts copied");
    fx.answer = { ok: false, status: "none" };
    await press(label("More for these excerpts", panel()));
    await press(byText("Ask the Agent about these"));
    expect(fx.sent.at(-1)?.data).toMatchObject({ attachments: [{ title: "Excerpts from paper", from: { kind: "document", path: "papers/paper.pdf" } }] });
    expect(host.querySelector(".notice")?.textContent).toContain("No Agent is installed to send this to.");
  });
  it("puts the study, or the excerpts selected, on a board, and says when Canvas is not here", async () => {
    keep("papers/paper.pdf", kept(["a", 3, QUOTE, "Why?"])); keep("plants.pdf", kept(["b", 2, "Roots drink."]), "Plants");
    await study();
    fx.apps = [];
    await press(label("More for these excerpts", panel()));
    await press(byText("Put on a board"));
    expect(fx.opened).toEqual([]);
    expect(host.querySelector(".notice")?.textContent).toContain("Canvas is not installed here.");
    fx.apps = [{ id: "dev.mini.canvas", enabled: true }];
    await press(label("More for these excerpts", panel()));
    await press(byText("Put on a board"));
    expect(fx.opened.at(-1)).toMatchObject({ app: "dev.mini.canvas", view: "main", params: { handoff: { v: 1, from: "reader", title: "paper", groups: [{ items: [{ text: `Why?\n\n“${QUOTE}”`, from: { kind: "document", path: "papers/paper.pdf", page: 3 } }] }] } } });
    await all();
    await press(byText("Select all 2", panel()));
    await press(label("More for the selected excerpts", panel()));
    await press(byText("Put on a board"));
    const both = fx.opened.at(-1)?.params.handoff as { title: string; groups: { title: string }[] };
    expect([both.title, ...both.groups.map((g) => g.title).sort()]).toEqual(["Excerpts from 2 PDFs", "Plants", "paper"]);
  });
  it("takes the study, or the ones ticked, into a session while Creative is here", async () => {
    fx.apps = [{ id: "dev.mini.creative", enabled: true }];
    keep("papers/paper.pdf", kept(["a", 3, QUOTE, "Why?"], ["b", 1, "Section 1 of the paper"])); keep("plants.pdf", kept(["a", 1, "Leaves are green."]), "Plants");
    await study();
    await press(label("More for these excerpts", panel()));
    await press(byText("Talk about these in a session"));
    const card = (page: number, quote: string) => ({ text: quote, from: { kind: "document", path: "papers/paper.pdf", page, title: "paper", quote } });
    expect(fx.opened.at(-1)).toEqual({ app: "dev.mini.creative", view: "main", params: { handoff: { v: 1, id: expect.stringMatching(/^[a-z0-9]{16}$/), at: expect.any(Number), from: "reader", title: "paper", cards: [card(1, "Section 1 of the paper"), card(3, QUOTE)] } } });
    await all();
    await press(byText("Select all 3", panel()));
    await press(label("More for the selected excerpts", panel()));
    await press(byText("Talk about these in a session"));
    expect(fx.opened.at(-1)?.params.handoff).toMatchObject({ title: "Excerpts from 2 PDFs", cards: [{}, {}, {}] });
    fx.apps = [];
    await press(label("More for the selected excerpts", panel()));
    await press(byText("Talk about these in a session"));
    expect(fx.opened).toHaveLength(2);
    expect(host.querySelector(".notice")?.textContent).toContain("Creative is not installed here.");
  });
  it("does not offer a session without Creative, and says when more than 40 were there", async () => {
    keep("papers/paper.pdf", Array.from({ length: 45 }).reduce<Study>((s, _, i) => addExcerpt(s, { page: 1, quote: `Passage ${i}`, chapter: "", rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }], rot: 0 }, `x${String(i).padStart(10, "0")}`, 1000 + i), { excerpts: [] }));
    await study();
    await press(label("More for these excerpts", panel()));
    expect([!!byText("Copy excerpts"), byText("Talk about these in a session")]).toEqual([true, undefined]);
    fx.apps = [{ id: "dev.mini.creative" }];
    await act(async () => { for (const told of fx.appsChanged) told(); await new Promise((r) => setTimeout(r, 0)); });
    await press(byText("Talk about these in a session"));
    expect(fx.toasts.at(-1)).toBe("The first 40 of 45 went to Creative.");
  });
  it("copies or sends one card with its source", async () => {
    keep("papers/paper.pdf", kept(["a", 3, QUOTE]));
    await study();
    await press(label("More for this excerpt", panel()));
    await press(byText("Copy with source"));
    expect(fx.copied).toEqual([`> ${QUOTE}\n>\n> — paper, p. 3`]);
    await press(label("More for this excerpt", panel()));
    await press(byText("Send to Notes"));
    expect(fx.opened.at(-1)?.params.capture).toMatchObject({ page: 3, path: "papers/paper.pdf", selection: `> ${QUOTE}` });
  });
  it("lists and searches every PDF's, and sends the ones found as one set", async () => {
    keep("papers/paper.pdf", kept(["a", 3, QUOTE])); keep("plants.pdf", kept(["a", 1, "Leaves are green.", "queues of ants"], ["b", 2, "Roots drink."]), "Plants");
    await study();
    await all();
    expect([...panel().querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Plants", "paper"]);
    expect(rows()).toHaveLength(3);
    const field = must(panel().querySelector<HTMLInputElement>('input[aria-label="Search your excerpts"]'));
    await act(async () => { field.value = "queues"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(rows()).toHaveLength(2);
    expect(panel().querySelector(".study-found")?.textContent).toBe("2 excerpts found");
    await press(byText("Select all 2 found", panel()));
    await press(byText("Send to Notes", panel()));
    expect(capture().title).toBe("Excerpts from 2 PDFs");
    expect(capture().selection).toContain("> — Source: Plants · plants.pdf, page 1 · via Reader");
    expect(capture().selection).not.toContain("Roots");
  });
  it("opens another PDF at the excerpt, and the list is still there", async () => {
    keep("papers/paper.pdf", kept(["a", 3, QUOTE])); keep("plants.pdf", kept(["b", 2, "Roots drink."]), "Plants");
    await study();
    await all();
    await press(rows().find((r) => r.textContent?.includes("Roots")));
    await ready();
    await vi.waitFor(() => expect(stub.lit.filter(Boolean).at(-1)).toMatchObject({ page: 2 }), { timeout: 3000 });
    expect(host.querySelector("main")?.getAttribute("aria-label")).toMatch(/plants/i);
    expect(rows().find((r) => r.getAttribute("aria-current") === "true")?.textContent).toContain("Roots");
  });
  it("says when a PDF is not there any more, keeps the open one, and still copies its excerpts", async () => {
    keep("papers/paper.pdf", kept(["a", 3, QUOTE])); keep("moved.pdf", kept(["b", 2, "Gone but kept."]), "Moved");
    await study();
    await all();
    await vi.waitFor(() => expect(panel().querySelector(".study-gone")?.textContent).toMatch(/not in your folder any more/));
    expect(rows()).toHaveLength(1);
    await act(async () => { must(panel().querySelector<HTMLInputElement>('section[aria-label="Moved"] input[type="checkbox"]')).click(); });
    await press(label("More for the selected excerpts", panel()));
    await press(byText("Copy excerpts"));
    expect(fx.copied.at(-1)).toBe("> Gone but kept.\n>\n> — Moved, p. 2");
    expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready");
  });
  it("keeps the PDF's title with its excerpts from the next change on", async () => {
    keep("papers/paper.pdf", kept(["a", 3, QUOTE], ["b", 1, "Section 1"]));
    await study();
    await press(label("Remove excerpt", panel()));
    const stored = fx.kv.get(studyKey("ws-a", "papers/paper.pdf")) as { title?: string };
    expect(stored.title).toBe("paper");
    expect(readStudy(stored).excerpts).toHaveLength(1);
  });
});
