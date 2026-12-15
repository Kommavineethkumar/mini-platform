// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";
import { moreAction } from "./menus";

const must = <T,>(v: T | null | undefined, what = "a value"): T => {
  if (v == null) throw new Error(`expected ${what}`);
  return v;
};

const api = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(async (path: string) => ({ path, bytes: 0 })),
  rename: vi.fn(async (from: string, name: string) => ({ path: name, from })),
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
  ui: { setTitle: () => {}, toast: () => {} },
} }));

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
  unobserve() {}
} as unknown as typeof ResizeObserver;

const listing = (name: string) => ({ path: "", entries: [{ path: name, name, kind: "file", size: 1 }] });

it("retries an unreadable workspace folder without calling it empty", async () => {
  sdk.workspace = "local:a";
  let fail!: (error: Error) => void;
  const opening = new Promise<never>((_resolve, reject) => { fail = reject; });
  api.list.mockReset().mockReturnValueOnce(opening);
  api.read.mockClear();
  const root = document.body.appendChild(document.createElement("div"));
  const count = () => root.querySelector(".location-count")?.textContent;
  try {
    await act(async () => { render(<App />, root); });
    expect(root.textContent).toContain("Loading workspace");
    expect(count()).toBeUndefined();
    await act(async () => { fail(new Error("Fixture folder read failed")); await opening.catch(() => {}); });
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture folder read failed"));
    expect(root.textContent).not.toContain("Folder is empty");
    expect(count()).toBeUndefined();
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry folder");
    expect(retry).toBeDefined();
    api.list.mockResolvedValueOnce({ path:"", entries:[] });
    await act(() => { retry?.click(); retry?.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Folder is empty"));
    expect(root.textContent).not.toContain("Fixture folder read failed");
    expect(count()).toBe("0 items");
    expect(api.list.mock.calls).toEqual([["",true],["",true]]);
    expect(api.read).not.toHaveBeenCalled();
  } finally {
    fail(new Error("Fixture cleanup"));
    await opening.catch(() => {});
    act(() => render(null, root));
    root.remove();
  }
});

it.each(["owned", "elsewhere"] as const)("keeps keyboard focus usable while retrying the shown Files folder (%s)", async focus => {
  sdk.workspace = "local:a";
  let finish!: (reply: { path: string; entries: never[] }) => void;
  const held = new Promise<{ path: string; entries: never[] }>(resolve => { finish = resolve; });
  api.list.mockReset().mockRejectedValueOnce(new Error("Fixture folder read failed")).mockReturnValueOnce(held);
  api.read.mockClear();
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<App />, root));
    const retry = await vi.waitFor(() => {
      const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry folder");
      if (!button) throw new Error("Missing Retry folder");
      return button;
    });
    const filter = must(root.querySelector<HTMLInputElement>('[aria-label="Filter and search workspace files"]'), "the filter box");
    const other = must(root.querySelector<HTMLButtonElement>('[aria-label="New file"]'), "the New file button");
    const startingFocus = focus === "owned" ? retry : other;
    startingFocus.focus();
    expect(document.activeElement).toBe(startingFocus);
    await act(() => { retry.click(); retry.click(); });
    expect(root.textContent).toContain("Loading workspace");
    expect(document.activeElement).toBe(focus === "owned" ? filter : other);
    expect(api.list.mock.calls).toEqual([["", true], ["", true]]);

    other.focus();
    await act(async () => { finish({ path: "", entries: [] }); await held; });
    expect(root.textContent).toContain("Folder is empty");
    expect(document.activeElement).toBe(other);
    expect(api.read).not.toHaveBeenCalled();
  } finally {
    await act(async () => { finish({ path: "", entries: [] }); await held; });
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([
  ["entries", { path: "" }],
  ["path", { entries: [] }],
  ["row path", { path: "", entries: [{ path: "", name: "Unusable row", kind: "file", size: 1 }, ...listing("Good row.md").entries] }],
  ["row size", { path: "", entries: [{ path: "Unusable row.md", name: "Unusable row.md", kind: "file" }] }],
] as const)("recovers an incomplete folder response missing %s", async (_field, reply) => {
  sdk.workspace = "local:a";
  api.list.mockReset().mockResolvedValueOnce(reply).mockResolvedValueOnce({ path: "", entries: [] });
  api.read.mockClear();
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(async () => { render(<App />, root); });
    await vi.waitFor(() => expect(root.textContent).toContain("Files could not read this folder listing."));
    expect(root.textContent).not.toContain("Folder is empty");
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry folder");
    if (!retry) throw new Error("missing Retry folder");
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Folder is empty"));
    expect(root.textContent).not.toContain("Files could not read this folder listing.");
    expect(api.list.mock.calls).toEqual([["", true], ["", true]]);
    expect(api.read).not.toHaveBeenCalled();
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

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

it.each([
  ["New file", "Create file", "new.txt"],
  ["Rename folder", "Rename", "renamed"],
])("will not apply %s from the previous workspace folder toolbar", async (label, action, name) => {
  sdk.workspace = "local:a";
  api.create.mockClear();
  api.rename.mockClear();
  api.list.mockReset().mockImplementation(async (path: string) => ({
    path,
    entries: path ? [] : [{ path: "docs", name: "docs", kind: "dir", size: 0 }],
  }));
  const root = document.body.appendChild(document.createElement("div"));
  // New file stays on the bar; Rename folder is a row of the bar's More.
  const control = async (text: string) => {
    const button = text === "New file" ? root.querySelector<HTMLButtonElement>(`button[aria-label="${text}"]`) : await moreAction(root, text);
    if (!button) throw new Error(`missing ${text} control`);
    return button;
  };
  const enterDocs = async () => {
    const row = await vi.waitFor(() => {
      const found = root.querySelector<HTMLButtonElement>('[role="option"]');
      if (!found) throw new Error("missing docs folder");
      return found;
    });
    await act(async () => row.click());
    await vi.waitFor(() => control("Rename folder"));
  };
  const submitIfOpened = async () => {
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Name"]');
    if (!input) return false;
    const button = [...root.querySelectorAll("button")].find(b => b.textContent === action);
    if (!button) throw new Error("missing submit button");
    await act(async () => {
      input.value = name;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      button.click();
    });
    return true;
  };
  try {
    await act(async () => render(<App />, root));
    await enterDocs();
    const old = await control(label);
    await act(async () => {
      sdk.workspace = "local:b";
      for (const listener of sdk.contextListeners) listener();
      old.click();
    });
    await submitIfOpened();
    expect(api.create).not.toHaveBeenCalled();
    expect(api.rename).not.toHaveBeenCalled();
    expect(root.querySelector('input[aria-label="Name"]')).toBeNull();

    await enterDocs();
    const fresh = await control(label);
    await act(() => fresh.click());
    expect(await submitIfOpened()).toBe(true);
    if (action === "Rename") expect(api.rename).toHaveBeenCalledExactlyOnceWith("docs", "renamed");
    else expect(api.create).toHaveBeenCalledExactlyOnceWith("docs/new.txt");
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});
