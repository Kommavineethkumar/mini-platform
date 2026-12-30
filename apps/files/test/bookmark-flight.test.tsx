// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";
import { menuItem, moreRow, openMore, press } from "./menus";

const api = vi.hoisted(() => ({
  list: vi.fn(async (path: string) => ({ path, entries: path ? [] : [{ path: "research", name: "research", kind: "dir", size: 0 }] })),
  recent: vi.fn(async () => ({ items: [] })),
  bookmarks: vi.fn(),
  addBookmark: vi.fn(),
  removeBookmark: vi.fn(),
}));
const scope = vi.hoisted(() => ({ context: { workspace: "fixture" }, listeners: new Map<string, () => void>() }));
vi.mock("../src/api", () => ({ api, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: scope.context, view: { params: {}, slot: "full-page" },
  on: (name: string, callback: () => void) => { scope.listeners.set(name, callback); return () => { scope.listeners.delete(name); }; },
  handle: () => () => {},
  ui: { setTitle: () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

function required<T>(value: T | null): T {
  if (!value) throw new Error("Expected rendered bookmark control");
  return value;
}

function pending() {
  let finish!: (value: { bookmarks: string[] }) => void;
  const promise = new Promise<{ bookmarks: string[] }>(resolve => { finish = resolve; });
  return { promise, finish };
}

it("sends one folder bookmark change and flips the action only after confirmation", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const saved = pending();
  api.bookmarks.mockResolvedValue({ bookmarks: [] });
  api.addBookmark.mockReturnValue(saved.promise);
  const add = () => required(moreRow(root, "Bookmark this folder"));
  try {
    await act(async () => { render(<App />, root); });
    await vi.waitFor(() => expect(root.querySelector('[role="option"]')).not.toBeNull());
    await act(async () => { required(root.querySelector<HTMLButtonElement>('[role="option"]')).click(); });
    await vi.waitFor(() => expect(api.list).toHaveBeenLastCalledWith("research", true));
    const button = add();
    act(() => { button.click(); button.click(); });
    expect(api.addBookmark).toHaveBeenCalledExactlyOnceWith("research");
    expect(api.removeBookmark).not.toHaveBeenCalled();
    expect(add().disabled).toBe(true);
    await act(async () => { saved.finish({ bookmarks: ["research"] }); });
    const remove = () => moreRow(root, "Remove folder bookmark");
    await vi.waitFor(() => expect(remove()?.disabled).toBe(false));
  } finally {
    saved.finish({ bookmarks: [] });
    act(() => render(null, root));
    root.remove();
  }
});

it("does not bookmark the old folder while the selected folder is opening", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const folder = { path:"research", name:"research", kind:"dir", size:0 };
  let finish!: (listing: { path:string; entries:typeof folder[] }) => void;
  const held = new Promise<{ path:string; entries:typeof folder[] }>(resolve => { finish = resolve; });
  api.list.mockResolvedValueOnce({ path:"", entries:[folder] }).mockReturnValueOnce(held);
  api.bookmarks.mockReset().mockResolvedValue({ bookmarks:[] });
  api.addBookmark.mockReset().mockResolvedValue({ bookmarks:["research"] });
  const button = () => required(moreRow(root, "Bookmark this folder"));
  try {
    await act(async () => { render(<App />, root); });
    const row = await vi.waitFor(() => required(root.querySelector<HTMLButtonElement>('[role="option"]')));
    const old = button();
    expect(old.disabled).toBe(false);
    await act(() => { row.click(); old.click(); });
    expect(api.list).toHaveBeenLastCalledWith("research", true);
    expect(api.addBookmark).not.toHaveBeenCalled();
    await act(async () => { finish({path:"research", entries:[]}); await held; });
    await press(button());
    expect(api.addBookmark).toHaveBeenCalledExactlyOnceWith("research");
    await vi.waitFor(() => expect(moreRow(root, "Remove folder bookmark")).not.toBeNull());
  } finally {
    finish({path:"research", entries:[]});
    await act(() => render(null, root));
    root.remove();
  }
});

it("checks the saved Files bookmarks before offering an add or remove", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  api.bookmarks.mockReset().mockRejectedValueOnce(new Error("Synthetic bookmarks unavailable")).mockResolvedValue({ bookmarks: [""] });
  api.addBookmark.mockClear();
  api.removeBookmark.mockReset().mockResolvedValue({ bookmarks: [] });
  const find = (label: string) => moreRow(root, label) ?? [...root.querySelectorAll("button")].find(b => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(api.bookmarks).toHaveBeenCalledTimes(1));
    expect(find("Bookmark this folder")?.disabled).toBe(true);
    await press(find("Bookmark this folder"));
    expect(api.addBookmark).not.toHaveBeenCalled();
    const retry = await vi.waitFor(() => required(find("Retry bookmarks") ?? null));
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(find("Remove folder bookmark")?.disabled).toBe(false));
    expect(api.bookmarks).toHaveBeenCalledTimes(2);
    expect(api.removeBookmark).not.toHaveBeenCalled();
    await press(find("Remove folder bookmark"));
    expect(api.removeBookmark).toHaveBeenCalledExactlyOnceWith("");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["retry owns focus", "other focus", "old workspace"] as const)(
  "keeps Files bookmark Retry scoped and keyboard focus usable (%s)", async route => {
    const root = document.body.appendChild(document.createElement("div"));
    const outside = document.body.appendChild(document.createElement("button"));
    const saved = pending();
    const workspace = scope.context.workspace;
    api.bookmarks.mockReset().mockRejectedValueOnce(new Error("Synthetic bookmarks unavailable")).mockReturnValue(saved.promise);
    api.addBookmark.mockClear();
    api.removeBookmark.mockClear();
    const retryButton = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry bookmarks");
    try {
      await act(() => render(<App />, root));
      const retry = await vi.waitFor(() => required(retryButton() ?? null));
      const filter = required(root.querySelector<HTMLInputElement>('input[aria-label="Filter and search workspace files"]'));
      const before = route === "other focus" ? outside : retry;
      before.focus();
      expect(document.activeElement).toBe(before);
      if (route === "old workspace") {
        scope.context.workspace = "new fixture";
        // The host has changed scope; the prior control is still painted until its context update.
        await act(() => retry.click());
        expect(api.bookmarks).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(retry);
        scope.context.workspace = workspace;
      }
      await act(() => { retry.click(); retry.click(); });
      expect(retryButton()).toBeUndefined();
      expect(api.bookmarks).toHaveBeenCalledTimes(2);
      expect(document.activeElement).toBe(route === "other focus" ? outside : filter);
      outside.focus();
      await act(async () => { saved.finish({ bookmarks: [""] }); });
      expect(document.activeElement).toBe(outside);
      expect(moreRow(root, "Remove folder bookmark")?.disabled).toBe(false);
      expect(api.addBookmark).not.toHaveBeenCalled();
      expect(api.removeBookmark).not.toHaveBeenCalled();
    } finally {
      scope.context.workspace = workspace;
      saved.finish({ bookmarks: [] });
      await act(() => render(null, root));
      root.remove();
      outside.remove();
    }
  },
);

it("ignores a late bookmark read from the previous workspace", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const previous = pending();
  api.bookmarks.mockReset().mockReturnValueOnce(previous.promise).mockResolvedValue({ bookmarks: [] });
  const add = () => moreRow(root, "Bookmark this folder");
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(api.bookmarks).toHaveBeenCalledTimes(1));
    expect(add()?.disabled).toBe(true);
    await act(() => {
      scope.context.workspace = "second fixture";
      scope.listeners.get("context")?.();
    });
    await vi.waitFor(() => expect(add()?.disabled).toBe(false));
    expect(api.bookmarks).toHaveBeenCalledTimes(2);
    await act(async () => { previous.finish({ bookmarks: [""] }); await previous.promise; });
    expect(add()?.disabled).toBe(false);
    expect(moreRow(root, "Remove folder bookmark")).toBeNull();
  } finally {
    previous.finish({ bookmarks: [] });
    await act(() => render(null, root));
    root.remove();
    scope.context.workspace = "fixture";
  }
});

it.each(["throws", "incomplete"] as const)("keeps an uncertain Files bookmark change visible until an exact list succeeds: %s", async failedRead => {
  const root = document.body.appendChild(document.createElement("div"));
  api.bookmarks.mockReset().mockResolvedValueOnce({ bookmarks: [] });
  if (failedRead === "throws") api.bookmarks.mockRejectedValueOnce(new Error("Synthetic unavailable bookmark list"));
  else api.bookmarks.mockResolvedValueOnce({ bookmarks: ["", 42] });
  api.bookmarks.mockResolvedValue({ bookmarks: [""] });
  api.addBookmark.mockReset().mockRejectedValue(new Error("Synthetic lost bookmark reply"));
  api.removeBookmark.mockClear();
  const find = (label: string) => moreRow(root, label) ?? [...root.querySelectorAll("button")].find(b => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(find("Bookmark this folder")?.disabled).toBe(false));
    await press(find("Bookmark this folder"));
    await vi.waitFor(() => expect(root.textContent).toContain("Bookmark change not confirmed"));
    expect(find("Bookmark this folder")?.disabled).toBe(true);
    await press(find("Bookmark this folder"));
    expect(api.addBookmark).toHaveBeenCalledExactlyOnceWith("");
    const retry = required(find("Retry bookmarks") ?? null);
    await act(() => { retry.click(); retry.click(); });
    const retryAgain = await vi.waitFor(() => required(find("Retry bookmarks") ?? null));
    expect(root.textContent).toContain("Bookmark change not confirmed");
    expect(find("Bookmark this folder")?.disabled).toBe(true);
    expect(api.bookmarks).toHaveBeenCalledTimes(2);
    expect(api.addBookmark).toHaveBeenCalledExactlyOnceWith("");
    await act(() => { retryAgain.click(); retryAgain.click(); });
    await vi.waitFor(() => expect(find("Remove folder bookmark")?.disabled).toBe(false));
    expect(root.textContent).not.toContain("Bookmark change not confirmed");
    expect(api.bookmarks).toHaveBeenCalledTimes(3);
    expect(api.addBookmark).toHaveBeenCalledTimes(1);
    expect(api.removeBookmark).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["add", "remove"] as const)("checks a bookmark %s reply that does not confirm the requested folder", async operation => {
  const root = document.body.appendChild(document.createElement("div"));
  const adding = operation === "add";
  const before = adding ? [] : [""];
  const after = adding ? [""] : [];
  api.bookmarks.mockReset().mockResolvedValueOnce({ bookmarks: before }).mockResolvedValueOnce({ bookmarks: after });
  api.addBookmark.mockReset().mockResolvedValue({ bookmarks: before });
  api.removeBookmark.mockReset().mockResolvedValue({ bookmarks: before });
  const find = (label: string) => moreRow(root, label) ?? [...root.querySelectorAll("button")].find(b => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
  const original = adding ? "Bookmark this folder" : "Remove folder bookmark";
  const updated = adding ? "Remove folder bookmark" : "Bookmark this folder";
  const sent = adding ? api.addBookmark : api.removeBookmark;
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(find(original)?.disabled).toBe(false));
    await press(find(original));
    expect(sent).toHaveBeenCalledExactlyOnceWith("");
    await vi.waitFor(() => expect(root.textContent).toContain("Bookmark change not confirmed"));
    expect(find(original)?.disabled).toBe(true);
    const retry = required(find("Retry bookmarks") ?? null);
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(find(updated)?.disabled).toBe(false));
    expect(api.bookmarks).toHaveBeenCalledTimes(2);
    expect(sent).toHaveBeenCalledExactlyOnceWith("");
    expect(adding ? api.removeBookmark : api.addBookmark).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["read", "add", "remove"] as const)("keeps Files bookmarks unconfirmed after incomplete entries: %s", async route => {
  const root = document.body.appendChild(document.createElement("div"));
  const before = route === "remove" ? [""] : [];
  const after = route === "remove" ? [] : [""];
  const malformed = { bookmarks: [...after, 42] };
  api.bookmarks.mockReset().mockResolvedValueOnce(route === "read" ? malformed : { bookmarks: before })
    .mockResolvedValueOnce({ bookmarks: after });
  api.addBookmark.mockReset().mockResolvedValue(malformed);
  api.removeBookmark.mockReset().mockResolvedValue(malformed);
  const find = (label: string) => moreRow(root, label) ?? [...root.querySelectorAll("button")].find(b => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
  const initial = route === "remove" ? "Remove folder bookmark" : "Bookmark this folder";
  const verified = route === "remove" ? "Bookmark this folder" : "Remove folder bookmark";
  try {
    await act(() => render(<App />, root));
    if (route !== "read") {
      await vi.waitFor(() => expect(find(initial)?.disabled).toBe(false));
      await press(find(initial));
    }
    await vi.waitFor(() => expect(root.textContent).toContain(route === "read" ?
      "Saved folder bookmarks could not be loaded." : "Bookmark change not confirmed."));
    expect(find(initial)?.disabled).toBe(true);
    expect(find(verified)).toBeUndefined();
    const retry = required(find("Retry bookmarks") ?? null);
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(find(verified)?.disabled).toBe(false));
    expect(api.bookmarks).toHaveBeenCalledTimes(2);
    expect(api.addBookmark.mock.calls).toEqual(route === "add" ? [[""]] : []);
    expect(api.removeBookmark.mock.calls).toEqual(route === "remove" ? [[""]] : []);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("offers to remove the bookmark of a folder that is gone, which no menu can reach any more", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const button = (words: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === words);
  api.list.mockReset().mockImplementation(async (path: string) => {
    if (path) throw Object.assign(new Error(`${path} is not an accessible folder.`), { code: path === "old" ? "not_found" : "internal" });
    return { path, entries: [{ path: "research", name: "research", kind: "dir", size: 0 }] };
  });
  api.bookmarks.mockReset().mockResolvedValue({ bookmarks: ["old", "research"] });
  api.removeBookmark.mockReset().mockResolvedValue({ bookmarks: ["research"] });
  try {
    await act(async () => { render(<App />, root); });
    await vi.waitFor(() => expect(root.querySelector('[role="option"]')).not.toBeNull());
    await openMore(root);
    await act(async () => { required(menuItem("old")).click(); });
    await vi.waitFor(() => expect(button("Remove bookmark")).toBeTruthy());
    await act(async () => { button("Remove bookmark")?.click(); });
    expect(api.removeBookmark).toHaveBeenCalledExactlyOnceWith("old");
    expect(button("Retry folder")).toBeUndefined();
    await openMore(root);
    expect([menuItem("old"), !!menuItem("research")]).toEqual([null, true]);
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});
