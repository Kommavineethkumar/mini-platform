// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";
import { WORKSPACE } from "../src/policy";

const api = vi.hoisted(() => ({
  list: vi.fn(async (path: string) => ({ path, entries: [{ path: "a.txt", name: "a.txt", kind: "file", size: 1 }] })),
  read: vi.fn(async () => ({ preview: { kind: "text", text: "a" }, revision: "r" })),
  recent: vi.fn(async () => ({ items: [] })),
  bookmarks: vi.fn(async () => ({ bookmarks: [] })),
}));
const fs = vi.hoisted(() => ({ cb: null as null | ((c: unknown[]) => void), paths: [] as string[], off: vi.fn() }));
vi.mock("../src/api", () => ({ api, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  ui: { setTitle: () => {} },
  fs: { watch: async (p: string, cb: (c: unknown[]) => void) => { fs.paths.push(p); fs.cb = cb; return fs.off; } },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

it("lists the folder again when the host reports a change in it, and stops watching when closed", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  try {
    await act(async () => { render(<App />, root); });
    await vi.waitFor(() => expect(fs.paths).toContain(WORKSPACE));
    const before = api.list.mock.calls.length;
    api.list.mockImplementationOnce(async (path: string) => ({ path, entries: [{ path: "b.txt", name: "b.txt", kind: "file", size: 1 }] }));
    await act(async () => { fs.cb?.([{ name: "b.txt", kind: "created" }]); });
    await vi.waitFor(() => expect(api.list.mock.calls.length).toBe(before + 1), { timeout: 2000 });
    await vi.waitFor(() => expect(root.textContent).toContain("b.txt"));
  } finally {
    act(() => render(null, root));
    root.remove();
  }
  expect(fs.off).toHaveBeenCalled();
});

it("re-reads quietly: an error already on screen stays when something else changes the folder", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  try {
    await act(async () => { render(<App />, root); });
    await vi.waitFor(() => expect(fs.paths).toContain(WORKSPACE));
    api.read.mockRejectedValueOnce(new Error("The file could not be read."));
    await act(async () => { root.querySelector<HTMLElement>('[role="option"]')?.click(); });
    await vi.waitFor(() => expect(root.querySelector(".error-note")).not.toBeNull());
    const before = api.list.mock.calls.length;
    await act(async () => { fs.cb?.([{ name: "c.txt", kind: "created" }]); });
    await vi.waitFor(() => expect(api.list.mock.calls.length).toBe(before + 1), { timeout: 2000 });
    expect(root.querySelector(".error-note")).not.toBeNull();
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});
