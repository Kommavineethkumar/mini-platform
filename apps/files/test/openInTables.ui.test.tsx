// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { previewOf } from "../src/core";
import editor from "../../editor/manifest.json";
import tables from "../../tables/manifest.json";

// The word a host path starts with, as the manifest and the calls write it.
const WS = "${workspace}";

const h = vi.hoisted(() => ({ send: vi.fn(), toast: vi.fn(), files: {} as Record<string, string> }));
vi.mock("../src/api", () => ({ explain: (e: Error) => e.message, api: {
  list: async (path: string) => ({ path, entries: Object.keys(h.files).map((p) => ({ path: p, name: p, kind: "file", size: 9, mtime: 1, hidden: false, blocked: false })) }),
  read: async (path: string) => ({ path, preview: previewOf(path, h.files[path] ?? ""), revision: "r" }), recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }),
} }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, context: { workspace: "one" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  ui: { setTitle: () => {}, toast: h.toast, toastError: h.toast }, fs: { watch: async () => () => {} }, intents: { send: h.send },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

let root: HTMLDivElement;
beforeEach(() => { h.send.mockReset(); h.toast.mockReset(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });
const button = (words: string) => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === words || b.textContent?.trim() === words);
const show = async (name: string, content: string) => {
  h.files = { [name]: content };
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(button(`More for ${name}`)).toBeTruthy());
};
const press = (words: string) => act(async () => { button(words)?.click(); });

it("offers an Excel file to Tables on its empty preview, as the standard open.file intent", async () => {
  h.send.mockResolvedValue({ ok: true, handler: "dev.mini.tables", status: "opened" });
  await show("Budget.xlsx", "PK\0\0");
  await press("Open in Tables");
  expect(h.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.file", data: { path: `${WS}/Budget.xlsx`, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } });
  expect(h.toast).not.toHaveBeenCalled();
});

it("offers a CSV file to Tables in its More menu, and says where to get Tables when nothing answers", async () => {
  h.send.mockResolvedValue({ ok: false, handler: null, status: "none" });
  await show("a.csv", "x,y\n1,2\n");
  expect(button("Open in Tables")).toBeUndefined();
  await press("More for a.csv");
  await press("Open in Tables");
  expect(h.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.file", data: { path: `${WS}/a.csv`, mime: "application/csv" } });
  await vi.waitFor(() => expect(h.toast).toHaveBeenCalledWith("Install Tables from the Library to open this file in Mini"));
});

// The host gives a file to every app whose types or extensions fit (crates/mini-host/src/intents.rs `accepts`); with two, Mini asks.
it.each(["a.csv", "a.tsv"])("sends %s so that Tables fits and the Editor does not, so Mini asks nothing", async (name) => {
  const takes = (app: { intents: { intent: string; types?: string[]; extensions?: string[] }[] }) => {
    const of = app.intents.find((i) => i.intent === "open.file"), mime: string = h.send.mock.calls[0]?.[0].data.mime;
    return !!of?.extensions?.includes(name.split(".")[1] ?? "") || !!of?.types?.some((t) => (t.endsWith("/*") ? mime.startsWith(t.slice(0, -1)) : t === mime));
  };
  h.send.mockResolvedValue({ ok: true, handler: "dev.mini.tables", status: "opened" });
  await show(name, "x,y\n1,2\n");
  await press(`More for ${name}`); await press("Open in Tables");
  expect([tables, editor].map(takes)).toEqual([true, false]);
});

it("offers it on a right-click too, in a menu of about ten rows", async () => {
  h.send.mockResolvedValue({ ok: true, handler: "dev.mini.tables", status: "opened" });
  await show("a.csv", "x,y\n1,2\n");
  await act(async () => { document.querySelector('[data-flip-key="a.csv"]')?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })); });
  const rows = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((r) => r.textContent?.trim());
  expect(rows.slice(0, 3)).toEqual(["Open", "Open in Tables", "Open in Editor"]);
  expect(rows.length).toBeLessThanOrEqual(10);
  await press("Open in Tables");
  expect(h.send).toHaveBeenCalledOnce();
});

it("does not offer it for other files", async () => {
  await show("photo.bin", "a\0b");
  await press("More for photo.bin");
  expect(button("Open in Tables")).toBeUndefined();
});
