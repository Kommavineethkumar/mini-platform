// @vitest-environment happy-dom
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import type { RestoreReview } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { moreAction } from "./menus";

const wired = vi.hoisted(() => ({
  checkpoints: vi.fn(), diff: vi.fn(), restore: vi.fn(), toast: vi.fn(),
  context: { workspace: "fixture-workspace" },
  read: vi.fn(), write: vi.fn(), create: vi.fn(),
}));
vi.mock("../src/api", () => ({
  api: {
    list: async () => ({ path: "", entries: [{ path: "fixture.txt", name: "fixture.txt", kind: "file", size: 10 }] }),
    read: wired.read, write: wired.write, create: wired.create,
    recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }),
    checkpoints: wired.checkpoints, diff: wired.diff, restore: wired.restore,
  },
  explain: (error: Error) => error.message,
}));
vi.mock("@mini/sdk", () => ({ mini: {
  view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  context: wired.context,
  ui: { setTitle() {}, toast: wired.toast },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as typeof ResizeObserver;

async function diskFixture() {
  vi.clearAllMocks();
  wired.context.workspace = "fixture-workspace";
  const root = await mkdtemp(join(tmpdir(), "mini-files-restore-probe-"));
  const f = join(root, "fixture.txt");
  const { ctx, store } = fakeCtx();
  const cap = ctx.cap;
  const writes: string[] = [];
  ctx.cap = async <T,>(capability: string, op: string, input?: unknown): Promise<T> => {
    if (capability !== "host.fs") return cap<T>(capability, op, input);
    const args = input as { path: string; content?: string };
    const copy = join(root, "copy.txt");
    const taken = join(root, "taken.txt");
    const race = join(root, "race.txt");
    const file = args.path === "$" + "{workspace}/fixture.txt" ? f
      : args.path === "$" + "{workspace}/copy.txt" ? copy
      : args.path === "$" + "{workspace}/taken.txt" ? taken
      : args.path === "$" + "{workspace}/race.txt" ? race : undefined;
    if (!file) throw new Error("Unexpected filesystem path");
    if (op === "stat") {
      try {
        const st = await stat(file);
        return { exists: true, kind: "file", size: st.size, mtime: st.mtimeMs } as T;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return { exists: false } as T;
        throw error;
      }
    }
    if (op === "read") return { content: await readFile(file, "utf8") } as T;
    if (op === "create" && typeof args.content === "string") {
      if (file === race) await writeFile(file, "Another writer won", { flag: "wx" });
      await writeFile(file, args.content, { flag: "wx" });
      return { ok: true } as T;
    }
    if (op === "write" && typeof args.content === "string") {
      writes.push(args.content);
      await writeFile(f, args.content, "utf8");
      return { ok: true } as T;
    }
    throw new Error("Unexpected filesystem operation: " + op);
  };
  const rootEl = document.createElement("div");
  document.body.append(rootEl);
  wired.read.mockImplementation((path: string) => worker["files.read.v1"]({ path }, ctx));
  const press = async (label: string) => {
    // Open checkpoints is a row of the bar's More.
    const row = label === "Open checkpoints" ? await moreAction(rootEl, label) : null;
    await act(async () => {
      const target = row ?? [...rootEl.querySelectorAll("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
      expect(target).toBeTruthy();
      target!.click();
    });
  };
  const cleanup = async () => {
    await act(async () => { render(null, rootEl); });
    rootEl.remove();
    await rm(root, { recursive: true, force: true });
  };
  return { root, f, ctx, store, writes, rootEl, press, cleanup };
}

it("refuses a stale restore and accepts a fresh comparison on disposable bytes", async () => {
  const { f, ctx, store, rootEl, press, cleanup } = await diskFixture();
  try {
    await writeFile(f, "A checkpoint");
    const { checkpoint } = await worker["files.checkpoint.create.v1"]({ path: "fixture.txt" }, ctx);
    await writeFile(f, "B reviewed");
    wired.checkpoints.mockImplementation((path?: string) => worker["files.checkpoint.list.v1"]({ path }, ctx));
    wired.diff.mockImplementation((id: string) => worker["files.checkpoint.diff.v1"]({ id }, ctx));
    let safetyId: string | undefined;
    wired.restore.mockImplementation(async (id: string, review: RestoreReview) => {
      const outcome = await worker["files.checkpoint.restore.v1"]({ id, review }, ctx);
      safetyId = outcome.safetyCheckpointId;
      return outcome;
    });
    await act(async () => { render(<App />, rootEl); });
    await press("Open checkpoints");
    await vi.waitFor(() => expect(rootEl.querySelector(".checkpoint-main")).toBeTruthy());
    await press("Restore");
    const comparison = () => rootEl.querySelector('[aria-label="Reviewed checkpoint comparison"]')?.textContent;
    await vi.waitFor(() => expect(comparison()).toContain("B reviewed"));
    await writeFile(f, "C newer writer");
    await press("Restore file");
    await vi.waitFor(() => expect(rootEl.textContent).toContain(" changed since you reviewed"));
    expect(await readFile(f, "utf8")).toBe("C newer writer");
    expect((await worker["files.checkpoint.list.v1"]({ path: "fixture.txt" }, ctx)).checkpoints).toHaveLength(1);
    expect(wired.toast).not.toHaveBeenCalledWith("Checkpoint restored");
    await press("Restore");
    await vi.waitFor(() => expect(comparison()).toContain("C newer writer"));
    await press("Restore file");
    await vi.waitFor(() => expect(wired.toast).toHaveBeenCalledWith("Checkpoint restored"));
    expect(wired.restore.mock.calls.map(([id]) => id)).toEqual([checkpoint.id, checkpoint.id]);
    expect(await readFile(f, "utf8")).toBe("A checkpoint");
    expect(safetyId).toBeTruthy();
    const safety = (await worker["files.checkpoint.list.v1"]({ path: "fixture.txt" }, ctx)).checkpoints
      .find(row => row.id === safetyId);
    expect(store.get(safety!.contentKey)).toBe("C newer writer");
  } finally {
    await cleanup();
  }
});

it.each(["Cancel", "Switch workspace"])("keeps the current file when a checkpoint confirmation fires after %s", async action => {
  const { f, ctx, rootEl, press, cleanup } = await diskFixture();
  try {
    await writeFile(f, "Saved checkpoint contents");
    const { checkpoint } = await worker["files.checkpoint.create.v1"]({ path: "fixture.txt" }, ctx);
    await writeFile(f, "Current fixture contents");
    wired.checkpoints.mockImplementation((path?: string) => worker["files.checkpoint.list.v1"]({ path }, ctx));
    wired.diff.mockImplementation((id: string) => worker["files.checkpoint.diff.v1"]({ id }, ctx));
    wired.restore.mockImplementation((id: string, review: RestoreReview) => worker["files.checkpoint.restore.v1"]({ id, review }, ctx));
    await act(() => render(<App />, rootEl));
    await press("Open checkpoints");
    await vi.waitFor(() => expect(rootEl.querySelector(".checkpoint-main")).toBeTruthy());
    await press("Restore");
    await vi.waitFor(() => expect(rootEl.querySelector('[aria-label="Reviewed checkpoint comparison"]')).not.toBeNull());
    const dialog = rootEl.querySelector('[role="dialog"][aria-label="Restore this checkpoint?"]');
    const buttons = [...(dialog?.querySelectorAll("button") ?? [])];
    const cancel = buttons.find(b => b.textContent?.trim() === "Cancel");
    const stale = buttons.find(b => b.textContent?.trim() === "Restore file");
    if (!cancel || !stale) throw new Error("Checkpoint confirmation controls missing");
    await act(() => {
      if (action === "Cancel") cancel.click();
      else wired.context.workspace = "replacement-workspace";
      stale.click();
    });
    expect(wired.restore).not.toHaveBeenCalled();
    expect(await readFile(f, "utf8")).toBe("Current fixture contents");
    wired.context.workspace = "fixture-workspace";
    await press("Restore");
    await vi.waitFor(() => expect(rootEl.querySelector('[aria-label="Reviewed checkpoint comparison"]')).not.toBeNull());
    await press("Restore file");
    await vi.waitFor(() => expect(wired.toast).toHaveBeenCalledWith("Checkpoint restored"));
    expect(wired.restore).toHaveBeenCalledTimes(1);
    expect(wired.restore.mock.calls[0]?.[0]).toBe(checkpoint.id);
    expect(await readFile(f, "utf8")).toBe("Saved checkpoint contents");
  } finally {
    await cleanup();
  }
});

it("keeps a private edit when an external save changes the opened file", async () => {
  const { f, ctx, writes, rootEl, press, cleanup } = await diskFixture();
  try {
    await writeFile(f, "original A");
    wired.write.mockImplementation((path: string, content: string, expectedRevision: string) =>
      worker["files.write.v1"]({ path, content, expectedRevision }, ctx));
    wired.checkpoints.mockImplementation((path?: string) => worker["files.checkpoint.list.v1"]({ path }, ctx));
    await act(async () => { render(<App />, rootEl); });
    await vi.waitFor(() => expect(rootEl.textContent).toContain("original A"));
    await press("Edit");
    const area = rootEl.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(area.value).toBe("original A");
    await act(async () => {
      area.value = "my private draft";
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await writeFile(f, "external B");
    await press("Save file");
    await vi.waitFor(() => expect(rootEl.textContent).toContain("changed since you opened"));
    expect(rootEl.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("my private draft");
    expect(wired.write).toHaveBeenCalledTimes(1);
    expect(await readFile(f, "utf8")).toBe("external B");
    expect(writes).toEqual([]);
    expect((await worker["files.checkpoint.list.v1"]({ path: "fixture.txt" }, ctx)).checkpoints).toEqual([]);
    expect(wired.toast).not.toHaveBeenCalledWith("File saved");

    expect(wired.read).toHaveBeenCalledTimes(1);
    await press("Compare with disk");
    const comparison = () => rootEl.querySelector('[aria-label="Disk comparison"]')?.textContent;
    await vi.waitFor(() => expect(comparison()).toContain("+external B"));
    expect(comparison()).toContain("-original A");
    expect(comparison()).not.toContain("my private draft");
    await press("Close comparison");

    expect(rootEl.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("my private draft");
    expect(wired.read).toHaveBeenCalledTimes(2);
    expect(wired.write).toHaveBeenCalledTimes(1);
    await press("Save file");
    await vi.waitFor(() => expect(rootEl.textContent).toContain("changed since you opened"));
    expect(wired.write).toHaveBeenCalledTimes(2);
    expect(wired.write.mock.calls[0]).toEqual(wired.write.mock.calls[1]);
    expect(await readFile(f, "utf8")).toBe("external B");
    expect(writes).toEqual([]);
  } finally {
    await cleanup();
  }
});

it("keeps a Files draft and refuses the old Save after a workspace switch", async () => {
  const { f, writes, rootEl, press, cleanup } = await diskFixture();
  try {
    await writeFile(f, "original A");
    await act(async () => { render(<App />, rootEl); });
    await vi.waitFor(() => expect(rootEl.textContent).toContain("original A"));
    await press("Edit");
    const draft = rootEl.querySelector<HTMLTextAreaElement>("textarea");
    if (!draft) throw new Error("Missing file edit fixture");
    await act(() => {
      draft.value = "Only this workspace's draft";
      draft.dispatchEvent(new Event("input", { bubbles: true }));
    });
    wired.context.workspace = "other-workspace";
    await press("Save file");
    expect(wired.write).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(await readFile(f, "utf8")).toBe("original A");
    expect(draft.value).toBe("Only this workspace's draft");
    expect(rootEl.textContent).toContain("The workspace changed.");
  } finally { await cleanup(); }
});

it.each(["before the read", "during the read"])("keeps Files disk comparison in its opened workspace (%s)", async phase => {
  const { f, ctx, rootEl, press, cleanup } = await diskFixture();
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    await writeFile(f, "Original workspace file");
    wired.write.mockRejectedValue(new Error("The file changed since you opened it."));
    await act(() => { render(<App />, rootEl); });
    await vi.waitFor(() => expect(rootEl.textContent).toContain("Original workspace file"));
    await press("Edit");
    const area = rootEl.querySelector<HTMLTextAreaElement>("textarea");
    if (!area) throw new Error("Missing file editor");
    await act(() => {
      area.value = "Private draft remains";
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Save file");
    await vi.waitFor(() => expect(rootEl.textContent).toContain("changed since you opened"));
    await writeFile(f, "Comparison bytes must not appear");
    if (phase === "before the read") wired.context.workspace = "different-workspace";
    else wired.read.mockImplementationOnce(async (path: string) => {
      await held;
      return worker["files.read.v1"]({ path }, ctx);
    });
    await press("Compare with disk");
    expect(wired.read).toHaveBeenCalledTimes(phase === "before the read" ? 1 : 2);
    wired.context.workspace = "different-workspace";
    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(rootEl.textContent).toContain("Reopen the file in its original workspace to compare"));
    expect(rootEl.textContent).not.toContain("Comparison bytes must not appear");
    expect(area.value).toBe("Private draft remains");
  } finally { release(); await cleanup(); }
});

it("protects an immediate unsaved edit and ignores stale discard after Keep editing", async () => {
  const { f, writes, rootEl, press, cleanup } = await diskFixture();
  try {
    await writeFile(f, "Current fixture bytes");
    await act(() => render(<App />, rootEl));
    await vi.waitFor(() => expect(rootEl.textContent).toContain("Current fixture bytes"));
    await press("Edit");
    const area = rootEl.querySelector<HTMLTextAreaElement>("textarea");
    const cancel = [...rootEl.querySelectorAll("button")].find(b => b.textContent?.trim() === "Cancel");
    if (!area || !cancel) throw new Error("Missing Files editor controls");
    await act(() => {
      area.value = "Keep this final edit";
      area.dispatchEvent(new Event("input", { bubbles: true }));
      cancel.click();
    });
    const dialog = rootEl.querySelector('[role="dialog"][aria-label="Save your changes?"]');
    const buttons = [...(dialog?.querySelectorAll("button") ?? [])];
    const keep = buttons.find(b => b.textContent?.trim() === "Keep editing");
    const stale = buttons.find(b => b.textContent?.trim() === "Discard changes");
    if (!keep || !stale) throw new Error("Missing Files discard review");
    await act(() => { keep.click(); stale.click(); });
    expect(rootEl.querySelector("textarea")?.value).toBe("Keep this final edit");
    expect(await readFile(f, "utf8")).toBe("Current fixture bytes");
    expect(writes).toEqual([]);
    await press("Cancel");
    await press("Discard changes");
    expect(rootEl.querySelector("textarea")).toBeNull();
    expect(await readFile(f, "utf8")).toBe("Current fixture bytes");
  } finally {
    await cleanup();
  }
});

it("writes the latest file draft before repaint and keeps newer typing while it saves", async () => {
  const { f, ctx, writes, rootEl, press, cleanup } = await diskFixture();
  let release: () => void = () => {};
  const wait = new Promise<void>(resolve => { release = resolve; });
  try {
    await writeFile(f, "Original fixture");
    wired.write.mockImplementation(async (path: string, content: string, expectedRevision: string) => {
      await wait;
      return worker["files.write.v1"]({ path, content, expectedRevision }, ctx);
    });
    await act(() => render(<App />, rootEl));
    await vi.waitFor(() => expect(rootEl.textContent).toContain("Original fixture"));
    await press("Edit");
    const area = rootEl.querySelector<HTMLTextAreaElement>("textarea");
    const save = [...rootEl.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save file");
    if (!area || !save) throw new Error("Missing file editor controls");
    const type = (value: string) => { area.value = value; area.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => type("Previous draft"));
    await act(() => { type("Latest at Save"); save.click(); save.click(); });
    expect(wired.write.mock.calls).toEqual([["fixture.txt", "Latest at Save", expect.any(String)]]);
    await act(() => type("Newer unsaved draft"));
    await act(async () => { release(); await wait; });
    await vi.waitFor(() => expect(wired.toast).toHaveBeenCalledWith("Earlier edit saved. Newer typing is still unsaved."));
    expect(await readFile(f, "utf8")).toBe("Latest at Save");
    expect(area.value).toBe("Newer unsaved draft");
    expect(writes).toEqual(["Latest at Save"]);
    await press("Save file");
    await vi.waitFor(() => expect(writes).toEqual(["Latest at Save", "Newer unsaved draft"]));
  } finally {
    release();
    await cleanup();
  }
});

it("writes a Files draft only after its body text finishes composing", async () => {
  const { f, ctx, writes, rootEl, press, cleanup } = await diskFixture();
  try {
    await writeFile(f, "Starting file bytes");
    wired.write.mockImplementation((path: string, text: string, expectedRevision: string) =>
      worker["files.write.v1"]({ path, content: text, expectedRevision }, ctx));
    await act(() => { render(<App />, rootEl); });
    await vi.waitFor(() => expect(rootEl.textContent).toContain("Starting file bytes"));
    await press("Edit");
    const area = rootEl.querySelector<HTMLTextAreaElement>("textarea");
    const save = [...rootEl.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save file");
    if (!area || !save) throw new Error("Missing file editor");
    await act(() => {
      area.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      area.value = "確認";
      area.dispatchEvent(new Event("input", { bubbles: true }));
      save.click();
    });
    expect(wired.write).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(await readFile(f, "utf8")).toBe("Starting file bytes");
    await act(() => {
      area.value = "確認しました。";
      area.dispatchEvent(new Event("compositionend", { bubbles: true }));
      save.click();
    });
    await vi.waitFor(() => expect(writes).toEqual(["確認しました。"]));
    expect(await readFile(f, "utf8")).toBe("確認しました。");
  } finally { await cleanup(); }
});

it("saves a rejected draft only to a deliberately named new file", async () => {
  const { root, f, ctx, writes, rootEl, press, cleanup } = await diskFixture();
  const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    await writeFile(f, "opened A");
    await writeFile(join(root, "taken.txt"), "Keep this file");
    wired.write.mockImplementation((path: string, content: string, expectedRevision: string) =>
      worker["files.write.v1"]({ path, content, expectedRevision }, ctx));
    wired.create.mockImplementation((path: string, content: string) =>
      worker["files.create.v1"]({ path, content }, ctx));
    await act(async () => { render(<App />, rootEl); });
    await vi.waitFor(() => expect(rootEl.textContent).toContain("opened A"));
    await press("Edit");
    await type(rootEl.querySelector<HTMLTextAreaElement>("textarea")!, "my draft\n");
    await writeFile(f, "external B");
    await press("Save file");
    await vi.waitFor(() => expect(rootEl.textContent).toContain("changed since you opened"));
    await press("Save a copy");
    const name = rootEl.querySelector<HTMLInputElement>('[aria-label="Name"]')!;
    expect(wired.create).not.toHaveBeenCalled();

    await type(name, "fixture.txt");
    await press("Create copy");
    await vi.waitFor(() => expect(rootEl.textContent).toContain("Choose a different name for the copy."));
    expect(wired.create).not.toHaveBeenCalled();

    await type(name, "taken.txt");
    await press("Create copy");
    await vi.waitFor(() => expect(rootEl.textContent).toContain("already exists"));
    expect(await readFile(join(root, "taken.txt"), "utf8")).toBe("Keep this file");

    await type(name, "race.txt");
    await press("Create copy");
    await vi.waitFor(() => expect(rootEl.textContent).toContain("EEXIST"));
    expect(await readFile(join(root, "race.txt"), "utf8")).toBe("Another writer won");

    await type(name, "copy.txt");
    wired.context.workspace = "different-fixture-workspace";
    await press("Create copy");
    expect(wired.create).toHaveBeenCalledTimes(2);
    expect(rootEl.textContent).toContain("Reopen Save a copy");
    wired.context.workspace = "fixture-workspace";
    const area = rootEl.querySelector<HTMLTextAreaElement>("textarea");
    const create = [...rootEl.querySelectorAll("button")].find(b => b.textContent?.trim() === "Create copy");
    if (!area || !create) throw new Error("Missing Files copy controls");
    await act(() => {
      area.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      area.value = "未";
      area.dispatchEvent(new Event("input", { bubbles: true }));
      create.click();
    });
    expect(wired.create).toHaveBeenCalledTimes(2);
    expect(rootEl.textContent).toContain("Finish composing the file text");
    await act(() => {
      area.value = "latest draft at copy";
      area.dispatchEvent(new Event("compositionend", { bubbles: true }));
      create.click(); create.click();
    });
    await vi.waitFor(() => expect(wired.toast).toHaveBeenCalledWith("Saved a copy as copy.txt", "Undo"));
    expect(wired.create.mock.calls).toEqual([
      ["taken.txt", "my draft\n"], ["race.txt", "my draft\n"], ["copy.txt", "latest draft at copy"],
    ]);
    expect(await readFile(join(root, "copy.txt"), "utf8")).toBe("latest draft at copy");
    expect(await readFile(f, "utf8")).toBe("external B");
    expect(writes).toEqual([]);
    expect(rootEl.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("latest draft at copy");
  } finally {
    await cleanup();
  }
});

it("does not offer to copy an older Files draft into a new workspace", async () => {
  const { root, f, ctx, rootEl, press, cleanup } = await diskFixture();
  try {
    await writeFile(f, "Opened source");
    wired.write.mockRejectedValue(new Error("The file changed since you opened it."));
    wired.create.mockImplementation((path: string, content: string) =>
      worker["files.create.v1"]({ path, content }, ctx));
    await act(() => { render(<App />, rootEl); });
    await vi.waitFor(() => expect(rootEl.textContent).toContain("Opened source"));
    await press("Edit");
    const area = rootEl.querySelector<HTMLTextAreaElement>("textarea");
    if (!area) throw new Error("Missing original draft editor");
    await act(() => {
      area.value = "Private to original workspace";
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Save file");
    await vi.waitFor(() => expect(rootEl.textContent).toContain("changed since you opened"));
    wired.context.workspace = "different-workspace";
    await press("Save a copy");
    expect(rootEl.querySelector('[role="dialog"]')).toBeNull();
    expect(wired.create).not.toHaveBeenCalled();
    expect(rootEl.textContent).toContain("original workspace");
    expect(area.value).toBe("Private to original workspace");
    wired.context.workspace = "fixture-workspace";
    await press("Save a copy");
    const name = rootEl.querySelector<HTMLInputElement>('[aria-label="Name"]');
    if (!name) throw new Error("Missing copy name");
    await act(() => {
      name.value = "copy.txt";
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Create copy");
    await vi.waitFor(() => expect(wired.toast).toHaveBeenCalledWith("Saved a copy as copy.txt", "Undo"));
    expect(wired.create.mock.calls).toEqual([["copy.txt", "Private to original workspace"]]);
    expect(await readFile(join(root, "copy.txt"), "utf8")).toBe("Private to original workspace");
  } finally { await cleanup(); }
});

it("leaves the disk unchanged when an old Save fires during discard review", async () => {
  const { f, ctx, writes, rootEl, press, cleanup } = await diskFixture();
  try {
    await writeFile(f, "Original fixture");
    wired.write.mockImplementation((path: string, content: string, expectedRevision: string) =>
      worker["files.write.v1"]({ path, content, expectedRevision }, ctx));
    await act(() => render(<App />, rootEl));
    await vi.waitFor(() => expect(rootEl.textContent).toContain("Original fixture"));
    await press("Edit");
    const field = rootEl.querySelector<HTMLTextAreaElement>("textarea");
    const button = (label: string) => {
      const found = [...rootEl.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
      if (!found) throw new Error(`Missing ${label} control`);
      return found;
    };
    if (!field) throw new Error("Missing Files draft editor");
    const type = (value: string) => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const save = button("Save file");
    await act(async () => { type("Discard this edit"); button("Cancel").click(); save.click(); });
    expect(wired.write).not.toHaveBeenCalled();
    await act(async () => { button("Discard changes").click(); save.click(); });
    expect(wired.write).not.toHaveBeenCalled();
    expect(await readFile(f, "utf8")).toBe("Original fixture");
    expect(writes).toEqual([]);

    await press("Edit");
    const fresh = rootEl.querySelector<HTMLTextAreaElement>("textarea");
    if (!fresh) throw new Error("Missing fresh Files editor");
    await act(() => { fresh.value = "Save this edit"; fresh.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Save file");
    await vi.waitFor(() => expect(wired.toast).toHaveBeenCalledWith("Saved with a checkpoint"));
    expect(writes).toEqual(["Save this edit"]);
    expect(await readFile(f, "utf8")).toBe("Save this edit");
  } finally { await cleanup(); }
});
