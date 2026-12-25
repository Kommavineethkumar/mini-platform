// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App, CURRENT_ID, filesTitle, middleEllipsis, rewindItems } from "../src/App";
import { contentHash, previewOf, RECENT_KEY } from "../src/core";
import { WORKSPACE } from "../src/policy";
import worker, { type FilesActions } from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { moreRow } from "./menus";

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => ({ path: "", entries: [{ path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false }] })),
  recent: vi.fn(async (): Promise<{ items: { id: string }[] }> => ({ items: [] })), bookmarks: vi.fn(async (): Promise<{ bookmarks: string[] }> => ({ bookmarks: [] })),
  read: vi.fn(async (_path: string): Promise<{ path?: string; preview: Record<string, unknown>; revision?: string }> => ({ preview: { kind: "markdown", content: "# Welcome", outline: ["Welcome"], size: 9 }, revision: contentHash("# Welcome") })),
  checkpoints: vi.fn(async (_path?: string) => ({ checkpoints: [] as unknown[] })),
  search: vi.fn(async (): Promise<Pick<FilesActions["files.search.v1"]["output"], "results">> => ({ results: [] })),
  diff: vi.fn(async (id: string): Promise<Omit<FilesActions["files.checkpoint.diff.v1"]["output"], "checkpoint"> & { checkpoint: unknown }> => ({ diff: `--- checkpoint\n+++ current\n-old line from ${id}\n+# Welcome`, checkpoint: { id }, currentExists: true, review: { path: "README.md", currentHash: `reviewed-${id}` } })),
  restore: vi.fn(async (id: string) => ({ restored: true, path: "README.md", checkpointId: id })),
  createCheckpoint: vi.fn(async () => ({})),
  write: vi.fn(async (_path: string, content: string, _expectedRevision: string): Promise<{ path: string; bytes: number; revision?: string }> => ({ path: "README.md", bytes: content.length, revision: contentHash(content) })),
  create: vi.fn(async (path: string) => ({ path, bytes: 0 })),
  rename: vi.fn(async (path: string, name: string): Promise<{ path: string; from: string; trackingIncomplete?: true }> => ({ path: name, from: path })),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error).message) }));
const sdkMocks = vi.hoisted(() => ({ currentWorkspace: "fixture-one", slot: "full-page", contextChanged: undefined as (() => void) | undefined, uiActions: new Map<string, () => Promise<{ focused: boolean }>>(), command: undefined as ((e: { name: string; args?: unknown }) => void) | undefined, setTitle: vi.fn(), send: vi.fn(async () => ({ ok: true, handler: "dev.mini.reader" } as { ok: boolean; handler: string | null; status?: string })), toast: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { get context() { return { workspace: sdkMocks.currentWorkspace }; }, view: { params: {}, get slot() { return sdkMocks.slot; } }, on: (event: string, fn: typeof sdkMocks.command) => {
  if (event === "context") { sdkMocks.contextChanged = fn ? () => fn({ name: "context" }) : undefined; return () => { sdkMocks.contextChanged = undefined; }; }
  if (event !== "command") return () => {}; // the app's own Labs switches listen for "settings"
  sdkMocks.command = fn; return () => { sdkMocks.command = undefined; };
}, handle: (action: string, handler: () => Promise<{ focused: boolean }>) => {
  sdkMocks.uiActions.set(action, handler);
  return () => { if (sdkMocks.uiActions.get(action) === handler) sdkMocks.uiActions.delete(action); };
}, ui: { setTitle: sdkMocks.setTitle, toast: sdkMocks.toast, toastError: sdkMocks.toastError }, intents: { send: sdkMocks.send } } }));
/** Markdown as the open file shows it: a heading without its mark. */
const asPage = (text: string) => text.replace(/^#+ /gm, "");
const must = <T,>(v: T | null | undefined, what = "a value"): T => { if (v == null) throw new Error(`expected ${what}`); return v; };
const host = document.createElement("div");
/** Unfolds the banner stack ("{n} more"), so every notice is on screen. */
const allBanners = async () => {
  const more = host.querySelector<HTMLButtonElement>(".banner-more");
  if (more && more.getAttribute("aria-expanded") !== "true") await act(() => { more.click(); });
};
document.body.append(host);
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
// Some tests give the checkpoint list a lasting reply. Put back the default empty list so a later test
// sees the same replies whether it runs alone or after them.
afterEach(() => { render(null, host); sdkMocks.slot = "full-page"; apiMocks.checkpoints.mockReset(); });

async function mount() {
  await act(async () => { render(<App />, host); });
  await apiMocks.list.mock.results.at(-1)?.value;
  await act(async () => { await Promise.resolve(); });
}

describe("Files view", () => {
  it("opens with a populated workspace list and accessible preview controls", async () => {
    await mount();
    expect(apiMocks.list).toHaveBeenCalled();
    expect(host.textContent).toContain("Workspace");
    expect(host.textContent).toContain("README.md");
    expect(apiMocks.read).toHaveBeenCalledWith("README.md");
    expect(host.textContent).toContain("Welcome");
    expect(moreRow(host, "Open checkpoints")).toBeTruthy();
    expect(host.querySelector('[aria-label="Filter and search workspace files"]')).toBeTruthy();
  });
  it("selects a file and renders the inline preview", async () => {
    await mount();
    const row = [...host.querySelectorAll(".file-row")].find((el) => el.textContent?.includes("README.md")) as HTMLButtonElement;
    await act(async () => { row.click(); await Promise.resolve(); });
    expect(apiMocks.read).toHaveBeenCalledWith("README.md");
    expect(host.textContent).toContain("Welcome");
  });
  it.each([["csv", ",", 251], ["tsv", "\t", 251], ["csv", ",", 250]] as const)(
    "discloses omitted rows only when a %s preview is incomplete (%s, %s rows)",
    async (ext, delimiter, rows) => {
      const path = `table.${ext}`;
      const contents = Array.from({ length: rows }, (_, i) => `row ${i + 1}${delimiter}"one record"`).join("\n");
      apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
        { path, name: path, kind: "file", size: contents.length, mtime: 1, hidden: false, blocked: false },
      ] });
      apiMocks.read.mockResolvedValueOnce({ preview: previewOf(path, contents) });
      await mount();
      const table = host.querySelector(".csv-wrap table");
      expect(table?.querySelectorAll("tr")).toHaveLength(250);
      expect(table?.textContent).toContain("row 250");
      expect(table?.textContent).not.toContain("row 251");
      const caption = table?.querySelector("caption");
      if (rows > 250) expect(caption?.textContent).toBe("Showing the first 250 rows. More rows are in the file.");
      else expect(caption).toBeNull();
    },
  );
  it("shows a failed preview instead of spinning and retries the same file once", async () => {
    apiMocks.read.mockRejectedValueOnce(new Error("Temporary preview read failure"));
    const count = apiMocks.read.mock.calls.length;
    await mount();
    const preview = host.querySelector('[aria-label="File preview"]');
    await vi.waitFor(() => expect(preview?.textContent).toContain("Temporary preview read failure"));
    expect(preview?.textContent).not.toContain("Reading README.md");
    const retry = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry preview");
    expect(retry).toBeDefined();
    sdkMocks.currentWorkspace = "fixture-two";
    try {
      await act(() => retry?.click());
      expect(apiMocks.read.mock.calls).toHaveLength(count + 1);
    } finally {
      sdkMocks.currentWorkspace = "fixture-one";
    }
    await act(() => { retry?.click(); retry?.click(); });
    await vi.waitFor(() => expect(preview?.textContent).toContain("Welcome"));
    expect(apiMocks.read.mock.calls.slice(count)).toEqual([["README.md"], ["README.md"]]);
  });
  it.each(["in the retry", "back in search"] as const)(
    "keeps keyboard focus usable when Files finishes a held preview retry (%s)",
    async focus => {
      const failure = "Temporary preview read failure";
      apiMocks.read.mockRejectedValueOnce(new Error(failure));
      const calls = apiMocks.read.mock.calls.length;
      await mount();
      const pane = must(host.querySelector<HTMLElement>('section[aria-label="File preview"]'));
      const search = must(host.querySelector<HTMLInputElement>('input[aria-label="Filter and search workspace files"]'));
      await vi.waitFor(() => expect(pane.textContent).toContain(failure));
      const retry = [...pane.querySelectorAll("button")].find(button => button.textContent?.trim() === "Retry preview");
      if (!retry) throw new Error("Missing Files preview Retry button");
      let finish!: (result: Awaited<ReturnType<typeof apiMocks.read>>) => void;
      apiMocks.read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
      const data = { preview: { kind: "text", content: "Recovered preview content", size: 25 }, revision: "fixture-revision" };
      const before = [apiMocks.list.mock.calls.length, apiMocks.search.mock.calls.length, apiMocks.write.mock.calls.length];
      try {
        retry.focus();
        expect(document.activeElement).toBe(retry);
        await act(() => retry.click());
        expect(pane.textContent).toContain("Reading README.md");
        expect(pane.contains(document.activeElement)).toBe(true);
        if (focus === "back in search") search.focus();
        await act(async () => { finish(data); });
        expect(pane.textContent).toContain(data.preview.content);
        expect(pane.textContent).not.toContain(failure);
        expect(document.activeElement).toBe(focus === "in the retry" ? pane : search);
        expect(pane.tabIndex).toBe(-1);
        expect(apiMocks.read.mock.calls.slice(calls)).toEqual([["README.md"], ["README.md"]]);
        expect([apiMocks.list.mock.calls.length, apiMocks.search.mock.calls.length, apiMocks.write.mock.calls.length]).toEqual(before);
      } finally {
        await act(async () => { finish(data); });
      }
    },
  );

  it("retries an actual worker read failure as text rather than classifying it as binary", async () => {
    const { ctx, calls } = fakeCtx({ "README.md": "Reading worked on the second attempt" });
    const cap = ctx.cap.bind(ctx);
    let failRead = true;
    ctx.cap = async (capability, op, args) => {
      if (capability === "host.fs" && op === "read" && failRead) {
        failRead = false;
        throw Object.assign(new Error("Temporary file read timeout"), { code: "timeout" });
      }
      return cap(capability, op, args);
    };
    const read = async (path: string) => worker["files.read.v1"]({ path }, ctx);
    apiMocks.read.mockImplementationOnce(read).mockImplementationOnce(read);
    await mount();
    const pane = host.querySelector('[aria-label="File preview"]');
    await vi.waitFor(() => expect(pane?.textContent).toContain("Temporary file read timeout"), { timeout: 350 });
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Retry preview");
    if (!retry) throw new Error("missing Retry preview");
    expect(calls.filter(call => call.capability === "host.fs" && call.op === "read")).toHaveLength(0);
    await act(() => retry.click());
    await vi.waitFor(() => expect(pane?.textContent).toContain("Reading worked on the second attempt"));
    expect(calls.filter(call => call.capability === "host.fs" && call.op === "read").map(call => call.args.path)).toEqual([`${WORKSPACE}/README.md`]);
    expect(pane?.textContent).not.toContain("Temporary file read timeout");
  });

  it("keeps the latest preview when an earlier read finishes late", async () => {
    let finish!: (value: Awaited<ReturnType<typeof apiMocks.read>>) => void;
    apiMocks.read.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await mount();
    const row = host.querySelector<HTMLButtonElement>(".file-row");
    expect(row).not.toBeNull();
    await act(async () => { row?.click(); });
    expect(host.textContent).toContain("Welcome");
    await act(async () => { finish({ preview: { kind: "markdown", content: "Outdated preview", outline: [], size: 16 } }); });
    expect(host.textContent).toContain("Welcome");
    expect(host.textContent).not.toContain("Outdated preview");
  });
  it("moves past a directory with the arrow keys and opens it only on Enter", async () => {
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
      { path: "docs", name: "docs", kind: "dir", size: 0, mtime: 1, hidden: false, blocked: false },
      { path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false },
    ] });
    await mount();
    const before = apiMocks.list.mock.calls.length;
    const list = host.querySelector<HTMLDivElement>('[role="listbox"][aria-label="Files and folders"]');
    if (!list) throw new Error("missing file list");
    const key = async (value: string) => act(async () => {
      list.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
    });
    list.focus();
    await key("ArrowUp");
    expect(apiMocks.list).toHaveBeenCalledTimes(before);
    expect(list.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain("docs");
    expect(host.querySelector(".preview-path")?.textContent).toBe("README.md");
    await key("ArrowDown");
    expect(apiMocks.list).toHaveBeenCalledTimes(before);
    expect(list.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain("README.md");

    await key("ArrowUp");
    await key("Enter");
    expect(apiMocks.list.mock.calls.slice(before)).toEqual([["docs", true]]);
  });

  it("lets keyboard users browse narrow Files rows without opening a preview until Enter", async () => {
    sdkMocks.slot = "sidebar-panel";
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: ["a.md", "b.md", "c.md"].map(path => ({
      path, name: path, kind: "file", size: 1, mtime: 1, hidden: false, blocked: false,
    })) });
    const reads = apiMocks.read.mock.calls.length, writes = apiMocks.write.mock.calls.length;
    await mount();
    const list = must(host.querySelector<HTMLDivElement>('[role="listbox"][aria-label="Files and folders"]'));
    const active = () => list.querySelector('[aria-selected="true"]')?.getAttribute("title");
    const key = (value: string) => act(() => {
      (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
    });
    list.focus();
    await key("ArrowDown");
    expect(active()).toBe("a.md");
    expect(host.querySelector(".file-column")?.classList.contains("hidden-narrow")).toBe(false);
    expect(apiMocks.read.mock.calls).toHaveLength(reads);
    await key("ArrowDown");
    expect(active()).toBe("b.md");
    expect(document.activeElement).toBe(list);
    expect(apiMocks.read.mock.calls).toHaveLength(reads);
    await key("Enter");
    expect(host.querySelector(".preview-path")?.textContent).toBe("b.md");
    expect(host.querySelector(".file-column")?.classList.contains("hidden-narrow")).toBe(true);
    expect(document.activeElement).toBe(host.querySelector('[aria-label="File preview"]'));
    expect(apiMocks.read.mock.calls.slice(reads)).toEqual([["b.md"]]);
    expect(apiMocks.write.mock.calls).toHaveLength(writes);
  });

  it("returns keyboard focus to the exact Files list selection from a narrow preview", async () => {
    sdkMocks.slot = "sidebar-panel";
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
      { path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false },
      { path: "docs", name: "docs", kind: "dir", size: 0, mtime: 1, hidden: false, blocked: false },
    ] });
    const reads = apiMocks.read.mock.calls.length;
    const writes = apiMocks.write.mock.calls.length;
    await mount();
    const list = must(host.querySelector<HTMLDivElement>('[role="listbox"][aria-label="Files and folders"]'));
    const file = must(list.querySelector<HTMLButtonElement>('[role="option"][title="README.md"]'));
    expect(apiMocks.read).toHaveBeenCalledTimes(reads);
    file.focus();
    const key = (target: EventTarget, value: string) => act(() => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
    });
    await key(file, "Enter");
    expect(host.querySelector(".file-column")?.classList.contains("hidden-narrow")).toBe(true);
    expect(host.querySelector(".preview-path")?.textContent).toBe("README.md");
    expect(apiMocks.read.mock.calls.slice(reads)).toEqual([["README.md"]]);

    const back = must(host.querySelector<HTMLButtonElement>('[aria-label="Back to files"]'));
    back.focus();
    expect(document.activeElement).toBe(back);
    const listings = apiMocks.list.mock.calls.length;
    await act(() => { back.click(); });
    expect(host.querySelector(".file-column")?.classList.contains("hidden-narrow")).toBe(false);
    expect(host.querySelector(".preview-column")?.classList.contains("hidden-narrow")).toBe(true);
    expect(document.activeElement).toBe(list);
    // Escape does the same from the open file, and leaves the key to a field in it.
    await key(must(list.querySelector('[role="option"][title="README.md"]')), "Enter");
    const again = must(host.querySelector<HTMLButtonElement>('[aria-label="Back to files"]'));
    again.focus();
    await key(again, "Escape");
    expect(host.querySelector(".file-column")?.classList.contains("hidden-narrow")).toBe(false);
    expect(document.activeElement).toBe(list);
    expect(list.getAttribute("aria-activedescendant")).toBe(file.id);

    await key(must(document.activeElement), "ArrowDown");
    expect(list.querySelector('[aria-selected="true"]')?.textContent).toContain("docs");
    expect(apiMocks.list).toHaveBeenCalledTimes(listings);
    expect(apiMocks.read).toHaveBeenCalledTimes(reads + 1);
    expect(apiMocks.write).toHaveBeenCalledTimes(writes);
  });

  it.each([
    { kind: "dir", path: "project-folder", filter: "Files", title: "No visible files in this folder" },
    { kind: "file", path: "project-note.txt", filter: "Folders", title: "No visible folders in this folder" },
  ] as const)("describes an empty $filter filter without losing the other items", async ({ kind, path, filter, title }) => {
    sdkMocks.slot = "sidebar-panel";
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
      { path, name: path, kind, hidden: false, blocked: false, size: 0, mtime: 1 },
    ] });
    await mount();
    const list = must(host.querySelector<HTMLElement>('[role="listbox"][aria-label="Files and folders"]'));
    const choose = (label: string) => {
      const chip = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Quick filters"] button')].find(button => button.textContent === label);
      if (!chip) throw new Error(`Missing fixture filter: ${label}`);
      return act(() => chip.click());
    };
    const calls = () => [apiMocks.list.mock.calls.length, apiMocks.read.mock.calls.length, apiMocks.search.mock.calls.length, apiMocks.write.mock.calls.length];
    const before = calls();
    expect(list.querySelector('[role="option"]')?.textContent).toContain(path);
    await choose(filter);
    expect(list.querySelector('[role="option"]')).toBeNull();
    expect(list.textContent).toContain(title);
    expect(list.textContent).toContain("Choose All to see the other items.");
    expect(list.textContent).not.toContain("Folder is empty");
    await choose("All");
    expect(list.querySelector('[role="option"]')?.textContent).toContain(path);
    expect(list.textContent).not.toContain(title);
    expect(calls()).toEqual(before);
  });

  it("still describes a confirmed empty Files folder when changing its kind filter", async () => {
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [] });
    await mount();
    await vi.waitFor(() => expect(host.textContent).toContain("Folder is empty"));
    const chips = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Quick filters"] button')];
    for (const label of ["Files", "Folders", "All"]) {
      const chip = chips.find(button => button.textContent === label);
      if (!chip) throw new Error(`Missing fixture filter: ${label}`);
      await act(() => chip.click());
      expect(host.textContent).toContain("Folder is empty");
      expect(host.textContent).not.toContain("Choose All to see the other items.");
    }
  });

  it("passes modified filter keys through without changing the Files selection", async () => {
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
      { path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false },
      { path: "second.md", name: "second.md", kind: "file", size: 20, mtime: 2, hidden: false, blocked: false },
    ] });
    await mount();
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Filter and search workspace files"]');
    if (!input) throw new Error("missing Files filter");
    input.focus();
    const before = apiMocks.read.mock.calls.length;
    const send = async (key: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      await act(() => { input.dispatchEvent(event); });
      return event;
    };
    const chord = await send("ArrowDown", { ctrlKey: true, altKey: true });
    expect(apiMocks.read).toHaveBeenCalledTimes(before);
    expect(chord.defaultPrevented).toBe(false);
    expect(host.querySelector(".preview-path")?.textContent).toBe("README.md");
    expect((await send("Enter", { metaKey: true })).defaultPrevented).toBe(false);
    expect(apiMocks.read).toHaveBeenCalledTimes(before);
    expect(document.activeElement).toBe(input);

    expect((await send("ArrowDown")).defaultPrevented).toBe(true);
    expect(apiMocks.read.mock.calls.slice(before)).toEqual([["second.md"]]);
    expect(host.querySelector(".preview-path")?.textContent).toBe("second.md");
  });

  it("opens the actually focused folder on Enter rather than the file in the preview", async () => {
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
      { path: "docs", name: "docs", kind: "dir", size: 0, mtime: 1, hidden: false, blocked: false },
      { path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false },
    ] });
    await mount();
    const before = apiMocks.list.mock.calls.length;
    const reads = apiMocks.read.mock.calls.length;
    const folder = [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(row => row.textContent?.includes("docs"));
    if (!folder) throw new Error("missing docs folder");
    folder.focus();
    await act(async () => {
      folder.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(apiMocks.list.mock.calls.slice(before)).toEqual([["docs", true]]);
    expect(apiMocks.read.mock.calls).toHaveLength(reads);
  });

  it("retries the requested Files folder instead of showing a different folder reply", async () => {
    const entry = (path: string, kind: "file" | "dir") => ({
      path, name: must(path.split("/").at(-1)), kind, size: 1, mtime: 1, hidden: false, blocked: false,
    });
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [entry("Plans", "dir")] })
      .mockResolvedValueOnce({ path: "Archive", entries: [entry("Archive/unrelated.md", "file")] })
      .mockResolvedValueOnce({ path: "Plans", entries: [entry("Plans/current.md", "file")] });
    const lists = apiMocks.list.mock.calls.length, reads = apiMocks.read.mock.calls.length;
    await mount();
    const folder = must(host.querySelector<HTMLButtonElement>('.file-row[title="Plans"]'));
    await act(() => folder.click());
    const retry = () => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry folder");
    await vi.waitFor(() => expect(retry()?.disabled).toBe(false));
    expect(host.textContent).toContain("The listing did not confirm the requested folder.");
    expect(host.querySelector('[aria-label="Breadcrumbs"]')?.textContent).not.toContain("Archive");
    expect(host.textContent).not.toContain("unrelated.md");

    await act(() => { retry()?.click(); retry()?.click(); });
    await vi.waitFor(() => expect(host.textContent).toContain("current.md"));
    expect(host.querySelector('[aria-label="Breadcrumbs"]')?.textContent).toContain("Plans");
    expect(retry()).toBeUndefined();
    expect(apiMocks.list.mock.calls.slice(lists)).toEqual([["", true], ["Plans", true], ["Plans", true]]);
    expect(apiMocks.read.mock.calls.slice(reads)).toEqual([]);
  });

  it("keeps the newer folder open when an earlier listing arrives late", async () => {
    const entry = (path: string, kind: string) => ({ path, name: must(path.split("/").at(-1)), kind, size: 1, mtime: 1, hidden: false, blocked: false });
    let finish!: (v: Awaited<ReturnType<typeof apiMocks.list>>) => void;
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [entry("Slow", "dir"), entry("Fast", "dir")] })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ path: "Fast", entries: [entry("Fast/current.md", "file")] });
    await mount();
    const row = (name: string) => must([...host.querySelectorAll<HTMLButtonElement>(".file-row")].find(el => el.querySelector(".file-name")?.textContent === name));
    await act(() => { row("Slow").click(); });
    await act(async () => { row("Fast").click(); });
    expect(host.textContent).toContain("current.md");
    await act(async () => { finish({ path: "Slow", entries: [entry("Slow/obsolete.md", "file")] }); });
    expect(host.textContent).toContain("current.md");
    expect(host.textContent).not.toContain("obsolete.md");
    expect(host.querySelector('[aria-label="Breadcrumbs"]')?.textContent).toContain("Fast");
  });

  it("keeps a file opened by the shell while New file is saving", async () => {
    let finish!: (result: { path: string; bytes: number }) => void;
    const pending = new Promise<{ path: string; bytes: number }>(resolve => { finish = resolve; });
    apiMocks.create.mockReturnValueOnce(pending);
    await mount();
    const button = (label: string) => must([...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label));
    await act(() => { must(host.querySelector<HTMLButtonElement>('[aria-label="New file"]')).click(); });
    const field = must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]'));
    await act(() => { field.value = "created.md"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    try {
      await act(() => { button("Create file").click(); });
      expect(apiMocks.create).toHaveBeenLastCalledWith("created.md");
      await act(async () => { sdkMocks.command?.({ name: "view.params", args: { path: "another/current.md" } }); });
      expect(host.querySelector(".preview-path")?.textContent).toBe("another/current.md");
      const before = apiMocks.list.mock.calls.length;
      await act(async () => { finish({ path: "created.md", bytes: 0 }); await pending; });
      for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
      expect(apiMocks.list.mock.calls).toHaveLength(before);
      expect(host.querySelector(".preview-path")?.textContent).toBe("another/current.md");
      expect(apiMocks.read).not.toHaveBeenCalledWith("created.md");
      expect(host.querySelector('[role="dialog"][aria-label="New file"]')).toBeNull();
    } finally { await act(async () => { finish({ path: "created.md", bytes: 0 }); }); }
  });

  it("does not create in a different workspace from the one that opened New file", async () => {
    await mount();
    await act(() => { must(host.querySelector<HTMLButtonElement>('[aria-label="New file"]')).click(); });
    const input = must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]'));
    await act(() => { input.value = "draft.md"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const count = apiMocks.create.mock.calls.length;
    sdkMocks.currentWorkspace = "fixture-two";
    try {
      await act(async () => { must([...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Create file")).click(); });
      expect(apiMocks.create).toHaveBeenCalledTimes(count);
      expect(host.textContent).toContain("The workspace changed");
      expect(input.value).toBe("draft.md");
    } finally { sdkMocks.currentWorkspace = "fixture-one"; }
  });

  it("renders line numbers for code and a collapsible JSON tree", async () => {
    apiMocks.read.mockResolvedValueOnce({ preview: { kind: "code", content: "first\nsecond", size: 12 } } as never);
    await mount();
    // The numbers are drawn by the lines themselves (styles.css), so what is read and copied is the file's own text.
    expect([...host.querySelectorAll(".code-line")].map((line) => line.textContent)).toEqual(["first\n", "second"]);

    render(null, host);
    apiMocks.read.mockResolvedValueOnce({ preview: { kind: "json", tree: { ok: true }, content: "{\"ok\":true}", size: 11 } } as never);
    await mount();
    expect(host.querySelector('[aria-label="JSON preview"]')).toBeTruthy();
    expect(host.textContent).toContain("ok");
    expect(host.textContent).toContain("true");
  });
});

const CPS = [
  { id: "cp_a", path: "README.md", hash: "h1", contentKey: "k1", size: 5, createdAt: 1_000, label: "Before write" },
  { id: "cp_b", path: "README.md", hash: "h2", contentKey: "k2", size: 7, createdAt: 2_000, label: "Manual checkpoint" },
];

describe("Checkpoints rewind", () => {
  it("maps checkpoints to a timeline that ends at the current file", () => {
    const items = rewindItems([must(CPS[1]), CPS[0]], "README.md", 5_000);
    expect(items.map((i) => i.id)).toEqual(["cp_a", "cp_b", CURRENT_ID]);
    expect(items[0]).toMatchObject({ label: "Before write", ts: 1_000, summary: "5 B" });
    expect(items.at(-1)).toMatchObject({ label: "Current file", ts: 5_000 });
    expect(rewindItems([], "README.md")).toEqual([]);
    expect(rewindItems(CPS, null, 5_000)[0].summary).toBe("README.md · 5 B");
  });

  it("does not call an unreadable checkpoint list empty and retries without creating a checkpoint", async () => {
    apiMocks.checkpoints.mockRejectedValueOnce(new Error("Temporary checkpoint read failure")).mockResolvedValueOnce({ checkpoints: CPS });
    const reads = apiMocks.checkpoints.mock.calls.length;
    const creates = apiMocks.createCheckpoint.mock.calls.length;
    await mount();
    const row0 = moreRow(host, "Open checkpoints");
    await act(() => row0?.click());
    await vi.waitFor(() => expect(host.textContent).toContain("Temporary checkpoint read failure"));
    expect(host.textContent).not.toContain("No checkpoints yet");
    const retry = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry checkpoints");
    expect(retry).toBeDefined();
    sdkMocks.currentWorkspace = "fixture-two";
    try {
      await act(() => retry?.click());
      expect(apiMocks.checkpoints.mock.calls.length).toBe(reads + 1);
    } finally {
      sdkMocks.currentWorkspace = "fixture-one";
    }
    await act(() => { retry?.click(); retry?.click(); });
    await vi.waitFor(() => expect(host.querySelector(".checkpoint-list")?.textContent).toContain("Before write"));
    expect(apiMocks.checkpoints.mock.calls.slice(reads)).toEqual([["README.md"], ["README.md"]]);
    expect(apiMocks.createCheckpoint.mock.calls.length).toBe(creates);
  });

  it.each(["Retry owns focus", "Close owns focus"] as const)("keeps keyboard focus inside the Files Rewind sheet while checkpoints retry: %s", async route => {
    apiMocks.checkpoints.mockRejectedValueOnce(new Error("Synthetic unavailable checkpoint list"));
    await mount();
    const row1 = moreRow(host, "Open checkpoints");
    await act(() => row1?.click());
    const sheet = must(host.querySelector<HTMLElement>('[aria-label="Checkpoints"]'));
    const retry = await vi.waitFor(() => must([...sheet.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry checkpoints")));
    const close = must(sheet.querySelector<HTMLButtonElement>('[aria-label="Close"]'));
    const list = must(sheet.querySelector<HTMLElement>(".checkpoint-list"));
    let finish!: (reply: { checkpoints: typeof CPS }) => void;
    const pending = new Promise<{ checkpoints: typeof CPS }>(resolve => { finish = resolve; });
    apiMocks.checkpoints.mockReturnValueOnce(pending);
    const counts = () => [apiMocks.checkpoints.mock.calls.length, apiMocks.createCheckpoint.mock.calls.length, apiMocks.restore.mock.calls.length, apiMocks.diff.mock.calls.length];
    const [reads, created, restored, compared] = counts();
    const owned = route === "Retry owns focus" ? retry : close;
    owned.focus();
    expect(document.activeElement).toBe(owned);
    try {
      await act(() => { retry.click(); retry.click(); });
      expect(sheet.textContent).toContain("Reading checkpoints");
      expect(document.activeElement).toBe(route === "Retry owns focus" ? list : close);
      expect(counts()).toEqual([reads + 1, created, restored, compared]);
      close.focus();
    } finally { await act(async () => { finish({ checkpoints: CPS }); await pending; }); }
    expect(sheet.querySelector(".checkpoint-list")).toBe(list);
    expect(list.textContent).toContain("Before write");
    expect(document.activeElement).toBe(close);
    expect(counts()).toEqual([reads + 1, created, restored, compared]);
  });

  it("does not expose a partial checkpoint history when the list reply is malformed", async () => {
    const malformed = { ...must(CPS[1]), size: "unknown" } as unknown as typeof CPS[number];
    apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints:[must(CPS[0]), malformed] });
    await mount();
    const row2 = moreRow(host, "Open checkpoints");
    await act(() => row2?.click());
    await vi.waitFor(() => expect(host.textContent).toContain("Saved checkpoints could not be read."));
    expect(host.textContent).not.toContain("No checkpoints yet");
    expect(host.querySelectorAll(".checkpoint-card")).toHaveLength(0);
    apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS });
    const retry = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry checkpoints");
    expect(retry).toBeDefined();
    const reads = apiMocks.checkpoints.mock.calls.length;
    const creates = apiMocks.createCheckpoint.mock.calls.length;
    await act(() => { retry?.click(); retry?.click(); });
    await vi.waitFor(() => expect(host.querySelectorAll(".checkpoint-card")).toHaveLength(2));
    expect(apiMocks.checkpoints.mock.calls.slice(reads)).toEqual([["README.md"]]);
    expect(apiMocks.createCheckpoint.mock.calls.length).toBe(creates);
  });

  it("steps through checkpoints with the scrubber, shows each diff, and restores the inspected one", async () => {
    apiMocks.checkpoints.mockResolvedValue({ checkpoints: CPS });
    await mount();
    const openBtn = must(moreRow(host, "Open checkpoints"));
    await act(async () => { openBtn.click(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    const slider = host.querySelector('.mk-rewind [role="slider"]') as HTMLElement;
    expect(slider).toBeTruthy();
    expect(slider.getAttribute("aria-valuemax")).toBe("2");
    expect(slider.getAttribute("aria-valuenow")).toBe("2");
    const restoreBtn = () => [...host.querySelectorAll(".mk-rewind button")].find((b) => /Restore|Current/.test(b.textContent ?? "")) as HTMLButtonElement;
    expect(restoreBtn().disabled).toBe(true);

    await act(async () => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(apiMocks.diff).toHaveBeenLastCalledWith("cp_b");
    expect(host.querySelector('[aria-label="Checkpoint difference"]')?.textContent).toContain("old line from cp_b");
    expect(slider.getAttribute("aria-valuenow")).toBe("1");

    await act(async () => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(apiMocks.diff).toHaveBeenLastCalledWith("cp_a");
    expect(host.querySelector(".checkpoint-card.inspected")?.textContent).toContain("Before write");

    expect(restoreBtn().disabled).toBe(false);
    await act(async () => { restoreBtn().click(); await Promise.resolve(); });
    const confirm = [...host.querySelectorAll("button")].find((b) => b.textContent === "Restore file") as HTMLButtonElement;
    expect(confirm).toBeTruthy();
    await act(async () => { confirm.click(); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(apiMocks.restore).toHaveBeenCalledWith("cp_a", { path: "README.md", currentHash: "reviewed-cp_a" });
    expect(slider.isConnected ? slider.getAttribute("aria-valuenow") : host.querySelector('.mk-rewind [role="slider"]')?.getAttribute("aria-valuenow")).toBe("2");
    apiMocks.checkpoints.mockResolvedValue({ checkpoints: [] });
  });

  const click = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); await act(async () => { await Promise.resolve(); }); };
  const byText = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text) ?? null;
  const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => { await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };


  const switchPreviewWorkspace = async (workspace: string, name: string) => {
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
      { path: name, name, kind: "file", size: 1, mtime: 1, hidden: false, blocked: false },
    ] });
    await act(async () => { sdkMocks.currentWorkspace = workspace; sdkMocks.contextChanged?.(); });
    expect(host.querySelector('[aria-label="Workspace files"]')?.textContent).toContain(name);
  };
  const openPreviewLink = (path: string) => act(async () => {
    sdkMocks.command?.({ name: "view.params", args: { path } });
  });
  const noPreviousPreview = () => {
    expect(host.querySelector(".preview-path")).toBeNull();
    expect(host.querySelector('[aria-label="File preview"]')?.textContent).toContain("Choose a file to preview");
  };

  it.each([false, true])("retires a held preview on departure without auto-opening another file (return: %s)", async (returnToA) => {
    const a = sdkMocks.currentWorkspace, b = "fixture-two";
    await mount();
    const before = apiMocks.read.mock.calls.length;
    const path = "still-reading.md";
    const old = { preview: { kind: "markdown", content: "Old visit's file contents", size: 24 } };
    let finish!: (value: Awaited<ReturnType<typeof apiMocks.read>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof apiMocks.read>>>(resolve => { finish = resolve; });
    apiMocks.read.mockReturnValueOnce(pending);
    try {
      await openPreviewLink(path);
      expect(host.textContent).toContain(`Reading ${path}`);
      await switchPreviewWorkspace(b, "from-b.md");
      if (returnToA) await switchPreviewWorkspace(a, "from-new-a.md");
      await act(async () => { finish(old); await pending; });
      expect(host.textContent).not.toContain("Old visit's file contents");
      noPreviousPreview();
      expect(apiMocks.read.mock.calls.slice(before)).toEqual([[path]]);
      const fresh = { preview: { kind: "markdown", content: "New visit's file contents", size: 24 } };
      apiMocks.read.mockResolvedValueOnce(fresh);
      await openPreviewLink(path);
      expect(host.querySelector(".preview-path")?.textContent).toBe(path);
      expect(host.textContent).toContain("New visit's file contents");
      expect(apiMocks.read.mock.calls.slice(before)).toEqual([[path], [path]]);
    } finally {
      await act(async () => { finish(old); await pending; sdkMocks.currentWorkspace = a; });
    }
  });

  it("retires a refused preview when a different workspace's narrow file list opens", async () => {
    const a = sdkMocks.currentWorkspace;
    sdkMocks.slot = "sidebar-panel";
    await mount();
    const before = apiMocks.read.mock.calls.length;
    const path = "unavailable.md";
    apiMocks.read.mockRejectedValueOnce(new Error("Fixture preview read was unavailable."));
    try {
      await openPreviewLink(path);
      const retry = byText("Retry preview");
      expect(retry).not.toBeNull();
      expect(host.querySelector('[aria-label="Workspace files"]')?.classList.contains("hidden-narrow")).toBe(true);
      await switchPreviewWorkspace("fixture-two", "fresh-list.md");
      noPreviousPreview();
      expect(host.querySelector('[aria-label="Workspace files"]')?.classList.contains("hidden-narrow")).toBe(false);
      expect(byText("Retry preview")).toBeNull();
      await act(() => { retry?.click(); });
      expect(apiMocks.read.mock.calls.slice(before)).toEqual([[path]]);
    } finally { sdkMocks.currentWorkspace = a; }
  });

  it("keeps a preview that has already been read and edited on workspace departure", async () => {
    const a = sdkMocks.currentWorkspace;
    await mount();
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]'));
    await type(editor, "# Keep this private draft");
    const before = apiMocks.read.mock.calls.length;
    try {
      await switchPreviewWorkspace("fixture-two", "fresh-list.md");
      expect(host.querySelector('textarea[aria-label="Edit README.md"]')).toBe(editor);
      expect(editor.value).toBe("# Keep this private draft");
      expect(apiMocks.read.mock.calls.length).toBe(before);
    } finally { sdkMocks.currentWorkspace = a; }
  });

  it("edits HTML as its raw markup, never the stripped text", async () => {
    await mount();
    apiMocks.read.mockResolvedValueOnce({ preview: { kind: "html", content: "Hello World", source: "<h1>Hello</h1><p>World</p>", size: 40 } });
    await click(host.querySelector(".file-row"));
    expect(host.textContent).toContain("Hello World");
    await click(byText("Edit"));
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("<h1>Hello</h1><p>World</p>");
  });

  it("edits JSON as the file's own text and saves it byte for byte", async () => {
    await mount();
    const raw = '{"a":1,\n  "b":[1,2]}';
    apiMocks.read.mockResolvedValueOnce({ preview: { kind: "json", tree: { a: 1, b: [1, 2] }, content: JSON.stringify({ a: 1, b: [1, 2] }, null, 2), source: raw, size: 20 }, revision: contentHash(raw) });
    await click(host.querySelector(".file-row"));
    await click(byText("Edit"));
    const area = host.querySelector("textarea") as HTMLTextAreaElement;
    expect(area.value).toBe(raw);
    await type(area, `${raw} `);
    await click(byText("Save file"));
    expect(apiMocks.write).toHaveBeenCalledWith("README.md", `${raw} `, contentHash(raw));
  });

  it("asks before dropping unsaved edits when another file is opened, and keeps them on request", async () => {
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
      { path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false },
      { path: "b.txt", name: "b.txt", kind: "file", size: 1, mtime: 1, hidden: false, blocked: false },
    ] });
    await mount();
    await click(byText("Edit"));
    await type(host.querySelector("textarea") as HTMLTextAreaElement, "# changed");
    apiMocks.read.mockClear();
    await click([...host.querySelectorAll(".file-row")][1]);
    expect(host.textContent).toContain("Discard unsaved changes?");
    expect(apiMocks.read).not.toHaveBeenCalled();
    await click(byText("Keep editing"));
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("# changed");
    await click([...host.querySelectorAll(".file-row")][1]);
    await click(byText("Discard changes"));
    expect(apiMocks.read).toHaveBeenCalledWith("b.txt");
    expect(host.querySelector("textarea")).toBeNull();
  });

  it.each(["pointer", "Enter"] as const)("keeps a visible Files draft when activating its own row (%s)", async route => {
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: ["README.md", "second.md"].map(path => ({
      path, name: path, kind: "file", size: 11, mtime: 1, hidden: false, blocked: false,
    })) });
    await mount();
    await click(byText("Edit"));
    const draft = "# Still working on this file";
    const editor = must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]'));
    await type(editor, draft);
    const reads = apiMocks.read.mock.calls.length, writes = apiMocks.write.mock.calls.length;
    const listings = apiMocks.list.mock.calls.length;
    const row = (path: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')]
      .find(button => button.title === path)!;
    expect(host.querySelector('[aria-label="Back to files"]')).toBeNull();
    const current = row("README.md");
    if (route === "pointer") await click(current);
    else {
      current.focus();
      await act(() => { current.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    }
    expect(host.textContent).not.toContain("Discard unsaved changes?");
    expect(host.querySelector("textarea")).toBe(editor);
    expect(editor.value).toBe(draft);
    expect(apiMocks.read).toHaveBeenCalledTimes(reads);
    expect(apiMocks.list).toHaveBeenCalledTimes(listings);
    expect(apiMocks.write).toHaveBeenCalledTimes(writes);

    await click(row("second.md"));
    expect(host.textContent).toContain("Discard unsaved changes?");
    await click(byText("Keep editing"));
    expect(host.querySelector("textarea")).toBe(editor);
    expect(editor.value).toBe(draft);
    expect(apiMocks.read).toHaveBeenCalledTimes(reads);
    expect(apiMocks.write).toHaveBeenCalledTimes(writes);
  });

  it.each(["keyboard", "pointer", "other workspace"] as const)("only resumes the same loaded narrow Files draft (%s)", async route => {
    const workspace = sdkMocks.currentWorkspace;
    sdkMocks.slot = "sidebar-panel";
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
      { path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false },
      { path: "second.md", name: "second.md", kind: "file", size: 6, mtime: 1, hidden: false, blocked: false },
    ] });
    const file = () => host.querySelector('[role="option"][title="README.md"]');
    const different = () => host.querySelector('[role="option"][title="second.md"]');
    const list = () => must(host.querySelector<HTMLDivElement>('[role="listbox"][aria-label="Files and folders"]'));
    const hidden = () => host.querySelector('[aria-label="File preview"]')?.classList.contains("hidden-narrow");
    const editor = () => must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]'));
    const draft = "# A fictional unsaved Files draft";

    try {
      await mount();
      await click(file());
      await click(byText("Edit"));
      const original = editor();
      await type(original, draft);
      const reads = apiMocks.read.mock.calls.length, writes = apiMocks.write.mock.calls.length;
      await click(host.querySelector('[aria-label="Back to files"]'));
      expect(hidden()).toBe(true);
      expect(document.activeElement).toBe(list());

      if (route === "other workspace") {
        await switchPreviewWorkspace("fixture-two", "README.md");
        await click(file());
        expect(hidden()).toBe(true);
        expect(byText("Keep editing")).toBeTruthy();
      } else {
        const listings = apiMocks.list.mock.calls.length;
        await click(different());
        expect(hidden()).toBe(true);
        expect(byText("Keep editing")).toBeTruthy();
        expect(apiMocks.read).toHaveBeenCalledTimes(reads);
        await click(byText("Keep editing"));
        if (route === "keyboard") {
          list().focus();
          expect(document.activeElement).toBe(list());
          await act(() => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
        } else await click(file());
        expect(byText("Keep editing")).toBeNull();
        expect(hidden()).toBe(false);
        expect(apiMocks.list).toHaveBeenCalledTimes(listings);
      }
      expect(editor()).toBe(original);
      expect(original.value).toBe(draft);
      expect(apiMocks.read).toHaveBeenCalledTimes(reads);
      expect(apiMocks.write).toHaveBeenCalledTimes(writes);
    } finally { sdkMocks.currentWorkspace = workspace; }
  });

  it.each(["compact hidden", "already visible", "other file", "other workspace", "checkpoint link", "composition"] as const)(
    "resumes an exact Files draft from a plain Mini file link: %s", async route => {
      sdkMocks.slot = "sidebar-panel";
      apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
        { path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false },
      ] });
      await mount();
      await click(host.querySelector('[role="option"][title="README.md"]'));
      await click(byText("Edit"));
      const editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
      await type(editor, "# Keep this exact synthetic draft");
      const pane = must(host.querySelector('[aria-label="File preview"]'));
      if (route !== "already visible" && route !== "composition") await click(host.querySelector('[aria-label="Back to files"]'));
      if (route === "composition") await act(() => { editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
      const toolbar = must(host.querySelector<HTMLElement>('button[aria-label="New file"]'));
      if (route !== "composition") toolbar.focus();
      const calls = () => [apiMocks.read.mock.calls.length, apiMocks.list.mock.calls.length, apiMocks.checkpoints.mock.calls.length, apiMocks.write.mock.calls.length];
      const before = calls();
      sdkMocks.toast.mockClear();
      const workspace = sdkMocks.currentWorkspace;
      if (route === "other workspace") sdkMocks.currentWorkspace = "fixture-two";
      try {
        await act(() => {
          sdkMocks.command?.({ name: "view.params", args: {
            path: route === "other file" ? "other.md" : "README.md",
            ...(route === "checkpoint link" ? { checkpoints: true } : {}),
          } });
        });
      } finally { sdkMocks.currentWorkspace = workspace; }
      const resumes = route === "compact hidden" || route === "already visible";
      expect(!!byText("Keep editing")).toBe(route === "other file" || route === "other workspace" || route === "checkpoint link");
      if (resumes) {
        expect(pane.classList.contains("hidden-narrow")).toBe(false);
        expect(document.activeElement).toBe(toolbar);
      }
      if (route === "composition") expect(sdkMocks.toast).toHaveBeenCalledExactlyOnceWith("Finish composing your text, then open the file again.");
      expect(host.querySelector("textarea")).toBe(editor);
      expect(editor.value).toBe("# Keep this exact synthetic draft");
      expect(calls()).toEqual(before);
      expect(host.querySelector('[aria-label="Checkpoints"]')).toBeNull();
    },
  );

  it.each(["discard", "cancel then reopen"] as const)("keeps the first Files discard review destination when a later Mini link arrives: %s", async choice => {
    await mount();
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
    await type(editor, "# Keep until my choice");
    const counts = () => [apiMocks.read.mock.calls.length, apiMocks.list.mock.calls.length, apiMocks.write.mock.calls.length];
    const [reads, lists, writes] = counts();
    const link = (path: string) => sdkMocks.command?.({ name: "view.params", args: { path } });
    await act(() => link("first.md"));
    expect(byText("Discard changes")).toBeTruthy();
    await act(() => link("later.md"));
    expect(byText("Discard changes")).toBeTruthy();
    expect(host.querySelector("textarea")).toBe(editor);
    expect(editor.value).toBe("# Keep until my choice");
    expect(counts()).toEqual([reads, lists, writes]);
    if (choice === "cancel then reopen") {
      await click(byText("Keep editing"));
      expect(byText("Discard changes")).toBeNull();
      expect(host.querySelector("textarea")).toBe(editor);
      expect(counts()).toEqual([reads, lists, writes]);
      await act(() => link("later.md"));
      expect(byText("Discard changes")).toBeTruthy();
    }
    await click(byText("Discard changes"));
    const destination = choice === "discard" ? "first.md" : "later.md";
    expect(apiMocks.read.mock.calls.slice(reads)).toEqual([[destination]]);
    expect(apiMocks.list.mock.calls.slice(lists)).toEqual([["", true]]);
    expect(apiMocks.write).toHaveBeenCalledTimes(writes);
    expect(host.querySelector(".preview-path")?.textContent).toBe(destination);
    expect(byText("Discard changes")).toBeNull();
  });

  it.each(["final input", "first composition"] as const)(
    "keeps new Files typing out of an already-open discard decision (%s)", async change => {
      await mount();
      await click(byText("Edit"));
      const editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
      await type(editor, "# Original draft");
      const counts = () => [apiMocks.read.mock.calls.length, apiMocks.list.mock.calls.length, apiMocks.write.mock.calls.length];
      const before = counts();
      const link = () => sdkMocks.command?.({ name: "view.params", args: { path: "after-review.md" } });
      await act(link);
      const discard = must(byText("Discard changes"));
      const latest = "# Original draft, plus late text";
      await act(() => {
        if (change === "first composition") editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        editor.value = latest;
        if (change === "final input") editor.dispatchEvent(new Event("input", { bubbles: true }));
        discard.click();
      });
      expect(host.querySelector("textarea")).toBe(editor);
      expect(editor.value).toBe(latest);
      expect(byText("Discard changes")).toBeNull();
      expect(counts()).toEqual(before);
      if (change === "first composition") await act(() => {
        editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      });
      await act(link);
      await click(byText("Discard changes"));
      expect(apiMocks.read.mock.calls.slice(before[0])).toEqual([["after-review.md"]]);
      expect(apiMocks.list.mock.calls.slice(before[1])).toEqual([["", true]]);
      expect(apiMocks.write.mock.calls).toHaveLength(before[2]);
      expect(host.querySelector(".preview-path")?.textContent).toBe("after-review.md");
    },
  );

  it.each(["Control", "Meta"] as const)("does not take %s+Shift+Z away from the editor or filter", async modifier => {
    await mount();
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
    const filter = must(host.querySelector<HTMLInputElement>('[aria-label="Filter and search workspace files"]'));
    const list = must(host.querySelector<HTMLElement>('[role="listbox"][aria-label="Files and folders"]'));
    const reads = apiMocks.checkpoints.mock.calls.length, writes = apiMocks.write.mock.calls.length;
    const draft = "# Keep standard redo available";
    await type(editor, draft);
    const history = () => host.querySelector('[role="dialog"][aria-label="Checkpoints"]');
    const redo = async (target: HTMLElement) => {
      target.focus();
      const event = new KeyboardEvent("keydown", { key: "Z", shiftKey: true, ctrlKey: modifier === "Control",
        metaKey: modifier === "Meta", bubbles: true, cancelable: true });
      await act(() => { target.dispatchEvent(event); });
      return event;
    };
    for (const field of [editor, filter]) {
      expect((await redo(field)).defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(field);
      expect(history()).toBeNull();
    }
    expect(editor.value).toBe(draft);
    expect(apiMocks.checkpoints.mock.calls).toHaveLength(reads);
    expect((await redo(list)).defaultPrevented).toBe(true);
    expect(history()).not.toBeNull();
    expect(apiMocks.checkpoints.mock.calls.slice(reads)).toEqual([["README.md"]]);
    expect(apiMocks.write.mock.calls).toHaveLength(writes);
  });

  it.each(["Control", "Meta"] as const)("reads Files Rewind only once while %s+Shift+Z is held", async modifier => {
    let finish!: (value: { checkpoints: typeof CPS }) => void;
    const waiting = new Promise<{ checkpoints: typeof CPS }>(resolve => { finish = resolve; });
    apiMocks.checkpoints.mockReturnValueOnce(waiting);
    const reads = apiMocks.checkpoints.mock.calls.length, restores = apiMocks.restore.mock.calls.length;
    await mount();
    const list = must(host.querySelector<HTMLElement>('[role="listbox"][aria-label="Files and folders"]'));
    const history = () => host.querySelector('[role="dialog"][aria-label="Checkpoints"]');
    const key = async (target: HTMLElement, repeat = false) => {
      const event = new KeyboardEvent("keydown", { key: "Z", shiftKey: true, ctrlKey: modifier === "Control",
        metaKey: modifier === "Meta", repeat, bubbles: true, cancelable: true });
      await act(() => { target.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(true);
    };
    try {
      list.focus();
      await key(list);
      expect(history()?.textContent).toContain("Reading checkpoints…");
      const close = must(history()?.querySelector<HTMLButtonElement>('[aria-label="Close"]'));
      close.focus();
      await key(close, true);
      await key(close, true);
      expect(apiMocks.checkpoints.mock.calls.slice(reads)).toEqual([["README.md"]]);
      expect(history()?.textContent).toContain("Reading checkpoints…");
      await act(async () => { finish({ checkpoints: CPS }); await waiting; });
      expect(history()?.textContent).toContain("Manual checkpoint");
      expect(apiMocks.restore.mock.calls).toHaveLength(restores);

      await click(close);
      expect(history()).toBeNull();
      await key(list);
      expect(apiMocks.checkpoints.mock.calls.slice(reads)).toEqual([["README.md"], ["README.md"]]);
    } finally {
      await act(async () => { finish({ checkpoints: CPS }); await waiting; });
    }
  });

  it("focuses the Files filter on / from the list, but types / inside a text field", async () => {
    sdkMocks.slot = "full-page";
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
      { path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false },
    ] });
    await mount();
    const field = must(host.querySelector<HTMLInputElement>('input[aria-label="Filter and search workspace files"]'));
    const list = must(host.querySelector<HTMLElement>('[role="listbox"]'));
    expect(host.querySelector(".search-key")?.textContent).toBe("/");
    list.focus();
    const slash = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
    await act(() => { list.dispatchEvent(slash); });
    expect(slash.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(field);
    const typed = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
    await act(() => { field.dispatchEvent(typed); });
    expect(typed.defaultPrevented).toBe(false);
  });

  it.each(["Control", "Meta", "composition", "name dialog", "wide", "wide composition", "wide name dialog"] as const)(
    "focuses the visible Files filter from the existing search shortcut (%s)",
    async route => {
      const wide = route.startsWith("wide");
      sdkMocks.slot = wide ? "full-page" : "sidebar-panel";
      apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
        { path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false },
      ] });
      const file = () => host.querySelector('[role="option"][title="README.md"]');
      const listHidden = () => host.querySelector(".file-column")?.classList.contains("hidden-narrow");
      const previewHidden = () => host.querySelector(".preview-column")?.classList.contains("hidden-narrow");
      const chord = async (target: HTMLElement) => {
        const event = new KeyboardEvent("keydown", { key: "p", bubbles: true, cancelable: true, ctrlKey: route !== "Meta", metaKey: route === "Meta" });
        await act(() => { target.dispatchEvent(event); });
        return event;
      };

      await mount();
      if (!wide) await click(file());
      await click(byText("Edit"));
      const editor = must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]'));
      const field = must(host.querySelector<HTMLInputElement>('input[aria-label="Filter and search workspace files"]'));
      let draft = "# Fictional unsaved draft";
      await type(editor, draft);
      editor.focus();
      expect(listHidden()).toBe(!wide);
      expect(previewHidden()).toBe(false);
      const calls = () => [apiMocks.list, apiMocks.read, apiMocks.search, apiMocks.write, apiMocks.rename, apiMocks.create, apiMocks.checkpoints].map(mock => mock.mock.calls.length);
      const before = calls();

      if (route.endsWith("composition")) {
        await act(() => {
          editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
          editor.value = `${draft} あ`;
        });
        const held = await chord(editor);
        expect(document.activeElement, "search must not take focus from an active composition").toBe(editor);
        expect(held.defaultPrevented).toBe(false);
        expect(listHidden()).toBe(!wide);
        expect(editor.value).toBe(`${draft} あ`);
        draft += " あさ";
        await act(() => {
          editor.value = draft;
          editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "あさ" }));
        });
      }
      if (route.endsWith("name dialog")) {
        await click(moreRow(host, "Rename file"));
        const dialog = host.querySelector('[aria-modal="true"]');
        const name = dialog?.querySelector<HTMLInputElement>('input[aria-label="Name"]');
        if (!dialog || !name) throw new Error("Missing the file rename dialog");
        await type(name, "unsent-name.md");
        name.focus();
        const held = await chord(name);
        expect(document.activeElement, "search must not take focus from the file name dialog").toBe(name);
        expect(held.defaultPrevented).toBe(false);
        expect(listHidden()).toBe(!wide);
        expect(name.value).toBe("unsent-name.md");
        await click([...dialog.querySelectorAll("button")].find(button => button.textContent === "Cancel"));
        expect(host.contains(dialog)).toBe(false);
        editor.focus();
      }
      expect((await chord(editor)).defaultPrevented).toBe(true);
      expect(listHidden()).toBe(false);
      expect(previewHidden()).toBe(!wide);
      expect(document.activeElement).toBe(field);
      expect(host.querySelector("textarea")).toBe(editor);
      expect(editor.value).toBe(draft);

      if (!wide) await click(file());
      expect(previewHidden()).toBe(false);
      expect(host.querySelector("textarea")).toBe(editor);
      expect(editor.value).toBe(draft);
      expect(calls()).toEqual(before);
    },
  );

  it.each([false, true])("keeps edits when an old discard confirmation is clicked during a workspace switch (notified: %s)", async notified => {
    const initial = { path: "", entries: [
      { path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false },
      { path: "b.txt", name: "b.txt", kind: "file", size: 1, mtime: 1, hidden: false, blocked: false },
    ] };
    apiMocks.list.mockResolvedValueOnce(initial);
    await mount();
    await click(byText("Edit"));
    const area = host.querySelector<HTMLTextAreaElement>("textarea");
    if (!area) throw new Error("Missing Files editor");
    await type(area, "Preserve the original draft");
    const other = [...host.querySelectorAll<HTMLButtonElement>(".file-row")][1];
    await click(other);
    const stale = byText("Discard changes");
    if (!stale) throw new Error("Missing discard confirmation");
    apiMocks.read.mockClear();
    try {
      await act(() => {
        sdkMocks.currentWorkspace = "fixture-two";
        if (notified) sdkMocks.contextChanged?.();
        stale.click();
      });
      expect(apiMocks.read).not.toHaveBeenCalledWith("b.txt");
      expect(host.querySelector("textarea")?.value).toBe("Preserve the original draft");
      expect(host.textContent).not.toContain("Discard unsaved changes?");
    } finally {
      sdkMocks.currentWorkspace = "fixture-one";
      if (notified) {
        apiMocks.list.mockResolvedValueOnce(initial);
        await act(async () => sdkMocks.contextChanged?.());
      }
    }
    const current = await vi.waitFor(() => {
      const row = [...host.querySelectorAll<HTMLButtonElement>(".file-row")].find(el => el.querySelector(".file-name")?.textContent === "b.txt");
      if (!row) throw new Error("missing current b.txt row");
      return row;
    });
    await click(current);
    await click(byText("Discard changes"));
    expect(apiMocks.read).toHaveBeenCalledExactlyOnceWith("b.txt");
    expect(host.querySelector("textarea")).toBeNull();
  });

  it.each([
    ["Cancel", "keep"],
    ["another file", "keep"],
    ["another file", "discard"],
    ["Cancel", "refuse"],
  ] as const)("protects a return to the opened text before %s (%s)", async (action, outcome) => {
    const path = "README.md", anotherPath = "b.txt";
    const opened = "# Original fixture", submitted = "# First submitted edit";
    const { ctx, files } = fakeCtx({ [path]: opened, [anotherPath]: "Different fixture" });
    const read = async (path: string) => worker["files.read.v1"]({ path }, ctx);
    const write = async (path: string, content: string, expectedRevision: string) =>
      worker["files.write.v1"]({ path, content, expectedRevision }, ctx);
    const entry = (path: string) => ({ path, name: path, kind: "file", size: 15, mtime: 1, hidden: false, blocked: false });
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [entry(path), entry(anotherPath)] });
    apiMocks.read.mockImplementationOnce(read);
    apiMocks.write.mockClear();
    sdkMocks.toast.mockClear();
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    apiMocks.write.mockImplementationOnce(async (path, content, expectedRevision) => {
      await hold;
      if (outcome === "refuse") throw new Error("Fixture refused the earlier write before changing disk.");
      return write(path, content, expectedRevision);
    });
    const settle = () => act(async () => {
      release();
      const result = apiMocks.write.mock.results[0]?.value;
      if (result) await result.catch(() => {});
    });
    try {
      await mount();
      await vi.waitFor(() => expect(host.querySelector(".preview-content")?.textContent).toContain(asPage(opened)));
      await click(byText("Edit"));
      const area = host.querySelector<HTMLTextAreaElement>("textarea");
      if (!area) throw new Error("Missing Files editor");
      await type(area, submitted);
      await click(byText("Save file"));
      expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith(path, submitted, contentHash(opened));
      const reads = apiMocks.read.mock.calls.length;
      if (action === "Cancel") {
        await act(() => {
          area.value = opened;
          area.dispatchEvent(new Event("input", { bubbles: true }));
          byText("Cancel")?.click();
        });
      } else {
        await type(area, opened);
        await click([...host.querySelectorAll(".file-row")].find(row => row.querySelector(".file-name")?.textContent === anotherPath));
      }
      expect(host.textContent).toContain("Discard unsaved changes?");
      expect(host.querySelector("textarea")?.value).toBe(opened);
      expect(apiMocks.read.mock.calls).toHaveLength(reads);
      expect(files.get(path)?.content).toBe(opened);
      expect(apiMocks.write).toHaveBeenCalledTimes(1);

      if (outcome === "discard") {
        apiMocks.read.mockImplementationOnce(read);
        await click(byText("Discard changes"));
        await vi.waitFor(() => expect(host.querySelector(".preview-content")?.textContent).toContain("Different fixture"));
        expect(host.querySelector(".preview-path")?.textContent).toBe(anotherPath);
        expect(apiMocks.read.mock.calls.slice(reads)).toEqual([[anotherPath]]);
        await click(byText("Edit"));
        await click(byText("Cancel"));
        expect(host.textContent).not.toContain("Discard unsaved changes?");
        expect(host.querySelector("textarea")).toBeNull();
        await settle();
        expect(files.get(path)?.content).toBe(submitted);
        expect(host.querySelector(".preview-path")?.textContent).toBe(anotherPath);
        expect(apiMocks.write).toHaveBeenCalledTimes(1);
        return;
      }

      await click(byText("Keep editing"));
      await settle();
      expect(host.querySelector("textarea")).toBe(area);
      expect(area.value).toBe(opened);
      expect(apiMocks.write).toHaveBeenCalledTimes(1);
      if (outcome === "refuse") {
        expect(host.textContent).toContain("Fixture refused the earlier write");
        expect(files.get(path)?.content).toBe(opened);
        await click(byText("Cancel"));
        expect(host.textContent).not.toContain("Discard unsaved changes?");
        expect(host.querySelector("textarea")).toBeNull();
        expect(apiMocks.write).toHaveBeenCalledTimes(1);
        return;
      }
      expect(files.get(path)?.content).toBe(submitted);
      expect(sdkMocks.toast).toHaveBeenCalledWith("Earlier edit saved. Newer typing is still unsaved.");
      apiMocks.write.mockImplementationOnce(write);
      await click(byText("Save file"));
      await vi.waitFor(() => expect(files.get(path)?.content).toBe(opened));
      expect(apiMocks.write.mock.calls).toEqual([
        [path, submitted, contentHash(opened)], [path, opened, contentHash(submitted)],
      ]);
    } finally { await settle(); }
  });

  it("does not ask when nothing was changed", async () => {
    await mount();
    await click(byText("Edit"));
    await click(byText("Cancel"));
    expect(host.textContent).not.toContain("Discard unsaved changes?");
    expect(host.querySelector("textarea")).toBeNull();
  });

  it("asks before Restore overwrites unsaved edits, and restores straight away when the editor is clean", async () => {
    apiMocks.checkpoints.mockResolvedValue({ checkpoints: CPS });
    const startRestore = async () => {
      if (!host.querySelector(".mk-rewind")) { await click(moreRow(host, "Open checkpoints")); await act(async () => { await Promise.resolve(); }); }
      const slider = host.querySelector('.mk-rewind [role="slider"]') as HTMLElement;
      await act(async () => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); await Promise.resolve(); });
      await click([...host.querySelectorAll(".mk-rewind button")].find((b) => /Restore/.test(b.textContent ?? "")));
      await click(byText("Restore file"));
    };
    await mount();
    await click(byText("Edit"));
    await type(host.querySelector("textarea") as HTMLTextAreaElement, "# unsaved");
    apiMocks.restore.mockClear();
    await startRestore();
    expect(host.textContent).toContain("Discard unsaved changes?");
    expect(apiMocks.restore).not.toHaveBeenCalled();
    await click(byText("Keep editing"));
    expect(apiMocks.restore).not.toHaveBeenCalled();
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("# unsaved");
    await startRestore();
    await click(byText("Discard changes"));
    expect(apiMocks.restore).toHaveBeenCalledWith("cp_a", { path: "README.md", currentHash: "reviewed-cp_a" });
  });

  it("restores without a question when nothing is being edited", async () => {
    apiMocks.checkpoints.mockResolvedValue({ checkpoints: CPS });
    await mount();
    await click(moreRow(host, "Open checkpoints"));
    await act(async () => { await Promise.resolve(); });
    const slider = host.querySelector('.mk-rewind [role="slider"]') as HTMLElement;
    await act(async () => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); await Promise.resolve(); });
    apiMocks.restore.mockClear();
    await click([...host.querySelectorAll(".mk-rewind button")].find((b) => /Restore/.test(b.textContent ?? "")));
    await click(byText("Restore file"));
    expect(host.textContent).not.toContain("Discard unsaved changes?");
    expect(apiMocks.restore).toHaveBeenCalledWith("cp_a", { path: "README.md", currentHash: "reviewed-cp_a" });
  });

  it.each(["untouched", "reverted before repaint", "changed before repaint"] as const)("finishes a verifiably unchanged Files edit without touching the worker: %s", async route => {
    apiMocks.write.mockClear();
    sdkMocks.toast.mockClear();
    await mount();
    await click(byText("Edit"));
    const field = must(host.querySelector<HTMLTextAreaElement>("textarea"));
    const save = must(byText("Save file"));
    const setText = (text: string) => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); };
    const reads = () => [apiMocks.read.mock.calls.length, apiMocks.list.mock.calls.length, apiMocks.checkpoints.mock.calls.length];
    const before = reads();
    await act(async () => {
      if (route !== "untouched") setText("# A new draft");
      if (route === "reverted before repaint") setText("# Welcome");
      (save as HTMLButtonElement).click();
      await Promise.resolve();
    });
    if (route === "changed before repaint") {
      expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith("README.md", "# A new draft", contentHash("# Welcome"));
    } else {
      expect(apiMocks.write).not.toHaveBeenCalled();
      expect(sdkMocks.toast).not.toHaveBeenCalled();
      expect(host.querySelector("textarea")).toBeNull();
      expect(host.querySelector(".preview-content")?.textContent).toContain("Welcome");
    }
    expect(reads()).toEqual(before);
  });

  it("submits the opened revision and keeps an edit private when disk changed", async () => {
    apiMocks.write.mockClear();
    apiMocks.write.mockRejectedValueOnce(new Error("The file changed since you opened it. Review the current file before saving again."));
    await mount();
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
    await type(editor, "# Own unsaved changes");
    await click(byText("Save file"));
    try {
      expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith("README.md", "# Own unsaved changes", contentHash("# Welcome"));
      await vi.waitFor(() => expect(host.querySelector('.preview-column [aria-live="assertive"]')?.textContent ?? "").toContain("changed since you opened it"));
      expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("# Own unsaved changes");
    } finally { apiMocks.write.mockClear(); }
  });

  it("does not send an unchecked write when the worker gives no revision", async () => {
    apiMocks.write.mockClear();
    apiMocks.read.mockResolvedValueOnce({ preview: { kind: "markdown", content: "# Legacy read", size: 13 } });
    await mount();
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
    await type(editor, "# Keep this draft");
    await click(byText("Save file"));
    expect(apiMocks.write).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(host.querySelector('.preview-column [aria-live="assertive"]')?.textContent ?? "").toContain("could not verify the opened file version"));
    expect(editor.value).toBe("# Keep this draft");
  });

  it.each(["wrong path", "wrong revision", "wrong bytes"] as const)("keeps the draft when a save returns %s", async issue => {
    const draft = "# Préparation";
    const bytes = new TextEncoder().encode(draft).byteLength;
    apiMocks.write.mockClear().mockResolvedValueOnce({
      path: issue === "wrong path" ? "different.md" : "README.md",
      bytes: issue === "wrong bytes" ? draft.length : bytes,
      revision: issue === "wrong revision" ? contentHash("# Earlier") : contentHash(draft),
    });
    sdkMocks.toast.mockClear();
    await mount();
    await click(byText("Edit"));
    await type(must(host.querySelector("textarea")), draft);
    await click(byText("Save file"));
    expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith("README.md", draft, contentHash("# Welcome"));
    expect(host.querySelector("textarea")?.value).toBe(draft);
    expect(host.textContent).toContain("Files could not confirm this save.");
    expect(host.querySelector(".preview-path")?.textContent).toBe("README.md");
    expect(sdkMocks.toast).not.toHaveBeenCalled();
    const reads = apiMocks.read.mock.calls.length;
    await click(byText("Compare with disk"));
    expect(apiMocks.read.mock.calls.slice(reads)).toEqual([["README.md", { trackRecent:false }]]);
    expect(apiMocks.write).toHaveBeenCalledTimes(1);
    expect(host.querySelector("textarea")?.value).toBe(draft);
  });

  it.each(["match", "different", "newer", "composing", "unverified"] as const)("reports verified draft equality in the Files disk comparison only for the exact reviewed draft: %s", async issue => {
    const draft = "# Préparation";
    const disk = issue === "different" ? "# Other disk change" : draft;
    apiMocks.write.mockClear().mockResolvedValueOnce({
      path: "README.md", bytes: 1, revision: contentHash(draft),
    });
    sdkMocks.toast.mockClear();
    await mount();
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
    await type(editor, draft);
    await click(byText("Save file"));
    await vi.waitFor(() => expect(host.textContent).toContain("Files could not confirm this save."));

    const receipt = {
      path: "README.md",
      preview: { kind: "markdown" as const, content: disk, size: new TextEncoder().encode(disk).byteLength },
      revision: contentHash(issue === "unverified" ? "# Wrong revision" : disk),
    };
    let finish!: (read: typeof receipt) => void;
    apiMocks.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const reads = apiMocks.read.mock.calls.length;
    await click(byText("Compare with disk"));
    if (issue === "newer") await type(editor, "# Newer text");
    if (issue === "composing") await act(() => { editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    await act(async () => { finish(receipt); await Promise.resolve(); });
    const dialog = must(host.querySelector('[aria-label="Compare with disk"]'));
    const match = "The file on disk matched your draft when checked.";
    if (issue === "match") expect(dialog.querySelector('[role="status"]')?.textContent).toBe(match);
    else expect(dialog.textContent).not.toContain(match);
    if (issue === "unverified") expect(dialog.textContent).toContain("Files could not verify this disk comparison.");
    else {
      expect(dialog.querySelector("pre")?.textContent).toContain("--- Opened version");
      expect(dialog.querySelector("pre")?.textContent).toContain("+" + disk);
    }
    expect(apiMocks.read.mock.calls.slice(reads)).toEqual([["README.md", { trackRecent: false }]]);
    expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith("README.md", draft, contentHash("# Welcome"));
    expect(editor.value).toBe(issue === "newer" ? "# Newer text" : draft);
    expect(sdkMocks.toast).not.toHaveBeenCalled();
  });

  it("keeps newer typing in the Files editor after an earlier save confirms", async () => {
    apiMocks.write.mockClear();
    let finish!: (saved: { path: string; bytes: number; revision?: string }) => void;
    apiMocks.write.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await mount();
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
    await type(editor, "# Submitted edit");
    await click(byText("Save file"));
    await type(editor, "# Newer unsaved edit");
    await act(async () => { finish({ path: "README.md", bytes: 16, revision: contentHash("# Submitted edit") }); await Promise.resolve(); });
    expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("# Newer unsaved edit");
    expect(byText("Save file")).toBeTruthy();
    expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith("README.md", "# Submitted edit", contentHash("# Welcome"));

    await click(byText("Save file"));
    expect(apiMocks.write).toHaveBeenLastCalledWith("README.md", "# Newer unsaved edit", contentHash("# Submitted edit"));
    expect(host.querySelector("textarea")).toBeNull();
    apiMocks.write.mockClear();
  });


  it.each(["untouched", "typed", "composing", "after receipt"] as const)("keeps a reopened Files editor after an earlier save confirms (%s)", async mode => {
    const path = "README.md", original = "# Welcome", submitted = "# Submitted edit", later = "# Deliberate newer edit";
    let finish!: (saved: { path: string; bytes: number; revision: string }) => void;
    const hold = new Promise<{ path: string; bytes: number; revision: string }>(resolve => { finish = resolve; });
    const receipt = { path, bytes: new TextEncoder().encode(submitted).byteLength, revision: contentHash(submitted) };
    const settle = () => act(async () => { finish(receipt); await hold; });
    apiMocks.write.mockClear().mockReturnValueOnce(hold);
    sdkMocks.toast.mockClear();
    const editor = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]');
    try {
      await mount();
      await click(byText("Edit"));
      const previous = must(editor());
      await type(previous, submitted);
      await click(byText("Save file"));
      expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith(path, submitted, contentHash(original));
      const reads = apiMocks.read.mock.calls.length;

      await click(byText("Cancel"));
      expect(byText("Discard changes")).toBeTruthy();
      await click(byText("Discard changes"));
      expect(editor()).toBeNull();
      if (mode === "after receipt") {
        await settle();
        expect(editor()).toBeNull(); // Completing the write should not bring a discarded edit back.
      }
      await click(byText("Edit"));
      const reopened = must(editor());
      expect(reopened).not.toBe(previous);
      expect(reopened.value).toBe(mode === "after receipt" ? submitted : original);
      if (mode === "typed") await type(reopened, later);
      const marked = `${original} あ`;
      if (mode === "composing") await act(() => {
        reopened.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        reopened.value = marked;
        reopened.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: "あ" }));
      });

      if (mode !== "after receipt") await settle();
      expect(editor()).toBe(reopened);
      expect(reopened.value).toBe(mode === "typed" ? later : mode === "composing" ? marked : submitted);
      expect(apiMocks.read.mock.calls).toHaveLength(reads);
      expect(apiMocks.write).toHaveBeenCalledTimes(1);
      expect(sdkMocks.toast).toHaveBeenLastCalledWith(mode === "typed" ? "Earlier edit saved. Newer typing is still unsaved."
        : mode === "composing" ? "Earlier edit saved. Finish composing in the editor." : "File saved");

      if (mode === "composing") await act(() => {
        reopened.value = later;
        reopened.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      });
      if (mode === "untouched" || mode === "after receipt") await type(reopened, later);
      await click(byText("Save file"));
      expect(apiMocks.write.mock.calls).toEqual([
        [path, submitted, contentHash(original)], [path, later, contentHash(submitted)],
      ]);
      expect(editor()).toBeNull();
      expect(apiMocks.read.mock.calls).toHaveLength(reads);
    } finally { finish(receipt); apiMocks.write.mockClear(); }
  });

  it.each(["composing", "clean"] as const)(
    "handles a confirmed Files save while the current editor is %s",
    async mode => {
      const path = "README.md", another = "next.md";
      const opened = "# Original fixture", submitted = "# First confirmed edit";
      const marked = `${submitted} あ`, composed = `${submitted} あさ`;
      const { ctx, files, calls } = fakeCtx({ [path]: opened, [another]: "Another fixture" });
      const read = async (file: string) => worker["files.read.v1"]({ path: file }, ctx);
      const write = async (file: string, content: string, expectedRevision: string) =>
        worker["files.write.v1"]({ path: file, content, expectedRevision }, ctx);
      const writes = () => calls.filter(call => call.capability === "host.fs" && call.op === "write").map(call => call.args.content);
      const entry = (file: string) => ({ path: file, name: file, kind: "file", size: 19, mtime: 1, hidden: false, blocked: false });
      apiMocks.list.mockResolvedValueOnce({ path: "", entries: [entry(path), entry(another)] });
      apiMocks.read.mockImplementationOnce(read);
      apiMocks.write.mockClear();
      sdkMocks.toast.mockClear();
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      apiMocks.write.mockImplementationOnce(async (file, text, expectedRevision) => {
        await held;
        return write(file, text, expectedRevision);
      });
      const settle = () => act(async () => { release(); await apiMocks.write.mock.results[0]?.value; });
      const textarea = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]');

      try {
        await mount();
        await vi.waitFor(() => expect(host.querySelector(".preview-content")?.textContent).toContain(asPage(opened)));
        await click(byText("Edit"));
        const editor = must(textarea());
        await type(editor, submitted);
        await click(byText("Save file"));
        expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith(path, submitted, contentHash(opened));
        expect(writes()).toEqual([]);
        const reads = apiMocks.read.mock.calls.length;

        if (mode === "composing") await act(() => {
          editor.focus();
          editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
          editor.value = marked;
          editor.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: "あ" }));
          // The marked text has not sent an input event or become part of the app's stored draft.
        });
        await settle();
        expect(files.get(path)?.content).toBe(submitted);
        expect(writes()).toEqual([submitted]);
        expect(apiMocks.read.mock.calls).toHaveLength(reads);
        expect(apiMocks.write).toHaveBeenCalledTimes(1);

        if (mode === "clean") {
          expect(textarea()).toBeNull();
          expect(sdkMocks.toast).toHaveBeenLastCalledWith("Saved with a checkpoint");
          return;
        }

        expect(textarea(), "the receipt must not remove the active composing editor").toBe(editor);
        expect(document.activeElement).toBe(editor);
        expect(editor.value, "a re-render must not write the submitted text over the IME's marked text").toBe(marked);
        expect(sdkMocks.toast).toHaveBeenLastCalledWith("Earlier edit saved. Finish composing in the editor.");
        await click(byText("Save file"));
        expect(apiMocks.write).toHaveBeenCalledTimes(1);

        await act(() => {
          editor.value = composed;
          editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "あさ" }));
        });
        expect(editor.value).toBe(composed);
        await click([...host.querySelectorAll(".file-row")].find(row => row.querySelector(".file-name")?.textContent === another));
        expect(host.textContent).toContain("Discard unsaved changes?");
        expect(apiMocks.read.mock.calls).toHaveLength(reads);
        await click(byText("Keep editing"));
        expect(textarea()).toBe(editor);
        expect(files.get(path)?.content).toBe(submitted);

        apiMocks.write.mockImplementationOnce(write);
        await click(byText("Save file"));
        await vi.waitFor(() => expect(textarea()).toBeNull());
        expect(files.get(path)?.content).toBe(composed);
        expect(writes()).toEqual([submitted, composed]);
        expect(apiMocks.write.mock.calls).toEqual([
          [path, submitted, contentHash(opened)], [path, composed, contentHash(submitted)],
        ]);
        expect(apiMocks.read.mock.calls).toHaveLength(reads);
      } finally { await settle(); }
    },
  );

  it.each(["success", "refusal"])("keeps an earlier file's late save %s out of the newly opened file", async outcome => {
    apiMocks.write.mockClear();
    let finish!: () => void;
    apiMocks.write.mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = () => {
        if (outcome === "success") resolve({ path: "README.md", bytes: 21 });
        else reject(new Error("Old file save refused"));
      };
    }));
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
      { path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false },
      { path: "next.md", name: "next.md", kind: "file", size: 6, mtime: 1, hidden: false, blocked: false },
    ] });
    await mount();
    await click(byText("Edit"));
    await type(must(host.querySelector("textarea")), "# Original submission");
    await click(byText("Save file"));
    apiMocks.read.mockResolvedValueOnce({ preview: { kind: "markdown", content: "# Next", size: 6 } });
    await click([...host.querySelectorAll(".file-row")].find(row => row.textContent?.includes("next.md")));
    expect(host.textContent).toContain("Discard unsaved changes?");
    await click(byText("Discard changes"));
    await vi.waitFor(() => expect(host.textContent).toContain("Next"));
    await click(byText("Edit"));
    const later = must(host.querySelector<HTMLTextAreaElement>("textarea"));
    await type(later, "# Next private draft");
    await act(async () => { finish(); await Promise.resolve(); });
    expect(host.querySelector("textarea")).toBe(later);
    expect(later.value).toBe("# Next private draft");
    expect(host.textContent).not.toContain("Old file save refused");
    expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith("README.md", "# Original submission", contentHash("# Welcome"));
    apiMocks.write.mockClear();
  });

  it("keeps the full Files draft visible while reviewing folder navigation", async () => {
    apiMocks.list.mockClear();
    apiMocks.write.mockClear();
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [
      { path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false },
      { path: "fixtures", name: "fixtures", kind: "dir", size: 0, mtime: 1, hidden: false, blocked: false },
    ] });
    await mount();
    await click(byText("Edit"));
    const editor = host.querySelector<HTMLTextAreaElement>("textarea");
    if (!editor) throw new Error("Missing Files editor");
    await type(editor, "# Private file draft");
    const folder = () => [...host.querySelectorAll(".file-row")].find(row => row.textContent?.includes("fixtures"));
    await click(folder());
    expect(host.textContent).toContain("Discard unsaved changes?");
    expect(host.querySelector("textarea")).toBe(editor);
    expect(editor.value).toBe("# Private file draft");
    expect(apiMocks.list).not.toHaveBeenCalledWith("fixtures", true);
    await click(byText("Keep editing"));
    expect(editor.value).toBe("# Private file draft");

    await click(folder());
    apiMocks.list.mockClear();
    apiMocks.list.mockResolvedValueOnce({ path: "fixtures", entries: [] });
    await click(byText("Discard changes"));
    expect(apiMocks.list).toHaveBeenCalledExactlyOnceWith("fixtures", true);
    expect(host.querySelector("textarea")).toBeNull();
    expect(apiMocks.write).not.toHaveBeenCalled();
  });

  it("shows each search result's folder and the words around a text match on a second line", async () => {
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [] });
    apiMocks.search.mockResolvedValueOnce({ results: [
      { path: "notes/session.md", kind: "file", size: 11, snippet: " the kickoff is on Monday ", match: "text" },
      { path: "kickoff.txt", kind: "file", size: 4, match: "name" },
    ] });
    await mount();
    await type(must(host.querySelector<HTMLInputElement>('[aria-label="Filter and search workspace files"]')), "kickoff");
    await vi.waitFor(() => expect(host.querySelectorAll(".file-row.with-sub")).toHaveLength(2));
    const subs = [...host.querySelectorAll(".file-sub")].map(el => el.textContent);
    // Found by its name first, then by the words in it.
    expect(subs).toEqual(["Workspace", "notes · the kickoff is on Monday"]);
  });

  it("keeps Files search when parent navigation is canceled or confirmed", async () => {
    const folder = { path: "notes", name: "notes", kind: "dir", size: 0, mtime: 1, hidden: false, blocked: false };
    const inside = { path: "notes/session.md", name: "session.md", kind: "file", size: 11, mtime: 2, hidden: false, blocked: false };
    const outside = { ...inside, path: "team.md", name: "team.md" };
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [folder] })
      .mockResolvedValueOnce({ path: "notes", entries: [inside] });
    apiMocks.search.mockResolvedValueOnce({ results: [{ ...inside, match: "text" }] });
    await mount();
    await click(host.querySelector('[role="option"]'));
    const filter = must(host.querySelector<HTMLInputElement>('[aria-label="Filter and search workspace files"]'));
    await type(filter, "kickoff");
    const row = () => host.querySelector(".file-row .file-name");
    await vi.waitFor(() => expect(row()?.textContent).toBe("session.md"));
    expect(apiMocks.search).toHaveBeenLastCalledWith("kickoff", "notes");
    await click(row());
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
    await type(editor, "# unfinished session notes");
    const listReads = apiMocks.list.mock.calls.length;
    const searches = apiMocks.search.mock.calls.length;
    const writes = apiMocks.write.mock.calls.length;
    const up = () => host.querySelector('[aria-label="Go to parent folder"]');

    await click(up());
    expect(host.textContent).toContain("Discard unsaved changes?");
    await click(byText("Keep editing"));
    expect(host.querySelector("textarea")).toBe(editor);
    expect(editor.value).toBe("# unfinished session notes");
    expect(filter.value).toBe("kickoff");
    expect(row()?.textContent).toBe("session.md");
    expect(apiMocks.list.mock.calls).toHaveLength(listReads);
    expect(apiMocks.search.mock.calls).toHaveLength(searches);

    let finish!: (r: Awaited<ReturnType<typeof apiMocks.list>>) => void;
    apiMocks.list.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    apiMocks.search.mockResolvedValueOnce({ results: [{ ...outside, match: "text" }] });
    await click(up());
    await click(byText("Discard changes"));
    try {
      expect(apiMocks.list.mock.calls.slice(listReads)).toEqual([["", true]]);
      expect(apiMocks.search.mock.calls).toHaveLength(searches);
      expect(row()).toBeNull();
      expect(filter.value).toBe("kickoff");
    } finally {
      await act(async () => { finish({ path: "", entries: [folder, outside] }); });
    }
    await vi.waitFor(() => expect(row()?.textContent).toBe("team.md"));
    expect(apiMocks.search.mock.calls.slice(searches)).toEqual([["kickoff", ""]]);
    expect(host.querySelector("textarea")).toBeNull();
    expect(apiMocks.write.mock.calls).toHaveLength(writes);
  });

  it("renames the open file without losing the unsaved text or the dirty state", async () => {
    await mount();
    await click(byText("Edit"));
    await type(host.querySelector("textarea") as HTMLTextAreaElement, "# unsaved");
    apiMocks.read.mockClear();
    await click(moreRow(host, "Rename file"));
    expect(host.textContent).not.toContain("Discard unsaved changes?");
    await type(host.querySelector('input[aria-label="Name"]') as HTMLInputElement, "moved.md");
    await click(byText("Rename"));
    expect(apiMocks.rename).toHaveBeenLastCalledWith("README.md", "moved.md");
    expect(apiMocks.read).not.toHaveBeenCalled();
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("# unsaved");
    await click([...host.querySelectorAll(".file-row")][0]);
    expect(host.textContent).toContain("Discard unsaved changes?");
  });


  it("keeps saved Recent files when the startup read arrives after a folder rename", async () => {
    const { ctx, calls } = fakeCtx({ "notes/review.md": "Review", "notes/other.md": "Not opened" });
    await worker["files.read.v1"]({ path: "notes/review.md" }, ctx);
    const snapshot = async () => {
      const result = await worker["files.widget.recent.v1"]({}, ctx);
      return { items: result.items as { id: string }[] };
    };
    const old = await snapshot();
    expect(old.items[0]?.id).toBe("notes/review.md");
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const before = apiMocks.recent.mock.calls.length;
    apiMocks.recent.mockImplementationOnce(async () => { await pending; return old; }).mockImplementationOnce(snapshot);
    apiMocks.rename.mockImplementationOnce(async (path, name) => worker["files.rename.v1"]({ path, name }, ctx));
    for (const path of ["", "notes", "plans"]) apiMocks.list.mockImplementationOnce(async () => {
      const result = await worker["files.list.v1"]({ path, includeHidden: true }, ctx);
      return { ...result, entries: result.entries.map(entry => ({ ...entry, mtime: entry.mtime ?? 0 })) };
    });
    const row = (path: string) => host.querySelector(`[role="option"][title="${path}"]`);
    await mount();
    await click(row("notes"));
    await vi.waitFor(() => expect(row("notes/review.md")).not.toBeNull());
    await click(moreRow(host, "Rename folder"));
    await type(must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]')), "plans");
    await click(byText("Rename"));
    await vi.waitFor(() => expect(row("plans/review.md")).not.toBeNull());
    expect((await snapshot()).items[0]?.id).toBe("plans/review.md");
    await click(byText("Recent"));
    await act(async () => { release(); await pending; });
    await vi.waitFor(() => expect(host.textContent).not.toContain("Checking saved recent files"));
    expect(row("plans/review.md")).not.toBeNull();
    expect(row("plans/other.md")).toBeNull();
    expect(apiMocks.recent.mock.calls).toHaveLength(before + 2);
    expect(calls.filter(call => call.capability === "host.fs" && call.op === "rename")).toHaveLength(1);
  });

  it.each(["clean preview", "open draft"] as const)("retains both recently opened files when their folder is renamed with a %s", async mode => {
    const original = "workshop-notes", moved = "planning-notes";
    const first = "01-agenda.md", active = "02-summary.md", unopened = "03-unopened.md";
    const draft = "# Private unsaved summary";
    const paths = (folder: string) => [`${folder}/${first}`, `${folder}/${active}`];
    const { ctx, store, calls } = fakeCtx({
      [`${original}/${first}`]: "# Agenda",
      [`${original}/${active}`]: "# Saved summary",
      [`${original}/${unopened}`]: "# Never opened",
    });
    const list = async (path: string) => {
      const result = await worker["files.list.v1"]({ path, includeHidden: true }, ctx);
      return { ...result, entries: result.entries.map(entry => ({ ...entry, mtime: entry.mtime ?? 0 })) };
    };
    const read = async (path: string) => worker["files.read.v1"]({ path }, ctx);
    for (const path of ["", original, moved]) apiMocks.list.mockImplementationOnce(() => list(path));
    apiMocks.read.mockImplementationOnce(read).mockImplementationOnce(read);
    if (mode === "clean preview") apiMocks.read.mockImplementationOnce(read);
    apiMocks.rename.mockImplementationOnce(async (path, name) => worker["files.rename.v1"]({ path, name }, ctx));
    const start = { reads: apiMocks.read.mock.calls.length, recent: apiMocks.recent.mock.calls.length, writes: apiMocks.write.mock.calls.length };
    const row = (path: string) => host.querySelector(`[role="option"][title="${path}"]`);
    const recentRows = () => [...host.querySelectorAll('[role="option"]')].map(entry => entry.getAttribute("title")).sort();
    const storedPaths = () => (store.get(RECENT_KEY) as { path: string }[]).map(entry => entry.path).sort();

    await mount();
    await click(row(original));
    await vi.waitFor(() => expect(row(`${original}/${first}`)).not.toBeNull());
    await click(row(`${original}/${first}`));
    await vi.waitFor(() => expect(host.querySelector(".preview-content")?.textContent).toContain("Agenda"));
    await click(row(`${original}/${active}`));
    await vi.waitFor(() => expect(host.querySelector(".preview-content")?.textContent).toContain("Saved summary"));
    await click(byText("Recent"));
    expect(recentRows()).toEqual(paths(original));
    expect(storedPaths()).toEqual(paths(original));
    let editor: HTMLTextAreaElement | undefined;
    if (mode === "open draft") {
      await click(byText("Edit"));
      editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
      await type(editor, draft);
    }

    await click(moreRow(host, "Rename folder"));
    await type(must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]')), moved);
    await click(byText("Rename"));
    await vi.waitFor(() => expect(host.querySelector(".preview-path")?.textContent).toBe(`${moved}/${active}`));
    if (mode === "clean preview") await vi.waitFor(() => expect(host.querySelector(".preview-content")?.textContent).toContain("Saved summary"));
    expect(storedPaths(), "the worker has already recorded both moved Recent entries").toEqual(paths(moved));
    expect(recentRows()).toEqual(paths(moved));
    expect(apiMocks.read.mock.calls.slice(start.reads)).toEqual([
      [`${original}/${first}`], [`${original}/${active}`],
      ...(mode === "clean preview" ? [[`${moved}/${active}`]] : []),
    ]);
    expect(apiMocks.recent.mock.calls).toHaveLength(start.recent + 1);
    expect(apiMocks.write.mock.calls).toHaveLength(start.writes);
    expect(calls.filter(call => call.capability === "host.fs" && call.op === "rename")).toHaveLength(1);
    if (editor) {
      expect(host.querySelector('textarea[aria-label="Edit 02-summary.md"]')).toBe(editor);
      expect(editor.value).toBe(draft);
    }
  });

  it.each(["listed", "refused"] as const)("saves a confirmed renamed Files draft while the destination listing is pending (%s)", async outcome => {
    const from = "workshop", to = "planning";
    const original = `${from}/notes.md`, relocated = `${to}/notes.md`;
    const saved = "# Saved notes", draft = "# Private unsaved change";
    const { ctx, files } = fakeCtx({ [original]: saved });
    const list = async (path: string) => {
      const result = await worker["files.list.v1"]({ path, includeHidden: true }, ctx);
      return { ...result, entries: result.entries.map(entry => ({ ...entry, mtime: entry.mtime ?? 0 })) };
    };
    const row = (path: string) => host.querySelector(`[role="option"][title="${path}"]`);
    apiMocks.list.mockImplementationOnce(() => list("")).mockImplementationOnce(() => list(from));
    apiMocks.read.mockImplementationOnce(async path => worker["files.read.v1"]({ path }, ctx));
    apiMocks.rename.mockImplementationOnce(async (path, name) => worker["files.rename.v1"]({ path, name }, ctx));
    await mount();
    await click(row(from));
    await vi.waitFor(() => expect(row(original)).not.toBeNull());
    await click(row(original));
    await vi.waitFor(() => expect(host.querySelector(".preview-content")?.textContent).toContain(asPage(saved)));
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
    await type(editor, draft);
    const writes = apiMocks.write.mock.calls.length, reads = apiMocks.read.mock.calls.length, renames = apiMocks.rename.mock.calls.length;
    const lists = apiMocks.list.mock.calls.length;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    apiMocks.list.mockImplementationOnce(async () => {
      await gate;
      if (outcome === "refused") throw new Error("Temporary refusal checking the moved folder");
      return list(to);
    });
    try {
      await click(moreRow(host, "Rename folder"));
      await type(must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]')), to);
      await click(byText("Rename"));
      expect(apiMocks.rename.mock.calls.slice(renames)).toEqual([[from, to]]);
      await vi.waitFor(() => expect(apiMocks.list.mock.calls.slice(lists)).toEqual([[to, true]]));
      expect(files.has(original)).toBe(false);
      expect(files.get(relocated)?.content).toBe(saved);
      expect(host.querySelector(".preview-path")?.textContent).toBe(relocated);
      expect(host.querySelector("textarea")).toBe(editor);
      expect(editor.value).toBe(draft);
      const save = byText("Save file") as HTMLButtonElement;
      expect(save.disabled).toBe(false);
      apiMocks.write.mockImplementationOnce(async (path, content, expectedRevision) =>
        worker["files.write.v1"]({ path, content, expectedRevision }, ctx));
      await click(save);
      expect(apiMocks.write.mock.calls.slice(writes)).toEqual([[relocated, draft, contentHash(saved)]]);
      await vi.waitFor(() => expect(files.get(relocated)?.content).toBe(draft));
      expect(files.has(original)).toBe(false);
      await vi.waitFor(() => expect(host.querySelector("textarea")).toBeNull());
    } finally { await act(async () => { release(); await gate; }); }
    if (outcome === "refused") {
      expect(host.textContent).toContain("Temporary refusal checking the moved folder");
      apiMocks.list.mockImplementationOnce(() => list(to));
      await click(byText("Retry folder"));
    }
    await vi.waitFor(() => expect(row(relocated)).not.toBeNull());
    expect(host.querySelector(".preview-path")?.textContent).toBe(relocated);
    expect(host.querySelector(".preview-content")?.textContent).toContain(asPage(draft));
    expect(apiMocks.list.mock.calls.slice(lists)).toEqual(outcome === "refused" ? [[to, true], [to, true]] : [[to, true]]);
    expect(apiMocks.read.mock.calls.slice(reads)).toEqual([]);
    expect(apiMocks.rename.mock.calls.slice(renames)).toEqual([[from, to]]);
    expect(apiMocks.write.mock.calls.slice(writes)).toEqual([[relocated, draft, contentHash(saved)]]);
  });

  it("retains unrelated Files siblings during a confirmed file rename and pending refresh", async () => {
    const original = "README.md", relocated = "proposal.md", sibling = "sibling.md";
    const saved = "# Saved fixture", draft = "# Unsaved renamed draft";
    const { ctx, files } = fakeCtx({ [original]: saved, [sibling]: "# Sibling" });
    const list = async () => {
      const result = await worker["files.list.v1"]({ path: "", includeHidden: true }, ctx);
      return { ...result, entries: result.entries.map(entry => ({ ...entry, mtime: entry.mtime ?? 0 })) };
    };
    const row = (path: string) => host.querySelector(`[role="option"][title="${path}"]`);
    apiMocks.list.mockImplementationOnce(list);
    apiMocks.read.mockImplementationOnce(async path => worker["files.read.v1"]({ path }, ctx));
    apiMocks.rename.mockImplementationOnce(async (path, name) => worker["files.rename.v1"]({ path, name }, ctx));
    await mount();
    await vi.waitFor(() => expect(host.querySelector(".preview-content")?.textContent).toContain(asPage(saved)));
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
    await type(editor, draft);
    expect(row(sibling)).not.toBeNull();
    const writes = apiMocks.write.mock.calls.length, reads = apiMocks.read.mock.calls.length, lists = apiMocks.list.mock.calls.length;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    apiMocks.list.mockImplementationOnce(async () => {
      await gate;
      throw new Error("Temporary refusal checking the same folder");
    });
    try {
      await click(moreRow(host, "Rename file"));
      await type(must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]')), relocated);
      await click(byText("Rename"));
      await vi.waitFor(() => expect(apiMocks.list.mock.calls.slice(lists)).toEqual([["", true]]));
      expect(host.querySelector(".preview-path")?.textContent).toBe(relocated);
      expect(row(sibling)).not.toBeNull();
      expect(row(original)).toBeNull();
      expect(row(relocated)).toBeNull(); // Wait for the listing's own metadata.
      expect(host.querySelector(".location-count")).toBeNull();
      await click(row(sibling));
      expect(host.querySelector('[aria-label="Discard unsaved changes?"]')).not.toBeNull();
      expect(apiMocks.read.mock.calls.slice(reads)).toEqual([]);
      await click(byText("Keep editing"));
      expect(host.querySelector("textarea")).toBe(editor);
      expect(editor.value).toBe(draft);
      apiMocks.write.mockImplementationOnce(async (path, content, expectedRevision) =>
        worker["files.write.v1"]({ path, content, expectedRevision }, ctx));
      await click(byText("Save file"));
      await vi.waitFor(() => expect(files.get(relocated)?.content).toBe(draft));
      await vi.waitFor(() => expect(host.querySelector("textarea")).toBeNull());
      expect(files.has(original)).toBe(false);
    } finally { await act(async () => { release(); await gate; }); }

    expect(row(sibling)).not.toBeNull();
    expect(row(relocated)).toBeNull();
    expect(host.querySelector(".location-count")).toBeNull();
    apiMocks.list.mockImplementationOnce(list);
    await click(byText("Retry folder"));
    await vi.waitFor(() => expect(row(relocated)).not.toBeNull());
    expect(row(sibling)).not.toBeNull();
    expect(host.querySelector(".location-count")?.textContent).toBe("2 items");
    expect(host.querySelector(".preview-path")?.textContent).toBe(relocated);
    expect(apiMocks.list.mock.calls.slice(lists)).toEqual([["", true], ["", true]]);
    expect(apiMocks.read.mock.calls.slice(reads)).toEqual([]);
    expect(apiMocks.write.mock.calls.slice(writes)).toEqual([[relocated, draft, contentHash(saved)]]);
  });

  it("retries a confirmed rename’s failed destination listing without discarding its open draft", async () => {
    const from = "workshop", to = "planning";
    const original = `${from}/notes.md`, relocated = `${to}/notes.md`;
    const draft = "# Private unsaved change";
    const { ctx, files, calls } = fakeCtx({ [original]: "# Saved notes" });
    const list = async (path: string) => {
      const result = await worker["files.list.v1"]({ path, includeHidden: true }, ctx);
      return { ...result, entries: result.entries.map(entry => ({ ...entry, mtime: entry.mtime ?? 0 })) };
    };
    apiMocks.list.mockImplementationOnce(() => list("")).mockImplementationOnce(() => list(from));
    apiMocks.read.mockImplementationOnce(async path => worker["files.read.v1"]({ path }, ctx));
    apiMocks.rename.mockImplementationOnce(async (path, name) => worker["files.rename.v1"]({ path, name }, ctx));
    const row = (path: string) => host.querySelector(`[role="option"][title="${path}"]`);
    await mount();
    await click(row(from));
    await vi.waitFor(() => expect(row(original)).not.toBeNull());
    await click(row(original));
    await vi.waitFor(() => expect(host.querySelector(".preview-content")?.textContent).toContain("Saved notes"));
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>("textarea"));
    await type(editor, draft);
    apiMocks.list.mockRejectedValueOnce(new Error("Temporary failure listing the renamed folder"));
    const writes = apiMocks.write.mock.calls.length, restores = apiMocks.restore.mock.calls.length;
    await click(moreRow(host, "Rename folder"));
    await type(must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]')), to);
    await click(byText("Rename"));
    await vi.waitFor(() => expect(host.querySelector(".preview-path")?.textContent).toBe(relocated));
    await vi.waitFor(() => expect(host.textContent).toContain("Temporary failure listing the renamed folder")); // the listing is read after the preview has moved
    expect(host.querySelector("textarea")).toBe(editor);
    expect(editor.value).toBe(draft);
    const lists = apiMocks.list.mock.calls.length;
    apiMocks.list.mockImplementationOnce(() => list(to));
    await click(byText("Retry folder"));
    expect(host.textContent).not.toContain("Discard unsaved changes?");
    await vi.waitFor(() => expect(row(relocated)).not.toBeNull());
    expect(row(original)).toBeNull();
    expect(apiMocks.list.mock.calls.slice(lists)).toEqual([[to, true]]);
    expect(host.querySelector("textarea")).toBe(editor);
    expect(editor.value).toBe(draft);
    expect(files.get(relocated)?.content).toBe("# Saved notes");
    expect(apiMocks.write.mock.calls).toHaveLength(writes);
    expect(apiMocks.restore.mock.calls).toHaveLength(restores);
    expect(calls.filter(call => call.capability === "host.fs" && call.op === "rename")).toHaveLength(1);
  });

  it.each(["composing", "clean"] as const)(
    "finishes a confirmed rename with the current editor %s during its folder refresh",
    async mode => {
      await mount();
      const original = "README.md", moved = "moved.md";
      const listed = { path: "", entries: [{ path: moved, name: moved, kind: "file", size: 9, mtime: 1, hidden: false, blocked: false }] };
      let finish!: (value: Awaited<ReturnType<typeof apiMocks.list>>) => void;
      const pending = new Promise<Awaited<ReturnType<typeof apiMocks.list>>>(resolve => { finish = resolve; });
      apiMocks.list.mockReturnValueOnce(pending);
      const calls = { rename: apiMocks.rename.mock.calls.length, read: apiMocks.read.mock.calls.length,
        list: apiMocks.list.mock.calls.length, write: apiMocks.write.mock.calls.length };
      const currentPath = () => host.querySelector(".preview-path")?.textContent;
      try {
        await click(moreRow(host, "Rename file"));
        await type(must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]')), moved);
        await click(byText("Rename"));
        expect(apiMocks.rename.mock.calls.slice(calls.rename)).toEqual([[original, moved]]);
        expect(apiMocks.list.mock.calls.slice(calls.list)).toEqual([["", true]]);
        expect(host.querySelector('input[aria-label="Name"]')).toBeNull();
        expect(currentPath()).toBe(original);
        expect(apiMocks.read.mock.calls.slice(calls.read)).toEqual([]);

        await click(byText("Edit"));
        const editor = must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]'));
        expect(editor.value).toBe("# Welcome");
        if (mode === "composing") await act(() => {
          // Composition has started, but the editor has not received a text input event.
          editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        });
        expect(currentPath()).toBe(original);
        expect(host.querySelector("textarea")).toBe(editor);
        expect(apiMocks.read.mock.calls.slice(calls.read)).toEqual([]);
        await act(async () => { finish(listed); await pending; });

        expect(currentPath()).toBe(moved);
        expect(host.querySelector('.file-row[aria-selected="true"] .file-name')?.textContent).toBe(moved);
        if (mode === "clean") {
          expect(apiMocks.read.mock.calls.slice(calls.read)).toEqual([[moved]]);
          expect(host.querySelector("textarea")).toBeNull();
          await vi.waitFor(() => expect(host.querySelector('[aria-label="File preview"]')?.textContent).toContain("Welcome"));
        } else {
          expect(host.querySelector('textarea[aria-label="Edit moved.md"]')).toBe(editor);
          expect(apiMocks.read.mock.calls.slice(calls.read)).toEqual([]);
          const text = "# 完成した下書き";
          await act(() => {
            editor.value = text;
            editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: text }));
          });
          // A discard confirmation proves final text entered the draft, not just the DOM value.
          await click(byText("Cancel"));
          expect(host.textContent).toContain("Discard unsaved changes?");
          await click(byText("Keep editing"));
          expect(host.querySelector('textarea[aria-label="Edit moved.md"]')).toBe(editor);
          expect(editor.value).toBe(text);
        }
        expect(apiMocks.rename.mock.calls.slice(calls.rename)).toEqual([[original, moved]]);
        expect(apiMocks.list.mock.calls.slice(calls.list)).toEqual([["", true]]);
        expect(apiMocks.write.mock.calls).toHaveLength(calls.write);
      } finally {
        await act(async () => { finish(listed); await pending; });
      }
    },
  );

  it.each(["finished Escape", "explicit Cancel"] as const)("reserves Escape for the Files name composition before intentional dismissal (%s)", async dismissal => {
    await mount();
    const creates = apiMocks.create.mock.calls.length;
    await click(host.querySelector('[aria-label="New file"]'));
    const dialog = must(host.querySelector<HTMLElement>('[role="dialog"][aria-label="New file"]'));
    const field = must(dialog.querySelector<HTMLInputElement>('input[aria-label="Name"]'));
    const escapeKey = () => {
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      field.dispatchEvent(event);
      return event;
    };
    const partial = "下書";
    let composingEscape!: KeyboardEvent;
    await act(() => {
      field.focus();
      field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      field.value = partial;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      composingEscape = escapeKey();
    });
    expect(host.querySelector('[role="dialog"][aria-label="New file"]')).toBe(dialog);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe(partial);
    expect(composingEscape.defaultPrevented).toBe(false);
    expect(apiMocks.create.mock.calls).toHaveLength(creates);

    if (dismissal === "explicit Cancel") await click(byText("Cancel"));
    else {
      let finishedEscape!: KeyboardEvent;
      await act(() => {
        field.value = "下書き.md";
        field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: field.value }));
        finishedEscape = escapeKey();
      });
      expect(finishedEscape.defaultPrevented).toBe(true);
    }
    expect(host.querySelector('[role="dialog"][aria-label="New file"]')).toBeNull();
    expect(apiMocks.create.mock.calls).toHaveLength(creates);
  });

  it("keeps a pending file name open and sends one create for a rapid shortcut and click", async () => {
    apiMocks.create.mockClear();
    let refuse!: (reason: Error) => void;
    apiMocks.create.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    await mount();
    await click(host.querySelector('[aria-label="New file"]'));
    const name = must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]'));
    await type(name, "pending.txt");
    await act(() => {
      name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      byText("Create file")?.click();
    });
    try {
      expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith("pending.txt");
      expect(name.readOnly).toBe(true);
      await act(() => {
        byText("Cancel")?.click();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(host.querySelector('input[aria-label="Name"]')).toBe(name);
    } finally {
      await act(async () => { refuse(new Error("Fixture refused the create")); await Promise.resolve(); });
      apiMocks.create.mockClear();
    }
    expect(host.querySelector('[role="alert"]')?.textContent ?? "").toContain("Fixture refused");
    expect(name.value).toBe("pending.txt");
    expect(name.readOnly).toBe(false);
  });

  it.each([{ path: "other.txt", bytes: 0 }, { path: "pending.txt", bytes: 1 }])(
    "keeps New file open for an unconfirmed creation receipt %j", async receipt => {
      await mount();
      const toastBefore = sdkMocks.toast.mock.calls.length;
      const before = apiMocks.list.mock.calls.length;
      await click(host.querySelector('[aria-label="New file"]'));
      const name = must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]'));
      await type(name, "pending.txt");
      apiMocks.create.mockResolvedValueOnce(receipt);
      try {
        await click(byText("Create file"));
        expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith("pending.txt");
      } finally { apiMocks.create.mockClear(); }
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("Check the folder before trying again.");
      expect(name.value).toBe("pending.txt");
      expect(name.readOnly).toBe(false);
      expect(apiMocks.list.mock.calls).toHaveLength(before);
      expect(apiMocks.read).not.toHaveBeenCalledWith(receipt.path);
      expect(sdkMocks.toast.mock.calls).toHaveLength(toastBefore);
    });


  it.each(["dirty", "composing", "clean"] as const)(
    "finishes a confirmed New file with the previous preview %s during its folder refresh",
    async mode => {
      await mount();
      const created = `created-after-refresh-${mode}.md`;
      const row = (path: string, size: number) => ({ path, name: path, kind: "file", size, mtime: 1, hidden: false, blocked: false });
      const listed = { path: "", entries: [row("README.md", 9), row(created, 0)] };
      let finish!: (value: Awaited<ReturnType<typeof apiMocks.list>>) => void;
      const pending = new Promise<Awaited<ReturnType<typeof apiMocks.list>>>(resolve => { finish = resolve; });
      apiMocks.list.mockReturnValueOnce(pending);
      const createBefore = apiMocks.create.mock.calls.length, readBefore = apiMocks.read.mock.calls.length;
      const writeBefore = apiMocks.write.mock.calls.length, toastBefore = sdkMocks.toast.mock.calls.length;
      const currentPath = () => host.querySelector(".preview-path")?.textContent;
      const draft = "# New text during folder refresh";
      let editor: HTMLTextAreaElement | null = null;
      try {
        await click(host.querySelector('[aria-label="New file"]'));
        await type(must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]')), created);
        await click(byText("Create file"));
        expect(apiMocks.create.mock.calls.slice(createBefore)).toEqual([[created]]);
        expect(host.querySelector('input[aria-label="Name"]')).toBeNull();
        expect(currentPath()).toBe("README.md");
        expect(sdkMocks.toast.mock.calls.slice(toastBefore)).toEqual([[`Created ${created}`]]);

        if (mode !== "clean") {
          await click(byText("Edit"));
          editor = must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]'));
          if (mode === "dirty") await type(editor, draft);
          else await act(() => { must(editor).dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
        }

        await act(async () => { finish(listed); await pending; });
        expect([...host.querySelectorAll(".file-row .file-name")].map(el => el.textContent)).toContain(created);
        expect(apiMocks.create.mock.calls.slice(createBefore)).toEqual([[created]]);
        expect(apiMocks.write.mock.calls).toHaveLength(writeBefore);
        expect(sdkMocks.toast.mock.calls.slice(toastBefore)).toEqual([[`Created ${created}`]]);
        if (mode === "clean") {
          expect(apiMocks.read.mock.calls.slice(readBefore)).toEqual([[created]]);
          expect(currentPath()).toBe(created);
          return;
        }

        expect(currentPath()).toBe("README.md");
        expect(apiMocks.read.mock.calls.slice(readBefore)).toEqual([]);
        expect(host.querySelector('textarea[aria-label="Edit README.md"]')).toBe(editor);
        expect(host.textContent).not.toContain("Discard unsaved changes?");
        if (mode === "composing") {
          await act(() => {
            must(editor).value = draft;
            must(editor).dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: draft }));
          });
        }
        expect(must(editor).value).toBe(draft);
      } finally {
        await act(async () => { finish(listed); await pending; });
        apiMocks.create.mockClear();
      }
    },
  );


  it.each(["draft", "composition", "modal"] as const)("honors the Files topbar Find action with a compact preview (%s)", async mode => {
    sdkMocks.slot = "sidebar-panel";
    await mount();
    const row = () => must(host.querySelector<HTMLButtonElement>('.file-row[title="README.md"]'));
    const column = () => must(host.querySelector('.file-column'));
    const filter = () => must(host.querySelector<HTMLInputElement>('[aria-label="Filter and search workspace files"]'));
    await click(row());
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]'));
    const draft = "# Unsaved Find fixture";
    await type(editor, draft);
    editor.focus();
    expect(column().classList.contains("hidden-narrow")).toBe(true);

    if (mode === "composition") {
      await act(() => { editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    } else if (mode === "modal") {
      await click(moreRow(host, "Rename file"));
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Name");
    }
    const previousFocus = document.activeElement;
    const writes = apiMocks.write.mock.calls.length;
    const find = sdkMocks.uiActions.get("files.find.open.v1");
    if (!find) throw new Error("Files did not register Find file");
    let receipt!: ReturnType<typeof find>;
    await act(() => { receipt = find(); });
    if (mode === "draft") {
      expect(column().classList.contains("hidden-narrow")).toBe(false);
      expect(await receipt).toEqual({ focused: true });
      expect(document.activeElement).toBe(filter());
      await click(row());
      expect(column().classList.contains("hidden-narrow")).toBe(true);
      expect(host.querySelector('[aria-label="Discard unsaved changes?"]')).toBeNull();
    } else {
      expect(await receipt).toEqual({ focused: false });
      expect(column().classList.contains("hidden-narrow")).toBe(true);
      expect(document.activeElement).toBe(previousFocus);
      if (mode === "composition") await act(() => {
        editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: draft }));
      });
    }
    expect(host.querySelector('textarea[aria-label="Edit README.md"]')).toBe(editor);
    expect(editor.value).toBe(draft);
    expect(apiMocks.write.mock.calls).toHaveLength(writes);
  });

  it.each(["another file", "Cancel"] as const)("keeps an unfinished composition when activating %s", async action => {
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: ["README.md", "other.md"].map(path => ({
      path, name: path, kind: "file", size: 9, mtime: 1, hidden: false, blocked: false,
    })) });
    await mount();
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]'));
    const reads = apiMocks.read.mock.calls.length, writes = apiMocks.write.mock.calls.length;
    const activate = () => click(action === "Cancel" ? byText("Cancel") : host.querySelector('[role="option"][title="other.md"]'));
    await act(() => {
      editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      editor.value = "# 途中";
    });
    await activate();
    expect(host.querySelector('textarea[aria-label="Edit README.md"]')).toBe(editor);
    expect(editor.value).toBe("# 途中");
    expect(host.textContent).not.toContain("Discard unsaved changes?");
    expect(apiMocks.read.mock.calls).toHaveLength(reads);
    await act(() => {
      editor.value = "# 完成した下書き";
      editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: editor.value }));
    });
    await activate();
    expect(host.textContent).toContain("Discard unsaved changes?");
    await click(byText("Keep editing"));
    expect(editor.value).toBe("# 完成した下書き");
    await activate();
    await click(byText("Discard changes"));
    expect(host.querySelector('textarea[aria-label="Edit README.md"]')).toBeNull();
    expect(apiMocks.read.mock.calls.slice(reads)).toEqual(action === "Cancel" ? [] : [["other.md"]]);
    expect(apiMocks.write.mock.calls).toHaveLength(writes);
  });

  it.each([false, true])("keeps the composing editor during a Mini file link (checkpoints: %s)", async checkpoints => {
    await mount();
    await click(byText("Edit"));
    const editor = must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]'));
    const currentPath = () => host.querySelector(".preview-path")?.textContent;
    const readBefore = apiMocks.read.mock.calls.length, listBefore = apiMocks.list.mock.calls.length;
    const checkpointsBefore = apiMocks.checkpoints.mock.calls.length, writes = apiMocks.write.mock.calls.length;
    const toasts = sdkMocks.toast.mock.calls.length;
    const path = "another/current.md";
    const open = (includeCheckpoints = false) => sdkMocks.command?.({
      name: "view.params", args: { path, checkpoints: includeCheckpoints },
    });
    const noNavigation = () => {
      expect(currentPath()).toBe("README.md");
      expect(host.querySelector('textarea[aria-label="Edit README.md"]')).toBe(editor);
      expect(apiMocks.read.mock.calls).toHaveLength(readBefore);
      expect(apiMocks.list.mock.calls).toHaveLength(listBefore);
      expect(apiMocks.checkpoints.mock.calls).toHaveLength(checkpointsBefore);
      expect(apiMocks.write.mock.calls).toHaveLength(writes);
    };

    await act(async () => {
      editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      editor.value = "# 途中"; // No input event yet.
      open(checkpoints);
    });
    noNavigation();
    expect(sdkMocks.toast.mock.calls.slice(toasts)).toEqual([["Finish composing your text, then open the file again."]]);
    expect(host.textContent).not.toContain("Discard unsaved changes?");
    const text = "# 完成した下書き";
    await act(async () => {
      editor.value = text;
      editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: text }));
    });
    noNavigation();
    expect(editor.value).toBe(text);

    await act(async () => { open(); });
    expect(host.textContent).toContain("Discard unsaved changes?");
    noNavigation();
    await click(byText("Keep editing"));
    expect(editor.value).toBe(text);
    await act(async () => { open(); });
    await click(byText("Discard changes"));
    expect(currentPath()).toBe(path);
    expect(apiMocks.read.mock.calls.slice(readBefore)).toEqual([[path]]);
    expect(apiMocks.list.mock.calls.slice(listBefore)).toEqual([["another", true]]);
    expect(apiMocks.write.mock.calls).toHaveLength(writes);
  });

  it.each(["keep editing", "discard", "clean", "workspace history"] as const)(
    "opens a Files history link only after the applicable draft decision (%s)",
    async route => {
      await mount();
      await click(byText("Edit"));
      const editor = must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]'));
      const dirty = route !== "clean";
      const draft = "# Unsent workshop notes";
      if (dirty) await type(editor, draft);
      const target = "workshop/notes.md";
      const currentPath = () => host.querySelector(".preview-path")?.textContent;
      const history = () => host.querySelector('[role="dialog"][aria-label="Checkpoints"]');
      const before = {
        checkpoints: apiMocks.checkpoints.mock.calls.length, read: apiMocks.read.mock.calls.length, list: apiMocks.list.mock.calls.length,
        write: apiMocks.write.mock.calls.length, restore: apiMocks.restore.mock.calls.length, diff: apiMocks.diff.mock.calls.length,
      };
      const newReads = () => ({
        checkpoints: apiMocks.checkpoints.mock.calls.slice(before.checkpoints),
        read: apiMocks.read.mock.calls.slice(before.read),
        list: apiMocks.list.mock.calls.slice(before.list),
      });
      const selectTarget = () => {
        const text = "# Workshop file";
        apiMocks.list.mockResolvedValueOnce({ path: "workshop", entries: [
          { path: target, name: "notes.md", kind: "file", size: 15, mtime: 1, hidden: false, blocked: false },
        ] });
        apiMocks.read.mockResolvedValueOnce({ preview: previewOf(target, text), revision: contentHash(text) });
      };
      const mockHistory = (path = target) => apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: [
        { ...must(CPS[0]), id: "cp_workshop", path, label: "Workshop checkpoint" },
      ] });
      const sendLink = (path?: string) => act(() => {
        // This is the open.params pair emitted by files.widget.checkpoints.v1 for an ordinary checkpoint card.
        sdkMocks.command?.({ name: "view.params", args: { ...(path ? { path } : {}), checkpoints: true } });
      });
      const kept = () => {
        expect(currentPath()).toBe("README.md");
        expect(host.querySelector("textarea")).toBe(editor);
        expect(editor.value).toBe(draft);
      };
      const waitingForDecision = () => {
        kept();
        expect({ ...newReads(), historyOpen: !!history() }).toEqual({ checkpoints: [], read: [], list: [], historyOpen: false });
      };

      if (route === "workspace history") {
        mockHistory("README.md");
        await sendLink();
        await vi.waitFor(() => expect(history()?.textContent).toContain("Workshop checkpoint"));
        expect(host.textContent).not.toContain("Discard unsaved changes?");
        expect(newReads()).toEqual({ checkpoints: [[undefined]], read: [], list: [] });
        kept();
      } else if (route === "clean") {
        selectTarget();
        mockHistory();
        await sendLink(target);
        expect(host.textContent).not.toContain("Discard unsaved changes?");
      } else {
        await sendLink(target);
        expect(host.textContent).toContain("Discard unsaved changes?");
        waitingForDecision();
        if (route === "keep editing") {
          await click(byText("Keep editing"));
          waitingForDecision();
          expect(host.textContent).not.toContain("Discard unsaved changes?");
        } else {
          selectTarget();
          mockHistory();
          await click(byText("Discard changes"));
        }
      }

      if (route === "discard" || route === "clean") {
        await vi.waitFor(() => expect(history()?.textContent).toContain("Workshop checkpoint"));
        expect(currentPath()).toBe(target);
        // The sheet names the file in its header; scoped cards no longer repeat the path.
        expect(history()?.textContent).toContain("notes.md");
        expect(host.querySelector("textarea")).toBeNull();
        expect(newReads()).toEqual({ checkpoints: [[target]], read: [[target]], list: [["workshop", true]] });
      }
      expect(apiMocks.write.mock.calls).toHaveLength(before.write);
      expect(apiMocks.restore.mock.calls).toHaveLength(before.restore);
      expect(apiMocks.diff.mock.calls).toHaveLength(before.diff);
    },
  );

  it.each(["loaded", "loading"] as const)("releases the old %s Rewind when an ordinary file link opens", async state => {
    await mount();
    const old = { checkpoints: [{ ...must(CPS[0]), path: "README.md", label: "Old file checkpoint" }] };
    let release!: (reply: typeof old) => void;
    const hold = new Promise<typeof old>(resolve => { release = resolve; });
    if (state === "loading") apiMocks.checkpoints.mockReturnValueOnce(hold);
    else apiMocks.checkpoints.mockResolvedValueOnce(old);
    try {
      const before = {
        history: apiMocks.checkpoints.mock.calls.length, reads: apiMocks.read.mock.calls.length,
        writes: apiMocks.write.mock.calls.length, restores: apiMocks.restore.mock.calls.length,
      };
      await click(moreRow(host, "Open checkpoints"));
      const history = () => host.querySelector('[role="dialog"][aria-label="Checkpoints"]');
      const beforeLink = state === "loading" ? "Reading checkpoints" : "Old file checkpoint";
      await vi.waitFor(() => expect(history()?.textContent).toContain(beforeLink));
      const path = "workshop/notes.md";
      await act(() => { sdkMocks.command?.({ name: "view.params", args: { path } }); });
      expect(host.querySelector(".preview-path")?.textContent).toBe(path);
      expect(history()).toBeNull();
      await act(async () => { release(old); await hold; });
      expect(history()).toBeNull();
      expect(apiMocks.read.mock.calls.slice(before.reads)).toEqual([[path]]);
      expect(apiMocks.checkpoints.mock.calls.slice(before.history)).toEqual([["README.md"]]);
      expect(apiMocks.write.mock.calls).toHaveLength(before.writes);
      expect(apiMocks.restore.mock.calls).toHaveLength(before.restores);
    } finally { release(old); }
  });

  it("opens a Mini file link from an untouched editor", async () => {
    await mount();
    await click(byText("Edit"));
    const readBefore = apiMocks.read.mock.calls.length;
    const path = "another/clean.md";
    await act(async () => { sdkMocks.command?.({ name: "view.params", args: { path } }); });
    expect(host.querySelector(".preview-path")?.textContent).toBe(path);
    expect(apiMocks.read.mock.calls.slice(readBefore)).toEqual([[path]]);
    expect(host.textContent).not.toContain("Discard unsaved changes?");
  });

  it("creates a new file from the dialog and shows the validation error for a bad name", async () => {
    await mount();
    await click(host.querySelector('[aria-label="New file"]'));
    const input = host.querySelector('input[aria-label="Name"]') as HTMLInputElement;
    await type(input, "a/b.txt");
    await click(byText("Create file"));
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/cannot contain/);
    expect(apiMocks.create).not.toHaveBeenCalled();
    await type(input, "todo.txt");
    await click(byText("Create file"));
    expect(apiMocks.create).toHaveBeenCalledWith("todo.txt");
    expect(apiMocks.read).toHaveBeenCalledWith("todo.txt");
  });

  it("keeps the newer Files preview after an earlier rename finishes", async () => {
    apiMocks.rename.mockClear();
    let finish!: (result: { path: string; from: string }) => void;
    const pending = new Promise<{ path: string; from: string }>(resolve => { finish = resolve; });
    apiMocks.rename.mockReturnValueOnce(pending);
    await mount();
    await click(moreRow(host, "Rename file"));
    await type(host.querySelector<HTMLInputElement>('input[aria-label="Name"]') as HTMLInputElement, "renamed.md");
    try {
      await click(byText("Rename"));
      expect(apiMocks.rename).toHaveBeenCalledExactlyOnceWith("README.md", "renamed.md");
      await act(async () => { sdkMocks.command?.({ name: "view.params", args: { path: "another/current.md" } }); });
      await vi.waitFor(() => expect(host.querySelector(".preview-path")?.textContent).toBe("another/current.md"));
      const before = apiMocks.list.mock.calls.length;
      await act(async () => { finish({ path: "renamed.md", from: "README.md" }); await pending; });
      expect(apiMocks.list.mock.calls).toHaveLength(before);
      expect(host.querySelector(".preview-path")?.textContent).toBe("another/current.md");
      expect(apiMocks.read).not.toHaveBeenCalledWith("renamed.md");
    } finally { finish({ path: "renamed.md", from: "README.md" }); }
  });

  it("does not replace the current workspace bookmarks with an earlier rename refresh", async () => {
    let finish: (result: { bookmarks: string[] }) => void = () => { throw new Error("missing bookmark refresh"); };
    const previous = new Promise<{ bookmarks: string[] }>(resolve => { finish = resolve; });
    apiMocks.bookmarks.mockClear().mockResolvedValueOnce({ bookmarks: [] }).mockReturnValueOnce(previous).mockResolvedValueOnce({ bookmarks: [] });
    await mount();
    try {
      const rename = moreRow(host, "Rename file");
      if (!rename) throw new Error("missing Rename file");
      await click(rename);
      const field = host.querySelector<HTMLInputElement>('input[aria-label="Name"]');
      if (!field) throw new Error("missing filename field");
      await type(field, "renamed.md");
      await click(byText("Rename"));
      await vi.waitFor(() => expect(apiMocks.bookmarks).toHaveBeenCalledTimes(2));

      const add = () => moreRow(host, "Bookmark this folder");
      await act(async () => { sdkMocks.currentWorkspace = "fixture-two"; sdkMocks.contextChanged?.(); });
      await vi.waitFor(() => expect(add()?.disabled).toBe(false));
      expect(apiMocks.bookmarks).toHaveBeenCalledTimes(3);

      await act(async () => { finish({ bookmarks: [""] }); await previous; });
      expect(add()?.disabled).toBe(false);
      expect(moreRow(host, "Remove folder bookmark")).toBeNull();
    } finally {
      finish({ bookmarks: [] });
      sdkMocks.currentWorkspace = "fixture-one";
    }
  });

  it("follows a confirmed rename even if its saved history could not be updated", async () => {
    apiMocks.rename.mockResolvedValueOnce({ path: "renamed.md", from: "README.md", trackingIncomplete: true });
    sdkMocks.toast.mockClear();
    await mount();
    await click(moreRow(host, "Rename file"));
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Name"]');
    if (!field) throw new Error("missing filename field");
    await type(field, "renamed.md");
    await click(byText("Rename"));
    await vi.waitFor(() => expect(host.querySelector(".preview-path")?.textContent).toBe("renamed.md"));
    expect(sdkMocks.toast).toHaveBeenCalledWith("Renamed to renamed.md. Some saved bookmarks, Recent entries, or checkpoints may still use the old name.", "Undo");
  });

  it("tells Mini's window the person's rename, paths only, for the Editor's makers and Copy links (Kin)", async () => {
    const posted = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
    try {
      await mount();
      await click(moreRow(host, "Rename file"));
      const field = host.querySelector<HTMLInputElement>('input[aria-label="Name"]');
      if (!field) throw new Error("missing filename field");
      await type(field, "renamed.md");
      await click(byText("Rename"));
      await vi.waitFor(() => expect(host.querySelector(".preview-path")?.textContent).toBe("renamed.md"));
      expect(posted.mock.calls.filter(([m]) => (m as { type?: string }).type === "files.moved")).toEqual([[{ mini: 1, type: "files.moved", from: "README.md", to: "renamed.md" }, "*"]]);
    } finally { posted.mockRestore(); }
  });

  it("does not rename a same-named file from a preview left open in another workspace", async () => {
    apiMocks.rename.mockClear();
    await mount();
    const rename = () => moreRow(host, "Rename file");
    try {
      await act(async () => { sdkMocks.currentWorkspace = "fixture-two"; sdkMocks.contextChanged?.(); });
      await vi.waitFor(() => expect(host.querySelector(".file-row .file-name")?.textContent).toBe("README.md"));
      expect(host.querySelector(".preview-path")?.textContent).toBe("README.md");
      await click(rename());
      // If the old preview wrongly opened the dialog, finishing it would send the rename against fixture-two.
      const unexpected = host.querySelector<HTMLInputElement>('input[aria-label="Name"]');
      if (unexpected) {
        await type(unexpected, "wrong-workspace.md");
        await click(byText("Rename"));
      }
      expect(apiMocks.rename).not.toHaveBeenCalled();
      expect(host.textContent).toContain("Open the file in this workspace before renaming it.");

      await click(host.querySelector(".file-row"));
      await vi.waitFor(() => expect(host.querySelector('[aria-label="File preview"]')?.textContent).toContain("Welcome"));
      await click(rename());
      const field = host.querySelector<HTMLInputElement>('input[aria-label="Name"]');
      if (!field) throw new Error("missing current rename field");
      await type(field, "confirmed.md");
      await click(byText("Rename"));
      expect(apiMocks.rename).toHaveBeenCalledExactlyOnceWith("README.md", "confirmed.md");
    } finally {
      sdkMocks.currentWorkspace = "fixture-one";
    }
  });

  it("does not rename the active path while an earlier Files save is in flight", async () => {
    apiMocks.write.mockClear();
    apiMocks.rename.mockClear();
    let release = () => {};
    const held = new Promise<void>(done => { release = done; });
    apiMocks.write.mockImplementationOnce(async (path, content) => {
      await held;
      return { path, bytes: content.length, revision: contentHash(content) };
    });
    await mount();
    await click(byText("Edit"));
    await type(must(host.querySelector("textarea")), "# Pending save");
    const rename = must(moreRow(host, "Rename file"));
    try {
      await click(byText("Save file"));
      expect(apiMocks.write).toHaveBeenCalledTimes(1);
      await click(rename);
      const stale = host.querySelector<HTMLInputElement>('input[aria-label="Name"]');
      if (stale) { await type(stale, "stale.md"); await click(byText("Rename")); }
      expect(apiMocks.rename).not.toHaveBeenCalled();
    } finally { await act(async () => { release(); await held; }); }
    await vi.waitFor(() => expect(host.querySelector("textarea")).toBeNull());
    await click(moreRow(host, "Rename file"));
    await type(must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]')), "fresh.md");
    await click(byText("Rename"));
    expect(apiMocks.rename).toHaveBeenCalledExactlyOnceWith("README.md", "fresh.md");
  });

  it("does not save the old Files pathname while a rename is in flight", async () => {
    apiMocks.write.mockClear();
    apiMocks.rename.mockClear();
    let release = () => {};
    const held = new Promise<void>(done => { release = done; });
    apiMocks.rename.mockImplementationOnce(async (from, path) => { await held; return { from, path }; });
    await mount();
    await click(byText("Edit"));
    await type(must(host.querySelector("textarea")), "# Keep my draft");
    const save = byText("Save file");
    try {
      await click(moreRow(host, "Rename file"));
      await type(must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]')), "renamed.md");
      await click(byText("Rename"));
      expect(apiMocks.rename).toHaveBeenCalledTimes(1);
      await click(save);
      expect(apiMocks.write).not.toHaveBeenCalled();
    } finally { await act(async () => { release(); await held; }); }
    await vi.waitFor(() => expect(host.querySelector(".preview-path")?.textContent).toBe("renamed.md"));
    expect(host.querySelector("textarea")?.value).toBe("# Keep my draft");
    await click(byText("Save file"));
    expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith("renamed.md", "# Keep my draft", contentHash("# Welcome"));
  });

  it.each([
    {from:"README.md", path:"different.md"},
    {from:"another.md", path:"new.md"},
  ])("does not move the active draft on an unmatched rename receipt: %j", async receipt => {
    apiMocks.rename.mockClear().mockResolvedValueOnce({...receipt, trackingIncomplete:true});
    sdkMocks.toast.mockClear();
    await mount();
    await click(byText("Edit"));
    await type(must(host.querySelector("textarea")), "# Keep this draft");
    await click(moreRow(host, "Rename file"));
    const field = must(host.querySelector<HTMLInputElement>('input[aria-label="Name"]'));
    await type(field, "new.md");
    const lists = apiMocks.list.mock.calls.length;
    await click(byText("Rename"));
    expect(apiMocks.rename).toHaveBeenCalledExactlyOnceWith("README.md", "new.md");
    expect(host.querySelector(".preview-path")?.textContent).toBe("README.md");
    expect(host.querySelector("textarea")?.value).toBe("# Keep this draft");
    expect(host.querySelector('[role="alert"]')?.textContent ?? "").toContain("Files could not confirm this rename");
    expect(field.value).toBe("new.md");
    expect(apiMocks.list.mock.calls).toHaveLength(lists);
    expect(sdkMocks.toast).not.toHaveBeenCalled();
  });

  it("renames the selected file and surfaces a conflict from the worker", async () => {
    await mount();
    await click(moreRow(host, "Rename file"));
    const input = host.querySelector('input[aria-label="Name"]') as HTMLInputElement;
    expect(input.value).toBe("README.md");
    apiMocks.rename.mockRejectedValueOnce(new Error('"x.md" already exists in this folder.'));
    await type(input, "x.md");
    await click(byText("Rename"));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("already exists");
    await click(byText("Rename"));
    expect(apiMocks.rename).toHaveBeenLastCalledWith("README.md", "x.md");
  });

  it("Escape in the filter box clears the filter", async () => {
    await mount();
    const input = host.querySelector('input[aria-label="Filter and search workspace files"]') as HTMLInputElement;
    await act(async () => { input.value = "abc"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(input.value).toBe("abc");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(input.value).toBe("");
  });

  it("copies the file path with an icon-swap button", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await mount();
    const copy = host.querySelector('[aria-label="Copy path"]') as HTMLButtonElement;
    expect(copy).toBeTruthy();
    await act(async () => { copy.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith("README.md");
    expect(host.querySelector('[aria-label="Copied path"]')).toBeTruthy();
  });
  it("copies just the file name from the More menu", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await mount();
    await click(moreRow(host, "Copy file name"));
    expect(writeText).toHaveBeenCalledWith("README.md");
  });
  it("does not copy the previous Files path through a late clipboard fallback", async () => {
    let fail!: (error: Error) => void;
    const pending = new Promise<void>((_resolve, reject) => { fail = reject; });
    const writeText = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined);
    const fallback = vi.fn(() => true);
    const original = Object.getOwnPropertyDescriptor(document, "execCommand");
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(document, "execCommand", { value: fallback, configurable: true });
    try {
      await mount();
      const old = host.querySelector<HTMLButtonElement>('[aria-label="Copy path"]');
      if (!old) throw new Error("Missing old path copy");
      await act(() => old.click());
      expect(writeText).toHaveBeenCalledExactlyOnceWith("README.md");
      await act(async () => { sdkMocks.command?.({ name: "view.params", args: { path: "another/current.md" } }); });
      await vi.waitFor(() => expect(host.querySelector(".preview-path")?.textContent).toBe("another/current.md"));
      await act(async () => { fail(new Error("Fixture clipboard denied")); await pending.catch(() => {}); });
      expect(fallback).not.toHaveBeenCalled();
      expect(host.querySelector('[aria-label="Copied path"]')).toBeNull();
      const current = host.querySelector<HTMLButtonElement>('[aria-label="Copy path"]');
      if (!current) throw new Error("Missing current path copy");
      await act(async () => { current.click(); });
      expect(writeText.mock.calls).toEqual([["README.md"], ["another/current.md"]]);
      await vi.waitFor(() => expect(host.querySelector('[aria-label="Copied path"]')).toBeTruthy());
    } finally {
      fail(new Error("Fixture cleanup"));
      if (original) Object.defineProperty(document, "execCommand", original); else Reflect.deleteProperty(document, "execCommand");
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("offers Open in Reader for a PDF and hands it over as the standard open.file intent", async () => {
    sdkMocks.toast.mockClear(); sdkMocks.send.mockClear();
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [{ path: "papers/a.pdf", name: "a.pdf", kind: "file", size: 90000, mtime: 1, hidden: false, blocked: false }] });
    apiMocks.read.mockResolvedValueOnce({ preview: { kind: "pdf", summary: "PDF document · 87.9 KB", size: 90000 } } as never);
    await mount();
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Open in Reader")) as HTMLButtonElement;
    expect(button).toBeTruthy();
    expect(host.querySelector('[aria-label="PDF document"]')?.textContent).toContain("PDF document · 87.9 KB");
    await act(async () => { button.click(); await Promise.resolve(); });
    expect(sdkMocks.send).toHaveBeenCalledTimes(1);
    expect(sdkMocks.send).toHaveBeenCalledWith({ intent: "open.file", data: { path: "${workspace}/papers/a.pdf", mime: "application/pdf" } });
    expect(sdkMocks.toast).not.toHaveBeenCalled();
  });
  it.each([
    ["pending", "Opening this PDF needs approval in Requests."],
    ["denied", "The request to open this PDF was declined."],
    ["cancelled", null],
  ])("keeps a Files PDF open and reports the Reader handoff outcome: %s", async (status, message) => {
    sdkMocks.toast.mockClear();
    sdkMocks.send.mockClear().mockResolvedValueOnce({ok:false, handler:"dev.mini.reader", status});
    apiMocks.read.mockResolvedValueOnce({preview:{kind:"pdf", summary:"PDF document", size:1}});
    await mount();
    const open = [...host.querySelectorAll("button")].find(b => b.textContent?.includes("Open in Reader"));
    if (!open) throw new Error("Missing Open in Reader");
    await act(async () => { open.click(); for (let i = 0; i < 6; i++) await Promise.resolve(); });
    expect(sdkMocks.send).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[aria-label="PDF document"]')).not.toBeNull();
    if (message) await vi.waitFor(() => expect(sdkMocks.toast).toHaveBeenCalledExactlyOnceWith(message));
    else expect(sdkMocks.toast).not.toHaveBeenCalled();
  });

  it.each(["selected reader error", "timeout", "legacy handler error"] as const)(
    "keeps the Files PDF preview and one uncertain result separate from a missing app: %s",
    async scenario => {
      sdkMocks.toast.mockClear();
      sdkMocks.toastError.mockClear();
      sdkMocks.send.mockClear();
      if (scenario === "legacy handler error") sdkMocks.send.mockResolvedValueOnce({ ok: false, handler: null, status: "none" });
      if (scenario === "timeout") sdkMocks.send.mockRejectedValueOnce(Object.assign(new Error("Synthetic shell timed out"), { code: "timeout" }));
      else sdkMocks.send.mockResolvedValueOnce({ ok: false, handler: "dev.mini.reader", status: "error" });
      apiMocks.list.mockResolvedValueOnce({ path: "", entries: [{ path: "sample.pdf", name: "sample.pdf", kind: "file", size: 7, mtime: 1, hidden: false, blocked: false }] });
      apiMocks.read.mockResolvedValueOnce({ preview: { kind: "pdf", summary: "Synthetic PDF preview", size: 7 } });
      await mount();
      const preview = host.querySelector('[aria-label="PDF document"]');
      const open = () => must([...host.querySelectorAll("button")].find(button => button.textContent?.includes("Open in Reader")));
      const expectedActions = scenario === "legacy handler error" ? ["open.file", "open.pdf"] : ["open.file"];
      const primary = { intent: "open.file", data: { path: `${WORKSPACE}/sample.pdf`, mime: "application/pdf" } };
      const readCount = apiMocks.read.mock.calls.length;
      await act(() => { open().click(); });
      await vi.waitFor(() => expect(open().disabled).toBe(false));
      expect(sdkMocks.send).toHaveBeenCalledTimes(expectedActions.length);
      expect(sdkMocks.send).toHaveBeenNthCalledWith(1, primary);
      if (expectedActions.length === 2) expect(sdkMocks.send).toHaveBeenNthCalledWith(2, { intent: "open.pdf", data: { path: `${WORKSPACE}/sample.pdf` } });
      expect(sdkMocks.toastError).toHaveBeenCalledExactlyOnceWith("Couldn’t confirm the PDF opened. Check Reader before trying again.");
      expect(sdkMocks.toast).not.toHaveBeenCalled();
      expect(host.querySelector('[aria-label="PDF document"]')).toBe(preview);
      expect(apiMocks.read).toHaveBeenCalledTimes(readCount);

      await act(() => { open().click(); });
      await vi.waitFor(() => expect(open().disabled).toBe(false));
      expect(sdkMocks.send).toHaveBeenCalledTimes(expectedActions.length + 1);
      expect(sdkMocks.send).toHaveBeenLastCalledWith(primary);
      expect(sdkMocks.toastError).toHaveBeenCalledTimes(1);
    },
  );

  it("tells the person to install Reader when nothing handles open.file or open.pdf", async () => {
    sdkMocks.toast.mockClear();
    sdkMocks.send.mockClear();
    sdkMocks.send.mockResolvedValueOnce({ ok: false, handler: null, status: "none" }).mockResolvedValueOnce({ ok: false, handler: null, status: "none" });
    apiMocks.read.mockResolvedValueOnce({ preview: { kind: "pdf", summary: "PDF document · 1.0 KB", size: 1000 } } as never);
    await mount();
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Open in Reader")) as HTMLButtonElement;
    await act(async () => { button.click(); for (let i = 0; i < 6; i++) await Promise.resolve(); });
    expect((sdkMocks.send.mock.calls as unknown as { intent: string }[][]).map((c) => must(c[0]).intent)).toEqual(["open.file", "open.pdf"]); // the older intent is the fallback
    expect(sdkMocks.toast).toHaveBeenCalledWith("Install Reader to read PDFs in Mini");
  });
});

describe("Files chrome in and out of Mini's shell", () => {
  const realParent = Object.getOwnPropertyDescriptor(window, "parent");
  const hostInShell = (on: boolean) => Object.defineProperty(window, "parent", { configurable: true, get: () => (on ? ({} as Window) : window) });
  afterEach(() => { if (realParent) Object.defineProperty(window, "parent", realParent); else hostInShell(false); });

  it("titles the open file, with the app name and folder as the subtitle", () => {
    expect(filesTitle("", null)).toEqual(["Workspace", "Files"]);
    expect(filesTitle("docs/specs", null)).toEqual(["specs", "Files · docs/specs"]);
    expect(filesTitle("docs", "docs/plan.md")).toEqual(["plan.md", "Files · docs"]);
    const long = `${"a-very-long-name-".repeat(8)}final.md`;
    const [title, subtitle] = filesTitle(`docs/${"deep/".repeat(20)}x`, `docs/${long}`);
    expect(title.length).toBeLessThanOrEqual(40); expect(title.endsWith("final.md")).toBe(true); expect(title).toContain("…");
    expect(subtitle.length).toBeLessThanOrEqual(64);
    expect(middleEllipsis("short.md", 40)).toBe("short.md");
  });

  it("standalone keeps the folder toolbar and breadcrumb rows", async () => {
    hostInShell(false);
    await mount();
    expect(host.querySelector(".toolbar:not(.unified)")).toBeTruthy();
    expect(host.querySelector(".location")).toBeTruthy();
    expect(sdkMocks.setTitle).toHaveBeenLastCalledWith("README.md", "Files");
  });

  it("hosted merges navigation and actions into one slim bar", async () => {
    hostInShell(true);
    await mount();
    expect(host.querySelectorAll("header").length).toBe(1);
    const bar = must(host.querySelector(".toolbar.unified"));
    expect(bar).toBeTruthy();
    expect(host.querySelector(".location")).toBeNull();
    expect(bar.querySelector('nav[aria-label="Breadcrumbs"]')).toBeTruthy();
    expect(bar.querySelector(".root-switch")).toBeNull();
    // At rest the bar holds the crumbs, New file and More; folder actions such as Open checkpoints are rows of More.
    expect([...bar.querySelectorAll("button[aria-label]")].map(b => b.getAttribute("aria-label"))).toEqual(["New file", "More"]);
    expect(bar.querySelector('[aria-label="Open checkpoints"]')).toBeNull();
    expect(moreRow(host, "Open checkpoints")).toBeTruthy();
    expect(bar.textContent).toContain("1 item");
  });
});

it.each(["comparison text", "current revision", "different checkpoint", "missing checkpoint ID"])("blocks Restore for an unverified comparison: %s", async issue => {
  apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS });
  const shaped = { diff: "--- checkpoint\n+++ current\n-old\n+new", checkpoint: must(CPS[0]), currentExists: true,
    review: { path:"README.md", currentHash:"reviewed-cp_a" } };
  const invalid = issue === "comparison text" ? { ...shaped, diff: undefined }
    : issue === "current revision" ? { ...shaped, review: { path: "README.md" } }
    : issue === "different checkpoint" ? { ...shaped, checkpoint: CPS[1] }
    : { ...shaped, checkpoint: {} };
  apiMocks.diff.mockResolvedValueOnce(invalid as unknown as Awaited<ReturnType<typeof apiMocks.diff>>);
  await mount();
  const count = apiMocks.restore.mock.calls.length;
  const row3 = moreRow(host, "Open checkpoints");
  await act(async () => { must(row3).click(); });
  const restore = must(must(host.querySelector<HTMLButtonElement>(".checkpoint-card .checkpoint-main")).parentElement).querySelectorAll("button")[1];
  await act(async () => { restore.click(); });
  expect(host.querySelector('[aria-label="Reviewed checkpoint comparison"]')).toBeNull();
  expect([...host.querySelectorAll('[role="alert"]')].map(el => el.textContent)).toContain("Files could not verify this comparison. Choose the checkpoint again before restoring.");
  expect(apiMocks.restore).toHaveBeenCalledTimes(count);
  apiMocks.diff.mockResolvedValueOnce(shaped);
  await act(async () => { restore.click(); });
  expect(host.querySelector('[aria-label="Reviewed checkpoint comparison"]')?.textContent).toContain("+new");
  expect(host.textContent).not.toContain("Files could not verify this comparison");
  expect(apiMocks.restore).toHaveBeenCalledTimes(count);
});

it.each([false, true])("distinguishes an existing empty file from a missing file in Files checkpoint comparison (missing: %s)", async missing => {
  sdkMocks.slot = "sidebar-panel";
  const file = "README.md";
  const { ctx, files, calls } = fakeCtx({ [file]: "" });
  const { checkpoint } = await worker["files.checkpoint.create.v1"]({ path: file, label: "Saved empty fixture" }, ctx);
  if (missing) files.delete(file);
  apiMocks.list.mockResolvedValueOnce({ path: "", entries: missing ? [] : [
    { path: file, name: file, kind: "file", size: 0, mtime: 1, hidden: false, blocked: false },
  ] });
  apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: [checkpoint] });
  apiMocks.diff.mockImplementationOnce(async id => worker["files.checkpoint.diff.v1"]({ id }, ctx));
  await mount();
  const row4 = moreRow(host, "Open checkpoints");
  await act(async () => { must(row4).click(); });
  const savedCheckpoint = [...host.querySelectorAll<HTMLButtonElement>(".checkpoint-main")].find(button => button.textContent?.includes("Saved empty fixture"));
  if (!savedCheckpoint) throw new Error("Missing the saved empty checkpoint fixture");
  const firstCall = calls.length, reads = apiMocks.diff.mock.calls.length, writes = apiMocks.write.mock.calls.length, restores = apiMocks.restore.mock.calls.length;

  await act(async () => { savedCheckpoint.click(); await apiMocks.diff.mock.results.at(-1)?.value; });
  const comparison = host.querySelector('[aria-label="Checkpoint difference"]');
  const response = await apiMocks.diff.mock.results.at(-1)?.value;
  expect(response?.currentExists).toBe(!missing);
  expect(response?.review.currentHash).toBe(missing ? null : contentHash(""));
  // The worker's diff is identical for these two cases. Only the confirmed existence is different.
  expect(comparison?.querySelector("pre")?.textContent).toBe("--- checkpoint\n+++ current\n ");
  const message = "The current file was missing when Files checked.";
  expect(comparison?.querySelector('[role="status"]')?.textContent ?? "").toBe(missing ? message : "");
  expect(apiMocks.diff.mock.calls.slice(reads)).toEqual([[checkpoint.id]]);
  expect(apiMocks.write).toHaveBeenCalledTimes(writes);
  expect(apiMocks.restore).toHaveBeenCalledTimes(restores);
  expect(calls.slice(firstCall).filter(call => call.capability === "host.fs").map(call => call.op))
    .toEqual(missing ? ["stat"] : ["stat", "read"]);

  const restore = [...host.querySelectorAll<HTMLButtonElement>(".checkpoint-card button")].find(button => button.textContent?.trim() === "Restore");
  if (!restore) throw new Error("Missing Restore for this checkpoint");
  await act(() => restore.click());
  const dialog = host.querySelector('[role="dialog"][aria-label="Restore this checkpoint?"]');
  expect(dialog?.textContent).toContain(missing
    ? "README.md is missing. Restoring will recreate it from this checkpoint."
    : "README.md will be replaced with the saved version. The current file will be checkpointed first.");
  if (missing) expect(dialog?.textContent).not.toContain("checkpointed first");
  expect(apiMocks.restore).toHaveBeenCalledTimes(restores);
  const cancel = [...(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(button => button.textContent?.trim() === "Cancel");
  await act(() => cancel?.click());

  const slider = host.querySelector<HTMLElement>('.mk-rewind [role="slider"]');
  if (!slider) throw new Error("Missing checkpoint timeline");
  await act(() => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })); });
  expect(host.querySelector('[aria-label="Checkpoint difference"]')).toBeNull();
  expect(host.textContent).not.toContain(message);
  expect(apiMocks.diff.mock.calls.slice(reads)).toEqual([[checkpoint.id]]);
});

it("does not replace the selected checkpoint comparison with a slower one", async () => {
  apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS });
  let release!: (result: Awaited<ReturnType<typeof apiMocks.diff>>) => void;
  apiMocks.diff.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  await mount();
  const row5 = moreRow(host, "Open checkpoints");
  await act(async () => { must(row5).click(); });
  const card = (label: string) => must([...host.querySelectorAll<HTMLButtonElement>(".checkpoint-main")].find(button => button.textContent?.includes(label)));
  await act(async () => { card("Before write").click(); });
  await act(async () => { card("Manual checkpoint").click(); });
  await vi.waitFor(() => expect(host.querySelector('[aria-label="Checkpoint difference"]')?.textContent).toContain("old line from cp_b"));
  await act(async () => { release({ diff: "Outdated older comparison", checkpoint: { id: "cp_a" }, currentExists: true, review: { path: "README.md", currentHash: "reviewed-cp_a" } }); });
  expect(card("Manual checkpoint").getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelector('[aria-label="Checkpoint difference"]')?.textContent).toContain("old line from cp_b");
  expect(host.textContent).not.toContain("Outdated older comparison");
});


it.each(["result", "error"] as const)("keeps the current checkpoint comparison pending after an older %s", async outcome => {
  apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS });
  const diffCount = apiMocks.diff.mock.calls.length;
  const writeCount = apiMocks.write.mock.calls.length;
  const restoreCount = apiMocks.restore.mock.calls.length;
  const reading = () => [...host.querySelectorAll('[role="status"]')]
    .find(node => node.textContent === "Reading checkpoint comparison…");
  const diff = () => host.querySelector('[aria-label="Checkpoint difference"]');
  const card = (label: string) => must([...host.querySelectorAll<HTMLButtonElement>(".checkpoint-main")].find(button => button.textContent?.includes(label)));
  const reply = (id: string) => ({ diff: `Comparison for ${id}`, checkpoint: { id }, currentExists: true, review: { path: "README.md", currentHash: `reviewed-${id}` } });
  let finishA!: (value: ReturnType<typeof reply>) => void, failA!: (reason: Error) => void;
  let finishB!: (value: ReturnType<typeof reply>) => void, failB!: (reason: Error) => void;

  await mount();
  const row6 = moreRow(host, "Open checkpoints");
  await act(async () => { must(row6).click(); });
  expect(reading()).toBeUndefined();
  apiMocks.diff.mockImplementationOnce(() => new Promise((resolve, reject) => { finishA = resolve; failA = reject; }));
  try {
    await act(async () => { card("Before write").click(); });
    expect(reading()).toBeDefined();
    expect(diff()).toBeNull();
    apiMocks.diff.mockImplementationOnce(() => new Promise((resolve, reject) => { finishB = resolve; failB = reject; }));
    await act(async () => { card("Manual checkpoint").click(); });
    expect(card("Manual checkpoint").getAttribute("aria-pressed")).toBe("true");
    expect(reading()).toBeDefined();

    await act(async () => {
      if (outcome === "result") finishA(reply("cp_a"));
      else failA(new Error("Older comparison failed"));
    });
    expect(reading()).toBeDefined();
    expect(diff()).toBeNull();
    expect(host.textContent).not.toContain("Older comparison failed");

    await act(async () => {
      if (outcome === "result") finishB(reply("cp_b"));
      else failB(new Error("Current comparison failed"));
    });
    expect(reading()).toBeUndefined();
    if (outcome === "result") expect(diff()?.textContent).toContain("Comparison for cp_b");
    else expect(host.querySelector('[role="alert"]')?.textContent).toContain("Current comparison failed");
    expect(apiMocks.diff.mock.calls.slice(diffCount)).toEqual([["cp_a"], ["cp_b"]]);
    expect(apiMocks.restore).toHaveBeenCalledTimes(restoreCount);
    expect(apiMocks.write).toHaveBeenCalledTimes(writeCount);
  } finally {
    await act(async () => { finishA?.(reply("cp_a")); finishB?.(reply("cp_b")); });
  }
});

it.each(["Current file", "Close and reopen"])("discards an old checkpoint response after %s", async action => {
  apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS });
  if (action === "Close and reopen") apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS });
  let reject!: (reason: Error) => void;
  apiMocks.diff.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  await mount();
  const open = () => must(moreRow(host, "Open checkpoints"));
  const opener2930 = open();
  await act(async () => { opener2930.click(); });
  await act(async () => { must(host.querySelector<HTMLButtonElement>(".checkpoint-main")).click(); });
  const reading = () => [...host.querySelectorAll('[role="status"]')]
    .find(node => node.textContent === "Reading checkpoint comparison…");
  const diffCount = apiMocks.diff.mock.calls.length;
  try {
    expect(reading()).toBeDefined();
    if (action === "Current file") {
      const slider = must(host.querySelector('.mk-rewind [role="slider"]'));
      await act(async () => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    } else {
      const close = must(host.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="Close"]'));
      await act(async () => { close.click(); });
      expect(host.querySelector(".mk-rewind")).toBeNull();
      const opener2944 = open();
      await act(async () => { opener2944.click(); });
    }
    expect(reading()).toBeUndefined();
    expect(apiMocks.diff).toHaveBeenCalledTimes(diffCount);
  } finally {
    await act(async () => { reject(new Error("Outdated checkpoint error")); });
  }
  expect(reading()).toBeUndefined();
  expect(host.querySelector('[aria-label="Checkpoint difference"]')).toBeNull();
  expect(host.textContent).not.toContain("Outdated checkpoint error");
});

it("keeps the reopened checkpoint list when the previous list arrives late", async () => {
  let finish!: (value: Awaited<ReturnType<typeof apiMocks.checkpoints>>) => void;
  apiMocks.checkpoints.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ checkpoints: [CPS[1]] });
  await mount();
  const open = () => must(moreRow(host, "Open checkpoints"));
  const opener2962 = open();
  await act(async () => { opener2962.click(); });
  await act(async () => { must(host.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="Close"]')).click(); });
  const opener2964 = open();
  await act(async () => { opener2964.click(); });
  await vi.waitFor(() => expect(host.querySelector(".checkpoint-main")?.textContent).toContain("Manual checkpoint"));
  await act(async () => { finish({ checkpoints: [CPS[0]] }); });
  expect(host.querySelector(".checkpoint-main")?.textContent).toContain("Manual checkpoint");
  expect(host.querySelector(".checkpoint-list")?.textContent).not.toContain("Before write");
});

it("restores a checkpoint once on repeated confirmation before repaint", async () => {
  apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS });
  let finish!: (result: Awaited<ReturnType<typeof apiMocks.restore>>) => void;
  apiMocks.restore.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const calls = apiMocks.restore.mock.calls.length;
  await mount();
  const row7 = moreRow(host, "Open checkpoints");
  await act(async () => { must(row7).click(); });
  const restore = must(must(host.querySelector<HTMLButtonElement>(".checkpoint-card .checkpoint-main")).parentElement).querySelectorAll("button")[1];
  await act(async () => { restore.click(); });
  const confirm = must([...host.querySelectorAll("button")].find(b => b.textContent === "Restore file"));
  try {
    await act(() => { confirm.click(); confirm.click(); });
    expect(apiMocks.restore.mock.calls.slice(calls)).toEqual([["cp_a", { path: "README.md", currentHash: "reviewed-cp_a" }]]);
    expect(confirm.disabled).toBe(true);
  } finally {
    await act(async () => { finish?.({ restored: true, path: "README.md", checkpointId: "cp_a" }); });
  }
  await vi.waitFor(() => expect(host.textContent).not.toContain("Restore this checkpoint?"));
  await vi.waitFor(() => expect(sdkMocks.toast).toHaveBeenLastCalledWith("Checkpoint restored"));
});

it("acknowledges the confirmed Files restore before the checkpoint list refresh finishes", async () => {
  let fail!: (reason: Error) => void;
  const refresh = new Promise<Awaited<ReturnType<typeof apiMocks.checkpoints>>>((_resolve, reject) => { fail = reject; });
  apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS })
    .mockReturnValueOnce(refresh)
    .mockResolvedValueOnce({ checkpoints: CPS });
  const listStart = apiMocks.checkpoints.mock.calls.length;
  const restoreStart = apiMocks.restore.mock.calls.length;
  await mount();
  const row8 = moreRow(host, "Open checkpoints");
  await act(() => must(row8).click());
  const press = async (label: string) => {
    const button = () => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    await vi.waitFor(() => expect(button()?.disabled, label).toBe(false));
    await act(() => button()?.click());
  };
  const restored = () => sdkMocks.toast.mock.calls.filter(([message]) => message === "Checkpoint restored");
  sdkMocks.toast.mockClear();
  try {
    await press("Restore");
    await press("Restore file");
    await vi.waitFor(() => expect(host.textContent).toContain("Reading checkpoints…"));
    expect(apiMocks.restore.mock.calls.slice(restoreStart)).toEqual([["cp_a", { path: "README.md", currentHash: "reviewed-cp_a" }]]);
    expect(host.querySelector(".preview-path")?.textContent).toBe("README.md");
    expect(restored()).toHaveLength(1);
  } finally {
    await act(async () => { fail(new Error("Temporary checkpoint list failure")); await refresh.catch(() => {}); });
  }
  await vi.waitFor(() => expect(host.textContent).toContain("Temporary checkpoint list failure"));
  await press("Retry checkpoints");
  await vi.waitFor(() => expect(host.querySelector(".checkpoint-main")).not.toBeNull());
  expect(apiMocks.checkpoints.mock.calls.slice(listStart)).toEqual([["README.md"], ["README.md"], ["README.md"]]);
  expect(apiMocks.restore.mock.calls.slice(restoreStart)).toHaveLength(1);
  expect(restored()).toHaveLength(1);
});

it.each([
  { restored: false, path: "README.md", checkpointId: "cp_a" },
  { restored: true, path: "README.md", checkpointId: "cp_other" },
])("does not claim an unconfirmed checkpoint restore %j", async receipt => {
  apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS });
  apiMocks.restore.mockResolvedValueOnce(receipt);
  await mount();
  const row9 = moreRow(host, "Open checkpoints");
  await act(async () => { must(row9).click(); });
  const restore = must(must(host.querySelector<HTMLButtonElement>(".checkpoint-card .checkpoint-main")).parentElement).querySelectorAll("button")[1];
  await act(async () => { restore.click(); });
  const confirm = must([...host.querySelectorAll("button")].find(b => b.textContent === "Restore file"));
  const requests = apiMocks.restore.mock.calls.length;
  const reads = apiMocks.read.mock.calls.length;
  sdkMocks.toast.mockClear();
  await act(async () => { confirm.click(); });
  expect(apiMocks.restore.mock.calls.slice(requests)).toEqual([["cp_a", { path: "README.md", currentHash: "reviewed-cp_a" }]]);
  await allBanners();
  expect(host.textContent).toContain("Check the file on disk before trying again.");
  expect(host.textContent).not.toContain("Restore this checkpoint?");
  expect(sdkMocks.toast).not.toHaveBeenCalledWith("Checkpoint restored");
  expect(apiMocks.read.mock.calls).toHaveLength(reads);
});

it("will not confirm an old Files checkpoint after the preview changes", async () => {
  apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS });
  const before = apiMocks.restore.mock.calls.length;
  await mount();
  const row10 = moreRow(host, "Open checkpoints");
  await act(() => row10?.click());
  await vi.waitFor(() => expect(host.querySelector(".checkpoint-card")).not.toBeNull());
  const restore = host.querySelector(".checkpoint-card")?.querySelectorAll("button")[1];
  await act(() => restore?.click());
  const confirm = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Restore file");
  await vi.waitFor(() => expect(confirm()?.disabled).toBe(false));
  const old = confirm();
  await act(async () => {
    sdkMocks.command?.({ name: "view.params", args: { path: "another/current.md" } });
    old?.click();
  });
  expect(apiMocks.restore.mock.calls).toHaveLength(before);
  expect(host.querySelector(".preview-path")?.textContent).toBe("another/current.md");
  expect(confirm()).toBeUndefined();
  const diffCalls = apiMocks.diff.mock.calls.length;
  await act(() => restore?.click());
  expect(apiMocks.diff.mock.calls).toHaveLength(diffCalls);
});

it.each(["open with newer draft", "closed with newer draft", "closed with clean preview"] as const)("keeps the current Files preview truthful after a confirmed checkpoint restore (%s)", async route => {
  apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS });
  let finish: (result: Awaited<ReturnType<typeof apiMocks.restore>>) => void = () => { throw new Error("missing restore"); };
  apiMocks.restore.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const beforeRestore = apiMocks.restore.mock.calls.length;
  const press = async (button: HTMLButtonElement | null | undefined) => {
    if (!button) throw new Error("missing Files control");
    await act(async () => { button.click(); });
  };
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const edit = async (value: string) => {
    await press(button("Edit"));
    const area = host.querySelector<HTMLTextAreaElement>("textarea");
    if (!area) throw new Error("missing editor");
    await act(() => { area.value = value; area.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  await mount();
  await edit("Discarded draft");
  await press(moreRow(host, "Open checkpoints"));
  await press(host.querySelector(".checkpoint-card")?.querySelectorAll("button")[1]);
  await press(button("Restore file"));
  await press(button("Discard changes"));
  expect(apiMocks.restore.mock.calls.slice(beforeRestore)).toEqual([["cp_a", { path: "README.md", currentHash: "reviewed-cp_a" }]]);
  const reads = apiMocks.read.mock.calls.length, historyReads = apiMocks.checkpoints.mock.calls.length;
  const sheet = () => host.querySelector('[role="dialog"][aria-label="Checkpoints"]');
  if (route !== "open with newer draft") {
    await press(sheet()?.querySelector<HTMLButtonElement>('[aria-label="Close"]'));
    expect(sheet()).toBeNull();
  }
  const newer = route !== "closed with clean preview";
  if (newer) await edit("New draft made while restoring");
  else apiMocks.read.mockResolvedValueOnce({
    path:"README.md", preview:{ kind:"markdown", content:"# Restored checkpoint" }, revision:contentHash("# Restored checkpoint"),
  });
  sdkMocks.toast.mockClear();
  await act(async () => { finish({ restored: true, path: "README.md", checkpointId: "cp_a" }); });
  if (newer) {
    expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("New draft made while restoring");
    expect(host.textContent).toContain("The checkpoint was restored on disk. Your newer draft is still open.");
    expect(apiMocks.read.mock.calls).toHaveLength(reads);
  } else {
    await vi.waitFor(() => expect(host.querySelector(".preview-content")?.textContent).toContain("Restored checkpoint"));
    expect(apiMocks.read.mock.calls.slice(reads)).toEqual([["README.md"]]);
    expect(sdkMocks.toast).toHaveBeenCalledExactlyOnceWith("Checkpoint restored");
  }
  if (route !== "open with newer draft") expect(sheet()).toBeNull();
  expect(apiMocks.checkpoints.mock.calls).toHaveLength(historyReads);
  expect(apiMocks.restore.mock.calls.slice(beforeRestore)).toHaveLength(1);
});

it.each(["closed with malformed reply", "closed with timeout", "reopened with malformed reply", "reopened with timeout", "new preview", "open sheet"] as const)(
  "reports an exact unconfirmed Files restore without replaying it: %s", async route => {
    const reopened = route === "reopened with malformed reply" || route === "reopened with timeout";
    apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS });
    if (reopened) apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: [CPS[1]] });
    let finish!: (reply: Awaited<ReturnType<typeof apiMocks.restore>>) => void;
    let fail!: (error: Error) => void;
    apiMocks.restore.mockImplementationOnce(() => new Promise((resolve, reject) => { finish = resolve; fail = reject; }));
    const restoreCalls = apiMocks.restore.mock.calls.length;
    const press = async (button: HTMLButtonElement | null | undefined) => {
      if (!button) throw new Error("missing Files control");
      await act(() => button.click());
    };
    const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    const sheet = () => host.querySelector('[role="dialog"][aria-label="Checkpoints"]');
    const edit = async (value: string) => {
      await press(button("Edit"));
      const area = must(host.querySelector<HTMLTextAreaElement>("textarea"));
      await act(() => { area.value = value; area.dispatchEvent(new Event("input", { bubbles: true })); });
      return area;
    };
    await mount();
    await edit("Discarded before restore");
    await press(moreRow(host, "Open checkpoints"));
    await press(host.querySelector(".checkpoint-card")?.querySelectorAll("button")[1]);
    await press(button("Restore file"));
    await press(button("Discard changes"));
    expect(apiMocks.restore.mock.calls.slice(restoreCalls)).toEqual([["cp_a", { path: "README.md", currentHash: "reviewed-cp_a" }]]);
    if (route !== "open sheet") await press(sheet()?.querySelector<HTMLButtonElement>('[aria-label="Close"]'));
    if (reopened) {
      await press(moreRow(host, "Open checkpoints"));
      await vi.waitFor(() => expect(sheet()?.querySelector(".checkpoint-list")?.textContent).toContain("Manual checkpoint"));
    }
    if (route === "new preview") {
      await act(() => { sdkMocks.command?.({ name: "view.params", args: { path: "another/current.md" } }); });
      await vi.waitFor(() => expect(host.querySelector(".preview-path")?.textContent).toBe("another/current.md"));
    }
    const newer = await edit("Keep the newer edit");
    const calls = () => [apiMocks.read.mock.calls.length, apiMocks.checkpoints.mock.calls.length, apiMocks.restore.mock.calls.length];
    const before = calls();
    sdkMocks.toast.mockClear();
    await act(async () => {
      if (route === "closed with timeout" || route === "reopened with timeout") fail(Object.assign(new Error("Synthetic restore timeout"), { code: "timeout" }));
      else finish({ restored: true, path: "README.md", checkpointId: "other_checkpoint" });
    });
    const message = "Files could not confirm this restore. Check the file on disk before trying again.";
    if (route === "new preview") expect(host.textContent).not.toContain(message);
    else expect(host.textContent).toContain(message);
    expect(host.textContent).not.toContain("The checkpoint was restored on disk");
    expect(host.querySelector("textarea")).toBe(newer);
    expect(newer.value).toBe("Keep the newer edit");
    expect(!!sheet()).toBe(reopened || route === "open sheet");
    if (reopened) {
      expect(sheet()?.querySelector('[aria-live="assertive"]')?.textContent ?? "").toContain(message);
      expect(sheet()?.querySelector(".checkpoint-list")?.textContent).toContain("Manual checkpoint");
      expect(sheet()?.querySelector(".checkpoint-list")?.textContent).not.toContain("Before write");
    }
    expect(calls()).toEqual(before);
    expect(sdkMocks.toast).not.toHaveBeenCalled();
  },
);

it("leaves the newer Files preview alone after an older checkpoint restore finishes", async () => {
  apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: CPS });
  let finish!: (result: Awaited<ReturnType<typeof apiMocks.restore>>) => void;
  apiMocks.restore.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const beforeRestore = apiMocks.restore.mock.calls.length;
  sdkMocks.toast.mockClear();
  await mount();
  const press = async (button: HTMLButtonElement | null | undefined) => {
    if (!button) throw new Error("Missing checkpoint control");
    await act(async () => { button.click(); });
  };
  await press(moreRow(host, "Open checkpoints"));
  const first = host.querySelector(".checkpoint-card");
  await press(first?.querySelectorAll("button")[1]);
  await press([...host.querySelectorAll("button")].find(b => b.textContent === "Restore file"));
  expect(apiMocks.restore.mock.calls.slice(beforeRestore)).toEqual([["cp_a", { path: "README.md", currentHash: "reviewed-cp_a" }]]);
  await act(async () => { sdkMocks.command?.({ name: "view.params", args: { path: "another/current.md" } }); });
  await vi.waitFor(() => expect(host.querySelector(".preview-path")?.textContent).toBe("another/current.md"));
  const before = apiMocks.read.mock.calls.length;
  await act(async () => { finish({ restored: true, path: "README.md", checkpointId: "cp_a" }); });
  expect(host.querySelector(".preview-path")?.textContent).toBe("another/current.md");
  expect(apiMocks.read.mock.calls).toHaveLength(before);
  expect(sdkMocks.toast).not.toHaveBeenCalled();
});

it("opens a PDF once while Reader is busy and allows a new explicit open afterward", async () => {
  sdkMocks.send.mockClear();
  let finish!: (value: { ok: boolean; handler: string | null }) => void;
  sdkMocks.send.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  apiMocks.read.mockResolvedValueOnce({ preview: { kind: "pdf", summary: "PDF document", size: 1 } });
  await mount();
  const open = () => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Open in Reader")) as HTMLButtonElement;
  await act(() => { const button = open(); button.click(); button.click(); });
  expect(sdkMocks.send).toHaveBeenCalledTimes(1);
  expect(open().disabled).toBe(true);
  await act(async () => { finish({ ok: true, handler: "dev.mini.reader" }); });
  await vi.waitFor(() => expect(open().disabled).toBe(false));
  await act(async () => { open().click(); });
  expect(sdkMocks.send).toHaveBeenCalledTimes(2);
});

it.each(["stale click", "late fallback"] as const)("does not hand the previous Files PDF to Reader: %s", async mode => {
  sdkMocks.send.mockClear();
  const pdf = { preview: { kind: "pdf", summary: "Synthetic PDF document", size: 1 } };
  apiMocks.read.mockResolvedValueOnce(pdf).mockResolvedValueOnce(pdf);
  const open = () => {
    const button = [...host.querySelectorAll("button")].find(b => b.textContent?.includes("Open in Reader"));
    if (!button) throw new Error("Missing Files PDF action");
    return button;
  };
  await mount();
  const old = open();
  const switchFile = () => sdkMocks.command?.({ name: "view.params", args: { path: "current.pdf" } });
  if (mode === "late fallback") {
    let finish!: (value: { ok: boolean; handler: string | null; status: string }) => void;
    sdkMocks.send.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await act(() => old.click());
    expect(sdkMocks.send).toHaveBeenCalledTimes(1);
    await act(async () => { switchFile(); });
    await act(async () => { finish({ ok: false, handler: null, status: "none" }); });
    await vi.waitFor(() => expect(host.querySelector(".preview-path")?.textContent).toBe("current.pdf"));
    expect(sdkMocks.send).toHaveBeenCalledTimes(1);
  } else {
    await act(() => { switchFile(); old.click(); });
    expect(sdkMocks.send).not.toHaveBeenCalled();
  }
  await vi.waitFor(() => expect(host.querySelector('[aria-label="PDF document"]')?.textContent).toContain("current.pdf"));
  sdkMocks.send.mockClear();
  await act(async () => { open().click(); });
  expect(sdkMocks.send).toHaveBeenCalledExactlyOnceWith({
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's literal ${workspace} placeholder, not a template
    intent: "open.file", data: { path: "${workspace}/current.pdf", mime: "application/pdf" },
  });
});

it("does not try the legacy PDF handler after the workspace changes", async () => {
  sdkMocks.send.mockClear();
  sdkMocks.toast.mockClear();
  let finish!: (value: { ok: boolean; handler: string | null; status: string }) => void;
  sdkMocks.send.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  apiMocks.read.mockResolvedValueOnce({ preview: { kind: "pdf", summary: "PDF document", size: 1 } });
  const originalWorkspace = sdkMocks.currentWorkspace;
  try {
    await mount();
    const open = () => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Open in Reader")) as HTMLButtonElement;
    await act(() => { open().click(); });
    sdkMocks.currentWorkspace = "another-workspace";
    await act(async () => { finish({ ok: false, handler: null, status: "none" }); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(sdkMocks.send).toHaveBeenCalledTimes(1);
    expect(sdkMocks.toast).not.toHaveBeenCalled();
  } finally {
    sdkMocks.currentWorkspace = originalWorkspace;
  }
});

it("recovers the Files Recent filter without opening or forgetting any file", async () => {
  const files = ["README.md", "later.md"].map(path => ({ path, name: path, kind: "file", size: 1, mtime: 1, hidden: false, blocked: false }));
  apiMocks.list.mockResolvedValueOnce({ path: "", entries: files });
  apiMocks.recent.mockRejectedValueOnce(new Error("Synthetic recent read unavailable"));
  const initial = apiMocks.recent.mock.calls.length;
  await mount();
  const controls = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const count = () => host.querySelector(".location-count")?.textContent;
  expect(count()).toBe("2 items");
  await act(() => controls("Recent")?.click());
  await vi.waitFor(() => expect(host.textContent).toContain("Saved recent files could not be loaded"));
  expect(host.textContent).not.toContain("Folder is empty");
  expect(count()).toBeUndefined();
  const retry = controls("Retry recent files");
  if (!retry) throw new Error("Missing read-only Retry");
  let complete!: (value: { items: { id: string }[] }) => void;
  const pending = new Promise<{ items: { id: string }[] }>(resolve => { complete = resolve; });
  apiMocks.recent.mockReturnValueOnce(pending);
  const opened = apiMocks.read.mock.calls.length;
  try {
    const filter = host.querySelector<HTMLInputElement>('[aria-label="Filter and search workspace files"]');
    if (!filter) throw new Error("Missing Files filter");
    retry.focus();
    expect(document.activeElement).toBe(retry);
    await act(() => { retry.click(); retry.click(); });
    expect(host.textContent).toContain("Checking saved recent files");
    expect(count()).toBeUndefined();
    expect(document.activeElement).toBe(filter);
    const all = controls("All");
    if (!all) throw new Error("Missing All filter");
    all.focus();
  } finally {
    await act(async () => { complete({ items: [{ id: "later.md" }] }); await pending; });
  }
  await vi.waitFor(() => expect([...host.querySelectorAll(".file-row .file-name")].map(r => r.textContent)).toEqual(["README.md", "later.md"]));
  expect(count()).toBe("2 items");
  expect(document.activeElement).toBe(controls("All"));
  expect(apiMocks.recent.mock.calls).toHaveLength(initial + 2);
  expect(apiMocks.read.mock.calls).toHaveLength(opened);
});

it.each([{}, { items: [{ id: "later.md" }, { id: 42 }] }])("offers read-only Recent recovery instead of accepting malformed history: %j", async malformed => {
  const files = ["README.md", "later.md"].map(path => ({ path, name: path, kind: "file", size: 1, mtime: 1, hidden: false, blocked: false }));
  apiMocks.list.mockResolvedValueOnce({ path: "", entries: files });
  apiMocks.read.mockRejectedValueOnce(new Error("Synthetic preview unavailable"));
  apiMocks.recent.mockResolvedValueOnce(malformed as Awaited<ReturnType<typeof apiMocks.recent>>);
  await mount();
  const controls = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const names = () => [...host.querySelectorAll(".file-row .file-name")].map(r => r.textContent);
  await act(() => controls("Recent")?.click());
  await allBanners();
  expect(host.textContent).toContain("Saved recent files could not be loaded");
  expect(host.textContent).not.toContain("No recent files in this folder");
  expect(names()).toEqual([]);
  const opened = apiMocks.read.mock.calls.length;
  apiMocks.recent.mockResolvedValueOnce({ kind: "empty", empty: { text: "Open a workspace file and it will appear here." } } as unknown as Awaited<ReturnType<typeof apiMocks.recent>>);
  const recentFilter = controls("Recent");
  if (!recentFilter) throw new Error("Missing Recent filter");
  recentFilter.focus();
  await act(() => controls("Retry recent files")?.click());
  await vi.waitFor(() => expect(host.textContent).toContain("No recent files in this folder"));
  expect(document.activeElement).toBe(recentFilter);
  expect(host.querySelector(".location-count")?.textContent).toBe("0 items");
  expect(host.textContent).not.toContain("Saved recent files could not be loaded");
  expect(apiMocks.read.mock.calls).toHaveLength(opened);
});

it.each([false, true])("does not add a failed open to Recent until the preview retries successfully (missing preview: %s)", async (missingPreview) => {
  const files = ["README.md", "later.md"].map(path => ({ path, name: path, kind: "file", size: 1, mtime: 1, hidden: false, blocked: false }));
  apiMocks.list.mockResolvedValueOnce({ path: "", entries: files });
  await mount();
  const names = () => [...host.querySelectorAll(".file-row .file-name")].map(node => node.textContent);
  const row = [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(button => button.textContent?.includes("later.md"));
  if (!row) throw new Error("missing later.md");
  if (missingPreview) apiMocks.read.mockResolvedValueOnce({} as Awaited<ReturnType<typeof apiMocks.read>>);
  else apiMocks.read.mockRejectedValueOnce(new Error("Synthetic preview read failed"));
  await act(async () => { row.click(); });
  await vi.waitFor(() => expect(host.textContent).toContain(missingPreview ? "The file read did not include a preview." : "Synthetic preview read failed"));
  const clickLabel = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find(e => e.textContent?.trim() === label);
    if (!button) throw new Error(`missing ${label}`);
    await act(async () => { button.click(); });
  };
  await clickLabel("Recent");
  expect(names()).toEqual(["README.md"]);
  await clickLabel("Retry preview");
  await vi.waitFor(() => expect(names()).toEqual(["README.md", "later.md"]));
});


it.each(["text", "PDF"] as const)("does not preview or add a mismatched %s reply to Recent", async kind => {
  const target = kind === "PDF" ? "chosen.pdf" : "chosen.md";
  const returned = kind === "PDF" ? "other.pdf" : "other.md";
  const files = ["README.md", target].map(path => ({ path, name: path, kind: "file", size: 14, mtime: 1, hidden: false, blocked: false }));
  apiMocks.list.mockResolvedValueOnce({ path: "", entries: files });
  await mount();
  const row = () => host.querySelector<HTMLButtonElement>(`[role="option"][title="${target}"]`);
  const btn = (label: string) => [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
  const reads = apiMocks.read.mock.calls.length, writes = apiMocks.write.mock.calls.length, handoffs = sdkMocks.send.mock.calls.length;
  const text = "This content belongs to the other file.";
  apiMocks.read.mockResolvedValueOnce({ path: returned, preview: previewOf(returned, text), revision: contentHash(text) });
  await act(() => row()?.click());
  const previewText = () => host.querySelector(".preview-content")?.textContent ?? "";
  await vi.waitFor(() => expect(previewText()).not.toContain(`Reading ${target}`));
  expect(previewText()).not.toContain(text);
  expect(btn("Edit")).toBeUndefined();
  expect(btn("Open in Reader")).toBeUndefined();
  expect(previewText()).toContain("The read did not confirm the selected file.");
  await act(() => btn("Recent")?.click());
  expect(row()).toBeNull();
  const preview = previewOf(target, "The actual selected file.");
  apiMocks.read.mockResolvedValueOnce({ path: target, preview, revision: contentHash("The actual selected file.") });
  await act(() => btn("Retry preview")?.click());
  await vi.waitFor(() => expect(row()).not.toBeNull());
  expect(apiMocks.read.mock.calls.slice(reads)).toEqual([[target], [target]]);
  expect(apiMocks.write.mock.calls).toHaveLength(writes);
  expect(sdkMocks.send.mock.calls).toHaveLength(handoffs);
  expect(btn(kind === "PDF" ? "Open in Reader" : "Edit")).toBeDefined();
});
