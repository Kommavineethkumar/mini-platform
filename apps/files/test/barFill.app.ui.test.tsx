// @vitest-environment happy-dom
// The bar knows the pane, filled in from the pane (CONTRACT § 5), in Files' own view: with Files open on the workspace and its
// first file previewed, the bar's ask is answered with that file for a one-file action and nothing for the workspace folder,
// and answering reads, writes or stores nothing.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { contentHash } from "../src/core";

type FillHandler = (req: { action: string; fields: readonly string[] }) => unknown;
const entry = (path: string, kind = "file") => ({ path, name: path.split("/").at(-1) ?? path, kind, size: 11, mtime: 1, hidden: false, blocked: false });
const api = vi.hoisted(() => ({
  list: vi.fn(), recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] as string[] })),
  read: vi.fn(), checkpoints: vi.fn(async () => ({ checkpoints: [] })), search: vi.fn(async () => ({ results: [] })),
  diff: vi.fn(), restore: vi.fn(), createCheckpoint: vi.fn(), write: vi.fn(), create: vi.fn(), rename: vi.fn(),
  addBookmark: vi.fn(), removeBookmark: vi.fn(),
}));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error).message) }));
const bar = vi.hoisted(() => ({ fill: null as null | FillHandler, off: vi.fn() }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "w" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
    ui: { setTitle: () => {}, toast: vi.fn() }, intents: { send: vi.fn() },
    bar: { onPreview: () => () => {}, onFill: (h: FillHandler) => { bar.fill = h; return bar.off; } },
  },
}));
api.list.mockImplementation(async () => ({ path: "", entries: [entry("README.md"), entry("notes.md"), entry("docs", "dir")] }));
api.read.mockImplementation(async () => ({ path: "README.md", size: 16, preview: { kind: "markdown", content: "# Welcome\nhello\n", outline: ["Welcome"], size: 16 }, revision: contentHash("# Welcome\nhello\n") }));

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
const { App } = await import("../src/App");
const host = document.createElement("div");
document.body.append(host);
afterEach(async () => { await act(async () => { render(null, host); }); vi.clearAllMocks(); });

it("fills a one-file action with the file open, nothing for the workspace folder, and touches nothing", async () => {
  await act(async () => { render(<App />, host); });
  for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
  expect(host.textContent).toContain("hello");
  expect(bar.fill).toBeTypeOf("function");
  const ask = (action: string, fields: string[]) => bar.fill?.({ action, fields });
  expect(ask("files.checkpoint.create.v1", ["path", "label"])).toEqual({ path: { value: "README.md", label: "“README.md”, the file open in this pane" } });
  expect(ask("files.rename.v1", ["path", "name"])).toEqual({ path: { value: "README.md", label: "“README.md”, the file open in this pane" } });
  expect(ask("files.bookmark.add.v1", ["path"])).toBeNull();
  expect(ask("files.checkpoint.restore.v1", ["id"])).toBeNull();
  for (const fn of [api.write, api.create, api.rename, api.restore, api.createCheckpoint, api.addBookmark, api.removeBookmark, api.diff]) expect(fn).not.toHaveBeenCalled();
  expect(api.read).toHaveBeenCalledTimes(1);
  await act(async () => { render(null, host); });
  expect(bar.off).toHaveBeenCalledTimes(1);
});
