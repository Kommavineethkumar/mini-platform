// @vitest-environment happy-dom
// Every PDF open in the Reader is a sidebar row (src/useOpenPdfs.ts): a press on another row leaves the PDF shown here alone, a
// close goes back to the start screen unless a comment would be lost, a pinned PDF has its pin's row only, and a row stays in
// the workspace it was made in.
import type { SidebarEntry } from "@mini/types";
import type { PdfDocument } from "../src/pdf";
import type { ReviewPanelProps } from "../src/ReviewPanel";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";

const fx = vi.hoisted(() => ({
  listeners: new Map<string, Set<(data: never) => void>>(),
  workspace: "ws-a",
  disk: new Set<string>(),
  toasts: [] as string[],
  kv: new Map<string, unknown>(),
  rows: new Map<string, Map<string, SidebarEntry>>(),
  commands: new Map<string, Set<(args: { id: string; action?: string }) => unknown>>(),
  params: {} as Record<string, unknown>,
  beside: [] as unknown[],
  library: [] as { path: string; title: string; page: number; pages: number; progress: number }[],
}));
const bar = (ws = fx.workspace) => { const b = fx.rows.get(ws) ?? new Map<string, SidebarEntry>(); fx.rows.set(ws, b); return b; };
vi.mock("@mini/sdk", () => {
  const listen = <T,>(map: Map<string, Set<T>>, name: string, fn: T) => {
    const set = map.get(name) ?? new Set<T>();
    map.set(name, set.add(fn));
    return () => { set.delete(fn); };
  };
  const strip = (p: string) => p.replace(/^\$\{workspace\}\//, "");
  const file = (p: string) => { if (!fx.disk.has(strip(p))) throw Object.assign(new Error("not found"), { code: "not_found" }); };
  return {
    mini: {
      get context() { return { workspace: fx.workspace }; }, theme: "light",
      get view() { return { params: fx.params, slot: "full-page", instance: "v1" }; },
      on: (name: string, fn: (data: never) => void) => listen(fx.listeners, name, fn),
      handle: () => () => {}, ui: { setTitle: () => {}, toast: (t: string) => { fx.toasts.push(t); }, besideItem: (item: unknown) => { fx.beside.push(item); return () => {}; } }, intents: { initial: () => null },
      typed: () => ({ call: async (id: string) => (id === "reader.library.list.v1" ? { documents: fx.library } : id === "reader.prefs.get.v1" ? { prefs: { view: "page" } } : {}) }),
      fs: {
        stat: async (p: string) => { file(p); return { kind: "file", size: 4, mtime: 1 }; },
        read: async (p: string) => { file(p); return Buffer.from("%PDF").toString("base64"); },
      },
      kv: { get: async (k: string, ws?: string) => fx.kv.get(`${ws}|${k}`), set: async (k: string, v: unknown, ws?: string) => { fx.kv.set(`${ws}|${k}`, structuredClone(v)); } },
      sidebar: {
        list: async () => structuredClone([...bar().values()]),
        // As the host: an owner not named is kept, an empty one is cleared.
        upsert: async (rows: SidebarEntry[]) => {
          for (const r of rows) {
            const { ownerInstance = bar().get(r.id)?.ownerInstance, ...rest } = r;
            bar().set(r.id, { ...rest, ...(ownerInstance ? { ownerInstance } : {}) });
          }
          return rows.length;
        },
        remove: async (ids: string[]) => { for (const id of ids) bar().delete(id); return ids.length; },
        set: async () => { throw new Error("this would take the open rows away"); },
        on: (name: string, fn: (args: { id: string; action?: string }) => unknown) => listen(fx.commands, name, fn),
      },
    },
  };
});
vi.mock("../src/view/PageScroller", () => ({ PageScroller: () => <p>Pages</p> }));
vi.mock("../src/ReviewPanel", () => ({
  ReviewPanel: (p: ReviewPanelProps) => <button type="button" onClick={() => { if (p.unsent) p.unsent.current = !p.unsent.current; }}>Write or discard</button>,
}));
vi.mock("../src/pdf", async (load) => ({
  ...await load<typeof import("../src/pdf")>(),
  openPdf: async () => ({
    numPages: 3, getMetadata: async () => ({ info: {} }), getOutline: async () => null, destroy: async () => {},
    getPage: async () => ({ getViewport: () => ({ width: 600, height: 800 }), getTextContent: async () => ({ items: [], styles: {} }), cleanup: () => {} }),
  }) as unknown as PdfDocument,
}));

const host = document.createElement("div");
const settle = (ms = 200) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const tell = (name: string, v: unknown) => act(async () => { for (const fn of [...fx.listeners.get(name) ?? []]) fn(v as never); });
/** A sidebar command as the SDK answers it: every listener is asked, the first answer counts. */
async function command(name: string, id = "", action?: string): Promise<unknown> {
  let out: unknown;
  await act(async () => {
    for (const fn of [...fx.commands.get(name) ?? []]) { const r = await fn({ id, ...(action ? { action } : {}) }); if (out === undefined) out = r; }
  });
  await settle();
  return out;
}
const open = async (path: string) => { await tell("command", { name: "view.params", args: { path } }); await settle(); };
const status = () => host.querySelector(".reader")?.getAttribute("data-status");
const label = () => host.querySelector("main")?.getAttribute("aria-label");
const said = (ws?: string) => [...bar(ws).values()].map((r) => [r.id, r.state?.active ? r.ownerInstance : r.ownerInstance ?? "-"]);
async function menu(text: string) {
  const button = (t: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
  if (!host.querySelector('[role="menu"]')) await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.click(); });
  await act(async () => { button("More…")?.click(); });
  const it = button(text);
  if (!it) throw new Error(`no ${text}`);
  await act(async () => { it.click(); });
  await settle();
}
const mount = async () => { await act(async () => { render(<App />, host); }); await settle(); };

beforeEach(async () => {
  fx.workspace = "ws-a"; fx.params = {}; fx.library = []; fx.toasts.length = 0;
  fx.kv.clear(); fx.rows.clear(); fx.disk = new Set(["papers/a.pdf", "b.pdf", "c.pdf"]);
  document.body.append(host);
  await mount();
});
afterEach(async () => {
  // The session lives for the module: the next test starts with nothing open.
  if (status() === "ready") await menu("Close PDF");
  await act(async () => { render(null, host); });
  host.remove(); fx.listeners.clear(); fx.commands.clear();
});

it("adds a row for each PDF opened here, and only the one shown has this view", async () => {
  await open("papers/a.pdf");
  expect(bar().get("open:papers/a.pdf")).toMatchObject({ title: "a", subtitle: "papers", state: { active: true }, ownerInstance: "v1" });
  await open("b.pdf");
  expect(said()).toEqual([["open:papers/a.pdf", "-"], ["open:b.pdf", "v1"]]);
});

it("answers a press on another row, and the plus, with a view of their own while a PDF is open", async () => {
  await open("papers/a.pdf");
  await open("b.pdf");
  expect(await command("activate", "open:papers/a.pdf")).toEqual({ another: { path: "papers/a.pdf" } });
  expect(await command("create")).toEqual({ another: {} });
  expect(await command("activate", "open:b.pdf")).toEqual({ opened: true });
  expect(label()).toBe("b, pages");
});

it("opens a row at the page it was left at in a view with nothing open", async () => {
  fx.library = [{ path: "b.pdf", title: "b", page: 2, pages: 3, progress: 0.5 }];
  expect(await command("create")).toEqual({ ok: true });
  expect(await command("activate", "open:b.pdf")).toEqual({ opened: true });
  expect(label()).toBe("b, pages");
  expect(host.querySelector(".readleft")?.textContent).toContain("67% read");
});

it("goes back to the start screen when the row is closed, and Close PDF takes the row away", async () => {
  await open("papers/a.pdf");
  await open("b.pdf");
  expect(await command("close", "open:papers/a.pdf")).toEqual({ closed: true });
  expect(status()).toBe("ready");
  expect(await command("close", "open:b.pdf")).toEqual({ closed: true });
  expect(status()).toBe("idle");
  expect(said()).toEqual([]);
  await open("c.pdf");
  await menu("Close PDF");
  expect(said()).toEqual([]);
});

it("does not close a PDF while a comment is written and not sent", async () => {
  await open("papers/a.pdf");
  await menu("Share for review…");
  const write = [...host.querySelectorAll("button")].find((b) => b.textContent === "Write or discard");
  await act(async () => { write?.click(); });
  expect(await command("close", "open:papers/a.pdf")).toEqual({ closed: false });
  expect(status()).toBe("ready");
  expect(fx.toasts.at(-1)).toContain("a comment you haven't sent");
  expect(said()).toEqual([["open:papers/a.pdf", "v1"]]);
  await act(async () => { write?.click(); });
  expect(await command("close", "open:papers/a.pdf")).toEqual({ closed: true });
});

it("shows a pinned PDF by its pin's row only, which says this view shows it", async () => {
  await open("papers/a.pdf");
  await menu("Pin to the sidebar");
  expect(said()).toEqual([["papers/a.pdf", "v1"]]);
  await open("b.pdf");
  expect(said()).toEqual([["papers/a.pdf", "-"], ["open:b.pdf", "v1"]]);
  expect(await command("activate", "papers/a.pdf")).toEqual({ another: { path: "papers/a.pdf" } });
  expect(label()).toBe("b, pages");
  await open("papers/a.pdf");
  expect(said()).toEqual([["papers/a.pdf", "v1"], ["open:b.pdf", "-"]]);
  // Pinned or from the computer, what is shown here is not replaced by a press.
  expect(await command("activate", "open:b.pdf")).toEqual({ another: { path: "b.pdf" } });
  await menu("Unpin from the sidebar");
  await settle();
  expect(said().sort()).toEqual([["open:b.pdf", "-"], ["open:papers/a.pdf", "v1"]]);
});

it("has no row for a PDF from the computer, and keeps it when a row is pressed", async () => {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("no file input");
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["%PDF"], "mine.pdf", { type: "application/pdf" })] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  expect(label()).toBe("mine, pages");
  expect(said()).toEqual([]);
  expect(await command("activate", "open:b.pdf")).toEqual({ another: { path: "b.pdf" } });
  expect(label()).toBe("mine, pages");
});

it("takes the row of a PDF away when its file is gone", async () => {
  bar().set("open:gone.pdf", { id: "open:gone.pdf", kind: "item", title: "gone", lastActiveAt: 1 });
  expect(await command("activate", "open:gone.pdf")).toEqual({ opened: false });
  expect(said()).toEqual([]);
  // The view is not kept by a PDF that would not open.
  expect(await command("activate", "open:b.pdf")).toEqual({ opened: true });
});

it("keeps rows in the workspace they were made in", async () => {
  await open("papers/a.pdf");
  fx.workspace = "ws-b";
  await tell("context", {});
  await settle();
  expect(status()).toBe("ready");
  expect(said("ws-b")).toEqual([]);
  expect(await command("activate", "open:b.pdf")).toEqual({ another: { path: "b.pdf" } });
  await open("c.pdf");
  expect(said("ws-b")).toEqual([["open:c.pdf", "v1"]]);
  expect(said("ws-a")).toEqual([["open:papers/a.pdf", "v1"]]);
  fx.workspace = "ws-a";
  await tell("context", {});
  await settle();
  expect(said("ws-a")).toEqual([["open:papers/a.pdf", "-"]]);
  expect(said("ws-b")).toEqual([["open:c.pdf", "v1"]]);
});

it("tells Mini which PDF is open, by its path and title, and none once it is closed", async () => {
  await open("papers/a.pdf");
  expect(fx.beside.at(-1)).toEqual({ kind: "document", path: "papers/a.pdf", title: "a" });
  await menu("Close PDF");
  expect(fx.beside.at(-1)).toBeNull();
});
