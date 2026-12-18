// @vitest-environment happy-dom
// Labs, Ask from where it asked, round sixty-four: a download that lands as a card (Downloads land) says where it came from, the
// same line as its row in the Downloads list (core/askDownload.ts `downloadOriginLine`). It only tells: nothing to press, never in
// what a drag carries, never stored, never for a private download, and only with both switches on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const kvSet = vi.fn(async (..._a: unknown[]) => {});

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv: { answerPermission: vi.fn(async () => ({})) } }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {}, copyAndToast: vi.fn(), copyText: vi.fn(async () => true) }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, viewInstance: () => "pane", viewId: () => "main", viewParams: () => ({}),
  mini: {
    app: { id: "dev.mini.browser" },
    kv: { get: async () => undefined, set: kvSet, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, intents: { send: vi.fn(async () => ({ ok: true })) },
    cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const live = await import("../live");
const W = await import("../askWhere");
const L = await import("../landing");
const { noteDownloadStart } = await import("../askDownload");
const { DownloadLanding } = await import("./Landing");

const tab = { id: "t1", url: "https://www.files.example/q3", private: false, agent: false };
const pressed = (n: string) => ({ kind: "element", box: { x: 10, y: 10, w: 80, h: 24 }, name: n, vw: 800, vh: 600 });
const how = (n: string | null) => ({ run: vi.fn(async () => null), engine: vi.fn(async () => (n ? pressed(n) : { kind: "none", armed: true })), toast: vi.fn() });

/** A download that starts on the tab (the row first, then the look, as pages.ts hands it) and then finishes, so it lands. */
async function download(name: string, used: string | null, over: { private?: boolean; agent?: boolean } = {}) {
  const meta = { tabId: tab.id, private: over.private };
  const row = live.noteDownload({ downloadId: `id-${name}`, state: "started", suggestedFilename: name, url: `https://files.example/${name}` }, meta);
  await noteDownloadStart({ tab: { ...tab, ...over }, rowId: row.id, name: row.name, say: true, plain: `Downloading ${row.name}`, at: Date.now() }, how(used));
  await act(async () => {
    live.noteDownload({ downloadId: `id-${name}`, state: "completed", path: `/Users/me/Downloads/${name}`, totalBytes: 2048 }, meta);
  });
  return row;
}

let root: HTMLElement;
const show = () => act(async () => { render(h(DownloadLanding, {}), root); });
const fromLines = () => [...root.querySelectorAll("[data-download-from]")].map((n) => n.textContent);
const switches = (askWhere: boolean, land = true) => { settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: askWhere, labsDownloads: land }; };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  switches(true);
  live.downloads.value = [];
  W.downloadFroms.value = []; W.downloadOrigins.value = [];
  L.resetLandingForTest();
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; kvSet.mockClear(); });

describe("a from line on a landed download", () => {
  it("says what on which page started it, with nothing to press", async () => {
    await show();
    await download("report.pdf", "Download");
    await download("setup.zip", null);
    expect(root.querySelectorAll(".dll-card")).toHaveLength(2);
    expect(fromLines().sort()).toEqual(["From files.example. Mini couldn't tell what started it.", "From “Download” on files.example"]);
    for (const n of root.querySelectorAll("[data-download-from]")) {
      expect(n.querySelector("button")).toBeNull();
      expect(n.getAttribute("title")).toBe(n.textContent);
    }
  });

  it("warns on the card when a program is dressed as a document or a name hid characters", async () => {
    switches(false);
    await show();
    await download("invoice.pdf.exe", null);
    await download("photo\u202egpj.exe", null);
    const warnings = [...root.querySelectorAll("[data-download-warning]")].map((n) => n.textContent).sort();
    expect(warnings).toEqual(["Hidden characters were taken out of the name.", "Looks like a .pdf file, but it is a .exe program."]);
    expect(root.textContent).not.toMatch(/\u202e/);
  });

  it("names the agent when it pressed on its own tab", async () => {
    await show();
    await download("export.csv", "Export", { agent: true });
    expect(fromLines()).toEqual(["From files.example, when the agent used “Export”"]);
  });

  it("stays on the shelf after the card settles and the tab moves on", async () => {
    await show();
    const row = await download("report.pdf", "Download");
    W.endFinishedTasks([{ id: "t1", url: "https://www.files.example/q4" }]);
    await act(async () => { L.settle(row.id); });
    await act(async () => { await L.openShelf(); });
    expect(root.querySelector(".dll-card.fresh")).toBeNull();
    expect(fromLines()).toEqual(["From “Download” on files.example"]);
  });

  it("never goes into what a drag carries", async () => {
    await show();
    await download("report.pdf", "Download");
    const card = root.querySelector<HTMLElement>(".dll-card");
    if (!card) throw new Error("Expected a landed card.");
    const data = new Map<string, string>();
    // Preact names the listener by whether the element knows `ondragstart`, as in Landing.test.tsx.
    const ev = new Event("ondragstart" in card ? "dragstart" : "DragStart", { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "dataTransfer", { value: { setData: (t: string, v: string) => { data.set(t, v); }, effectAllowed: "" } });
    await act(async () => { card.dispatchEvent(ev); });
    expect(data.size).toBeGreaterThan(0);
    expect(JSON.stringify([...data.values()])).not.toMatch(/files\.example|Download”/);
  });

  it("shows nothing for a private download, and only the plain host with the Ask from where it asked switch off", async () => {
    await show();
    await download("secret.pdf", "Download", { private: true });
    expect(root.querySelectorAll(".dll-card")).toHaveLength(1);
    expect(fromLines()).toEqual([]);
    await download("report.pdf", "Download");
    expect(fromLines()).toEqual(["From “Download” on files.example"]);
    await act(async () => { switches(false); });
    expect(root.querySelectorAll(".dll-card")).toHaveLength(2);
    expect(fromLines()).toEqual(["From files.example"]);
    expect(JSON.stringify(kvSet.mock.calls)).not.toMatch(/Mini couldn't tell|Download”/);
  });
});
