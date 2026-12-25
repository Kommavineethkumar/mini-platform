// @vitest-environment happy-dom
// No folder yet (APP-FILES-07): Files opened in a workspace with no folder shows why, offers Set up a folder (Mini's own
// sheet for this workspace) with focus on it, and loads the tree without a reload once there is one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { FOLDER_SEEN_KEY } from "../src/noFolder";

const NO_FOLDER = Object.assign(new Error("no folder is available for this app (the workspace has no folder, or the granted folders do not exist)"), {
  code: "forbidden", detail: { detail: { reason: "no_workspace_folder" } },
});
const entry = (path: string) => ({ path, name: path, kind: "file", size: 3, mtime: 1, hidden: false, blocked: false });
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(),
  read: vi.fn(async () => ({ preview: { kind: "markdown", content: "# Harbour", outline: [], size: 9 }, revision: "0123456789abcdef" })),
  recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] })),
  checkpoints: vi.fn(async () => ({ checkpoints: [] })), search: vi.fn(async () => ({ results: [] })),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error).message) }));
const sdk = vi.hoisted(() => ({
  workspace: "local:ws_1", contextListeners:new Set<() => void>(),
  kv: new Map<string, unknown>(),
  tick: undefined as (() => void) | undefined,
  handlers: new Map<string, () => Promise<unknown>>(), openView: vi.fn(), toast: vi.fn(), setTitle: vi.fn(),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return { workspace: sdk.workspace }; },
    view: { params: {}, slot: "full-page" },
    on: (name: string, listener: () => void) => {
      if (name === "context") sdk.contextListeners.add(listener);
      return () => { sdk.contextListeners.delete(listener); };
    }, handle: (id: string, fn: () => Promise<unknown>) => { sdk.handlers.set(id, fn); return () => {}; },
    // Each minute the rows say anew how long ago; the shorter one is the look for a folder.
    activeInterval: (fn: () => void, ms: number) => { if (ms === 60_000) return () => {}; sdk.tick = fn; return () => { if (sdk.tick === fn) sdk.tick = undefined; }; },
    kv: {
      get: async (key: string, workspace?: string) => sdk.kv.get(`${workspace}:${key}`),
      set: async (key: string, value: unknown, workspace?: string) => { sdk.kv.set(`${workspace}:${key}`, value); },
    },
    ui: { setTitle: sdk.setTitle, toast: sdk.toast, openView: sdk.openView },
    intents: { send: vi.fn() },
  },
}));

const host = document.createElement("div");
document.body.append(host);
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;

beforeEach(() => {
  sdk.workspace = "local:ws_1"; sdk.kv.clear(); sdk.tick = undefined;
  apiMocks.list.mockReset();
  sdk.openView.mockReset(); sdk.toast.mockReset();
});
afterEach(() => render(null, host));

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount() {
  await act(async () => { render(<App />, host); });
  await settle();
}
const panel = () => host.querySelector<HTMLElement>("[data-no-folder]");
const chooseButton = () => [...host.querySelectorAll("button")].find((b) => ["Set up a folder", "Choose folder"].includes(b.textContent?.trim() ?? ""));

describe("Files with no folder", () => {
  it("explains a workspace that never had one, with focus on Set up a folder and the same words for screen readers", async () => {
    apiMocks.list.mockRejectedValue(NO_FOLDER);
    await mount();
    expect(panel()?.dataset.noFolder).toBe("never");
    expect(panel()?.getAttribute("role")).toBe("region");
    expect(host.textContent).toContain("No folder in this workspace");
    expect(host.textContent).toContain("This workspace doesn't have a folder yet, so Files has nothing to show.");
    // The host's raw message is not shown, and nothing of the empty tree (filters, New file) is offered.
    expect(host.textContent).not.toContain("no folder is available");
    expect(host.querySelector('[aria-label="New file"]')).toBeNull();
    expect(host.querySelector('[aria-label="Filter and search workspace files"]')).toBeNull();
    const button = chooseButton();
    expect(button?.textContent?.trim()).toBe("Set up a folder");
    expect(button?.disabled).toBe(false);
    expect(document.activeElement).toBe(button);
    const spoken = host.querySelector('[role="status"]')?.textContent;
    expect(spoken).toBe("No folder in this workspace This workspace doesn't have a folder yet, so Files has nothing to show.");
    const heading = host.querySelector('[role="heading"]');
    expect(heading?.getAttribute("aria-level")).toBe("2");
    expect(panel()?.getAttribute("aria-labelledby")).toBe(heading?.id);
  });

  it("Set up a folder asks Mini for this workspace's folder", async () => {
    apiMocks.list.mockRejectedValue(NO_FOLDER);
    await mount();
    const button = chooseButton();
    expect(button).toBeTruthy();
    await act(() => { button?.click(); });
    expect(sdk.openView).toHaveBeenCalledTimes(1);
    expect(sdk.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "core", view: "settings" }));
    expect(sdk.openView.mock.calls[0]?.[0]).toMatchObject({ app: "core", view: "settings", params: { section: "workspaces", edit: "local:ws_1", focus: "folder" } });
  });

  it.each(["files.find.open.v1", "files.checkpoint.create.open.v1", "files.checkpoint.open.v1"])("%s in Mini's bar goes to setting up a folder, not nowhere", async (action) => {
    apiMocks.list.mockRejectedValue(NO_FOLDER);
    await mount();
    await act(async () => { await sdk.handlers.get(action)?.(); });
    expect(sdk.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ app: "core", params: expect.objectContaining({ section: "workspaces", focus: "folder" }) }));
    expect(host.textContent).not.toContain("Select a file before");
  });

  it("does not open the prior workspace’s folder picker after switching workspaces", async () => {
    apiMocks.list.mockRejectedValue(NO_FOLDER);
    await mount();
    const old = chooseButton();
    expect(old).toBeTruthy();
    sdk.workspace = "local:ws_2";
    await act(() => { old?.click(); });
    expect(sdk.openView).not.toHaveBeenCalled();
    await act(() => render(null, host));
    await mount();
    await act(() => { chooseButton()?.click(); });
    expect(sdk.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      app: "core", view: "settings", params: expect.objectContaining({ section: "workspaces", edit: "local:ws_2", focus: "folder" }),
    }));
  });

  it("loads the tree without a reload once a folder is chosen", async () => {
    apiMocks.list.mockRejectedValue(NO_FOLDER);
    await mount();
    expect(sdk.tick).toBeTypeOf("function");
    const calls = apiMocks.list.mock.calls.length;
    // Still no folder: the state stays, nothing else changes.
    await act(async () => { sdk.tick?.(); });
    await settle();
    expect(apiMocks.list.mock.calls.length).toBe(calls + 1);
    expect(panel()?.dataset.noFolder).toBe("never");
    // The person chose ~/harbour in Settings; the next look (a tick, the view coming back, or focus) finds it.
    apiMocks.list.mockResolvedValue({ path: "", entries: [entry("README.md")] });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(panel()).toBeNull();
    expect(host.textContent).toContain("README.md");
    expect(apiMocks.read).toHaveBeenCalledWith("README.md");
    expect(sdk.toast).toHaveBeenCalledWith("Files is showing this workspace's folder");
    expect(sdk.tick).toBeUndefined();
    // Files now remembers this workspace had a folder.
    expect(sdk.kv.get(`local:ws_1:${FOLDER_SEEN_KEY}`)).toBe(true);
  });

  it("says the folder moved or was removed when Files saw it before", async () => {
    sdk.kv.set(`local:ws_1:${FOLDER_SEEN_KEY}`, true);
    apiMocks.list.mockRejectedValue(NO_FOLDER);
    await mount();
    expect(panel()?.dataset.noFolder).toBe("gone");
    expect(host.textContent).toContain("This workspace's folder is missing");
    expect(host.textContent).toContain("The folder this workspace used was moved, renamed or removed, so Files can't find it.");
    expect(chooseButton()).toBeTruthy();
  });

  it("a folder that goes away while Files is open reads as moved or removed", async () => {
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [entry("README.md")] }).mockRejectedValue(NO_FOLDER);
    await mount();
    expect(host.textContent).toContain("README.md");
    const crumb = [...host.querySelectorAll("button")].find((b) => b.textContent === "Workspace");
    expect(crumb).toBeTruthy();
    await act(async () => { crumb?.click(); });
    await settle();
    expect(panel()?.dataset.noFolder).toBe("gone");
  });

  it.each(["discard", "reattach", "switch workspace"] as const)("keeps in-place folder recovery usable while Files has a draft (%s)", async route => {
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: [entry("README.md")] });
    let refuse: (error: Error) => void = () => { throw new Error("missing folder listing"); };
    apiMocks.list.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }));
    apiMocks.list.mockRejectedValue(NO_FOLDER);
    await mount();
    const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    const press = async (target: HTMLButtonElement | undefined) => {
      if (!target) throw new Error("missing Files control");
      await act(() => target.click());
    };
    await press(button("Workspace"));
    expect(apiMocks.list).toHaveBeenCalledTimes(2);
    await press(button("Edit"));
    const draft = host.querySelector<HTMLTextAreaElement>("textarea");
    if (!draft) throw new Error("missing Files draft");
    await act(() => {
      draft.value = "A new private draft";
      draft.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => refuse(NO_FOLDER));
    await settle();
    expect(host.querySelector("textarea")).toBe(draft);
    expect(draft.value).toBe("A new private draft");
    expect(panel()).toBeNull();
    expect(host.textContent).toContain("Your draft is still open");

    if (route !== "discard") {
      const retry = button("Retry folder");
      expect(retry).toBeDefined();
      const reads = apiMocks.read.mock.calls.length;
      apiMocks.list.mockResolvedValueOnce({ path:"", entries:[entry("README.md"), entry("recovered.md")] });
      if (route === "switch workspace") {
        await act(() => {
          sdk.workspace = "local:other";
          sdk.contextListeners.forEach(listener => listener());
        });
        await settle();
        expect(button("Retry folder")).toBeUndefined();
        await act(() => retry?.click());
      } else {
        await press(retry);
        expect(host.textContent).not.toContain("Discard unsaved changes?");
        await settle();
        expect(host.querySelector("textarea")).toBe(draft);
        expect(draft.value).toBe("A new private draft");
        expect(host.querySelector('[role="option"][title="recovered.md"]')).not.toBeNull();
        expect(host.textContent).not.toContain("Your draft is still open");
      }
      expect(apiMocks.list.mock.calls).toEqual([["", true], ["", true], ["", true]]);
      expect(apiMocks.read.mock.calls).toHaveLength(reads);
      return;
    }

    // Once the person explicitly discards the draft, a fresh check may show the full no-folder recovery panel.
    await press(button("Cancel"));
    await press(button("Discard changes"));
    await press(button("Workspace"));
    await settle();
    expect(panel()?.dataset.noFolder).toBe("gone");
  });

  it("in a team workspace offers Choose folder", async () => {
    sdk.workspace = "acct/general";
    apiMocks.list.mockRejectedValue(Object.assign(new Error(NO_FOLDER.message), { code: "forbidden", detail: { detail: { reason: "no_workspace_folder", unboundWorkspace: "acct/general" } } }));
    await mount();
    expect(panel()?.dataset.noFolder).toBe("team");
    expect(host.textContent).toContain("doesn't have a folder on this computer yet");
    expect(chooseButton()).toBeDefined();
    expect(host.querySelector("button:disabled")).toBeNull();
  });

  it("opening a file by path in a workspace with no folder shows the same state", async () => {
    const { mini } = await import("@mini/sdk");
    (mini.view as { params: unknown }).params = { path: "docs/plan.md" };
    apiMocks.list.mockRejectedValue(NO_FOLDER);
    apiMocks.read.mockRejectedValueOnce(NO_FOLDER);
    try {
      await mount();
      expect(panel()?.dataset.noFolder).toBe("never");
      expect(host.textContent).not.toContain("no folder is available");
    } finally { (mini.view as { params: unknown }).params = {}; }
  });

  it("other errors still show as before", async () => {
    apiMocks.list.mockRejectedValue(Object.assign(new Error("Files needs permission to read and write workspace files."), { code: "capability_not_granted" }));
    await mount();
    expect(panel()).toBeNull();
    expect(host.textContent).toContain("Files needs permission");
    expect(sdk.tick).toBeUndefined();
  });
});
