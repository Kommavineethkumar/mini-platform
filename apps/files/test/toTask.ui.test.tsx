// @vitest-environment happy-dom
// "Add to a task…" for the open file and the open folder: only where it is and its name go, behind "More…", and never for a file
// Files keeps closed. The other end is Board's own reader, so what is sent here is read there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readTaskLink } from "../../teamboard/src/taskLinks";
import { App } from "../src/App";
import { toTask, toTaskRows } from "../src/toTask";
import { closeMore, menuItem, moreButton, openMore, press } from "./menus";

const LABEL = "Add to a task…";
const entry = (path: string, kind: "file" | "dir") => ({ path, name: path.split("/").at(-1) ?? path, kind, size: 9, mtime: 1, hidden: false, blocked: false });
const api = vi.hoisted(() => ({
  list: vi.fn(), recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] })),
  read: vi.fn(async () => ({ preview: { kind: "markdown", content: "secret words", outline: [], size: 9 } })),
  checkpoints: vi.fn(async () => ({ checkpoints: [] })), search: vi.fn(async () => ({ results: [] })),
}));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error).message) }));
const sdk = vi.hoisted(() => ({ send: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  context: { workspace: "fixture" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  intents: { send: sdk.send }, ui: { setTitle: () => {}, toast: () => {}, toastError: sdk.toastError },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(() => render(null, root)); vi.clearAllMocks(); });
const mount = async () => {
  api.list.mockImplementation(async (path: string) => ({ path, entries: path ? [entry(`${path}/a.csv`, "file")] : [entry("research", "dir"), entry("README.md", "file")] }));
  sdk.send.mockResolvedValue({ ok: true, handler: "dev.mini.teamboard/view:main", status: "opened" });
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(moreButton(root, "file")).not.toBeNull());
};
const rowCount = () => document.body.querySelectorAll('[role="menu"] [role="menuitem"]').length;

describe("Add to a task…", () => {
  it("hands over the open file by its place and name, from behind More…", async () => {
    await mount();
    await openMore(root, "file");
    expect(rowCount()).toBeLessThanOrEqual(10);
    expect(menuItem(LABEL)).toBeNull();
    await press(menuItem("More…"));
    await press(menuItem(LABEL));
    expect(sdk.send.mock.calls).toEqual([[{ intent: "task.link", data: { title: "README.md", back: { view: "main", params: { path: "README.md" } } } }]]);
    expect(sdk.toastError).not.toHaveBeenCalled();
  });
  it("hands over the open folder, and offers nothing for the workspace itself", async () => {
    await mount();
    await openMore(root);
    expect(menuItem(LABEL)).toBeNull();
    await closeMore(root);
    await act(async () => { [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes("research"))?.click(); });
    await vi.waitFor(() => expect(api.list.mock.calls.at(-1)?.[0]).toBe("research"));
    await act(async () => { await Promise.resolve(); });
    await closeMore(root);
    await openMore(root);
    await press(menuItem("More…"));
    await press(menuItem(LABEL));
    expect(sdk.send).toHaveBeenCalledWith({ intent: "task.link", data: { title: "research", back: { view: "main", params: { folder: "research" } } } });
  });
  it("is read by Board as it was sent", () => {
    for (const [kind, path, params] of [["file", "docs/plan.md", { path: "docs/plan.md" }], ["folder", "docs/a b", { folder: "docs/a b" }]] as const) {
      expect(readTaskLink({ ...toTask(kind, path), from: "dev.mini.files" })).toEqual({ ok: true, work: { app: "dev.mini.files", title: path.split("/").at(-1), back: { view: "main", params } } });
    }
  });
  it("is not there for a file Files keeps closed, and says so only when the hand-off itself broke", async () => {
    const failed = vi.fn(), host = { send: sdk.send, failed };
    for (const path of ["", "keys/server.pem", ".env", ".ssh/config"]) expect(toTaskRows("file", path, host)).toEqual([]);
    sdk.send.mockResolvedValueOnce({ ok: false, handler: null, status: "none" });
    toTaskRows("file", "a.md", host)[0]?.onSelect();
    await Promise.resolve(); await Promise.resolve();
    expect(failed).not.toHaveBeenCalled();
    sdk.send.mockRejectedValueOnce(new Error("gone"));
    toTaskRows("file", "a.md", host)[0]?.onSelect();
    await vi.waitFor(() => expect(failed).toHaveBeenCalledWith("Files could not hand this over. Try again."));
  });
});
