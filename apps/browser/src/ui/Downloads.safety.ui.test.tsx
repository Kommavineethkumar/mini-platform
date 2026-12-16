// @vitest-environment happy-dom
// A row in the Downloads list says which host the file came from (with every Lab off) and says so when its name is not what it
// looks like: hidden characters taken out, a program dressed as a document. Private downloads say nothing about where.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabsState = signal<{ tabs: { id: string; url: string; private: boolean; agent: boolean }[] }>({ tabs: [] });
const pagesState = signal<Record<string, { wvId?: string; loading: boolean }>>({});

vi.mock("../state", () => ({ settings, tabs: tabsState }));
vi.mock("../pages", () => ({ pages: pagesState, webviewIdOf: (id: string) => pagesState.value[id]?.wvId, control: vi.fn(async () => {}) }));
vi.mock("../webview", () => ({ wv: { answerPermission: vi.fn(async () => ({})), navigate: vi.fn(async () => ({ navigated: true })) } }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {}, copyAndToast: vi.fn() }));
vi.mock("../landing", () => ({ downloadsLandOn: signal(false), openShelf: vi.fn() }));
vi.mock("../lookAgainPageSignIn", () => ({ pageLeftBy: vi.fn() }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async () => undefined, set: vi.fn(async () => {}), delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const live = await import("../live");
const { DownloadsPopover } = await import("./Downloads");

let root: HTMLElement;
const mount = () => act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
const text = (selector: string) => [...document.body.querySelectorAll(selector)].map((n) => n.textContent);

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  settings.value = { ...DEFAULT_SETTINGS };
  live.downloads.value = [];
});
afterEach(() => { render(null, root); root.remove(); });

describe("a download's source and name in the Downloads list", () => {
  it("names the host the file came from without any Lab switched on", async () => {
    expect(settings.value.labsAskWhere).toBeFalsy();
    live.noteDownload({ downloadId: "a", state: "started", suggestedFilename: "plan.pdf", url: "https://cdn.example/plan.pdf" }, { tabId: "t1", pageUrl: "https://www.news.example/story" });
    live.noteDownload({ downloadId: "b", state: "started", suggestedFilename: "notes.txt", url: "https://files.example/notes.txt" }, { tabId: "t1", pageUrl: "https://files.example/list" });
    await mount();
    expect(text("[data-download-from]").sort()).toEqual(["From cdn.example, found on news.example", "From files.example"]);
    expect(text("[data-download-warning]")).toEqual([]);
  });

  it("says nothing about where a private download came from", async () => {
    live.noteDownload({ downloadId: "p", state: "started", suggestedFilename: "secret.pdf", url: "https://files.example/secret.pdf" }, { tabId: "t1", private: true });
    await mount();
    expect(document.body.textContent).toContain("secret.pdf");
    expect(text("[data-download-from]")).toEqual([]);
  });

  it("shows the name that is saved, and warns about a program dressed as a document or a name that hid characters", async () => {
    live.noteDownload({ downloadId: "x", state: "started", suggestedFilename: "invoice.pdf.exe", url: "https://files.example/x" }, { tabId: "t1" });
    live.noteDownload({ downloadId: "y", state: "started", suggestedFilename: "photo‮gpj.exe", url: "https://files.example/y" }, { tabId: "t1" });
    live.noteDownload({ downloadId: "z", state: "started", suggestedFilename: "report.pdf", url: "https://files.example/z" }, { tabId: "t1" });
    await mount();
    const names = text(".dl-name");
    expect(names).toContain("photogpj.exe");
    expect(names.join("")).not.toMatch(/‮/);
    expect(text("[data-download-warning]").sort()).toEqual([
      "Hidden characters were taken out of the name.",
      "Looks like a .pdf file, but it is a .exe program.",
    ]);
  });

  it("cleans hidden characters from a name saved by an earlier version when the list loads", async () => {
    const { mini } = await import("../mini");
    vi.spyOn(mini.kv, "get").mockResolvedValueOnce([{ id: "old", name: "doc‮fdp.exe", state: "completed", startedAt: 1, url: "https://files.example/old" }]);
    await live.loadDownloads();
    expect(live.downloads.value.map((d) => d.name)).toEqual(["docfdp.exe"]);
  });
});
