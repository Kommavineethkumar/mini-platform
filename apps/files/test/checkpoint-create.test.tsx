// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const api = vi.hoisted(() => ({
  list: async () => ({ path: "", entries: ["first.txt", "second.txt"].map(name => ({ path: name, name, kind: "file", size: 1 })) }),
  read: vi.fn(async () => ({ preview: { kind: "text", content: "Fixture" } })),
  recent: async () => ({ items: [] }),
  bookmarks: async () => ({ bookmarks: [] }),
  checkpoints: vi.fn(),
  createCheckpoint: vi.fn(),
}));
vi.mock("../src/api", () => ({ api, explain: String }));
const lifecycle = vi.hoisted(() => ({ context: { workspace: "fixture" }, listeners: new Set<() => void>() }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: lifecycle.context, view: { params: {}, slot: "full-page" },
  on: (name: string, cb: () => void) => {
    if (name === "context") lifecycle.listeners.add(cb);
    return () => { lifecycle.listeners.delete(cb); };
  },
  handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {} },
} }));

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
  const create = () => root.querySelector<HTMLButtonElement>('[aria-label="Create checkpoint"]');
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(create()).not.toBeNull());
    await act(() => { const button = create(); button?.click(); button?.click(); });
    expect(api.createCheckpoint).toHaveBeenCalledExactlyOnceWith("first.txt", "Manual checkpoint");
    await vi.waitFor(async () => expect((await all()).checkpoints).toHaveLength(1));
    const [first] = (await all()).checkpoints;
    expect(first.path).toBe("first.txt");
    expect(store.get(first.contentKey)).toBe("Original first");
    await act(() => { [...root.querySelectorAll<HTMLElement>(".file-row")].find(el => el.textContent?.includes("second.txt"))?.click(); });
    await vi.waitFor(() => expect(api.read).toHaveBeenLastCalledWith("second.txt"));
    await act(async () => { finish(); await pending; });
    expect(api.checkpoints).not.toHaveBeenCalledWith("first.txt");
    expect(root.textContent).not.toContain("Checkpoints / Rewind");
    await act(() => create()?.click());
    expect(api.createCheckpoint).toHaveBeenLastCalledWith("second.txt", "Manual checkpoint");
    await vi.waitFor(() => expect(root.textContent).toContain("Checkpoints / Rewind"));
    expect(root.querySelector(".checkpoint-list")?.textContent).toContain("second.txt");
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


it("cannot checkpoint a previous workspace's preview after switching workspaces", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const create = () => root.querySelector<HTMLButtonElement>('[aria-label="Create checkpoint"]');
  api.createCheckpoint.mockReset().mockResolvedValue({});
  api.checkpoints.mockReset().mockResolvedValue({ checkpoints: [] });
  try {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture"));
    await act(() => {
      lifecycle.context.workspace = "second-fixture";
      for (const callback of lifecycle.listeners) callback();
      create()?.click();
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
    await act(() => create()?.click());
    expect(api.createCheckpoint).toHaveBeenCalledExactlyOnceWith("second.txt", "Manual checkpoint");
  } finally {
    await act(() => render(null, root));
    lifecycle.context.workspace = "fixture";
    root.remove();
  }
});
