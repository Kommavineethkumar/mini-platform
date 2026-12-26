// @vitest-environment happy-dom
// Pins as places in the Reader: pinning a workspace PDF is the person's press (More › Pin to the sidebar); the PDF is then a
// sidebar row with the place actions, and "Back to where you were" returns to the page, the point on it and the zoom, or,
// when the document changed, says so and goes to the page that still holds the kept page's words. Only the view moves.
import type { PdfDocument } from "../src/pdf";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { placesKey } from "../src/place";
import { endPlaceLight, gravityLab, type PageRect } from "../src/placeLight";
import type { PageScrollerHandle, PageScrollerProps } from "../src/view/PageScroller";
import { synthPdf } from "./synth-pdf";

const fx = vi.hoisted(() => ({
  listeners: new Map<string, (data: never) => void>(),
  workspace: "ws-a",
  params: {} as Record<string, unknown>,
  disk: new Map<string, { bytes: Uint8Array; mtime: number }>(),
  toasts: [] as string[],
  handled: [] as string[],
  calls: [] as { id: string; input: unknown }[],
}));
const kvHost = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  return {
    data,
    get: vi.fn(async (k: string, ws?: string) => data.get(`${ws}|${k}`)),
    set: vi.fn(async (k: string, v: unknown, ws?: string) => { data.set(`${ws}|${k}`, structuredClone(v)); }),
  };
});
const sidebar = vi.hoisted(() => ({
  handlers: new Map<string, (args: { id: string; action?: string }) => unknown>(),
  set: vi.fn(async (_entries: unknown[]) => 0),
}));
const stub = vi.hoisted(() => ({
  at: { page: 1, y: 0 } as { page: number; y: number; x?: number },
  props: null as PageScrollerProps | null,
  scrollToPage: vi.fn(),
  picked: null as PageRect | null,
  light: vi.fn(),
}));
vi.mock("@mini/sdk", () => {
  const strip = (p: string) => p.replace(/^\$\{workspace\}\//, "");
  return {
    mini: {
      get context() { return { workspace: fx.workspace }; }, theme: "light", view: { get params() { return fx.params; }, slot: "full-page" },
      on: (name: string, cb: (data: never) => void) => { fx.listeners.set(name, cb); return () => { fx.listeners.delete(name); }; },
      handle: (id: string) => { fx.handled.push(id); return () => {}; },
      ui: { setTitle: () => {}, toast: (t: string) => { fx.toasts.push(t); } },
      intents: { initial: () => null },
      typed: () => ({ call: async (id: string, input: unknown) => {
        fx.calls.push({ id, input });
        return id === "reader.library.list.v1" ? { documents: [] } : id === "reader.prefs.get.v1" ? { prefs: {} } : {};
      } }),
      fs: {
        stat: async (p: string) => {
          const f = fx.disk.get(strip(p));
          if (!f) throw Object.assign(new Error("not found"), { code: "not_found" });
          return { kind: "file", size: f.bytes.byteLength, mtime: f.mtime };
        },
        read: async (p: string) => {
          const f = fx.disk.get(strip(p));
          if (!f) throw Object.assign(new Error("not found"), { code: "not_found" });
          return Buffer.from(f.bytes).toString("base64");
        },
      },
      kv: kvHost,
      sidebar: { set: sidebar.set, on: (cmd: string, fn: (args: { id: string; action?: string }) => unknown) => { sidebar.handlers.set(cmd, fn); return () => { sidebar.handlers.delete(cmd); }; } },
    },
  };
});
vi.mock("../src/view/PageScroller", async () => {
  const { useLayoutEffect } = await import("preact/hooks");
  return {
    PageScroller: (props: PageScrollerProps) => {
      stub.props = props;
      useLayoutEffect(() => {
        const h: PageScrollerHandle = {
          scrollToPage: stub.scrollToPage, showMark: () => {}, where: () => ({ ...stub.at }), selected: () => stub.picked, light: stub.light,
        };
        props.handle(h);
        return () => props.handle(null);
      }, []);
      return <div class="pages" />;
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

const QUEUES = "Durable queues keep every audit write until the batch is flushed to the store, even across a restart.";
const page = (n: number) => ({ lines: [`Section ${n} of the paper, with words of its own for page ${n}.`] });
const PAPER = [page(1), page(2), { lines: [QUEUES] }, page(4), page(5)];

const host = document.createElement("div");
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const kept = () => kvHost.data.get(`ws-a|${placesKey("ws-a")}`) as { pins: { path: string; title: string; spot?: Record<string, unknown> }[] } | undefined;
const lastRows = () => must(sidebar.set.mock.calls.at(-1))[0] as { id: string; title: string; subtitle?: string; actions: { id: string; label: string }[] }[];
/** A sidebar command as the shell sends it: outside `act`, so the Reader renders while it works, as it does in Mini. */
const command = async (cmd: string, args: { id: string; action?: string }) => {
  let result: { out: unknown } | { err: unknown } | null = null;
  Promise.resolve(must(sidebar.handlers.get(cmd))(args)).then((out) => { result = { out }; }, (err) => { result = { err }; });
  for (let i = 0; i < 300 && !result; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  await flush();
  const r = must(result as { out: unknown } | { err: unknown } | null);
  if ("err" in r) throw r.err;
  return r.out;
};
async function open(path: string) {
  await act(async () => { must(fx.listeners.get("command"))({ name: "view.params", args: { path } } as never); });
  await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 });
  await flush();
}
/**
 * Go back to a place of a PDF this view does not show: what it shows stays, and Mini opens a view of its own for the other, which
 * goes to the place. Here that view takes the first one's stead, as it does on screen.
 */
async function backInAnother(id: string, action = "place") {
  const shown = stub.props?.doc;
  const out = await command("action", { id, action }) as { another?: Record<string, unknown> };
  expect(out).toEqual({ another: { path: id, place: { at: expect.any(Number), ...(action === "place" ? {} : { more: action.slice("place:".length) }) } } });
  expect(stub.props?.doc).toBe(shown);
  expect(stub.scrollToPage).not.toHaveBeenCalled();
  fx.params = must(out.another);
  await act(async () => { render(null, host); });
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 });
  await flush(); await flush();
}
// Opens the More menu and its More… fold, where the place and Notes rows live.
const more = async () => {
  await act(async () => { must(host.querySelector<HTMLButtonElement>('button[aria-label="More"]')).click(); });
  const fold = [...host.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find((b) => b.textContent === "More…");
  if (fold) await act(async () => { fold.click(); });
};
const item = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes(text));
/** Wait for the open PDF's text to be read (Copy citation needs it), so a kept spot carries its page's words. */
const textRead = async () => { await more(); await vi.waitFor(() => expect(item("Copy citation")?.disabled).toBe(false), { timeout: 10_000 }); };
async function press(text: string) {
  if (!item(text)) await more();
  await act(async () => { must(item(text)).click(); });
  await flush();
}

beforeAll(async () => {
  const { openPdf } = await import("../src/pdf");
  await (await openPdf(synthPdf([{ lines: ["Warm-up."] }]))).destroy();
}, 30_000);
beforeEach(async () => {
  fx.workspace = "ws-a"; fx.params = {}; kvHost.data.clear(); sidebar.handlers.clear(); sidebar.set.mockClear(); stub.scrollToPage.mockClear();
  fx.toasts.length = 0; fx.disk.clear(); stub.at = { page: 1, y: 0 };
  stub.picked = null; stub.light.mockClear(); gravityLab.set(false);
  fx.disk.set("papers/paper.pdf", { bytes: synthPdf(PAPER), mtime: 1000 });
  fx.disk.set("other.pdf", { bytes: synthPdf(2), mtime: 1000 });
  document.body.append(host);
  await act(async () => { render(<App />, host); });
  await flush();
});
afterEach(async () => { endPlaceLight(true); gravityLab.set(false); await act(async () => { render(null, host); }); host.remove(); fx.listeners.clear(); });

it.each(["More", "sidebar"])("does not claim to remember a spot when another Reader pane removed the pin (%s)", async surface => {
  const path = "papers/paper.pdf";
  const key = `ws-a|${placesKey("ws-a")}`;
  await open(path);
  await press("Pin to the sidebar");
  await more();
  expect(item("Remember this spot")).toBeDefined();
  const peerPlaces = { v: 1, pins: [{ path: "other.pdf", title: "Other pane’s PDF", at: 1 }] };
  kvHost.data.set(key, peerPlaces);
  const writes = kvHost.set.mock.calls.length;
  fx.toasts.length = 0;
  stub.at = { page: 3, y: 0.5 };
  const refusal = "This PDF is no longer pinned. Pin it again to remember a spot.";

  if (surface === "More") {
    await press("Remember this spot");
    expect(fx.toasts).not.toContainEqual(expect.stringContaining("Mini will bring you back"));
    expect(host.textContent).toContain(refusal);
  } else {
    await expect(command("action", { id: path, action: "spot" })).rejects.toMatchObject({ code: "conflict", message: refusal });
    expect(fx.toasts).not.toContainEqual(expect.stringContaining("Mini will bring you back"));
    await more(); // Close the previously opened menu.
  }
  expect(kvHost.set.mock.calls).toHaveLength(writes);
  expect(kept()).toEqual(peerPlaces);
  expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready");

  await press("Pin to the sidebar");
  stub.at = { page: 4, y: 0.2 };
  await press("Remember this spot");
  expect(kvHost.set.mock.calls).toHaveLength(writes + 2);
  expect(kept()?.pins).toEqual(expect.arrayContaining([
    expect.objectContaining({ path, spot: expect.objectContaining({ page: 4 }) }),
    peerPlaces.pins[0],
  ]));
  expect(fx.toasts).toContainEqual(expect.stringContaining("Mini will bring you back to page 4"));
}, 30_000);

it.each(["Pin to the sidebar", "Unpin from the sidebar", "Remember this spot", "Keep another place in this PDF"])(
  "does not change a PDF place from a dismissed Reader menu: %s", async label => {
    await open("papers/paper.pdf");
    await textRead();
    if (label !== "Pin to the sidebar") {
      await press("Pin to the sidebar");
      await more();
    }
    stub.at = { page: 3, y: 0.5 };
    const old = must(item(label));
    const writes = () => kvHost.set.mock.calls.filter(([key]) => key === placesKey("ws-a"));
    const start = writes().length;
    const previous = structuredClone(kept());
    await act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      old.click();
    });
    await flush();
    expect(item(label)).toBeUndefined();
    expect(writes()).toHaveLength(start);
    expect(kept()).toEqual(previous);

    await more();
    const current = must(item(label));
    await act(() => { old.click(); current.click(); current.click(); });
    await vi.waitFor(() => expect(writes()).toHaveLength(start + 1));
    await flush();
    expect(writes()).toHaveLength(start + 1);
    expect(kept()).not.toEqual(previous);
  },
);

it("pins the open PDF with its spot, and goes back to the page, the point and the zoom from the sidebar", async () => {
  await open("papers/paper.pdf");
  await textRead();
  expect(item("Remember this spot")).toBeUndefined(); // only a pinned PDF has a spot to keep
  stub.at = { page: 3, y: 0.5, x: 0.2 };
  await press("Pin to the sidebar");
  const pin = must(kept()?.pins[0]);
  expect(pin).toMatchObject({ path: "papers/paper.pdf", spot: { page: 3, y: 0.5, x: 0.2, view: "page", fit: "width", zoom: 1, doc: { mtime: 1000, pages: 5 } } });
  expect(String(pin.spot?.words)).toContain("Durable queues keep every audit write");
  expect(fx.toasts.at(-1)).toMatch(/^Pinned .* to the sidebar$/);
  const rows = lastRows();
  expect(rows.map((r) => [r.id, r.subtitle])).toEqual([["papers/paper.pdf", "papers"]]);
  expect(must(rows[0]).actions.map((a) => a.id)).toEqual(["place", "unpin", "spot", "addPlace"]);
  expect(JSON.stringify(rows)).not.toMatch(/Durable|"y"/); // nothing of the spot is in the entry

  // The person reads on and zooms in; going back puts the zoom and the point back.
  await act(async () => { must(stub.props).onZoom(2); });
  await flush();
  expect(stub.props?.view.zoom).toBe(2);
  stub.scrollToPage.mockClear();
  expect(await command("action", { id: "papers/paper.pdf", action: "place" })).toEqual({ done: true, found: "exact" });
  expect(stub.props?.view).toMatchObject({ fit: "width", zoom: 1 });
  expect(stub.scrollToPage).toHaveBeenLastCalledWith(3, { y: 0.5, x: 0.2 });
  expect(stub.props?.view.page).toBe(3);

  // Remember this spot keeps a new one; Unpin ends the place and its spot.
  stub.at = { page: 5, y: 0.1 };
  await press("Remember this spot");
  expect(kept()?.pins[0]?.spot).toMatchObject({ page: 5, y: 0.1 });
  expect(fx.toasts.at(-1)).toMatch(/^Mini will bring you back to page 5 of /);
  await press("Unpin from the sidebar");
  expect(kept()?.pins).toEqual([]);
  expect(lastRows()).toEqual([]);
}, 30_000);

it("ignores an old PDF pin control as soon as its workspace changes", async () => {
  await open("papers/paper.pdf");
  await more();
  const oldControl = must(item("Pin to the sidebar"));
  await act(() => {
    fx.workspace = "ws-b";
    oldControl.click();
  });
  await flush();
  expect(kept()).toBeUndefined();
  expect(kvHost.data.has(`ws-b|${placesKey("ws-b")}`)).toBe(false);
  expect(sidebar.set).not.toHaveBeenCalled();
  expect(fx.toasts).toEqual([]);
  fx.workspace = "ws-a";
  await press("Pin to the sidebar");
  expect(kept()?.pins).toMatchObject([{ path:"papers/paper.pdf" }]);
});


it("keeps a new workspace's pin controls unknown until rereading its saved places", async () => {
  const path = "papers/paper.pdf", a = "ws-a", b = "ws-b", aKey = placesKey(a), bKey = placesKey(b);
  const aPins = { v: 1, pins: [{ path, title: "A's PDF", at: 1 }] };
  const bPins = { v: 1, pins: [] };
  kvHost.data.set(`${a}|${aKey}`, aPins);
  kvHost.data.set(`${b}|${bKey}`, bPins);
  await act(async () => { must(fx.listeners.get("context"))({} as never); });
  await vi.waitFor(() => expect(lastRows().map(r => r.id)).toEqual([path]));
  await open(path);
  await more();
  expect(item("Unpin from the sidebar")).toBeDefined();
  expect(item("Remember this spot")).toBeDefined();

  const get = must(kvHost.get.getMockImplementation());
  let fail!: (error: Error) => void;
  let finish!: (value: unknown) => void;
  const first = new Promise<unknown>((_resolve, reject) => { fail = reject; });
  const retry = new Promise<unknown>(resolve => { finish = resolve; });
  let reads = 0;
  kvHost.get.mockImplementation((key, ws) => {
    if (key !== bKey || ws !== b) return get(key, ws);
    reads++;
    return reads === 1 ? first : retry;
  });
  // (What is kept about the file itself, home/, is another key.)
  const pinWrites = () => kvHost.set.mock.calls.filter(([key]) => key === aKey || key === bKey).length;
  const writes = pinWrites();
  const published = sidebar.set.mock.calls.length;
  const noPinControl = () => {
    expect(item("Pin to the sidebar")).toBeUndefined();
    expect(item("Unpin from the sidebar")).toBeUndefined();
    expect(item("Remember this spot")).toBeUndefined();
    expect(item("Keep another place")).toBeUndefined();
  };
  try {
    await act(() => { fx.workspace = b; must(fx.listeners.get("context"))({} as never); });
    await open(path);
    if (!host.querySelector('[role="menu"]')) await more();
    const generation = stub.props?.gen;
    expect(generation).toBeDefined();
    expect(reads).toBe(1);
    noPinControl();
    expect(item("Checking saved places")).toBeDefined();
    expect(item("Retry reading saved places")).toBeUndefined();

    await act(async () => { fail(new Error("Temporary saved-place read failure")); await first.catch(() => {}); });
    await vi.waitFor(() => expect(item("Retry reading saved places")).toBeDefined());
    noPinControl();
    expect(sidebar.set.mock.calls).toHaveLength(published);
    const button = must(item("Retry reading saved places"));
    await act(() => { button.click(); button.click(); });
    expect(reads).toBe(2);
    noPinControl();

    await act(async () => { finish(bPins); await retry; });
    await vi.waitFor(() => expect(item("Pin to the sidebar")).toBeDefined());
    expect(reads).toBe(2);
    expect(item("Unpin from the sidebar")).toBeUndefined();
    expect(item("Remember this spot")).toBeUndefined();
    expect(item("Retry reading saved places")).toBeUndefined();
    expect(stub.props?.gen).toBe(generation);
    expect(sidebar.set.mock.calls).toHaveLength(published);
    expect(pinWrites()).toBe(writes);
    expect(kvHost.data.get(`${a}|${aKey}`)).toEqual(aPins);
    expect(kvHost.data.get(`${b}|${bKey}`)).toEqual(bPins);
  } finally {
    fail(new Error("End of fixture"));
    finish(bPins);
    await first.catch(() => {});
    kvHost.get.mockImplementation(get);
  }
});

it.each(["saved after a workspace switch", "failed after opening a different PDF"])("does not show an old pin notice when the save %s", async (outcome) => {
  await open("papers/paper.pdf");
  const save = must(kvHost.set.getMockImplementation());
  const calls = kvHost.set.mock.calls.length;
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => { finish = resolve; });
  const success = outcome.startsWith("saved");
  kvHost.set.mockImplementationOnce(async (...args) => {
    await wait;
    if (!success) throw new Error("Fixture pin write failed");
    await save(...args);
  });
  try {
    await press("Pin to the sidebar");
    await vi.waitFor(() => expect(kvHost.set.mock.calls.length).toBe(calls + 1));
    if (success) {
      fx.workspace = "ws-b";
      await act(() => { fx.listeners.get("context")?.({} as never); });
    } else {
      await open("other.pdf");
      await vi.waitFor(() => expect(stub.props?.doc?.numPages).toBe(2));
    }
  } finally {
    finish();
    await flush();
  }
  expect(kept()?.pins.map((p) => p.path)).toEqual(success ? ["papers/paper.pdf"] : undefined);
  expect(fx.toasts).toEqual([]);
  expect(host.textContent).not.toContain("Fixture pin write failed");
});

it("coalesces repeated Pin clicks while saving and lets a later Unpin through", async () => {
  await open("papers/paper.pdf");
  await more();
  const pin = must(item("Pin to the sidebar"));
  const save = must(kvHost.set.getMockImplementation());
  const calls = kvHost.set.mock.calls.length;
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => { finish = resolve; });
  kvHost.set.mockImplementationOnce(async (...args) => { await wait; await save(...args); });
  try {
    await act(() => { pin.click(); pin.click(); });
    await vi.waitFor(() => expect(kvHost.set.mock.calls.length).toBe(calls + 1));
  } finally {
    finish();
    await flush();
  }
  expect(kvHost.set.mock.calls.length).toBe(calls + 1);
  expect(fx.toasts.filter((n) => n.startsWith("Pinned "))).toHaveLength(1);
  await press("Unpin from the sidebar");
  expect(kept()?.pins).toEqual([]);
  expect(kvHost.set.mock.calls.length).toBe(calls + 2);
});

it.each([
  { v:2, pins:[{ path:"other.pdf", title:"Existing", at:1 }], newerField:"keep this" },
  { v:1, pins:{ backup:"keep this" } },
])("keeps an unreadable or newer saved PDF-place record untouched: %j", async saved => {
  const key = `ws-a|${placesKey("ws-a")}`;
  kvHost.data.set(key, structuredClone(saved));
  await open("papers/paper.pdf");
  const writes = kvHost.set.mock.calls.length;
  const publications = sidebar.set.mock.calls.length;
  await press("Pin to the sidebar");
  await flush();
  expect(kvHost.data.get(key)).toEqual(saved);
  expect(host.textContent).toContain("Existing saved places could not be read. Nothing was changed.");
  expect(kvHost.set.mock.calls).toHaveLength(writes);
  expect(sidebar.set.mock.calls).toHaveLength(publications);
  expect(fx.toasts).toEqual([]);
  const other = { path:"other.pdf", title:"Existing", at:1 };
  kvHost.data.set(key, {v:1, pins:[other]});
  await press("Pin to the sidebar");
  await vi.waitFor(() => expect(kept()?.pins.map(p => p.path)).toEqual(["other.pdf","papers/paper.pdf"]));
  expect(kvHost.set.mock.calls).toHaveLength(writes + 1);
});

it("does not replace a different PDF pin saved by another Reader pane", async () => {
  await open("papers/paper.pdf");
  const key = placesKey("ws-a");
  const shared = kvHost as typeof kvHost & { compareExchange?: (k:string,expected:unknown,next:unknown,ws?:string) => Promise<boolean> };
  const initial = must(kvHost.set.getMockImplementation());
  const other = { path:"other.pdf", title:"Other", at:1 };
  let raced = false;
  const race = (k: string) => {
    if (!raced && k===key) { raced=true; shared.data.set(`ws-a|${key}`,{ v:1,pins:[other] }); }
  };
  shared.set.mockClear().mockImplementation(async (k,v,ws) => { race(k); await initial(k,v,ws); });
  const swap = vi.fn(async (k,expected,value,ws) => {
    expect(ws).toBe("ws-a");
    race(k);
    if (JSON.stringify(shared.data.get(`${ws}|${k}`)) !== JSON.stringify(expected)) return false;
    await initial(k,value,ws);
    return true;
  });
  shared.compareExchange = swap;
  try {
    await press("Pin to the sidebar");
    expect(kept()?.pins.map(p => p.path).sort()).toEqual(["other.pdf","papers/paper.pdf"]);
    expect(swap).toHaveBeenCalledTimes(2);
    expect(shared.set.mock.calls.filter(([k]) => k===key)).toEqual([]);
    expect(lastRows().map(r => r.id).sort()).toEqual(["other.pdf","papers/paper.pdf"]);
  } finally { delete shared.compareExchange; shared.set.mockImplementation(initial); }
});

it("goes back to the exact point in a pinned PDF that was not open, after it opens at its remembered page", async () => {
  await open("papers/paper.pdf");
  stub.at = { page: 2, y: 0.75 };
  await press("Pin to the sidebar");
  await open("other.pdf");
  stub.scrollToPage.mockClear();
  await backInAnother("papers/paper.pdf");
  // The page view's own opening jump comes first; the spot is the last word.
  expect(stub.scrollToPage).toHaveBeenLastCalledWith(2, { y: 0.75 });
  expect(stub.props?.view.page).toBe(2);
  expect(fx.toasts.at(-1)).toMatch(/^Pinned /); // nothing to say when the spot is exact
}, 30_000);

it("keeps the current PDF open when a different PDF’s saved spot cannot be read", async () => {
  await open("papers/paper.pdf");
  stub.at = { page:2, y:0.75 };
  await press("Pin to the sidebar");
  await open("other.pdf");
  const current = stub.props?.doc;
  expect(current?.numPages).toBe(2);
  kvHost.get.mockRejectedValueOnce(new Error("Fixture spot read failed"));
  stub.scrollToPage.mockClear();
  const args = { id:"papers/paper.pdf", action:"place" };
  expect(await command("action",args)).toEqual({ done:false });
  expect(stub.props?.doc).toBe(current);
  expect(stub.scrollToPage).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Could not read the saved spot");
  await backInAnother(args.id);
  expect(stub.props?.doc?.numPages).toBe(5);
  expect(stub.scrollToPage).toHaveBeenLastCalledWith(2,{ y:0.75 });
},30_000);

it("says plainly when the PDF changed, and goes to the page that still holds the kept words", async () => {
  await open("papers/paper.pdf");
  await textRead();
  stub.at = { page: 3, y: 0.6 };
  await press("Pin to the sidebar");
  await open("other.pdf");
  // A page is added at the front: the kept page is page 4 now.
  fx.disk.set("papers/paper.pdf", { bytes: synthPdf([page(0), ...PAPER]), mtime: 2000 });
  stub.scrollToPage.mockClear();
  await backInAnother("papers/paper.pdf");
  expect(stub.scrollToPage).toHaveBeenLastCalledWith(4, { y: 0 });
  expect(fx.toasts.at(-1)).toBe("This PDF changed since you kept your spot. Your page is now page 4, so it opens at its top.");
  await vi.waitFor(() => expect(lastRows()[0]?.subtitle).toBe("Changed since your spot · papers"));
  expect(must(lastRows()[0]).actions.map((a) => a.id)).toEqual(["place", "unpin", "spot", "forgetSpot"]);
  // The document itself was only read: nothing was written to the disk or through any action but the reading position.
  expect(fx.calls.map((c) => c.id).filter((id) => !/^reader\.(library\.list|progress\.save|prefs\.(get|save))\.v1$/.test(id))).toEqual([]);
  expect(await command("action", { id: "papers/paper.pdf", action: "forgetSpot" })).toEqual({ done: true });
  expect(kept()?.pins[0]?.spot).toBeUndefined();
  expect(must(lastRows()[0]).actions.map((a) => a.id)).toEqual(["unpin", "spot"]);
}, 30_000);

it("opens a pinned PDF from its row, marks one that left the folder, and gives the Agent no way to the places", async () => {
  await open("papers/paper.pdf");
  await press("Pin to the sidebar");
  await open("other.pdf");
  // The PDF shown here stays: Mini opens the pinned one in a view of its own.
  const shown = stub.props?.gen;
  expect(await command("activate", { id: "papers/paper.pdf" })).toEqual({ another: { path: "papers/paper.pdf" } });
  expect(stub.props?.gen).toBe(shown);
  await press("Close PDF");
  expect(await command("activate", { id: "papers/paper.pdf" })).toEqual({ opened: true });
  expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready");
  fx.disk.delete("papers/paper.pdf");
  await act(async () => { must(fx.listeners.get("context"))({} as never); });
  await flush();
  expect(lastRows()[0]?.subtitle).toBe("Not in the folder now · papers");
  // seam.* commands, file.bring, selection.words and selection.add come only from the shell (no manifest declares them, CONTRACT section 5), so the Agent cannot call them.
  expect(fx.handled.every((id) => (/^(reader|seam)\./.test(id) || id === "file.bring" || id === "selection.words" || id === "selection.add"))).toBe(true);
  expect(fx.handled.some((id) => /place|pin|spot/i.test(id))).toBe(false);
}, 30_000);

it("keeps more places in one PDF, each its own way back, and forgetting one or unpinning can be undone", async () => {
  await open("papers/paper.pdf");
  expect(item("Keep another place in this PDF")).toBeUndefined(); // only once the PDF is pinned with a spot
  stub.at = { page: 2, y: 0.25 };
  await press("Pin to the sidebar");
  // A second place on the same page as the first is refused with why; further down it is another place.
  await press("Keep another place in this PDF");
  expect(must(kept()?.pins[0]).spot).toMatchObject({ page: 2 });
  expect((must(kept()?.pins[0]) as { more?: unknown[] }).more).toBeUndefined();
  stub.at = { page: 4, y: 0.6 };
  await press("Keep another place in this PDF");
  expect(fx.toasts.at(-1)).toMatch(/^Mini will bring you back here too, as .*, page 4$/);
  let actions = must(lastRows()[0]).actions;
  const back = must(actions.find((a) => a.id.startsWith("place:")));
  expect(back.label).toMatch(/^Back to .*, page 4$/);
  const id = back.id.slice("place:".length);
  // From the row's menu too, at another page; the same place twice keeps nothing new.
  stub.at = { page: 5, y: 0.1 };
  expect(await command("action", { id: "papers/paper.pdf", action: "addPlace" })).toMatchObject({ done: true });
  await expect(command("action", { id: "papers/paper.pdf", action: "addPlace" })).rejects.toMatchObject({ code: "conflict" });
  actions = must(lastRows()[0]).actions;
  expect(actions.filter((a) => a.id.startsWith("place:"))).toHaveLength(2);

  // Going back to the page 4 place from another PDF opens this one there, at the point and the zoom.
  await open("other.pdf");
  stub.scrollToPage.mockClear();
  await backInAnother("papers/paper.pdf", `place:${id}`);
  expect(stub.scrollToPage).toHaveBeenLastCalledWith(4, { y: 0.6 });

  // Forgetting it keeps it a minute: Mini's Undo brings it back.
  expect(await command("action", { id: "papers/paper.pdf", action: `forgetPlace:${id}` })).toEqual({ done: true });
  expect(must(lastRows()[0]).actions.some((a) => a.id === `place:${id}`)).toBe(false);
  expect(await command("action", { id: "papers/paper.pdf", action: `restorePlace:${id}` })).toEqual({ done: true });
  expect(must(lastRows()[0]).actions.some((a) => a.id === `place:${id}`)).toBe(true);

  // Unpinning answers with Undo; Undo pins it again with its first spot and both more places.
  const before = structuredClone(must(kept()?.pins[0]));
  expect(await command("action", { id: "papers/paper.pdf", action: "unpin" })).toEqual({ done: true, undo: "undoPlace" });
  expect(lastRows()).toEqual([]);
  expect(await command("action", { id: "papers/paper.pdf", action: "undoPlace" })).toEqual({ done: true });
  expect(kept()?.pins[0]).toEqual(before);
  expect(fx.toasts.at(-1)).toMatch(/^Pinned .* to the sidebar again$/);
  // Only once: a second Undo has nothing to bring back.
  await expect(command("action", { id: "papers/paper.pdf", action: "undoPlace" })).rejects.toMatchObject({ code: "conflict" });
  // The document was only read, never written.
  expect(fx.calls.map((c) => c.id).filter((c) => !/^reader\.(library\.list|progress\.save|prefs\.(get|save))\.v1$/.test(c))).toEqual([]);
}, 30_000);

it("does not open a different PDF from an obsolete named place", async () => {
  await open("papers/paper.pdf");
  stub.at = { page:2, y:0.25 };
  await press("Pin to the sidebar");
  stub.at = { page:4, y:0.6 };
  await press("Keep another place in this PDF");
  const oldAction = must(must(lastRows()[0]).actions.find(a => a.id.startsWith("place:"))).id;
  await open("other.pdf");
  expect(await command("action", { id:"papers/paper.pdf", action:`forgetPlace:${oldAction.slice(6)}` })).toEqual({done:true});
  stub.scrollToPage.mockClear();
  const writes = kvHost.set.mock.calls.length;
  const stale = await command("action", { id:"papers/paper.pdf", action:oldAction });
  expect(stub.props?.doc?.numPages).toBe(2);
  expect(stale).toEqual({done:false});
  expect(stub.scrollToPage).not.toHaveBeenCalled();
  expect(kvHost.set.mock.calls).toHaveLength(writes);
  expect(fx.toasts.at(-1)).toBe("This place is no longer kept in this PDF.");
  expect(await command("action", { id:"papers/paper.pdf", action:`restorePlace:${oldAction.slice(6)}` })).toEqual({done:true});
  await backInAnother("papers/paper.pdf", oldAction);
  expect(stub.props?.doc?.numPages).toBe(5);
  expect(stub.scrollToPage).toHaveBeenLastCalledWith(4, {y:0.6});
});

it("a PDF from the computer is not a place", async () => {
  await act(async () => {
    const input = must(host.querySelector<HTMLInputElement>('input[type="file"]'));
    Object.defineProperty(input, "files", { value: [new File([synthPdf(2).slice().buffer as ArrayBuffer], "local.pdf", { type: "application/pdf" })], configurable: true });
    input.dispatchEvent(new Event("change"));
  });
  await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 });
  await more();
  expect(item("Pin to the sidebar")).toBeUndefined();
}, 30_000);

it("lights the words selected as the spot was kept on going back, only with Gravity on, and the person's key ends it", async () => {
  await open("papers/paper.pdf");
  const words: PageRect = { page: 3, x: 0.1, y: 0.4, w: 0.6, h: 0.05, rot: 0 };
  stub.at = { page: 3, y: 0.3 };
  stub.picked = words;
  await press("Pin to the sidebar");
  expect(kept()?.pins[0]?.spot).toMatchObject({ page: 3, y: 0.3, lit: words });
  expect(JSON.stringify(lastRows())).not.toMatch(/"lit"|0\.4/); // nothing of it is in the entry

  // Off: going back moves the view and lights nothing.
  expect(await command("action", { id: "papers/paper.pdf", action: "place" })).toEqual({ done: true, found: "exact" });
  expect(stub.light).not.toHaveBeenCalled();

  // On (the shell's word): going back lights the words, and the person's own key ends it at once.
  gravityLab.set(true); // in Mini, main.tsx follows the shell's labs.gravity word (placeLight.test.ts)
  expect(await command("action", { id: "papers/paper.pdf", action: "place" })).toEqual({ done: true, found: "exact" });
  expect(stub.scrollToPage).toHaveBeenLastCalledWith(3, { y: 0.3 });
  expect(stub.light).toHaveBeenLastCalledWith(words);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "j" }));
  expect(stub.light).toHaveBeenLastCalledWith(null);

  // A spot kept with nothing selected is only where the view was: nothing to light.
  stub.picked = null;
  stub.at = { page: 4, y: 0.1 };
  await press("Remember this spot");
  expect(kept()?.pins[0]?.spot?.lit).toBeUndefined();
  stub.light.mockClear();
  await command("action", { id: "papers/paper.pdf", action: "place" });
  expect(stub.light).not.toHaveBeenCalled();
}, 30_000);

it("tells the shell how far through a pinned PDF its spot is, only with Gravity on, and never the page or the words", async () => {
  type Spots = { type?: string; marks?: { row: string; place: string | null; at: number }[] };
  const posted = vi.spyOn(window, "postMessage");
  const spots = () => posted.mock.calls.map((c) => c[0] as Spots).filter((m) => m?.type === "gravity.spots").map((m) => m.marks);
  try {
    await open("papers/paper.pdf");
    stub.at = { page: 3, y: 0.5 };
    await press("Pin to the sidebar");
    expect(spots()).toEqual([]); // the lab is off: nothing is said

    // On (the shell's word): page 3 of 5, halfway down it, is halfway through the PDF.
    await act(async () => { gravityLab.set(true); });
    expect(spots()).toEqual([[{ row: "papers/paper.pdf", place: null, at: 0.5 }]]);
    stub.at = { page: 5, y: 0 };
    await press("Remember this spot");
    expect(spots().at(-1)).toEqual([{ row: "papers/paper.pdf", place: null, at: 0.8 }]);
    expect(JSON.stringify(spots())).not.toMatch(/Durable|"page"|zoom/);

    // Off again: the shell is told once that there is nothing.
    await act(async () => { gravityLab.set(false); });
    expect(spots().at(-1)).toEqual([]);
    expect(spots()).toHaveLength(3);
  } finally { posted.mockRestore(); }
}, 30_000);

it("opens the PDF as usual when a view that once went back to a place is started again later", async () => {
  await open("papers/paper.pdf");
  stub.at = { page: 4, y: 0.6 };
  await press("Pin to the sidebar");
  await act(async () => { render(null, host); });
  stub.scrollToPage.mockClear();
  fx.params = { path: "papers/paper.pdf", place: { at: Date.now() - 3_600_000 } };
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 });
  await flush();
  expect(stub.scrollToPage).not.toHaveBeenCalledWith(4, { y: 0.6 }); // the page it was left on, as any PDF opens
});

it("opens the PDF even when the place can't be read in the view opened for it", async () => {
  await open("papers/paper.pdf");
  await press("Pin to the sidebar");
  await open("other.pdf");
  await act(async () => { render(null, host); });
  fx.params = { path: "papers/paper.pdf", place: { at: Date.now(), more: "gone" } };
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.querySelector(".reader")?.getAttribute("data-status")).toBe("ready"), { timeout: 10_000 });
  await vi.waitFor(() => expect(fx.toasts.at(-1)).toBe("This place is no longer kept in this PDF."));
  await vi.waitFor(() => expect(host.querySelector<HTMLElement>(".reader")?.textContent).toContain("paper"));
  await vi.waitFor(() => expect(stub.props?.doc?.numPages).toBe(5));
});
