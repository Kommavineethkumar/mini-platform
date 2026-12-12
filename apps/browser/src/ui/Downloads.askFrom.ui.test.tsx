// @vitest-environment happy-dom
// Labs, Ask from where it asked, round sixty: a row in the Downloads list says where the download came from (core/askDownload.ts
// `downloadOriginLine`), for as long as the row is in the list. It only tells: nothing to press, nothing answered, never stored.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const kvSet = vi.fn(async (..._a: unknown[]) => {});

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv: { answerPermission: vi.fn(async () => ({})) } }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {}, copyAndToast: vi.fn() }));
vi.mock("../landing", () => ({ downloadsLandOn: signal(false), openShelf: vi.fn() }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async () => undefined, set: kvSet, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const live = await import("../live");
const W = await import("../askWhere");
const { noteDownloadStart } = await import("../askDownload");
const { DownloadsPopover } = await import("./Downloads");

const tab = { id: "t1", url: "https://www.files.example/q3", private: false, agent: false };
const pressed = (n: string) => ({ kind: "element", box: { x: 10, y: 10, w: 80, h: 24 }, name: n, vw: 800, vh: 600 });
const how = (n: string | null) => ({ run: vi.fn(async () => null), engine: vi.fn(async () => (n ? pressed(n) : { kind: "none", armed: true })), toast: vi.fn() });

/** A download that starts on the tab, as pages.ts hands it: the row first, then the look. */
async function startDownload(name: string, used: string | null, over: { private?: boolean; agent?: boolean; url?: string } = {}) {
  const row = live.noteDownload({ downloadId: `id-${name}`, state: "started", suggestedFilename: name, url: `https://files.example/${name}` }, { tabId: tab.id, private: over.private });
  await noteDownloadStart({ tab: { ...tab, ...over, url: over.url ?? tab.url }, rowId: row.id, name: row.name, say: true, plain: `Downloading ${row.name}`, at: Date.now() }, how(used));
  return row;
}

let root: HTMLElement;
const mount = () => act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
const fromLines = () => [...document.body.querySelectorAll("[data-download-from]")].map((n) => n.textContent);

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  live.downloads.value = [];
  W.downloadFroms.value = []; W.downloadOrigins.value = [];
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

describe("a from line in the Downloads list", () => {
  it("says what on which page started each download, with nothing to press", async () => {
    await startDownload("report.pdf", "Download");
    await startDownload("setup.exe", null);
    await mount();
    expect(fromLines().sort()).toEqual(["From files.example. Mini couldn't tell what started it.", "From “Download” on files.example"]);
    for (const n of document.body.querySelectorAll("[data-download-from]")) expect(n.querySelector("button")).toBeNull();
  });

  it("names the agent when it pressed on its own tab", async () => {
    await startDownload("export.csv", "Export", { agent: true });
    await mount();
    expect(fromLines()).toEqual(["From files.example, when the agent used “Export”"]);
  });

  it("stays after the tab leaves the page, which site information does not", async () => {
    await startDownload("report.pdf", "Download");
    W.endFinishedTasks([{ id: "t1", url: "https://www.files.example/q4" }]);
    expect(W.downloadFroms.value).toEqual([]);
    await mount();
    expect(fromLines()).toEqual(["From “Download” on files.example"]);
  });

  it("goes with its row: removed, cleared, or the switch off", async () => {
    const a = await startDownload("a.pdf", "Download");
    const b = await startDownload("b.pdf", "Download");
    await act(async () => { live.removeDownload(a.id); });
    // Without a cancellable host, the running transfer keeps its origin until it finishes.
    expect(W.downloadOrigins.value.some(x => x.rowId === a.id)).toBe(true);
    live.noteDownload({ downloadId: a.downloadId, state: "completed" }, { tabId: tab.id });
    await act(async () => { live.removeDownload(a.id); });
    expect(W.downloadOrigins.value.map((x) => x.rowId)).toEqual([b.id]);
    live.downloads.value = live.downloads.value.map((d) => ({ ...d, state: "completed" as const }));
    await act(async () => { live.clearDownloads(); });
    expect(W.downloadOrigins.value).toEqual([]);
    await startDownload("c.pdf", "Download");
    expect(W.downloadOrigins.value).toHaveLength(1);
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await act(async () => {});
    expect(W.downloadOrigins.value).toEqual([]);
  });

  it("shows nothing for a private download or with the switch off, and never stores where it came from", async () => {
    await startDownload("secret.pdf", "Download", { private: true });
    await mount();
    expect(fromLines()).toEqual([]);
    expect(W.downloadOrigins.value).toEqual([]);
    render(null, root);
    await startDownload("report.pdf", "Download");
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await mount();
    expect(fromLines()).toEqual([]);
    // Kept beside the list, never on the row the list stores.
    for (const d of live.downloads.value) expect(JSON.stringify(d)).not.toMatch(/from|Download”/i);
    expect(JSON.stringify(kvSet.mock.calls)).not.toMatch(/Mini couldn't tell|Download”/);
  });
});
