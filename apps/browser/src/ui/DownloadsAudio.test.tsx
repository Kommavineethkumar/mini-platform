import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Download } from "../core/downloads";

const storage = new Map<string, unknown>();
const cap = vi.fn(async () => ({}));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, viewInstance: () => "pane", viewId: () => "main", viewParams: () => ({}),
  mini: { app: { id: "dev.mini.browser" }, on: () => () => {}, cap,
    kv: { get: async (k: string) => storage.get(k), set: async (k: string, v: unknown) => { storage.set(k, v); } },
    ui: { toast: vi.fn() }, intents: { send: vi.fn(async () => ({ ok: true })) },
  },
}));
const live = await import("../live"), pages = await import("../pages"), state = await import("../state");
const { wv } = await import("../webview");
const { mini } = await import("../mini");
const { DownloadsPopover } = await import("./Downloads");
const { TabStrip } = await import("./TabStrip");
const { handleSidebarCommand } = await import("../sidebar");
let root: HTMLElement;
beforeEach(() => {
  storage.clear(); cap.mockClear(); live.downloads.value = []; pages.pages.value = {}; pages.audible.value = new Set();
  state.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

it("shows byte progress, cancels from the button, and cancels on removal", async () => {
  const cancel = vi.spyOn(wv, "cancelDownload").mockResolvedValue({ ok: true });
  live.noteDownload({ downloadId: "dl", state: "progress", suggestedFilename: "report.pdf", receivedBytes: 1_200_000, totalBytes: 4_000_000 }, { wvId: "cr" });
  storage.set("browser.downloads", live.downloads.value.map((d) => d.state === "started" ? { ...d, state: "failed" } : d));
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  expect(document.body.textContent).toContain("1.2 MB / 4.0 MB");
  const button = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!;
  await act(async () => { button.click(); });
  expect(cancel).toHaveBeenCalledWith("cr", "dl"); expect(document.body.textContent).toContain("Cancelled");
  await act(async () => { live.noteDownload({ downloadId: "two", state: "started", suggestedFilename: "second.pdf" }, { wvId: "cr" }); });
  await act(async () => { document.body.querySelector<HTMLButtonElement>('[aria-label="Remove second.pdf from the list"]')!.click(); });
  expect(cancel).toHaveBeenLastCalledWith("cr", "two"); expect(live.downloads.value).toHaveLength(1);
});

it("offers Reader for a completed PDF with a UUID path and handles unsupported cancel", async () => {
  live.noteDownload({ downloadId: "dl", state: "started", suggestedFilename: "report.pdf" }, { wvId: "cr" });
  live.noteDownload({ downloadId: "dl", state: "completed", path: "/Downloads/raw-uuid" }, { wvId: "cr" });
  storage.set("browser.downloads", live.downloads.value.map((d) => d.state === "started" ? { ...d, state: "failed" } : d));
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  const reader = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Open in Reader")!;
  expect(reader).toBeTruthy(); await act(async () => { reader.click(); });
  expect(mini.intents.send).toHaveBeenCalledWith({ intent: "open.file", data: { path: "/Downloads/raw-uuid", mime: "application/pdf" } });
  vi.spyOn(wv, "cancelDownload").mockRejectedValueOnce(new Error("unsupported"));
  const d = live.noteDownload({ downloadId: "old", state: "started" }, { wvId: "old-page" });
  await expect(live.cancelDownload(d.id)).resolves.toBeUndefined();
  expect(live.downloads.value.find((row) => row.id === d.id)?.state).toBe("cancelled");
});

it.each(["Clear", "Remove old.pdf from the list"])("does not restore dismissed download history after a slow read (%s)", async (action) => {
  const old = live.noteDownload({ downloadId: "old", state: "completed", suggestedFilename: "old.pdf" }, { wvId: "cr" });
  const active = live.noteDownload({ downloadId: "running", state: "started", suggestedFilename: "ongoing.pdf" }, { wvId: "cr" });
  const privateRow = live.noteDownload({ downloadId: "private", state: "started", suggestedFilename: "private.pdf" }, { wvId: "cr", private: true });
  let finish!: (rows: Download[]) => void;
  const slow = new Promise<Download[]>(resolve => { finish = resolve; });
  const read = vi.spyOn(mini.kv, "get").mockImplementationOnce(() => slow);
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  expect(read).toHaveBeenCalledWith("browser.downloads");
  const control = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-label") === action || b.textContent?.trim() === action)!;
  await act(() => { control.click(); });
  expect(live.downloads.value.map(r => r.id)).toEqual([privateRow.id, active.id]);
  await act(async () => { finish([old]); await Promise.resolve(); });
  expect(live.downloads.value.map(r => r.id)).toEqual([privateRow.id, active.id]);
  expect(document.body.textContent).not.toContain("old.pdf");
  const saved = storage.get("browser.downloads") as { id: string }[];
  expect(saved.map(r => r.id)).toEqual([active.id]);
});

it("waits for a dismissal already saving when Downloads reopens", async () => {
  const completed = live.noteDownload({ downloadId: "old", state: "completed", suggestedFilename: "old.pdf" }, {});
  storage.set("browser.downloads", [completed]);
  let finish!: () => void;
  const delayed = new Promise<void>(resolve => { finish = resolve; });
  vi.spyOn(mini.kv, "set").mockImplementationOnce(async (key, value) => { await delayed; storage.set(key, value); });
  const read = vi.spyOn(mini.kv, "get");
  live.removeDownload(completed.id);
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  expect(read).not.toHaveBeenCalledWith("browser.downloads");
  await act(async () => { finish(); await delayed; });
  await vi.waitFor(() => expect(read).toHaveBeenCalledWith("browser.downloads"));
  expect(live.downloads.value).toEqual([]);
  expect(storage.get("browser.downloads")).toEqual([]);
});

it("toggles tab-strip audio, persists state, and exposes mute through the shared context/sidebar commands", async () => {
  const mute = vi.spyOn(wv, "setMuted").mockImplementation(async (_id, muted) => ({ ok: true, muted }));
  await state.dispatch({ type: "open", id: "tab", url: "https://example.com", now: Date.now() });
  pages.pages.value = { tab: { wvId: "webview", loading: false } }; pages.audible.value = new Set(["tab"]);
  await act(async () => { render(<TabStrip />, root); });
  await act(async () => { document.body.querySelector<HTMLButtonElement>('[aria-label="Mute Tab"]')!.click(); });
  await vi.waitFor(() => expect(mute).toHaveBeenCalledWith("webview", true, expect.any(String)));
  expect(pages.audible.value.has("tab")).toBe(false);
  expect(document.body.querySelector('[aria-label="Unmute Tab"][aria-pressed="true"]')).not.toBeNull();
  expect((storage.get("browser.tabs") as any).tabs[0].muted).toBe(true);
  await act(async () => { document.body.querySelector<HTMLButtonElement>('[aria-label="Unmute Tab"]')!.click(); });
  await vi.waitFor(() => expect(mute).toHaveBeenLastCalledWith("webview", false, expect.any(String)));
  expect(document.body.querySelector('[aria-label="Unmute Tab"]')).toBeNull();
  await act(async () => { await handleSidebarCommand("sidebar.action", { id: "tab", action: "mute" }); });
  expect(state.tabs.value.tabs[0].muted).toBe(true);
  await act(async () => { document.body.querySelector('[role="tab"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
  expect(document.body.textContent).toContain("Unmute Tab");
});

it("calls the host audio and download operations with their exact contracts", async () => {
  await wv.setMuted("page", true); await wv.setMuted("page", false, "req-1"); await wv.cancelDownload("page", "download");
  expect(cap.mock.calls).toEqual([
    ["host.webview", "setMuted", { id: "page", muted: true }],
    ["host.webview", "setMuted", { id: "page", muted: false, requestId: "req-1" }],
    ["host.webview", "cancelDownload", { id: "page", downloadId: "download" }],
  ]);
});
