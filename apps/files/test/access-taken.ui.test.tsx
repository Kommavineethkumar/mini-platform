// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { WORKSPACE } from "../src/policy";

const api = vi.hoisted(() => ({
  list: vi.fn(async (path: string) => ({ path, entries: [{ path: "a.txt", name: "a.txt", kind: "file", size: 1 }] })),
  read: vi.fn(async () => ({ preview: { kind: "text", content: "hello" }, revision: "r" })),
  recent: vi.fn(async () => ({ items: [] })),
  bookmarks: vi.fn(async () => ({ bookmarks: [] })),
}));
const host = vi.hoisted(() => ({
  listeners: new Map<string, Set<(v: unknown) => void>>(),
  watching: [] as string[],
  off: vi.fn(),
  opened: [] as unknown[],
  ask: vi.fn(async (capability: string) => ({ capability, state: "off", ok: false, canAsk: false, answer: "no" })),
}));
vi.mock("../src/api", () => ({ api, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" }, view: { params: {}, slot: "full-page" },
  on: (name: string, fn: (v: unknown) => void) => {
    const set = host.listeners.get(name) ?? new Set();
    set.add(fn);
    host.listeners.set(name, set);
    return () => { set.delete(fn); };
  },
  handle: () => () => {},
  access: { ask: host.ask },
  ui: { setTitle: () => {}, openView: (t: unknown) => { host.opened.push(t); }, toast: () => {} },
  fs: { watch: async (p: string) => { host.watching.push(p); return host.off; } },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const say = async (lost: string[], back: string[] = []) => {
  await act(async () => { for (const fn of host.listeners.get("access") ?? []) fn({ lost, back }); });
};

let root: HTMLDivElement | undefined;
afterEach(() => {
  if (root) { act(() => render(null, root as HTMLDivElement)); root.remove(); root = undefined; }
  host.listeners.clear(); host.watching.length = 0; host.opened.length = 0; host.off.mockClear();
});

async function mount() {
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(<App />, root as HTMLDivElement); });
  await vi.waitFor(() => expect(host.watching).toContain(WORKSPACE));
  await vi.waitFor(() => expect(root?.textContent).toContain("a.txt"));
  return root;
}

it("stops watching and showing the folder when the person takes it back, and reads it again when it is put back", async () => {
  const el = await mount();
  await say(["host.fs"]);
  const panel = el.querySelector('[data-access-taken="folder"]');
  expect(panel?.textContent).toContain("Files can't reach this workspace's folder");
  expect(el.textContent).not.toContain("a.txt");
  expect(host.off).toHaveBeenCalled();

  const press = (label: string) => act(async () => { [...el.querySelectorAll<HTMLButtonElement>('[data-access-taken="folder"] button')].find((b) => b.textContent?.trim() === label)?.click(); });
  // Mini's card is asked for with why; a no is said in one line, and nothing is shown again.
  await press("Allow again…");
  expect(host.ask).toHaveBeenCalledWith("host.fs", { reason: expect.stringContaining("show the files") });
  await vi.waitFor(() => expect(el.querySelector('[data-access-taken="folder"]')?.textContent).toContain("You said no"));
  expect(el.textContent).not.toContain("a.txt");
  await press("Open in Library");
  expect(host.opened).toEqual([expect.objectContaining({ app: "core", view: "library", params: expect.objectContaining({ appId: "dev.mini.files", section: "granted" }) })]);

  const lists = api.list.mock.calls.length;
  const watches = host.watching.length;
  await say([], ["host.fs"]);
  await vi.waitFor(() => expect(api.list.mock.calls.length).toBeGreaterThan(lists));
  await vi.waitFor(() => expect(el.textContent).toContain("a.txt"));
  expect(el.querySelector("[data-access-taken]")).toBeNull();
  await vi.waitFor(() => expect(host.watching.length).toBeGreaterThan(watches));
});

it("says what lost storage means and keeps the files on screen", async () => {
  const el = await mount();
  await say(["storage.kv"]);
  expect(el.querySelector('[data-access-taken="storage"]')?.textContent).toContain("can't keep recent files, bookmarks or checkpoints");
  expect(el.textContent).toContain("a.txt");
  expect(host.off).not.toHaveBeenCalled();
  await say([], ["storage.kv"]);
  expect(el.querySelector("[data-access-taken]")).toBeNull();
});

it("ignores access it does not know about, and starts over in another workspace", async () => {
  const el = await mount();
  await say(["vault"]);
  expect(el.querySelector("[data-access-taken]")).toBeNull();
  await say(["host.fs"]);
  expect(el.querySelector('[data-access-taken="folder"]')).not.toBeNull();
  const { mini } = await import("@mini/sdk");
  (mini as { context: { workspace: string } }).context.workspace = "other";
  await act(async () => { for (const fn of host.listeners.get("context") ?? []) fn({}); });
  expect(el.querySelector('[data-access-taken="folder"]')).toBeNull();
  (mini as { context: { workspace: string } }).context.workspace = "fixture";
});

it("keeps unsaved changes on screen under a warning, and shows the panel once they are gone", async () => {
  const el = await mount();
  await vi.waitFor(() => expect([...el.querySelectorAll("button")].some((b) => b.textContent === "Edit")).toBe(true));
  await act(async () => { [...el.querySelectorAll("button")].find((b) => b.textContent === "Edit")?.click(); });
  const area = el.querySelector<HTMLTextAreaElement>("textarea");
  if (!area) throw new Error("no textarea");
  await act(async () => { area.value = "mine"; area.dispatchEvent(new Event("input", { bubbles: true })); });
  await say(["host.fs"]);
  const banner = el.querySelector('.access-taken[data-access-taken="folder"]');
  expect(banner?.textContent).toContain("Your unsaved changes stay here");
  expect(el.querySelector("textarea")?.value).toBe("mine");
  expect(host.off).toHaveBeenCalled();
});

it.each(["reattach", "cancel composition"] as const)("preserves unfinished Files composition until it is resolved (%s)", async outcome => {
  const el = await mount();
  const edit = await vi.waitFor(() => {
    const button = [...el.querySelectorAll("button")].find(b => b.textContent === "Edit");
    if (!button) throw new Error("Missing Files Edit");
    return button;
  });
  await act(() => edit.click());
  const editor = el.querySelector<HTMLTextAreaElement>("textarea")!;
  const reads = api.read.mock.calls.length, lists = api.list.mock.calls.length;
  await act(() => {
    editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  });
  // No input has fired, so the previous file text still matches the draft.
  expect(editor.value).toBe("hello");
  await say(["host.fs"]);
  expect(host.off).toHaveBeenCalled();
  expect(el.querySelector("textarea")).toBe(editor);
  expect(el.querySelector(".access-taken[data-access-taken=folder]")?.textContent).toContain("Your unsaved changes stay here");
  expect(api.list.mock.calls).toHaveLength(lists);
  if (outcome === "reattach") {
    await say([], ["host.fs"]);
    expect(el.querySelector("textarea")).toBe(editor);
    expect(el.querySelector("[data-access-taken]")).toBeNull();
    expect(api.list.mock.calls.slice(lists)).toEqual([["", true]]);
    await act(() => {
      editor.value = "hello 世界";
      editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: editor.value }));
    });
    expect(el.querySelector("textarea")).toBe(editor);
    expect(editor.value).toBe("hello 世界");
  } else {
    await act(() => { editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "hello" })); });
    expect(el.querySelector("textarea")).toBeNull();
    expect(el.querySelector("[data-access-taken=folder]")?.textContent).toContain("shows nothing from it");
    expect(api.list.mock.calls).toHaveLength(lists);
  }
  expect(api.read.mock.calls).toHaveLength(reads);
});
