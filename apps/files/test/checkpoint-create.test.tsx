// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { moreRow, press } from "./menus";

const must = <T,>(v: T | null | undefined, what = "a value"): T => {
  if (v == null) throw new Error(`expected ${what}`);
  return v;
};
const api = vi.hoisted(() => ({
  list: async () => ({ path: "", entries: ["first.txt", "second.txt"].map(name => ({ path: name, name, kind: "file", size: 1 })) }),
  read: vi.fn(async () => ({ preview: { kind: "text", content: "Fixture" } })),
  recent: async () => ({ items: [] }),
  bookmarks: async () => ({ bookmarks: [] }),
  checkpoints: vi.fn(),
  createCheckpoint: vi.fn(),
}));
vi.mock("../src/api", () => ({ api, explain: String }));
const lifecycle = vi.hoisted(() => ({ context: { workspace: "fixture" }, listeners: new Set<() => void>(), toast: vi.fn(), slot: "full-page", actions: new Map<string, () => Promise<{ opened: boolean }>>() }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: lifecycle.context, view: { params: {}, get slot() { return lifecycle.slot; } },
  on: (name: string, cb: () => void) => {
    if (name === "context") lifecycle.listeners.add(cb);
    return () => { lifecycle.listeners.delete(cb); };
  },
  handle: (name: string, handler: () => Promise<{ opened: boolean }>) => {
    lifecycle.actions.set(name, handler);
    return () => { if (lifecycle.actions.get(name) === handler) lifecycle.actions.delete(name); };
  }, ui: { setTitle: () => {}, toast: lifecycle.toast },
} }));

it.each(["selected file", "workspace without a selection"] as const)("uses the visible Files scope when opening Checkpoints from the topbar (%s)", async scope => {
  const selected = scope === "selected file";
  lifecycle.slot = selected ? "full-page" : "sidebar-panel";
  const records = ["first.txt", "second.txt"].map((path, index) => ({
    id:`checkpoint-${index}`, path, size:7, createdAt:1, label:`Saved ${path}`,
  }));
  api.checkpoints.mockReset().mockImplementation(async (file?: string) => ({
    checkpoints: records.filter(row => !file || row.path === file),
  }));
  api.createCheckpoint.mockClear();
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(root.querySelector('[role="option"][title="first.txt"]')).not.toBeNull());
    if (selected) await vi.waitFor(() => expect(root.querySelector(".preview-path")?.textContent).toBe("first.txt"));
    else expect(root.querySelector(".preview-path")).toBeNull();
    const action = lifecycle.actions.get("files.checkpoint.open.v1");
    if (!action) throw new Error("Missing shell Checkpoints action");
    await act(async () => { expect(await action()).toEqual({ opened:true }); });
    const sheet = root.querySelector('[role="dialog"][aria-label="Checkpoints"]')!;
    await vi.waitFor(() => expect(sheet.querySelector(".checkpoint-list")?.textContent).toContain("Saved first.txt"));
    expect(sheet.textContent).toContain(selected ? "first.txt" : "All files");
    expect(api.checkpoints).toHaveBeenCalledExactlyOnceWith(selected ? "first.txt" : undefined);
    const labels = [...sheet.querySelectorAll(".checkpoint-main strong")].map(item => item.textContent);
    expect(labels).toEqual(selected ? ["Saved first.txt"] : ["Saved first.txt", "Saved second.txt"]);
    expect(api.createCheckpoint).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    lifecycle.slot = "full-page";
    root.remove();
  }
});

it("stores one exact worker checkpoint and does not reopen Rewind over a different file", async () => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const { ctx, store, files, calls } = fakeCtx({ "first.txt": "Original first", "second.txt": "Original second" });
  const all = () => worker["files.checkpoint.list.v1"](undefined, ctx);
  api.checkpoints.mockImplementation((path?: string) => worker["files.checkpoint.list.v1"]({ path }, ctx));
  api.createCheckpoint.mockImplementation(async (path: string, label: string) => {
    const recorded = await worker["files.checkpoint.create.v1"]({ path, label }, ctx);
    if (path === "first.txt") await pending;
    return recorded;
  });
  const root = document.createElement("div"); document.body.append(root);
  const create = () => moreRow(root, "Create checkpoint");
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(create()).not.toBeNull());
    const twice = create();
    await act(() => { twice?.click(); twice?.click(); });
    expect(api.createCheckpoint).toHaveBeenCalledExactlyOnceWith("first.txt", "Manual checkpoint");
    await vi.waitFor(async () => expect((await all()).checkpoints).toHaveLength(1));
    const [first] = (await all()).checkpoints;
    expect(first.path).toBe("first.txt");
    expect(store.get(first.contentKey)).toBe("Original first");
    await act(() => { [...root.querySelectorAll<HTMLElement>(".file-row")].find(el => el.textContent?.includes("second.txt"))?.click(); });
    await vi.waitFor(() => expect(api.read).toHaveBeenLastCalledWith("second.txt"));
    await act(async () => { finish(); await pending; });
    expect(api.checkpoints).not.toHaveBeenCalledWith("first.txt");
    expect(root.querySelector('[role="dialog"][aria-label="Checkpoints"]')).toBeNull();
    await press(create());
    expect(api.createCheckpoint).toHaveBeenLastCalledWith("second.txt", "Manual checkpoint");
    await vi.waitFor(() => expect(root.querySelector('[role="dialog"][aria-label="Checkpoints"]')).not.toBeNull());
    // The sheet names the file once in its header; scoped cards no longer repeat the path.
    expect(root.querySelector('[role="dialog"][aria-label="Checkpoints"]')?.textContent).toContain("second.txt");
    expect(root.querySelectorAll(".checkpoint-card")).toHaveLength(1);
    expect(root.querySelector(".checkpoint-list")?.textContent).not.toContain("first.txt");
    const saved = (await all()).checkpoints;
    expect(saved.map(row => row.path).sort()).toEqual(["first.txt", "second.txt"]);
    const second = saved.find(row => row.path === "second.txt");
    if (!second) throw new Error("no second.txt in the checkpoint");
    expect(store.get(second.contentKey)).toBe("Original second");
    expect([...files.values()].map(file => file.content)).toEqual(["Original first", "Original second"]);
    expect(calls.filter(call => call.capability === "host.fs").map(call => call.op).every(op => op === "stat" || op === "read")).toBe(true);
  } finally {
    finish();
    await act(() => render(null, root));
    root.remove();
  }
});


it.each(["already editing", "typing before confirmation"] as const)("discloses that a Files checkpoint did not include unsaved edits (%s)", async route => {
  const path = "first.txt", original = "Fixture", draft = "Unsaved checkpoint fixture";
  const { ctx, store, files, calls } = fakeCtx({ [path]: original });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  api.checkpoints.mockReset().mockImplementation((file?: string) => worker["files.checkpoint.list.v1"]({ path:file }, ctx));
  api.createCheckpoint.mockReset().mockImplementation(async (file: string, label: string) => {
    const result = await worker["files.checkpoint.create.v1"]({ path:file, label }, ctx);
    await pending;
    return result;
  });
  lifecycle.toast.mockClear();
  const root = document.body.appendChild(document.createElement("div"));
  const create = () => moreRow(root, "Create checkpoint")!;
  const typeDraft = async () => {
    const edit = [...root.querySelectorAll("button")].find(button => button.textContent === "Edit");
    if (!edit) throw new Error("Missing Edit");
    await act(() => edit.click());
    const editor = root.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(() => {
      editor.value = draft;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return editor;
  };
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(root.querySelector(".preview-content")?.textContent).toContain(original));
    let editor = route === "already editing" ? await typeDraft() : undefined;
    await press(create());
    await vi.waitFor(() => expect(api.createCheckpoint).toHaveBeenCalledExactlyOnceWith(path, "Manual checkpoint"));
    if (!editor) editor = await typeDraft();
    await act(async () => { finish(); await pending; });
    await vi.waitFor(() => expect(root.querySelector('[role="dialog"][aria-label="Checkpoints"]')).not.toBeNull());
    const { checkpoints } = await worker["files.checkpoint.list.v1"]({ path }, ctx);
    expect(checkpoints).toHaveLength(1);
    expect(store.get(checkpoints[0]!.contentKey)).toBe(original);
    expect(files.get(path)?.content).toBe(original);
    expect(root.querySelector("textarea")).toBe(editor);
    expect(editor.value).toBe(draft);
    expect(lifecycle.toast).toHaveBeenCalledExactlyOnceWith("Checkpoint created from disk, not from the editor draft.");
    expect(calls.filter(call => call.capability === "host.fs").every(call => call.op === "stat" || call.op === "read")).toBe(true);
  } finally {
    await act(async () => { finish(); await pending; render(null, root); });
    root.remove();
  }
});

it("shows a confirmed new checkpoint while Rewind is still reading and keeps a close final", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const checkpoint = { id:"created-checkpoint", path:"first.txt", label:"Manual checkpoint", size:7, createdAt:1 };
  let fail!: (error: Error) => void;
  const history = new Promise<never>((_resolve, reject) => { fail = reject; });
  api.checkpoints.mockReset().mockReturnValueOnce(history).mockResolvedValue({ checkpoints: [checkpoint] });
  api.createCheckpoint.mockReset().mockResolvedValue({ checkpoint });
  lifecycle.toast.mockClear();
  const sheet = () => root.querySelector('[role="dialog"]');
  try {
    await act(() => render(<App />, root));
    const create = () => moreRow(root, "Create checkpoint");
    await vi.waitFor(() => expect(create()?.disabled).toBe(false));
    const twice = create();
    await act(() => { twice?.click(); twice?.click(); });
    await vi.waitFor(() => expect(api.checkpoints).toHaveBeenCalledExactlyOnceWith("first.txt"));
    expect(api.createCheckpoint).toHaveBeenCalledExactlyOnceWith("first.txt", "Manual checkpoint");
    expect(sheet()?.textContent ?? "").toContain("Reading checkpoints…");
    expect(lifecycle.toast).toHaveBeenCalledExactlyOnceWith("Checkpoint created");
    await act(() => sheet()?.querySelector<HTMLButtonElement>('[aria-label="Close"]')?.click());
    expect(sheet()).toBeNull();
    await act(async () => { fail(new Error("Temporary history failure")); await history.catch(() => {}); });
    expect(sheet()).toBeNull();
    expect(lifecycle.toast).toHaveBeenCalledTimes(1);
    await press(moreRow(root, "Open checkpoints"));
    await vi.waitFor(() => expect(sheet()?.textContent).toContain("Manual checkpoint"));
    expect(api.checkpoints.mock.calls).toEqual([["first.txt"], ["first.txt"]]);
    expect(api.createCheckpoint).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { fail(new Error("Fixture cleanup")); await history.catch(() => {}); render(null, root); });
    root.remove();
  }
});

it("does not create a Files checkpoint from a just-closed Rewind footer", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const checkpoint = { id:"fixture-checkpoint", path:"first.txt", label:"Manual checkpoint", size:7, createdAt:1 };
  api.checkpoints.mockReset().mockResolvedValue({ checkpoints: [] });
  api.createCheckpoint.mockReset().mockResolvedValue({ checkpoint });
  lifecycle.toast.mockClear();
  const rewind = () => root.querySelector('[role="dialog"][aria-label="Checkpoints"]');
  const open = () => press(moreRow(root, "Open checkpoints"));
  const create = () => [...(rewind()?.querySelectorAll("button") ?? [])].find(button => button.textContent?.trim() === "Create checkpoint");
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture"));
    await open();
    const old = must(create(), "the Create checkpoint button"), close = must(rewind()?.querySelector<HTMLButtonElement>('[aria-label="Close"]'), "the Close button");
    expect(old.disabled).toBe(false);
    await act(() => { close.click(); old.click(); });
    expect(api.createCheckpoint).not.toHaveBeenCalled();
    expect(rewind()).toBeNull();
    expect(lifecycle.toast).not.toHaveBeenCalled();

    await open();
    const fresh = must(create(), "the Create checkpoint button");
    await act(() => { old.click(); fresh.click(); fresh.click(); });
    await vi.waitFor(() => expect(lifecycle.toast).toHaveBeenCalledExactlyOnceWith("Checkpoint created"));
    expect(api.createCheckpoint).toHaveBeenCalledExactlyOnceWith("first.txt", "Manual checkpoint");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("cannot checkpoint a previous workspace's preview after switching workspaces", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const create = () => moreRow(root, "Create checkpoint");
  api.createCheckpoint.mockReset().mockResolvedValue({});
  api.checkpoints.mockReset().mockResolvedValue({ checkpoints: [] });
  try {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture"));
    const stale = create();
    await act(() => {
      lifecycle.context.workspace = "second-fixture";
      for (const callback of lifecycle.listeners) callback();
      stale?.click();
    });
    expect(api.createCheckpoint).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(root.textContent).toContain("Open the file in this workspace before creating a checkpoint."));

    const next = await vi.waitFor(() => {
      const row = [...root.querySelectorAll<HTMLButtonElement>(".file-row")].find(el => el.textContent?.includes("second.txt"));
      if (!row) throw new Error("missing current workspace row");
      return row;
    });
    await act(async () => next.click());
    await vi.waitFor(() => expect(root.querySelector(".preview-path")?.textContent).toBe("second.txt"));
    await press(create());
    expect(api.createCheckpoint).toHaveBeenCalledExactlyOnceWith("second.txt", "Manual checkpoint");
  } finally {
    await act(() => render(null, root));
    lifecycle.context.workspace = "fixture";
    root.remove();
  }
});

it.each(["loaded", "pending"])("retires a %s Rewind sheet when switching workspaces", async (state) => {
  const root = document.body.appendChild(document.createElement("div"));
  const old = { id: "old", path: "first.txt", label: "Previous workspace checkpoint", size: 1, createdAt: 0 };
  const next = { ...old, id: "next", label: "Current workspace checkpoint" };
  let finish = () => {};
  const deferred = new Promise<{ checkpoints: Array<typeof old> }>(resolve => {
    finish = () => resolve({ checkpoints: [old] });
  });
  api.checkpoints.mockReset().mockImplementation(() => lifecycle.context.workspace === "fixture"
    ? state === "pending" ? deferred : Promise.resolve({ checkpoints: [old] })
    : Promise.resolve({ checkpoints: [next] }));
  const open = async () => {
    const button = await vi.waitFor(() => {
      const found = moreRow(root, "Open checkpoints");
      if (!found) throw new Error("missing Checkpoints action");
      return found;
    });
    await act(() => button.click());
  };
  try {
    await act(() => render(<App />, root));
    await open();
    await vi.waitFor(() => expect(root.textContent).toContain(state === "pending" ? "Reading checkpoints" : old.label));
    await act(async () => {
      lifecycle.context.workspace = "second-fixture";
      for (const callback of lifecycle.listeners) callback();
      finish();
      await deferred;
    });
    expect(root.querySelector('[role="dialog"][aria-label="Checkpoints"]')).toBeNull();
    expect(root.textContent).not.toContain(old.label);
    expect(root.textContent).not.toContain("Reading checkpoints");
    await open();
    await vi.waitFor(() => expect(root.textContent).toContain(next.label));
    expect(root.textContent).not.toContain(old.label);
  } finally {
    finish();
    await act(() => render(null, root));
    lifecycle.context.workspace = "fixture";
    root.remove();
  }
});


it.each([{}, { checkpoint: { id: "cp_other", path: "second.txt" } }])(
  "does not open Rewind after an unconfirmed manual checkpoint %j", async receipt => {
    const root = document.body.appendChild(document.createElement("div"));
    api.createCheckpoint.mockReset().mockResolvedValue(receipt);
    api.checkpoints.mockReset().mockResolvedValue({ checkpoints: [] });
    try {
      await act(async () => render(<App />, root));
      await vi.waitFor(() => expect(root.textContent).toContain("Fixture"));
      const createRow = moreRow(root, "Create checkpoint");
      await act(async () => { createRow?.click(); });
      expect(api.createCheckpoint).toHaveBeenCalledExactlyOnceWith("first.txt", "Manual checkpoint");
      expect(root.textContent).toContain("Open checkpoints to check whether it was saved.");
      expect(root.querySelector('[role="dialog"][aria-label="Checkpoints"]')).toBeNull();
      expect(api.checkpoints).not.toHaveBeenCalled();
    } finally {
      await act(() => render(null, root));
      root.remove();
    }
  });
