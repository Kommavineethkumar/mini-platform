// @vitest-environment happy-dom
// A PDF from the web in the whole Reader (src/home/webPdf.ts, useWebPdf.ts): got, shown on its way, stopped, refused in plain words,
// and opened with its address. Real PDFs through the real engine; the drawn pages and the host are stand-ins, as in home.ui.test.tsx.
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { homeKey, readHome } from "../src/home/home";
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

beforeAll(async () => {
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(async () => {
  sessionStorage.clear(); localStorage.clear();
  fx.settings = {}; fx.prefs = {}; fx.kv.clear(); fx.disk.clear(); fx.stats.length = 0; fx.toasts.length = 0; fx.offers.length = 0; fx.records = []; fx.sent.length = 0; fx.opened.length = 0; fx.copied.length = 0; fx.answer = { ok: true }; fx.asked.length = 0; fx.push = null; fx.stopped = 0; fx.keep = null;
  stub.shown.length = 0; stub.lit.length = 0; stub.props = null;
  fx.disk.set("papers/paper.pdf", synthPdf(PAPER)); fx.disk.set("plants.pdf", synthPdf(2)); fx.disk.set("scan.pdf", synthPdf([{ lines: [""] }, { lines: [""] }]));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { fx.copied.push(t); } } });
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
afterEach(async () => { window.getSelection()?.removeAllRanges(); await act(async () => { render(null, host); }); host.remove(); fx.listeners.clear(); });


const URL_ = "https://example.org/papers/new.pdf";
const say = async (v: unknown) => { await vi.waitFor(() => expect(fx.push).toBeTruthy()); await act(async () => { must(fx.push)(v); }); await flush(); };
const params = async (p: unknown) => { await act(async () => { must(fx.listeners.get("params"))(p as never); }); await flush(); };
const fromBrowser = (over = {}) => ({ web: { url: `${URL_}?utm_source=mail`, at: Date.now() }, kinFrom: { id: "tab-1", appId: "dev.mini.browser" }, ...over });
const card = () => host.querySelector<HTMLElement>(".web-pdf");
const saved = { type: "done", path: "PDFs/new.pdf", name: "new.pdf", size: 9, reused: false };
const type = async (text: string) => { const input = must(host.querySelector<HTMLInputElement>('[aria-label="Workspace PDF path"]')); await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); return input; };

// The Reader has one session for its whole life: what needs no PDF open comes first.
describe("a PDF from the web", () => {
  it("named by any other app waits for a press here", async () => {
    await params(fromBrowser({ kinFrom: { id: "x", appId: "org.other.app" } }));
    expect(fx.asked).toEqual([]);
    await press(byText("Get this PDF"));
    expect(fx.asked).toHaveLength(1);
  });

  it("is offered for an address typed or pasted, not for a path", async () => {
    await type("notes/a.pdf");
    expect(byText("Get this PDF")).toBeUndefined();
    await type("");
    const paste = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => URL_ } });
    await act(async () => { document.body.dispatchEvent(paste); });
    await flush();
    expect(fx.asked).toEqual([]);
    await press(byText("Get this PDF"));
    expect(fx.asked).toEqual([`web.pdf/get ${URL_}`]);
  });

  it("can be stopped, and then nothing opens", async () => {
    await params(fromBrowser());
    await press(byText("Cancel", must(card())));
    expect(fx.stopped).toBe(1);
    expect(card()).toBeNull();
    await act(async () => { fx.push?.(saved); });
    await flush();
    expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("idle");
    expect(fx.toasts).toEqual([]);
  });

  it("stops when the workspace changes", async () => {
    await params(fromBrowser());
    await act(async () => { for (const cb of fx.contexts) cb(); });
    await flush();
    expect(fx.stopped).toBe(1);
    expect(card()).toBeNull();
  });

  it("says plainly why not, with the one thing that helps", async () => {
    await params(fromBrowser());
    await say({ type: "error", error: { code: "invalid_input", message: "This is not a PDF.", detail: { reason: "not_pdf" } } });
    expect(card()?.querySelector("[role=alert]")?.textContent).toBe("This address leads to a page, not a PDF.");
    await press(byText("Open in Browser"));
    expect(fx.opened[0]).toMatchObject({ app: "dev.mini.browser", params: { url: `${URL_}?utm_source=mail` } });
    expect(card()).toBeNull();
    await params(fromBrowser());
    await say({ type: "error", error: { code: "upstream_error", message: "Could not reach example.org.", detail: { reason: "offline" } } });
    await press(byText("Try again"));
    expect(fx.asked).toHaveLength(3);
  });

  it("handed over by the Browser is got at once, opened, and remembers its address", async () => {
    await params(fromBrowser());
    expect(fx.asked).toEqual([`web.pdf/get ${URL_}?utm_source=mail`]);
    expect(card()?.textContent).toContain("Asking the site…");
    await say({ type: "progress", received: 1048576, total: 4194304 });
    expect(card()?.textContent).toContain("1.0 MB of 4.0 MB");
    expect(card()?.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow")).toBe("25");
    fx.disk.set("PDFs/new.pdf", synthPdf(PAPER));
    await say(saved);
    await ready();
    expect(card()).toBeNull();
    expect(fx.toasts).toContain("Saved in your PDFs folder as new.pdf.");
    await vi.waitFor(() => expect(readHome(fx.kv.get(homeKey("ws-a"))).pdfs.find((p) => p.path === "PDFs/new.pdf")?.web?.url).toBe(URL_));
  });

  it("over an open PDF leaves that PDF where it is until the new one is here", async () => {
    await params({ path: "plants.pdf" });
    await ready();
    await params(fromBrowser());
    expect(host.querySelector(".notices .web-pdf")).toBeTruthy();
    expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready");
  });
});

describe("a PDF the Browser saved to Downloads", () => {
  const download = { intent: "open.file", data: { path: "/home/pat/Downloads/new.pdf", mime: "application/pdf", source: { kind: "page", url: URL_ } }, from: "dev.mini.browser" };
  it("is copied into the workspace and opened, with its address", async () => {
    const asked: string[] = [];
    fx.keep = (path) => { asked.push(path); fx.disk.set("PDFs/new.pdf", synthPdf(PAPER)); return { path: "PDFs/new.pdf", name: "new.pdf", reused: false }; };
    await act(async () => { must(fx.listeners.get("intent"))(download as never); });
    await ready();
    expect(asked).toEqual(["/home/pat/Downloads/new.pdf"]);
    await vi.waitFor(() => expect(readHome(fx.kv.get(homeKey("ws-a"))).pdfs.find((p) => p.path === "PDFs/new.pdf")?.web?.url).toBe(URL_));
  });
  it("one from anywhere else is still refused in words", async () => {
    fx.keep = () => { throw Object.assign(new Error("That PDF is not in your Downloads folder."), { code: "forbidden", detail: { reason: "elsewhere" } }); };
    await act(async () => { must(fx.listeners.get("intent"))(download as never); });
    await vi.waitFor(async () => { await flush(); expect(host.textContent).toContain("new.pdf is not in your workspace folder"); });
  });
  it("a folder that can't be changed says so", async () => {
    fx.keep = () => { throw Object.assign(new Error("Your workspace folder can't be changed here, so the PDF was not saved."), { code: "forbidden", detail: { reason: "read_only" } }); };
    await act(async () => { must(fx.listeners.get("intent"))(download as never); });
    await vi.waitFor(async () => { await flush(); expect(host.textContent).toContain("can't be changed here"); });
  });
});
