// @vitest-environment happy-dom
// The bar knows the pane, a dry run in Files' pane (CONTRACT § 5): when the shell asks through `mini.bar.onPreview`, Files
// draws the result in its pane from what it already shows, tells the shell what it drew, takes it away when asked, and
// renames, creates, writes, restores, reads and stores nothing.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { contentHash } from "../src/core";

type Handler = (req: { action: string; input: Record<string, string | number | boolean> }) => { label?: string; end: () => void } | null;
const entry = (path: string, kind = "file") => ({ path, name: path.split("/").at(-1) ?? path, kind, size: 11, mtime: 1, hidden: false, blocked: false });
const api = vi.hoisted(() => ({
  list: vi.fn(), recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] as string[] })),
  read: vi.fn(), checkpoints: vi.fn(async () => ({ checkpoints: [] })), search: vi.fn(async () => ({ results: [] })),
  diff: vi.fn(), restore: vi.fn(), createCheckpoint: vi.fn(), write: vi.fn(), create: vi.fn(), rename: vi.fn(),
  addBookmark: vi.fn(), removeBookmark: vi.fn(),
}));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error).message) }));
const bar = vi.hoisted(() => ({ handler: null as null | Handler, off: vi.fn() }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "w" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
    ui: { setTitle: () => {}, toast: vi.fn() }, intents: { send: vi.fn() },
    bar: { onPreview: (h: Handler) => { bar.handler = h; return bar.off; } },
  },
}));
api.list.mockImplementation(async () => ({ path: "", entries: [entry("README.md"), entry("notes.md"), entry("docs", "dir")] }));
api.read.mockImplementation(async () => ({ path: "README.md", size: 16, preview: { kind: "markdown", content: "# Welcome\nhello\n", outline: ["Welcome"], size: 16 }, revision: contentHash("# Welcome\nhello\n") }));

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
const { App } = await import("../src/App");
const host = document.createElement("div");
document.body.append(host);
afterEach(async () => { await act(async () => { render(null, host); }); vi.clearAllMocks(); });

async function mount() {
  await act(async () => { render(<App />, host); });
  for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
  expect(host.textContent).toContain("hello");
}
const ask = async (action: string, input: Record<string, string | number | boolean>) => {
  let out: ReturnType<Handler> = null;
  await act(async () => { out = bar.handler?.({ action, input }) ?? null; });
  return out as ReturnType<Handler>;
};
const strip = () => host.querySelector(".bar-dry");
const untouched = () => {
  for (const fn of [api.write, api.create, api.rename, api.restore, api.createCheckpoint, api.addBookmark, api.removeBookmark, api.diff]) expect(fn).not.toHaveBeenCalled();
  expect(api.read).toHaveBeenCalledTimes(1); // the first file's own preview, nothing more
};

it("draws a rename on its row and in the strip, answers the bar, and takes it away", async () => {
  await mount();
  expect(bar.handler).toBeTypeOf("function");
  const drawn = await ask("files.rename.v1", { path: "notes.md", name: "ideas.md" });
  expect(drawn?.label).toBe("“notes.md” would be renamed “ideas.md”, in the same folder");
  const row = host.querySelector('.file-row[data-dry-row="touched"]');
  expect(row?.querySelector(".file-name")?.textContent).toBe("notes.md");
  expect(row?.querySelector(".dry-name")?.textContent).toBe("ideas.md");
  expect(strip()?.textContent).toContain("Nothing has run yet.");
  expect(strip()?.querySelector("button, a, input, [tabindex]")).toBeNull();
  await act(async () => { drawn?.end(); });
  expect(strip()).toBeNull();
  expect(host.querySelector("[data-dry-row]")).toBeNull();
  untouched();
});

it("draws a new file as a ghost row nobody can press", async () => {
  await mount();
  const drawn = await ask("files.create.v1", { path: "plan.md", content: "a\nb\n" });
  expect(drawn?.label).toBe("“plan.md” would be created in the workspace folder, with 2 lines");
  const ghost = host.querySelector<HTMLElement>('.dry-ghost[data-dry-row="new"]');
  expect(ghost?.getAttribute("aria-hidden")).toBe("true");
  expect(ghost?.tagName).toBe("DIV");
  expect(ghost?.textContent).toContain("plan.md");
  await act(async () => { drawn?.end(); });
  expect(host.querySelector(".dry-ghost")).toBeNull();
  untouched();
});

it("shows which lines a write to the open file would change", async () => {
  await mount();
  const drawn = await ask("files.write.v1", { path: "README.md", content: "# Welcome\nhello there\n" });
  expect(drawn?.label).toBe("“README.md” would change: 1 line added, 1 taken away");
  const lines = [...host.querySelectorAll(".bar-dry-line")].map((l) => `${l.classList.contains("add") ? "+" : "-"}${l.querySelector("code")?.textContent}`);
  expect(lines).toEqual(["+hello there", "-hello"]);
  expect(strip()?.textContent).toContain("kept as a checkpoint first");
  // The look before the press says what the safety net after it is.
  expect(strip()?.querySelector(".bar-dry-undo")?.textContent).toBe("For 10 minutes, Undo in the bar can put it back from that checkpoint, if nothing else changes it first.");
  untouched();
});

it("does not promise a checkpoint for a write to a file whose existence is unknown", async () => {
  await mount();
  await ask("files.write.v1", { path: "docs/unseen.md", content: "Draft" });
  expect(strip()?.textContent).toContain("If the file already exists, its current contents are kept as a checkpoint first.");
  untouched();
});

it("does not promise a safety checkpoint when the restore may recreate the file", async () => {
  const { BarDryRunView } = await import("../src/BarDryRun");
  await act(async () => { render(<BarDryRunView run={{ kind: "restore", id: "old", path: "docs/unseen.md", knownFile: false, label: "Draft", at: 1, change: null, dirty: false }} />, host); });
  expect(strip()?.textContent).toContain("If the file still exists, its current contents are kept as a checkpoint first.");
  expect(strip()?.textContent).toContain("Undo can't take a recreated file away.");
});

it("says a new file can't be taken away by Undo", async () => {
  await mount();
  await ask("files.create.v1", { path: "plan.md", content: "a\n" });
  expect(strip()?.querySelector(".bar-dry-undo")?.textContent).toBe("For 10 minutes, Undo in the bar can move the new file to Trash, if nothing else changes it first.");
  untouched();
});

it("a newer ask replaces the drawing, and an action Files does not draw answers nothing", async () => {
  await mount();
  await ask("files.rename.v1", { path: "notes.md", name: "ideas.md" });
  await ask("files.bookmark.add.v1", { path: "docs" });
  expect(host.querySelector(".dry-name")).toBeNull();
  expect(strip()?.getAttribute("data-dry")).toBe("bookmark");
  expect(await ask("files.search.v1", { query: "x" })).toBeNull();
  untouched();
});

it("stops listening when Files goes away", async () => {
  await mount();
  await act(async () => { render(null, host); });
  expect(bar.off).toHaveBeenCalled();
});
