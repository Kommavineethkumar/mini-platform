// @vitest-environment happy-dom
// The References list in the whole Reader (src/refs/): in More only for a PDF that has one, searched, gone through, its next steps on a
// press alone, and saved to Notes. Real PDFs through the real engine; the drawn pages and the host are stand-ins, as in home.ui.test.tsx.
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { citeKeyOf } from "../src/cite/kept";
import type { PageScrollerHandle, PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

const fx = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, onSettings: new Set<(v: unknown) => void>(),
  listeners: new Map<string, (data: never) => void>(), contexts: new Set<() => void>(),
  disk: new Map<string, Uint8Array>(), stats: [] as string[],
  toasts: [] as string[], offers: [] as (string | undefined)[], records: [] as { path: string; page: number; pages: number; progress: number; title: string }[], sent: [] as { intent: string; data: Record<string, unknown> }[], opened: [] as { app: string; view: string; params: Record<string, unknown> }[],
  answer: { ok: true } as { ok: boolean; status?: string }, copied: [] as string[], kv: new Map<string, unknown>(), prefs: {} as Record<string, unknown>,
  asked: [] as string[], push: null as ((v: unknown) => void) | null, stopped: 0, keep: null as ((path: string) => unknown) | null,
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
        if (name === "context") { fx.contexts.add(cb as () => void); return () => { fx.contexts.delete(cb as () => void); }; }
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
      // The host's `web.pdf`: `push` is its next chunk; what it saves is on `disk` before it says so.
      capStream: async function* (c: string, o: string, a: { url: string }, { signal }: { signal: AbortSignal }) {
        fx.asked.push(`${c}/${o} ${a.url}`);
        const queue: unknown[] = []; let wake = () => {};
        fx.push = (v) => { queue.push(v); wake(); };
        signal.addEventListener("abort", () => { fx.stopped++; wake(); });
        for (;;) {
          if (signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
          if (queue.length) { const v = queue.shift() as { type: string }; yield v; if (v.type !== "progress") return; } else await new Promise<void>((r) => { wake = r; });
        }
      },
      cap: async (c: string, _o: string, a: { path: string; offset: number; length: number }) => { if (c === "web.pdf") { if (!fx.keep) throw gone(); return fx.keep(a.path); } const f = fx.disk.get(strip(a.path)); if (!f) throw gone(); return { content: Buffer.from(f.slice(a.offset, a.offset + a.length)).toString("base64") }; },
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

const TIDES = [
  { lines: ["Walls move at night [2] and the tide", "rises twice a day [1, 3] in every harbour."] }, { lines: ["More words of the paper."] },
  { lines: ["References", "[1] Ann Lee and Bob Ray. Attention for tides. arXiv preprint arXiv:1607.06450, 2016.", "[2] Cy Dow. Quay walls we knew in the north. Coast, 2017. doi:10.1000/quay.7",
    "[3] J. Smith, A. Doe, Boats and nets, J. Coast. Eng. 12, 2018, 1-5.", "[4] Dee Fox. Harbours that sleep in winter. Coast, 2019.", "[5] Eli Gow. Ropes and what they hold. Coast, 2020.", "[6] Fay Hun. Lamps along the quay. Coast, 2021."] },
];

const host = document.createElement("div");
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const ready = async () => { await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 }); await flush(); };
const buttons = (root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>('button, [role="menuitem"], [role="radio"]')];
const byText = (t: string, root?: ParentNode) => buttons(root).find((b) => b.textContent?.trim() === t);
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };

beforeAll(async () => {
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(async () => {
  sessionStorage.clear(); localStorage.clear();
  fx.settings = {}; fx.prefs = {}; fx.kv.clear(); fx.disk.clear(); fx.stats.length = 0; fx.toasts.length = 0; fx.offers.length = 0; fx.records = []; fx.sent.length = 0; fx.opened.length = 0; fx.copied.length = 0; fx.answer = { ok: true }; fx.asked.length = 0; fx.push = null; fx.stopped = 0; fx.keep = null;
  stub.shown.length = 0; stub.lit.length = 0; stub.props = null;
  fx.disk.set("tides.pdf", synthPdf(TIDES)); fx.disk.set("plants.pdf", synthPdf(2)); fx.disk.set("own.pdf", synthPdf(1));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { fx.copied.push(t); } } });
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
afterEach(async () => { window.getSelection()?.removeAllRanges(); await act(async () => { render(null, host); }); host.remove(); fx.listeners.clear(); });


const openPdf = async (path: string) => { await act(async () => { must(fx.listeners.get("params"))({ path } as never); }); await ready(); };
const openMore = async () => { await press(host.querySelector<HTMLElement>('button[aria-label="More"]')); };
const panel = () => host.querySelector<HTMLElement>('aside[aria-label="References"]');
const show = async () => { await openPdf("tides.pdf"); await vi.waitFor(async () => { if (!byText("References")) { await openMore(); if (!byText("References")) { await openMore(); throw new Error("not yet"); } } }, { timeout: 8000 }); await press(byText("References")); await vi.waitFor(() => expect(panel()).toBeTruthy()); await flush(); };
const rows = () => [...must(panel()).querySelectorAll<HTMLElement>("[data-row]")];
const row = (n: number) => rows().find((r) => r.querySelector(".ref-no")?.textContent === String(n));
const acts = () => buttons(must(panel()?.querySelector(".ref-acts"))).map((b) => b.textContent?.trim());
const tick = async (n: number) => { await act(async () => { must(row(n)?.closest("li")?.querySelector<HTMLInputElement>('input, [role="checkbox"]')).click(); }); await flush(); };

describe("the References list", () => {
  it("is not in More for a PDF without one", async () => {
    await openPdf("plants.pdf");
    await openMore();
    expect(byText("Copy citation")).toBeTruthy();
    expect(byText("References")).toBeUndefined();
  });

  it("has a row for each entry, and one nobody could take apart shows its own words", async () => {
    await show();
    expect(rows()).toHaveLength(6);
    expect(row(1)?.textContent).toBe("1Lee and Ray2016Attention for tides");
    expect(row(3)?.textContent).toBe("3J. Smith, A. Doe, Boats and nets, J. Coast. Eng. 12, 2018, 1-5.");
    expect(fx.asked).toEqual([]);
    expect(fx.opened).toEqual([]);
  });

  it("goes to where an entry is cited, then to its place in the list, with a way back", async () => {
    await show();
    await press(row(2));
    expect(stub.props?.find?.passage).toMatchObject({ page: 1, text: expect.stringContaining("[2]") });
    expect(panel()?.textContent).toContain("First cited on page 1");
    await press(byText("Show it in the list"));
    expect(stub.props?.find?.passage).toMatchObject({ page: 3, text: expect.stringContaining("Quay walls we knew") });
    expect(panel()?.textContent).toContain("Page 3, in the list");
    expect(byText("Show where it is cited")).toBeTruthy();
    // Nothing cites the fourth: its own place, and that is said.
    await press(row(4));
    expect(stub.props?.find?.passage).toMatchObject({ page: 3, text: expect.stringContaining("Harbours that sleep") });
    expect(panel()?.textContent).toContain("Reader did not find where this PDF cites it.");
  });

  it("gets, opens or searches only on the press, through what the Reader has for each", async () => {
    await show();
    await press(row(2));
    expect(acts()).toEqual(["Open its web page", "Show it in the list"]);
    await press(byText("Open its web page"));
    expect(fx.opened.at(-1)).toMatchObject({ app: "dev.mini.browser", view: "main", params: { url: "https://doi.org/10.1000/quay.7" } });
    await press(row(4));
    expect(acts()).toEqual(["Search the web for it"]);
    await press(byText("Search the web for it"));
    expect(fx.opened.at(-1)?.params.url).toBe("https://duckduckgo.com/?q=Harbours%20that%20sleep%20in%20winter%20Dee%20Fox");
    await press(row(1));
    expect(acts()).toEqual(["Get this PDF", "Show it in the list"]);
    expect(fx.asked).toEqual([]);
    await press(byText("Get this PDF"));
    expect(fx.asked).toEqual(["web.pdf/get https://arxiv.org/pdf/1607.06450"]);
  });

  it("opens the person's own copy, says a match by title is one, and takes back one that is gone", async () => {
    fx.kv.set(citeKeyOf("ws-a", "own.pdf"), { v: 1, found: { title: "Attention", arxiv: "1607.06450" } });
    fx.kv.set(citeKeyOf("ws-a", "plants.pdf"), { v: 1, found: { title: "Quay Walls We Knew in the North" } });
    fx.kv.set(citeKeyOf("ws-a", "deleted.pdf"), { v: 1, found: { title: "Harbours that sleep in winter" } });
    await show();
    await vi.waitFor(() => expect(row(1)?.textContent).toContain("In your PDFs"));
    expect(row(4)?.textContent).not.toContain("In your PDFs");
    await press(row(2));
    expect(panel()?.textContent).toContain("You have a PDF with this title.");
    expect(acts()).toEqual(["Open", "Open its web page", "Show it in the list"]);
    fx.disk.delete("plants.pdf");
    await press(byText("Open"));
    expect(fx.toasts.at(-1)).toContain("not in your folder any more");
    expect(acts()).toEqual(["Open its web page", "Show it in the list"]);
    await press(row(1));
    expect(panel()?.textContent).toContain("You have this PDF.");
    await press(byText("Open"));
    await ready();
    expect(fx.records[0]?.path ?? "own.pdf").toBe("own.pdf");
    expect(panel()).toBeNull();
  });

  it("empties its search with Escape and stays open", async () => {
    await show();
    const box = must(panel()?.querySelector<HTMLInputElement>('input[aria-label="Search the references"]'));
    await act(async () => { box.focus(); box.value = "coast 2021"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    expect(rows()).toHaveLength(1);
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await flush();
    expect(panel()).toBeTruthy();
    expect([box.value, rows().length]).toEqual(["", 6]);
  });

  it("is searched, and saves what is ticked to Notes with boxes", async () => {
    await show();
    const box = must(panel()?.querySelector<HTMLInputElement>('input[aria-label="Search the references"]'));
    await act(async () => { box.value = "coast 2021"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    expect(rows()).toHaveLength(1);
    expect(panel()?.textContent).toContain("1 of 6 references");
    await tick(6);
    await act(async () => { box.value = ""; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    await tick(1);
    expect(panel()?.textContent).toContain("2 selected");
    await press(byText("Save to Notes"));
    const sent = fx.opened.at(-1) as unknown as { app: string; view: string; params: { capture: Record<string, unknown> } };
    expect(sent).toMatchObject({ app: "dev.mini.notes", view: "capture", params: { capture: { prefer: "page", app: "Reader", path: "tides.pdf", page: 3 } } });
    expect(String(sent.params.capture.text).split("\n")).toEqual(["- [ ] Lee, A., & Ray, B. (2016). *Attention for tides*. arXiv. https://arxiv.org/abs/1607.06450", "- [ ] Hun, F. (2021). *Lamps along the quay*."]);
  });

  it("puts the same next step on the card over a number (Labs)", async () => {
    fx.settings = { labsReferences: true };
    await act(async () => { for (const cb of fx.onSettings) cb(fx.settings); });
    await openPdf("tides.pdf");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true })); });
    await vi.waitFor(() => expect(host.querySelector(".reflow [data-term]")).toBeTruthy(), { timeout: 8000 });
    await flush();
    const mark = must([...host.querySelectorAll<HTMLElement>(".reflow [data-term]")].find((m) => m.textContent === "[2]"));
    await press(mark);
    const card = must(host.querySelector<HTMLElement>(".term-card"));
    await vi.waitFor(() => expect(byText("Open its web page", card)).toBeTruthy());
    expect(byText("Show it in the list", card)).toBeUndefined();
    await press(byText("Open its web page", card));
    expect(fx.opened.at(-1)?.params.url).toBe("https://doi.org/10.1000/quay.7");
    expect(host.querySelector(".term-card")).toBeNull();
  });

  it("gives way to Escape, and hands the keyboard back to the page", async () => {
    await show();
    await act(async () => { rows()[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await flush();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(host.querySelector("main.stage"));
  });
});
