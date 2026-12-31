// @vitest-environment happy-dom
// A PDF's home in the whole Reader (home/): the page of the web it came from is shown and goes along with what is quoted, what
// was kept at the path a file had before is there again under its new one, links to the old path still open it, a missing PDF can
// be found, and an excerpt can be made in the reading view. Real PDFs through the real engine; the drawn pages and the host are stand-ins.
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { citeKeyOf, readCite } from "../src/cite/kept";
import { datesKey, readDates, writeDates } from "../src/dates/model";
import { drawKey } from "../src/draw/key";
import { homeKey, readHome } from "../src/home/home";
import { passKey, readMarks, writeMarks } from "../src/passon/model";
import { addExcerpt, readStudy, studyKey, writeStudy, type Study } from "../src/study/model";
import type { PageScrollerHandle, PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

const fx = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, onSettings: new Set<(v: unknown) => void>(),
  listeners: new Map<string, (data: never) => void>(),
  disk: new Map<string, Uint8Array>(), stats: [] as string[],
  toasts: [] as string[], offers: [] as (string | undefined)[], records: [] as { path: string; page: number; pages: number; progress: number; title: string }[], sent: [] as { intent: string; data: Record<string, unknown> }[], opened: [] as { app: string; view: string; params: Record<string, unknown> }[],
  answer: { ok: true } as { ok: boolean; status?: string }, copied: [] as string[], kv: new Map<string, unknown>(), prefs: {} as Record<string, unknown>,
}));
const stub = vi.hoisted(() => ({ props: null as PageScrollerProps | null, shown: [] as number[], lit: [] as unknown[] }));
vi.mock("@mini/sdk", async () => {
  const WS_ROOT = `$${"{workspace}"}`;
  const strip = (p: string) => p.replace(/^\$\{workspace\}\//, "");
  const gone = () => Object.assign(new Error("not found"), { code: "not_found" });
  return {
    ...(await import("../../../sdk/js/src/source")),
    mini: {
      context: { workspace: "ws-a" }, theme: "light", view: { params: {}, slot: "full-page" }, get settings() { return fx.settings; },
      on: (name: string, cb: (data: never) => void) => {
        if (name === "settings") { fx.onSettings.add(cb as (v: unknown) => void); return () => { fx.onSettings.delete(cb as (v: unknown) => void); }; }
        fx.listeners.set(name, cb); return () => { fx.listeners.delete(name); };
      },
      handle: () => () => {},
      ui: { setTitle: () => {}, toast: (t: string, action?: string) => { fx.toasts.push(t); fx.offers.push(action); }, openView: (t: never) => { fx.opened.push(t); } },
      intents: { initial: () => null, send: async (r: never) => { fx.sent.push(r); return fx.answer; } },
      typed: () => ({ call: async (id: string, input: { path: string; page: number; pages: number }) => {
        if (id === "reader.library.list.v1") return { documents: structuredClone(fx.records) };
        if (id === "reader.forget.v1" || id === "reader.progress.save.v1") fx.records = fx.records.filter((r) => r.path !== input.path);
        if (id === "reader.progress.save.v1") fx.records.unshift({ progress: 0, title: "", ...input });
        return id === "reader.prefs.get.v1" ? { prefs: fx.prefs } : {};
      } }),
      cap: async (_c: string, _o: string, a: { path: string; offset: number; length: number }) => { const f = fx.disk.get(strip(a.path)); if (!f) throw gone(); return { content: Buffer.from(f.slice(a.offset, a.offset + a.length)).toString("base64") }; },
      fs: {
        stat: async (p: string) => {
          // The workspace folder is /home/pat/mini on this computer; the host answers for it by either name, and for nothing above it.
          const root = "/home/pat/mini";
          if (p === WS_ROOT || p === root) return { kind: "dir", exists: true, name: "mini", size: 0, mtime: 1 };
          if (p.startsWith("/") && !p.startsWith(`${root}/`)) throw Object.assign(new Error("refused"), { code: "forbidden" });
          fx.stats.push(strip(p)); const f = fx.disk.get(strip(p)); if (!f) throw gone(); return { kind: "file", size: f.byteLength, mtime: 1 }; },
        list: async (p: string) => { const at = strip(p).replace(WS_ROOT, ""), names = [...fx.disk.keys()].filter((k) => !at || k.startsWith(`${at}/`)).map((k) => (at ? k.slice(at.length + 1) : k)); return [...new Set(names.map((n) => n.split("/")[0] ?? ""))].map((name) => ({ name, kind: names.includes(name) ? "file" : "dir", size: fx.disk.get(at ? `${at}/${name}` : name)?.byteLength ?? 0, mtime: 1 })); },
        read: async (p: string) => { const f = fx.disk.get(strip(p)); if (!f) throw gone(); return Buffer.from(f).toString("base64"); },
      },
      kv: {
        get: async (k: string) => structuredClone(fx.kv.get(k)),
        set: async (k: string, v: unknown) => { fx.kv.set(k, structuredClone(v)); },
        delete: async (k: string) => { fx.kv.delete(k); },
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

beforeAll(async () => {
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(async () => {
  fx.settings = {}; fx.prefs = {}; fx.kv.clear(); fx.disk.clear(); fx.stats.length = 0; fx.toasts.length = 0; fx.offers.length = 0; fx.records = []; fx.sent.length = 0; fx.opened.length = 0; fx.copied.length = 0; fx.answer = { ok: true };
  stub.shown.length = 0; stub.lit.length = 0; stub.props = null;
  fx.disk.set("papers/paper.pdf", synthPdf(PAPER)); fx.disk.set("plants.pdf", synthPdf(2)); fx.disk.set("scan.pdf", synthPdf([{ lines: [""] }, { lines: [""] }]));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { fx.copied.push(t); } } });
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
afterEach(async () => { window.getSelection()?.removeAllRanges(); await act(async () => { render(null, host); }); host.remove(); fx.listeners.clear(); });


const WEB = "https://example.org/papers/paper.pdf";
const handed = (path: string, source: unknown = { kind: "page", url: `${WEB}?utm_source=mail`, title: "Example papers" }) => ({ intent: "open.file", data: { path, mime: "application/pdf", source }, from: "dev.mini.browser" });
const hand = async (intent: ReturnType<typeof handed>) => { await act(async () => { must(fx.listeners.get("intent"))(intent as never); }); await ready(); };
const id = (c: string) => `x${c.repeat(10)}`;
const three = (): Study => ["One.", "Two.", "Three."].reduce((s, quote, i) => addExcerpt(s, { page: i + 1, quote, chapter: "", rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }], rot: 0 }, id("abc"[i] ?? "z"), 1000 + i), { excerpts: [] } as Study);
const key = (path: string) => studyKey("ws-a", path);
const quotesAt = (path: string) => readStudy(fx.kv.get(key(path))).excerpts.map((e) => e.quote);
const keptHome = () => readHome(fx.kv.get(homeKey("ws-a")));
const settled = async (test: () => void) => { await vi.waitFor(async () => { await flush(); test(); }, { timeout: 3000 }); };
const rename = (from: string, to: string) => { fx.disk.set(to, must(fx.disk.get(from))); fx.disk.delete(from); };
/** The Undo of the last message that has one, by its own label. */
const undo = async () => { await act(async () => { must(fx.listeners.get("command"))({ name: "toast.action", args: { action: fx.offers.filter(Boolean).at(-1) ?? "Undo" } } as never); }); await flush(); };
const study = async () => { fx.settings = { labsStudy: true }; await act(async () => { for (const cb of fx.onSettings) cb(fx.settings); }); };

describe("where the PDF came from", () => {
  it("is kept from the Browser's hand-off, by its full path on this computer, and goes with what is cited, saved and asked", async () => {
    await act(async () => { must(fx.listeners.get("intent"))(handed("/home/pat/mini/papers/paper.pdf") as never); });
    await ready();
    await settled(() => expect(keptHome().pdfs.find((p) => p.web)).toMatchObject({ path: "papers/paper.pdf", web: { url: WEB, title: "Example papers" } }));
    await more("Copy citation");
    expect(fx.copied.at(-1)).toBe(`paper. (n.d.). ${WEB}`);
    await more("Save page to Notes");
    expect(fx.sent.at(-1)).toMatchObject({ intent: "share.text", data: { path: "papers/paper.pdf", page: 1, web: WEB } });
    await more("Ask the Agent");
    expect((must(fx.sent.at(-1)).data as { attachments: { text: string }[] }).attachments[0]?.text).toMatch(new RegExp(`\\n\\nThis PDF came from ${WEB}$`));
    await press(label("More", host));
    await press(byText("More…"));
    await press(byText("Open the web page"));
    expect(fx.opened.at(-1)).toMatchObject({ app: "dev.mini.browser", params: { url: WEB } });
  });
  it("shows in Properties, where it can be taken off", async () => {
    await hand(handed("papers/paper.pdf"));
    await settled(() => expect(keptHome().pdfs.some((p) => p.web)).toBe(true));
    await press(label("More", host)); await press(byText("More…")); await press(byText("Properties"));
    await vi.waitFor(() => expect(document.querySelector(".from-web")?.textContent).toContain("Example papers · example.org"));
    await press(byText("Copy address"));
    expect(fx.copied.at(-1)).toBe(WEB);
    await press(label("Remove the web address from this PDF"));
    await settled(() => expect(document.querySelector(".from-web")).toBeNull());
    expect(keptHome().pdfs.some((p) => p.web)).toBe(false);
    await press(label("More", host)); await press(byText("More…"));
    expect(byText("Open the web page")).toBeUndefined();
  });
  it("says nothing of an address that is not one, and opens nothing outside the folder", async () => {
    await hand(handed("papers/paper.pdf", { kind: "page", url: "javascript:alert(1)" }));
    await settled(() => expect(keptHome().pdfs).toHaveLength(1));
    expect(keptHome().pdfs[0]?.web).toBeUndefined();
    await more("Copy citation");
    expect(fx.copied.at(-1)).not.toContain("\n");
    await act(async () => { must(fx.listeners.get("intent"))(handed("/home/pat/Downloads/other.pdf") as never); });
    await flush();
    expect(host.textContent).toContain("other.pdf is not in your workspace folder");
    expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready");
  });
});

describe("a PDF that was renamed", () => {
  const known = async () => {
    await study();
    fx.kv.set(key("papers/paper.pdf"), writeStudy(three(), "A paper"));
    fx.records = [{ path: "papers/paper.pdf", page: 4, pages: 5, progress: 0.75, title: "A paper" }];
    await open({ path: "papers/paper.pdf" });
    await settled(() => expect(keptHome().pdfs[0]?.print).toBeTruthy());
    await open({ path: "plants.pdf" });
  };
  it("finds its excerpts and its place where it is now, says so once, and gives them back on Undo", async () => {
    await known();
    rename("papers/paper.pdf", "papers/final.pdf");
    fx.toasts.length = 0; fx.offers.length = 0;
    await open({ path: "papers/final.pdf" });
    await settled(() => expect(fx.toasts).toEqual(["Your 3 excerpts from paper.pdf are here now."]));
    expect(fx.offers).toEqual(["Undo"]);
    expect(quotesAt("papers/final.pdf")).toEqual(["One.", "Two.", "Three."]);
    expect(fx.kv.has(key("papers/paper.pdf"))).toBe(false);
    expect(stub.props?.view.page).toBe(4);
    expect(fx.records.some((r) => r.path === "papers/paper.pdf")).toBe(false);
    await more("Study this PDF");
    expect(host.querySelectorAll(".study-card")).toHaveLength(3);
    await undo();
    await settled(() => expect(quotesAt("papers/paper.pdf")).toHaveLength(3));
    expect(fx.kv.has(key("papers/final.pdf"))).toBe(false);
    await settled(() => expect(host.querySelectorAll(".study-card")).toHaveLength(0));
    // Not put together again by itself.
    await open({ path: "plants.pdf" });
    await open({ path: "papers/final.pdf" });
    await flush();
    expect(fx.toasts).toHaveLength(1);
    expect(quotesAt("papers/final.pdf")).toEqual([]);
  });
  it("keeps the details the person wrote for its citation, and the style they chose", async () => {
    await open({ path: "papers/paper.pdf" });
    await settled(() => expect(keptHome().pdfs[0]?.print).toBeTruthy());
    fx.kv.set(citeKeyOf("ws-a", "papers/paper.pdf"), { v: 1, own: { title: "A paper", authors: ["Ann Lee"], year: "2019" } });
    fx.kv.set("mini.reader.citeStyle.v1", "mla");
    await open({ path: "plants.pdf" });
    rename("papers/paper.pdf", "papers/final.pdf");
    await act(async () => { render(null, host); render(<App />, host); });
    await flush();
    await open({ path: "papers/final.pdf" });
    await settled(() => expect(readCite(fx.kv.get(citeKeyOf("ws-a", "papers/final.pdf"))).own).toMatchObject({ year: "2019" }));
    expect(readCite(fx.kv.get(citeKeyOf("ws-a", "papers/paper.pdf")))).toEqual({ to: "papers/final.pdf" });
    await more("Copy citation");
    expect(fx.copied.at(-1)).toBe("Lee, Ann. A paper. 2019.");
  });
  it("is shown as it was looked at before, at the size it had", async () => {
    await open({ path: "papers/paper.pdf" });
    await settled(() => expect(keptHome().pdfs.find((p) => p.path === "papers/paper.pdf")?.print).toBeTruthy());
    const zoom = async (to: number) => { await act(async () => { must(stub.props).onZoom(to); }); await flush(); };
    await zoom(1.5);
    const size = () => [stub.props?.view.fit, stub.props?.view.zoom], was = size();
    await new Promise((r) => setTimeout(r, 450));
    await open({ path: "plants.pdf" });
    await zoom(0.5);
    expect(size()).not.toEqual(was);
    rename("papers/paper.pdf", "papers/final.pdf");
    await open({ path: "papers/final.pdf" });
    await settled(() => expect(size()).toEqual(was));
  });
  it("keeps its bookmarks, listed at once, and gives them back on Undo", async () => {
    fx.records = [];
    await open({ path: "papers/paper.pdf" });
    await settled(() => expect(keptHome().pdfs[0]?.print).toBeTruthy());
    await more("Bookmark this page");
    await settled(() => expect(fx.toasts.join()).toContain("Bookmarked page 1"));
    await open({ path: "plants.pdf" });
    rename("papers/paper.pdf", "papers/final.pdf");
    fx.toasts.length = 0;
    await open({ path: "papers/final.pdf" });
    await settled(() => expect(fx.toasts).toEqual(["Your bookmark from paper.pdf is here now."]));
    await settled(() => expect(host.textContent).toContain("Bookmarked"));
    await undo();
    await settled(() => expect(host.textContent).not.toContain("Bookmarked"));
  });
  it("keeps the dates that were circled and the marks of what words became, now or once their switch is on again", async () => {
    const on = async (settings: Record<string, unknown>) => { fx.settings = settings; await act(async () => { for (const cb of fx.onSettings) cb(settings); }); };
    const at = (path: string) => [readDates(fx.kv.get(datesKey("ws-a"))).items.filter((d) => d.path === path).length, readMarks(fx.kv.get(passKey("ws-a", path))).length];
    fx.kv.set(datesKey("ws-a"), writeDates({ told: true, items: [{ id: "d0000000001", path: "papers/paper.pdf", pdf: "A paper", page: 1, quote: "Ends on 1 May 2090.", mark: [8, 18], nth: 0, day: "2090-05-01", label: "Ends", at: 1 }] }));
    fx.kv.set(passKey("ws-a", "papers/paper.pdf"), writeMarks([{ id: "p0000000001", kind: "task", page: 1, quote: "Section 1", nth: 0, title: "Read it", item: "t1", board: "", at: 1 }]));
    await open({ path: "papers/paper.pdf" });
    await settled(() => expect(keptHome().pdfs[0]?.print).toBeTruthy());
    await open({ path: "plants.pdf" });
    rename("papers/paper.pdf", "papers/final.pdf");
    // With both switches off they stay where they are, unread.
    await open({ path: "papers/final.pdf" });
    await settled(() => expect(keptHome().moved.length).toBe(1));
    expect([at("papers/paper.pdf"), at("papers/final.pdf")]).toEqual([[1, 1], [0, 0]]);
    await open({ path: "plants.pdf" });
    await on({ labsKeepDates: true });
    fx.toasts.length = 0;
    await open({ path: "papers/final.pdf" });
    await settled(() => expect([at("papers/paper.pdf"), at("papers/final.pdf")]).toEqual([[0, 0], [1, 1]]));
    expect(fx.toasts).toContain("What you kept on paper.pdf is here now.");
    // On the next move they come at once, with Undo.
    await open({ path: "plants.pdf" });
    rename("papers/final.pdf", "papers/last.pdf");
    fx.toasts.length = 0; fx.offers.length = 0;
    await open({ path: "papers/last.pdf" });
    await settled(() => expect([at("papers/final.pdf"), at("papers/last.pdf")]).toEqual([[0, 0], [1, 1]]));
    expect([fx.toasts, fx.offers]).toEqual([["What you kept on final.pdf is here now."], ["Undo"]]);
    await undo();
    await settled(() => expect([at("papers/final.pdf"), at("papers/last.pdf")]).toEqual([[1, 1], [0, 0]]));
  });
  it("brings what was drawn on it along when drawings or excerpts were made at its new path already", async () => {
    const row = (id: string) => ({ id, k: "stamp" }), drawn = (path: string) => ((fx.kv.get(drawKey("ws-a", path)) as { marks?: { id: string }[] } | undefined)?.marks ?? []).map((m) => m.id);
    await study();
    await open({ path: "papers/paper.pdf" });
    await settled(() => expect(keptHome().pdfs[0]?.print).toBeTruthy());
    fx.kv.set(drawKey("ws-a", "papers/paper.pdf"), { v: 1, marks: [row("old")] });
    fx.kv.set(drawKey("ws-a", "papers/final.pdf"), { v: 1, marks: [row("new")] });
    fx.kv.set(key("papers/final.pdf"), writeStudy(three(), "A paper"));
    await open({ path: "plants.pdf" });
    rename("papers/paper.pdf", "papers/final.pdf");
    fx.toasts.length = 0;
    await open({ path: "papers/final.pdf" });
    await settled(() => expect(drawn("papers/final.pdf")).toEqual(["new", "old"]));
    expect([fx.toasts, fx.kv.has(drawKey("ws-a", "papers/paper.pdf")), quotesAt("papers/final.pdf").length]).toEqual([["What you kept on paper.pdf is here now."], false, 3]);
    await undo();
    await settled(() => expect([drawn("papers/paper.pdf"), drawn("papers/final.pdf")]).toEqual([["old"], ["new"]]));
  });
  it("leaves Undo to the message that is on screen: a PDF taken off the start screen's list comes back, and the excerpts stay", async () => {
    await known();
    rename("papers/paper.pdf", "papers/final.pdf");
    await open({ path: "papers/final.pdf" });
    await settled(() => expect(fx.toasts.join()).toContain("3 excerpts"));
    await press(label("More", host)); await press(byText("Close PDF"));
    await settled(() => expect(host.querySelector('[aria-label^="Remove"][aria-label*="list"]')).toBeTruthy());
    await press(host.querySelector<HTMLElement>('[aria-label^="Remove"][aria-label*="list"]'));
    await undo();
    expect(quotesAt("papers/final.pdf")).toHaveLength(3);
  });
  it("opens by its old path too, at the words, with a quiet line", async () => {
    await known();
    rename("papers/paper.pdf", "papers/final.pdf");
    await open({ path: "papers/final.pdf" });
    await settled(() => expect(fx.toasts.join()).toContain("3 excerpts"));
    await open({ path: "plants.pdf" });
    fx.toasts.length = 0;
    await open({ path: "papers/paper.pdf", page: 3, quote: "Durable queues keep every audit write until the batch is flushed." });
    await settled(() => expect(stub.props?.find?.passage).toMatchObject({ page: 3 }));
    expect(fx.toasts).toEqual(["This PDF was renamed. It is final.pdf now."]);
    // Canvas's way back names the old path and an excerpt.
    await open({ path: "plants.pdf" });
    await open({ path: "papers/paper.pdf", excerpt: id("b") });
    await settled(() => expect(host.querySelector(".study-card[data-focused]")?.getAttribute("data-excerpt")).toBe(id("b")));
  });
  it("leaves a copy alone: the file is still where it was", async () => {
    await known();
    fx.disk.set("copy.pdf", must(fx.disk.get("papers/paper.pdf")));
    fx.toasts.length = 0;
    await open({ path: "copy.pdf" });
    await settled(() => expect(keptHome().pdfs.map((p) => p.path)).toContain("copy.pdf"));
    expect(fx.toasts).toEqual([]);
    expect([quotesAt("papers/paper.pdf").length, quotesAt("copy.pdf").length]).toEqual([3, 0]);
  });
  it("opens the file that is at the old path, when there is one again", async () => {
    await known();
    rename("papers/paper.pdf", "papers/final.pdf");
    await open({ path: "papers/final.pdf" });
    await settled(() => expect(keptHome().moved).toHaveLength(1));
    fx.disk.set("papers/paper.pdf", synthPdf(3));
    await open({ path: "papers/paper.pdf" });
    expect(stub.props?.view.pages).toBe(3);
  });
  it("is found from All PDFs, when it is told apart by name or by the person", async () => {
    await study();
    fx.kv.set(key("papers/quay.pdf"), writeStudy(three(), "Quay walls")); // kept before fingerprints were
    fx.kv.set(key("plants.pdf"), writeStudy(three(), "Plants"));
    await open({ path: "plants.pdf" });
    await more("Study this PDF");
    await settled(() => expect(byText("All PDFs")).toBeTruthy());
    await press(byText("All PDFs"));
    await settled(() => expect(label("Find it: Quay walls")).toBeTruthy());
    await press(label("Find it: Quay walls"));
    const dialog = () => document.querySelector('[role="dialog"]');
    await settled(() => expect(dialog()?.textContent).toContain("Choose the PDF it is now"));
    expect(dialog()?.textContent).toContain("Its 3 excerpts go with it.");
    await press(buttons(must(dialog())).find((b) => b.textContent?.startsWith("paper.pdf")));
    await settled(() => expect(quotesAt("papers/paper.pdf")).toHaveLength(3));
    expect(dialog()).toBeNull();
    expect(fx.toasts.at(-1)).toBe("Found. Your 3 excerpts are with paper.pdf now.");
    await settled(() => expect(host.querySelector(".study-gone")).toBeNull());
  });
  it("is found from the screen that could not open it, and then opens at the page asked for", async () => {
    await known();
    rename("papers/paper.pdf", "archive/walls.pdf");
    await act(async () => { must(fx.listeners.get("params"))({ path: "papers/paper.pdf", page: 2 } as never); });
    await settled(() => expect(byText("Find it", host)).toBeTruthy());
    await press(byText("Find it", host));
    await settled(() => expect(document.querySelector(".find-pdf-same")?.textContent).toContain("The same file, in archive"));
    await press(byText("Use this one"));
    await ready();
    expect(stub.props?.view.page).toBe(2);
    expect(host.querySelector("h1")?.textContent).toBeTruthy();
    expect(quotesAt("archive/walls.pdf")).toHaveLength(3);
  });
  /** The document of the test before is open still, and its last line may only now be written. */
  const fresh = async () => { await open({ path: "plants.pdf" }); await flush(); fx.kv.delete(homeKey("ws-a")); };
  it("is found from the screen that could not open it, and then opens where the person was in it", async () => {
    await fresh();
    await known();
    rename("papers/paper.pdf", "archive/walls.pdf");
    await act(async () => { must(fx.listeners.get("params"))({ path: "papers/paper.pdf" } as never); });
    await settled(() => expect(byText("Find it", host)).toBeTruthy());
    await press(byText("Find it", host));
    await settled(() => expect(document.querySelector(".find-pdf-same")).toBeTruthy());
    await press(byText("Use this one"));
    await ready();
    expect(stub.props?.view.page).toBe(4);
    await settled(() => expect(fx.records.map((r) => [r.path, r.page])).toContainEqual(["archive/walls.pdf", 4]));
    expect(fx.records.some((r) => r.path === "papers/paper.pdf")).toBe(false);
    await undo();
    await settled(() => expect(fx.records.map((r) => [r.path, r.page])).toContainEqual(["papers/paper.pdf", 4]));
  });
  it("keeps the page reached at the PDF's new path when it is found from All PDFs, and not where one was read already", async () => {
    await fresh();
    fx.kv.set(key("plants.pdf"), writeStudy(three(), "Plants"));
    await known();
    rename("papers/paper.pdf", "archive/walls.pdf");
    const find = async () => {
      await more("Study this PDF");
      await settled(() => expect(byText("All PDFs")).toBeTruthy());
      await press(byText("All PDFs"));
      await settled(() => expect(label("Find it: A paper")).toBeTruthy());
      await press(label("Find it: A paper"));
      await settled(() => expect(document.querySelector(".find-pdf-same")).toBeTruthy());
      await press(byText("Use this one"));
    };
    await find();
    await settled(() => expect(fx.records.map((r) => [r.path, r.page])).toContainEqual(["archive/walls.pdf", 4]));
    await undo();
    await settled(() => expect(fx.records.map((r) => r.path)).toContain("papers/paper.pdf"));
    expect(fx.records.map((r) => r.path)).not.toContain("archive/walls.pdf");
    fx.records.push({ path: "archive/walls.pdf", page: 2, pages: 5, progress: 0.25, title: "" });
    await press(label("Find it: A paper"));
    await settled(() => expect(document.querySelector(".find-pdf-same")).toBeTruthy());
    await press(byText("Use this one"));
    await settled(() => expect(fx.records.map((r) => r.path)).not.toContain("papers/paper.pdf"));
    expect(fx.records.find((r) => r.path === "archive/walls.pdf")?.page).toBe(2);
  });
});

describe("a PDF that was saved again with more or fewer pages", () => {
  const left = async (page: number, pages: number, at: Record<string, unknown> = {}) => {
    await open({ path: "plants.pdf" }); await flush();
    fx.records = [{ path: "papers/paper.pdf", page, pages, progress: 0.5, title: "A paper" }]; fx.toasts.length = 0; fx.offers.length = 0;
    await open({ path: "papers/paper.pdf", ...at });
  };
  it("offers the page the person was on, and goes there on a press", async () => {
    await left(4, 9);
    expect([stub.props?.view.page, fx.toasts, fx.offers]).toEqual([1, ["This PDF has changed. You were on page 4 of 9."], ["Go to page 4"]]);
    await undo();
    expect(stub.props?.view.page).toBe(4);
    await open({ path: "plants.pdf" });
    fx.toasts.length = 0;
    await open({ path: "papers/paper.pdf" });
    expect([stub.props?.view.page, fx.toasts]).toEqual([4, []]);
  });
  it("offers its last page when it is shorter now, and nothing when it was left at its start or a page was asked for", async () => {
    await left(8, 9);
    expect(fx.offers).toEqual(["Go to page 5"]);
    await left(1, 9);
    expect(fx.toasts).toEqual([]);
    await left(4, 9, { page: 2 });
    expect([stub.props?.view.page, fx.toasts]).toEqual([2, []]);
  });
});

describe("another PDF under the name of one that was marked", () => {
  const OTHER = ["Swifts sleep on the wing and spend ten months of the year without landing anywhere at all.", "They return to the same nest each May, a week later when the spring was a cold one.", "Counting them at dusk along a street is the easiest way to know how they do."].map((l) => ({ lines: [l] }));
  const FIRST = "papers/paper.pdf", ASIDE = "papers/paper.pdf/paper (earlier).pdf", drawn = (path: string) => ((fx.kv.get(drawKey("ws-a", path)) as { marks?: { id: string }[] } | undefined)?.marks ?? []).map((m) => m.id);
  const asked = () => [...host.querySelectorAll(".notice")].some((n) => n.textContent?.includes("This looks like another PDF than the one you marked here."));
  const marked = async () => {
    await study();
    fx.kv.set(key(FIRST), writeStudy(three(), "A paper")); fx.kv.set(drawKey("ws-a", FIRST), { v: 1, marks: [{ id: "line", k: "stamp" }] });
    fx.kv.set(citeKeyOf("ws-a", FIRST), { v: 1, own: { title: "A paper", year: "2019" } });
    // The document of the test before is open still, and its last line may only now be written.
    await open({ path: "plants.pdf" }); await flush(); fx.kv.delete(homeKey("ws-a"));
    await open({ path: FIRST });
    await more("Bookmark this page");
    await settled(() => expect(keptHome().pdfs.find((p) => p.path === FIRST)?.doc).toBeTruthy());
    await open({ path: "plants.pdf" });
  };
  it("is said, and the marks are put away whole on one press; they come back to their own PDF wherever it is opened", async () => {
    await marked();
    const first = must(fx.disk.get(FIRST));
    fx.disk.set(FIRST, synthPdf(OTHER));
    fx.toasts.length = 0;
    await open({ path: FIRST });
    await settled(() => expect(asked()).toBe(true));
    // Until the person says so, nothing is moved.
    expect([quotesAt(FIRST).length, drawn(FIRST)]).toEqual([3, ["line"]]);
    await press(byText("Start clean"));
    await settled(() => expect(asked()).toBe(false));
    expect([quotesAt(FIRST), drawn(FIRST), quotesAt(ASIDE).length, drawn(ASIDE), readCite(fx.kv.get(citeKeyOf("ws-a", FIRST)))]).toEqual([[], [], 3, ["line"], {}]);
    expect(readCite(fx.kv.get(citeKeyOf("ws-a", ASIDE))).own?.year).toBe("2019");
    expect(host.textContent).not.toContain("Bookmarked");
    expect(fx.toasts).toEqual(["Your marks were put away. They come back with their own PDF, or from More."]);
    // Not asked again, and what is marked now stays with this one.
    fx.kv.set(key(FIRST), writeStudy({ excerpts: three().excerpts.slice(0, 1).map((e) => ({ ...e, id: id("n"), quote: "Swifts." })) }, "Swifts"));
    await open({ path: "plants.pdf" }); await open({ path: FIRST }); await flush();
    expect([asked(), quotesAt(FIRST)]).toEqual([false, ["Swifts."]]);
    fx.disk.set("papers/kept.pdf", first); fx.toasts.length = 0;
    await open({ path: "papers/kept.pdf" });
    await settled(() => expect(fx.toasts).toEqual(["Your 3 excerpts from paper (earlier).pdf are here now."]));
    expect([quotesAt("papers/kept.pdf").length, drawn("papers/kept.pdf"), quotesAt(FIRST), quotesAt(ASIDE)]).toEqual([3, ["line"], ["Swifts."], []]);
    expect(fx.stats.some((p) => p.includes("earlier"))).toBe(false);
  });
  it("Undo has them back, and the marks before and now can change places from More", async () => {
    await marked();
    fx.disk.set(FIRST, synthPdf(OTHER));
    await open({ path: FIRST });
    await settled(() => expect(asked()).toBe(true));
    await press(byText("Start clean")); await settled(() => expect(asked()).toBe(false));
    await undo(); await settled(() => expect(asked()).toBe(true));
    expect([quotesAt(FIRST).length, drawn(FIRST), readCite(fx.kv.get(citeKeyOf("ws-a", FIRST))).own?.year, quotesAt(ASIDE)]).toEqual([3, ["line"], "2019", []]);
    await press(byText("Start clean")); await settled(() => expect(asked()).toBe(false));
    fx.kv.set(drawKey("ws-a", FIRST), { v: 1, marks: [{ id: "now", k: "stamp" }] });
    const show = async () => { await press(label("More", host)); await press(byText("More…")); await press(byText("Show your earlier marks")); };
    await show(); await settled(() => expect([drawn(FIRST), quotesAt(FIRST).length]).toEqual([["line"], 3]));
    // Opened again they stay as the person chose, without another question.
    await open({ path: "plants.pdf" }); await open({ path: FIRST }); await flush();
    expect([asked(), drawn(FIRST)]).toEqual([false, ["line"]]);
    await show(); await settled(() => expect([drawn(FIRST), quotesAt(FIRST).length]).toEqual([["now"], 0]));
  });
  it("Keep the marks is asked once; a new version of the same PDF is not asked about", async () => {
    await marked();
    fx.disk.set(FIRST, synthPdf([...PAPER.slice(0, 4), { lines: ["A new last page, with other words."] }, page(6)]));
    await open({ path: FIRST });
    await settled(() => expect(keptHome().pdfs.find((p) => p.path === FIRST)?.doc).toContain(".6."));
    expect([asked(), quotesAt(FIRST).length]).toEqual([false, 3]);
    await open({ path: "plants.pdf" });
    fx.disk.set(FIRST, synthPdf(OTHER));
    await open({ path: FIRST }); await settled(() => expect(asked()).toBe(true));
    await press(byText("Keep the marks")); await flush();
    await open({ path: "plants.pdf" }); await open({ path: FIRST }); await flush();
    expect([asked(), quotesAt(FIRST).length]).toEqual([false, 3]);
  });
});

describe("an excerpt in the reading view", () => {
  it("keeps the words with their lines on the drawn page", async () => {
    await study();
    fx.prefs = { view: "reflow" };
    await act(async () => { render(null, host); });
    await act(async () => { render(<App />, host); });
    await flush();
    await open({ path: "plants.pdf" });
    await open({ path: "papers/paper.pdf", page: 3 });
    await settled(() => expect(host.querySelector('.rpage[data-page="3"]')).toBeTruthy());
    const words = must([...must(host.querySelector('.rpage[data-page="3"]')).querySelectorAll("p,h1,h2,h3")].find((p) => p.textContent?.includes("Durable")));
    const r = document.createRange();
    r.selectNodeContents(words);
    const sel = must(window.getSelection());
    sel.removeAllRanges(); sel.addRange(r);
    document.dispatchEvent(new Event("selectionchange"));
    await act(async () => { await new Promise((ok) => setTimeout(ok, 160)); });
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true, cancelable: true })); });
    await settled(() => expect(quotesAt("papers/paper.pdf")).toHaveLength(1));
    const e = must(readStudy(fx.kv.get(key("papers/paper.pdf"))).excerpts[0]);
    expect(e.page).toBe(3);
    expect(e.rects.length).toBeGreaterThan(0);
    for (const b of e.rects) { expect(b.x).toBeGreaterThan(0.05); expect(b.y).toBeLessThan(0.3); expect(b.h).toBeLessThan(0.05); }
  });
});

describe("find in all PDFs, on the start screen", () => {
  const field = () => must(host.querySelector<HTMLInputElement>(".find-all input"));
  const type = async (v: string) => { await act(async () => { const i = field(); i.focus(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const went = () => host.querySelector(".find-all-went")?.textContent ?? "";
  const key_ = async (el: Element | null, k: string) => { await act(async () => { must(el).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
  const rows = () => [...host.querySelectorAll<HTMLElement>(".find-all [data-row]")];

  // The document of the test before stays open, as it does while the Reader's view is put away.
  beforeEach(async () => { if (host.querySelector(".reader")?.getAttribute("data-status") !== "idle") await more("Close PDF"); });

  it("finds words inside PDFs never opened, opens at them, and has the list again afterwards", async () => {
    await type("audit batch");
    await settled(() => expect(went()).toBe("Looked in 2 of 3 PDFs."));
    expect(host.querySelector(".find-all-page")?.textContent).toBe("Page 3");
    expect([...host.querySelectorAll(".find-all mark")].map((m) => m.textContent)).toEqual(["audit", "batch"]);
    expect(host.querySelector(".find-all-unread")?.textContent).toContain("scan.pdfA scan, with no text to look in");
    expect(byText("Open a PDF…", host)).toBeUndefined();

    await key_(field(), "ArrowDown");
    await key_(document.activeElement, "ArrowDown");
    expect(document.activeElement).toBe(rows()[1]);
    await press(document.activeElement as HTMLElement);
    await ready();
    expect(stub.props?.view.page).toBe(3);
    await settled(() => expect(stub.props?.find?.passage).toMatchObject({ page: 3 }));

    await more("Close PDF");
    await settled(() => expect(document.activeElement).toBe(rows()[1]));
    expect(field().value).toBe("audit batch");
    await key_(document.activeElement, "Escape");
    expect(document.activeElement).toBe(field());
    await key_(field(), "Escape");
    expect(field().value).toBe("");
    expect(byText("Open a PDF…", host)).toBeTruthy();
  });

  it("sends a passage to Notes with the PDF and its page", async () => {
    await type("durable queues");
    await settled(() => expect(host.querySelector(".find-all-act")).toBeTruthy());
    await press(host.querySelector<HTMLElement>(".find-all-act button"));
    expect(fx.sent.at(-1)).toMatchObject({ intent: "share.text", data: { path: "papers/paper.pdf", page: 3, app: "Reader" } });
    expect(fx.sent.at(-1)?.data.text).toContain("Durable queues keep every audit write until the batch is flushed.");
  });

  it("says when nothing has the words, and Enter opens the PDF of that name", async () => {
    await type("zebra");
    await settled(() => expect(host.querySelector(".find-all-none")?.textContent).toContain("No PDF has these words."));
    await type("plants");
    await settled(() => expect(host.querySelector(".find-all-title")?.textContent).toBe("plants"));
    await settled(() => expect(went()).toContain("Looked in"));
    await key_(field(), "Enter");
    await ready();
    expect(host.querySelector("h1")?.textContent).toBeTruthy();
    expect(stub.props?.view.page).toBe(1);
  });
});
