// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";
import { WORKSPACE } from "../src/policy";
import { moreRow, press } from "./menus";

const must = <T,>(v: T | null | undefined, what = "a value"): T => {
  if (v == null) throw new Error(`expected ${what}`);
  return v;
};

const api = vi.hoisted(() => ({
  list: vi.fn(async (path: string) => ({ path, entries: [{ path: "a.txt", name: "a.txt", kind: "file", size: 1 }] })),
  read: vi.fn(async () => ({ preview: { kind: "text", content: "a" }, revision: "r" })),
  recent: vi.fn(async () => ({ items: [] })),
  bookmarks: vi.fn(async () => ({ bookmarks: [] })),
  rename: vi.fn(), create: vi.fn(),
}));
const fs = vi.hoisted(() => ({ cb: null as null | ((c: unknown[]) => void), paths: [] as string[], slot: "full-page", off: vi.fn() }));
vi.mock("../src/api", () => ({ api, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" }, view: { params: {}, get slot() { return fs.slot; } }, on: () => () => {}, handle: () => () => {},
  ui: { setTitle: () => {}, toast: () => {} },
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

it.each(["still present", "removed"] as const)("keeps the compact Files keyboard cursor truthful after a quiet refresh (%s)", async outcome => {
  const root = document.body.appendChild(document.createElement("div"));
  const listing = (names: string[]) => ({ path:"", entries:names.map(path => ({ path, name:path, kind:"file", size:1 })) });
  api.list.mockResolvedValueOnce(listing(["a.txt", "b.txt"]));
  fs.slot = "sidebar-panel";
  const list = () => must(root.querySelector<HTMLDivElement>('[role="listbox"]'), "the file list");
  const active = () => list()?.querySelector('[aria-selected="true"]')?.getAttribute("title");
  const key = (value: string) => act(() => {
    list().dispatchEvent(new KeyboardEvent("keydown", { key:value, bubbles:true, cancelable:true }));
  });
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(list()?.querySelector('[title="a.txt"]')).not.toBeNull());
    await act(() => list().querySelector<HTMLButtonElement>('[title="a.txt"]')?.click());
    await act(() => root.querySelector<HTMLButtonElement>('[aria-label="Back to files"]')?.click());
    expect(document.activeElement).toBe(list());
    await key("ArrowDown");
    expect(active()).toBe("b.txt");
    const reads = api.read.mock.calls.length;
    api.list.mockResolvedValueOnce(listing(outcome === "still present" ? ["new.txt", "b.txt", "a.txt"] : ["new.txt", "a.txt"]));
    await act(() => { fs.cb?.([{ name:"new.txt", kind:"created" }]); });
    await vi.waitFor(() => expect(list()?.querySelector('[title="new.txt"]')).not.toBeNull(), { timeout:2000 });
    expect(document.activeElement).toBe(list());
    expect(active()).toBe(outcome === "still present" ? "b.txt" : undefined);
    await key("Enter");
    if (outcome === "still present") {
      expect(api.read.mock.calls.slice(reads)).toEqual([["b.txt"]]);
    } else {
      expect(api.read.mock.calls.slice(reads)).toEqual([]);
      expect(root.querySelector(".file-column")?.classList.contains("hidden-narrow")).toBe(false);
      await key("ArrowDown");
      // It was the last one: the keys go on from there, not from the top.
      expect(active()).toBe("a.txt");
      await key("Enter");
      expect(api.read.mock.calls.slice(reads)).toEqual([["a.txt"]]);
    }
  } finally {
    await act(() => render(null, root));
    fs.slot = "full-page";
    root.remove();
  }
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

it.each(["same folder", "now empty", "different failed folder", "incomplete reply"] as const)(
  "retires a prior Files folder failure only after that folder is read successfully (%s)",
  async outcome => {
    const root = document.body.appendChild(document.createElement("div"));
    const initial = { path: "", entries: [{ path: "plans", name: "plans", kind: "dir", size: 0 }] };
    const updated = { path: "", entries: [{ path: "recovered.txt", name: "recovered.txt", kind: "file", size: 1 }] };
    const error = "Fixture folder read temporarily failed";
    const retry = () => [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Retry folder");
    const watches = fs.paths.length;
    api.list.mockResolvedValueOnce(initial);
    let fulfill: ((value: Awaited<ReturnType<typeof api.list>>) => void) | undefined;

    try {
      await act(async () => render(<App />, root));
      await vi.waitFor(() => expect(fs.paths.slice(watches)).toEqual([WORKSPACE]));
      const existing = () => root.querySelector<HTMLButtonElement>('[role="option"][title="plans"]');
      await vi.waitFor(() => expect(existing()).not.toBeNull());
      const before = api.list.mock.calls.length, previews = api.read.mock.calls.length;
      const failedFolder = outcome === "different failed folder" ? "plans" : "";
      const readFolder = failedFolder ? existing() : root.querySelector<HTMLButtonElement>('nav[aria-label="Breadcrumbs"] button');
      if (!readFolder) throw new Error("Missing folder navigation control");
      api.list.mockRejectedValueOnce(new Error(error));
      await act(() => readFolder.click());
      await vi.waitFor(() => expect(retry()).toBeDefined());
      expect(root.textContent).toContain(error);

      api.list.mockReturnValueOnce(new Promise(resolve => { fulfill = resolve; }));
      await act(() => { fs.cb?.([{ name: "recovered.txt", kind: "created" }]); });
      await vi.waitFor(() => expect(api.list.mock.calls.slice(before)).toEqual([[failedFolder, true], ["", true]]));
      expect(retry()).toBeDefined();
      expect(root.textContent).not.toContain("recovered.txt");

      const result = outcome === "incomplete reply" ? { path: "" } as typeof updated
        : outcome === "now empty" ? { path: "", entries: [] } : updated;
      await act(async () => { must(fulfill, "the pending folder reply")(result); await api.list.mock.results.at(-1)?.value; });
      if (outcome === "incomplete reply" || outcome === "different failed folder") {
        expect(retry()).toBeDefined();
        expect(root.textContent).toContain(error);
      } else {
        expect(retry()).toBeUndefined();
        expect(root.textContent).not.toContain(error);
      }
      expect(root.textContent?.includes("recovered.txt")).toBe(outcome === "same folder" || outcome === "different failed folder");
      expect(root.textContent?.includes("Folder is empty")).toBe(outcome === "now empty");
      expect(api.read).toHaveBeenCalledTimes(previews);
    } finally {
      fulfill?.(initial);
      await act(() => render(null, root));
      root.remove();
    }
  },
);

it("keeps the last folder listing during an incomplete quiet refresh", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const firstRow = () => root.querySelector('[role="option"][title="a.txt"]');
  try {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(firstRow()).not.toBeNull());
    const selected = firstRow();
    const listings = api.list.mock.calls.length, previews = api.read.mock.calls.length;
    api.list.mockResolvedValueOnce({ path: "" } as Awaited<ReturnType<typeof api.list>>);
    await act(() => { fs.cb?.([{ name: "other.txt", kind: "created" }]); });
    await vi.waitFor(() => expect(api.list.mock.calls.slice(listings)).toEqual([["", true]]));
    await act(async () => { await api.list.mock.results.at(-1)?.value; });
    expect(firstRow()).toBe(selected);
    expect(root.querySelector(".preview-path")?.textContent).toBe("a.txt");
    expect(root.textContent).not.toContain("Files could not read this folder listing.");
    api.list.mockResolvedValueOnce({ path: "", entries: [{ path: "other.txt", name: "other.txt", kind: "file", size: 1 }] });
    await act(() => { fs.cb?.([{ name: "other.txt", kind: "created" }]); });
    await vi.waitFor(() => expect(root.querySelector('[role="option"][title="other.txt"]')).not.toBeNull());
    expect(api.list.mock.calls.slice(listings)).toEqual([["", true], ["", true]]);
    expect(api.read).toHaveBeenCalledTimes(previews);
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

it("refreshes a changed folder once the draft is clean, without needing another host event", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  try {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("Edit")).toBeDefined());
    await act(() => button("Edit")?.click());
    const area = root.querySelector<HTMLTextAreaElement>("textarea");
    if (!area) throw new Error("missing Files editor");
    await act(() => {
      area.value = "draft";
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const before = api.list.mock.calls.length;
    api.list.mockImplementationOnce(async (path: string) => ({ path, entries: [{ path: "new.txt", name: "new.txt", kind: "file", size: 3 }] }));

    vi.useFakeTimers();
    await act(async () => {
      fs.cb?.([{ name: "new.txt", kind: "created" }]);
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(api.list.mock.calls).toHaveLength(before);
    expect(area.value).toBe("draft");
    await act(async () => {
      area.value = "a";
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(api.list.mock.calls).toHaveLength(before + 1);
    vi.useRealTimers();
    await vi.waitFor(() => expect(root.textContent).toContain("new.txt"));
  } finally {
    act(() => render(null, root));
    vi.useRealTimers();
    root.remove();
  }
});

it("shows what the open file says now once something else changed it, and never touches an edit", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  const listed = (mtime: number) => ({ path: "", entries: [{ path: "a.txt", name: "a.txt", kind: "file", size: 1, mtime }] });
  const change = async (mtime: number) => {
    const before = api.list.mock.calls.length;
    api.list.mockResolvedValueOnce(listed(mtime));
    await act(() => { fs.cb?.([{ name: "a.txt", kind: "modified" }]); });
    await vi.waitFor(() => expect(api.list.mock.calls.length).toBe(before + 1), { timeout: 2000 });
    await act(async () => { await api.list.mock.results.at(-1)?.value; });
  };
  try {
    api.list.mockResolvedValueOnce(listed(1));
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(root.querySelector(".text-preview")?.textContent).toContain("a"));
    // Something else in the folder changed: the open file is left alone.
    const reads = api.read.mock.calls.length;
    await change(1);
    expect(api.read.mock.calls.length).toBe(reads);
    api.read.mockResolvedValueOnce({ preview: { kind: "text", content: "written by the agent" }, revision: "r2" });
    await change(2);
    await vi.waitFor(() => expect(root.querySelector(".text-preview")?.textContent).toContain("written by the agent"));
    await act(() => button("Edit")?.click());
    expect(root.querySelector("textarea")?.value).toBe("written by the agent");
    const now = api.read.mock.calls.length;
    await change(3);
    expect(api.read.mock.calls.length).toBe(now);
    api.read.mockResolvedValueOnce({ preview: { kind: "text", content: "written again" }, revision: "r3" });
    await act(() => button("Cancel")?.click());
    await vi.waitFor(() => expect(root.querySelector(".text-preview")?.textContent).toContain("written again"));
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("says that the open file is gone, keeps what it said, and reads it again when it is back", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const row = (path: string, mtime: number) => ({ path, name: path, kind: "file", size: 1, mtime });
  const change = async (...entries: ReturnType<typeof row>[]) => {
    const before = api.list.mock.calls.length;
    api.list.mockResolvedValueOnce({ path: "", entries });
    await act(() => { fs.cb?.([{ name: "a.txt", kind: "removed" }]); });
    await vi.waitFor(() => expect(api.list.mock.calls.length).toBe(before + 1), { timeout: 2000 });
  };
  try {
    api.list.mockResolvedValueOnce({ path: "", entries: [row("a.txt", 1), row("b.txt", 1)] });
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(root.querySelector(".text-preview")?.textContent).toContain("a"));
    await change(row("b.txt", 1));
    await vi.waitFor(() => expect(root.textContent).toContain("This file is no longer in its folder."));
    expect(root.querySelector(".text-preview")?.textContent).toContain("a");
    // A program that saves by deleting and writing anew: it is back a moment later.
    api.read.mockResolvedValueOnce({ preview: { kind: "text", content: "saved anew" }, revision: "r2" });
    await change(row("a.txt", 2), row("b.txt", 1));
    await vi.waitFor(() => expect(root.querySelector(".text-preview")?.textContent).toContain("saved anew"));
    expect(root.textContent).not.toContain("no longer in its folder");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["renamed", "made"] as const)("shows the file under its new name when the folder is read again before Files hears that it was %s", async (how) => {
  const root = document.body.appendChild(document.createElement("div"));
  const row = (path: string) => ({ path, name: path, kind: "file", size: 1, mtime: 1 });
  let confirm = (_: unknown) => {};
  api[how === "renamed" ? "rename" : "create"].mockImplementationOnce(() => new Promise((done) => { confirm = done; }));
  const after = how === "renamed" ? [row("new.txt")] : [row("a.txt"), row("new.txt")];
  try {
    api.list.mockResolvedValueOnce({ path: "", entries: [row("a.txt")] });
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(root.querySelector(".text-preview")?.textContent).toContain("a"));
    await press(how === "renamed" ? moreRow(root, "Rename file") : root.querySelector<HTMLButtonElement>('[aria-label^="New file"]'));
    const field = must(document.body.querySelector<HTMLInputElement>(".name-input"), "the name field");
    await act(() => { field.value = "new.txt"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await press([...document.body.querySelectorAll<HTMLButtonElement>('[aria-modal="true"] button')].find((b) => /^(Rename|Create file)$/.test(b.textContent?.trim() ?? "")));
    // The disk has it already, and the folder is read again while the answer is still on its way.
    const before = api.list.mock.calls.length;
    api.list.mockImplementation(async (path: string) => ({ path, entries: after }));
    await act(() => { fs.cb?.([{ name: "new.txt", kind: "created" }]); });
    await vi.waitFor(() => expect(api.list.mock.calls.length).toBe(before + 1), { timeout: 2000 });
    await act(async () => { confirm(how === "renamed" ? { from: "a.txt", path: "new.txt" } : { path: "new.txt", bytes: 0 }); });
    await vi.waitFor(() => expect(root.querySelector(".preview-title h2")?.textContent).toBe("new.txt"));
    expect(root.textContent).not.toContain("no longer in its folder");
  } finally {
    api.list.mockImplementation(async (path: string) => ({ path, entries: [{ path: "a.txt", name: "a.txt", kind: "file", size: 1 }] }));
    await act(() => render(null, root));
    root.remove();
  }
});

it("says that the folder on screen is gone when something else deleted it, and shows it again when it is back", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const inside = { path: "plans", entries: [{ path: "plans/a.txt", name: "a.txt", kind: "file", size: 1 }] };
  const change = async () => {
    const before = api.list.mock.calls.length;
    await act(() => { fs.cb?.([{ name: "a.txt", kind: "removed" }]); });
    await vi.waitFor(() => expect(api.list.mock.calls.length).toBe(before + 1), { timeout: 2000 });
  };
  const row = () => root.querySelector<HTMLElement>('[role="option"][title="plans/a.txt"]');
  try {
    api.list.mockResolvedValueOnce({ path: "", entries: [{ path: "plans", name: "plans", kind: "dir", size: 0 }] });
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(root.querySelector('[role="option"][title="plans"]')).not.toBeNull());
    api.list.mockResolvedValueOnce(inside);
    await act(() => root.querySelector<HTMLElement>('[role="option"][title="plans"]')?.click());
    await vi.waitFor(() => expect(row()).not.toBeNull());
    await act(() => row()?.click());
    await vi.waitFor(() => expect(root.querySelector(".text-preview")).not.toBeNull());
    api.list.mockRejectedValueOnce(new Error("plans is not an accessible folder."));
    await change();
    await vi.waitFor(() => expect(root.textContent).toContain("The folder “plans” is not here any more."));
    expect(row()).toBeNull();
    expect(root.textContent).not.toContain("Folder is empty");
    expect(root.textContent).toContain("This file is no longer in its folder.");
    api.list.mockResolvedValueOnce(inside);
    await change();
    await vi.waitFor(() => expect(row()).not.toBeNull());
    expect(root.textContent).not.toMatch(/not here any more|no longer in its folder/);
    // Any other trouble leaves the last listing.
    api.list.mockRejectedValueOnce(new Error("The disk is busy."));
    await change();
    expect(row()).not.toBeNull();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps the keyboard and its place in a long list when another program deletes the file it is on", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const names = ["a", "b", "c", "d", "e"].map((n) => `${n}.txt`), listing = (left: string[]) => ({ path: "", entries: left.map((path) => ({ path, name: path, kind: "file", size: 1 })) });
  const chosen = () => root.querySelector('[role="option"][aria-selected="true"]')?.getAttribute("title");
  const without = async (gone: string) => {
    names.splice(names.indexOf(gone), 1);
    api.list.mockResolvedValueOnce(listing(names));
    await act(() => { fs.cb?.([{ name: gone, kind: "removed" }]); });
    await vi.waitFor(() => expect(root.querySelector(`[role="option"][title="${gone}"]`)).toBeNull(), { timeout: 2000 });
  };
  const key = (value: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })); });
  try {
    api.list.mockResolvedValueOnce(listing(names));
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(root.querySelector('[title="c.txt"]')).not.toBeNull());
    const row = must(root.querySelector<HTMLElement>('[role="option"][title="c.txt"]'));
    row.focus();
    await act(() => row.click());
    await without("c.txt");
    expect(document.activeElement).toBe(root.querySelector('[role="listbox"]'));
    await key("ArrowDown");
    expect(chosen()).toBe("d.txt");
    await without("d.txt");
    await key("ArrowUp");
    expect(chosen()).toBe("b.txt");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
