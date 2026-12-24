// @vitest-environment happy-dom
// "Run a recipe on this…" for the open file and the open folder: only where it is and its name go, to whichever app Mini hands it to.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { WORKSPACE } from "../src/policy";
import { PickBar } from "../src/pick/PickFoot";
import { RUN_ON_LABEL, runOn, runOnPicked, runOnRows } from "../src/runOn";
import { closeMore, menuItem, moreButton, openMore, press } from "./menus";

const entry = (path: string, kind: "file" | "dir") => ({ path, name: path.split("/").at(-1) ?? path, kind, size: 9, mtime: 1, hidden: false, blocked: false });
const api = vi.hoisted(() => ({
  list: vi.fn(), recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] })),
  read: vi.fn(async () => ({ preview: { kind: "markdown", content: "secret words", outline: [], size: 9 } })),
  checkpoints: vi.fn(async () => ({ checkpoints: [] })), search: vi.fn(async () => ({ results: [] })),
}));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error).message) }));
const sdk = vi.hoisted(() => ({ send: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  intents: { send: sdk.send }, ui: { setTitle: () => {}, toast: () => {}, toastError: sdk.toastError },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(() => render(null, root)); vi.clearAllMocks(); });
const mount = async () => {
  api.list.mockImplementation(async (path: string) => ({ path, entries: path ? [entry(`${path}/a.csv`, "file")] : [entry("research", "dir"), entry("README.md", "file")] }));
  sdk.send.mockResolvedValue({ ok: true, handler: "dev.mini.recipes/view:main", status: "opened" });
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(moreButton(root, "file")).not.toBeNull());
};
const rowCount = () => document.body.querySelectorAll('[role="menu"] [role="menuitem"]').length;

describe("Run a recipe on this…", () => {
  it("hands over the open file by its place and name, in a menu of at most ten rows", async () => {
    await mount();
    await openMore(root, "file");
    expect(rowCount()).toBeLessThanOrEqual(10);
    await press(menuItem("More…"));
    await press(menuItem(RUN_ON_LABEL.file));
    expect(sdk.send.mock.calls).toEqual([[{ intent: "recipe.run", data: { kind: "file", path: `${WORKSPACE}/README.md`, title: "README.md" } }]]);
    expect(JSON.stringify(sdk.send.mock.calls)).not.toContain("secret");
    expect(sdk.toastError).not.toHaveBeenCalled();
  });
  it("hands over the open folder from behind More…, so the first look at the menu stays short", async () => {
    await mount();
    await act(async () => { [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes("research"))?.click(); });
    await vi.waitFor(() => expect(api.list.mock.calls.at(-1)?.[0]).toBe("research"));
    await act(async () => { await Promise.resolve(); });
    await closeMore(root);
    await openMore(root);
    expect(menuItem(RUN_ON_LABEL.folder)).toBeNull();
    await press(menuItem("More…"));
    await press(menuItem(RUN_ON_LABEL.folder));
    expect(sdk.send).toHaveBeenCalledWith({ intent: "recipe.run", data: { kind: "folder", path: `${WORKSPACE}/research`, title: "research" } });
  });
  it("waits behind More… at the workspace itself too, beside “Tidy this folder…”", async () => {
    await mount();
    await openMore(root);
    expect(menuItem(RUN_ON_LABEL.folder)).toBeNull();
    expect(rowCount()).toBeLessThanOrEqual(10);
    await press(menuItem("More…"));
    expect(menuItem("Tidy this folder…")).not.toBeNull();
    expect(menuItem("Open a terminal here")).not.toBeNull();
    await press(menuItem(RUN_ON_LABEL.folder));
    expect(sdk.send).toHaveBeenCalledWith({ intent: "recipe.run", data: { kind: "folder", path: WORKSPACE, title: "Workspace" } });
  });
  it("is not there for a file Files keeps closed", () => {
    const host = { send: sdk.send, failed: sdk.toastError };
    for (const path of ["keys/server.pem", ".env", ".ssh/config"]) expect(runOnRows("file", path, host)).toEqual([]);
    expect(runOnRows("folder", "", host)).toHaveLength(1);
    expect(runOn("folder", "")).toEqual({ kind: "folder", path: WORKSPACE, title: "Workspace" });
  });
  it("says so only when the hand-off itself broke; Mini says the rest", async () => {
    const failed = vi.fn();
    sdk.send.mockResolvedValueOnce({ ok: false, handler: null, status: "none" });
    runOnRows("file", "a.md", { send: sdk.send, failed })[0]?.onSelect();
    await Promise.resolve(); await Promise.resolve();
    expect(failed).not.toHaveBeenCalled();
    sdk.send.mockRejectedValueOnce(new Error("gone"));
    runOnRows("file", "a.md", { send: sdk.send, failed })[0]?.onSelect();
    await vi.waitFor(() => expect(failed).toHaveBeenCalledWith("Files could not hand this over. Try again."));
  });
});

describe("Run a recipe on these…", () => {
  const picked = (path: string, kind = "file") => ({ path, kind, size: 1 });
  const rows = (list: ReturnType<typeof picked>[]) => { const send = vi.fn(async () => null); return { send, rows: runOnPicked(list, { send, failed: () => {} }) }; };
  it("hands over each picked file and folder by its place and name, and counts the ones Files keeps closed", async () => {
    const r = rows([picked("a.md"), picked("docs/b.csv"), picked("docs", "dir"), picked(".env"), picked("link", "symlink")]);
    expect(r.rows.map((x) => x.label)).toEqual(["Run a recipe on these 3…"]);
    r.rows[0]?.onSelect();
    expect(r.send).toHaveBeenCalledExactlyOnceWith({ intent: "recipe.run", data: {
      kind: "several", title: "2 files and 1 folder", things: [runOn("file", "a.md"), runOn("file", "docs/b.csv"), runOn("folder", "docs")], left: [{ why: "closed", n: 1 }, { why: "elsewhere", n: 1 }],
    } });
    expect(rows([picked(".env")]).rows).toEqual([]);
    expect(rows([picked("a.md")]).rows[0]?.label).toBe("Run a recipe on this…");
  });
  it("says it takes the first 50 of more, and stands in the picked rows' menu within its budget", async () => {
    const r = rows(Array.from({ length: 60 }, (_, i) => picked(`${i}.md`)));
    expect(r.rows[0]?.label).toBe("Run a recipe on the first 50…");
    const picks = { picked: [picked("a.md")], note: "", all: () => {} } as never, no = () => {};
    await act(() => render(<PickBar picks={picks} busy={false} onMove={no} onCopy={no} onRename={no} onTrash={no} onCopyNames={no} onSend={no} onClear={no} onZip={no} runOn={r.rows} />, root));
    await press(root.querySelector<HTMLElement>('[aria-label="More for picked items"]'));
    expect(rowCount()).toBe(5);
    await press(menuItem("Run a recipe on the first 50…"));
    expect(r.send).toHaveBeenCalledTimes(1);
  });
});
