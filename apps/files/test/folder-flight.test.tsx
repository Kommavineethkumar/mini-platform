// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  read: vi.fn(async () => ({ preview: { kind: "text", text: "fixture" }, revision: "r" })),
  recent: vi.fn(async () => ({ items: [] })),
  bookmarks: vi.fn(async () => ({ bookmarks: [] })),
}));
const sdk = vi.hoisted(() => ({ workspace: "local:a", contextListeners: new Set<() => void>() }));
vi.mock("../src/api", () => ({ api, explain: (error: Error) => error.message }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return { workspace: sdk.workspace }; },
  view: { params: {}, slot: "full-page" },
  on: (name: string, listener: () => void) => {
    if (name === "context") sdk.contextListeners.add(listener);
    return () => { sdk.contextListeners.delete(listener); };
  },
  handle: () => () => {},
  ui: { setTitle: () => {} },
} }));

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
  unobserve() {}
} as unknown as typeof ResizeObserver;

const listing = (name: string) => ({ path: "", entries: [{ path: name, name, kind: "file", size: 1 }] });

it.each([false, true])("ignores a previous workspace's pending folder response after switching (error=%s)", async (fails) => {
  sdk.workspace = "local:a";
  api.list.mockReset();
  api.read.mockClear();
  let reply: () => void = () => { throw new Error("missing pending list"); };
  api.list.mockImplementationOnce(() => new Promise((resolve, reject) => {
    reply = () => { if (fails) reject(new Error("previous workspace error")); else resolve(listing("previous-workspace.txt")); };
  }));
  api.list.mockResolvedValue(listing("current-workspace.txt"));
  const root = document.createElement("div");
  document.body.append(root);
  try {
    await act(async () => { render(<App />, root); });
    expect(api.list).toHaveBeenCalledTimes(1);
    await act(async () => {
      sdk.workspace = "local:b";
      for (const listener of sdk.contextListeners) listener();
      reply();
    });
    expect(root.textContent).not.toContain("previous-workspace.txt");
    expect(root.textContent).not.toContain("previous workspace error");
    expect(api.read).not.toHaveBeenCalledWith("previous-workspace.txt");
    const workspace = root.querySelector<HTMLButtonElement>('nav[aria-label="Breadcrumbs"] button');
    if (!workspace) throw new Error("missing Workspace breadcrumb");
    await act(async () => { workspace.click(); });
    expect(root.textContent).toContain("current-workspace.txt");
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

it("will not open a rendered folder row under another workspace before repaint", async () => {
  sdk.workspace = "local:a";
  api.list.mockReset().mockResolvedValueOnce(listing("a-file.txt")).mockResolvedValue(listing("b-file.txt"));
  api.read.mockClear();
  const root = document.body.appendChild(document.createElement("div"));
  const row = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')]
    .find(button => button.querySelector(".file-name")?.textContent === name);
  try {
    await act(async () => render(<App />, root));
    const old = await vi.waitFor(() => {
      const result = row("a-file.txt");
      if (!result) throw new Error("missing original folder row");
      return result;
    });
    api.read.mockClear();
    await act(() => {
      sdk.workspace = "local:b";
      for (const listener of sdk.contextListeners) listener();
      old.click();
    });
    expect(api.read).not.toHaveBeenCalled();
    const next = await vi.waitFor(() => {
      const result = row("b-file.txt");
      if (!result) throw new Error("missing new workspace folder row");
      return result;
    });
    expect(row("a-file.txt")).toBeUndefined();
    expect(api.list.mock.calls).toEqual([["", true], ["", true]]);
    await act(() => next.click());
    expect(api.read).toHaveBeenCalledExactlyOnceWith("b-file.txt");
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});
