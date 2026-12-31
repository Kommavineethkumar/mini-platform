// @vitest-environment happy-dom
// Labs, Ask from where it asked, round sixty: a row in the Downloads list says where the download came from (core/askDownload.ts
// `downloadOriginLine`), for as long as the row is in the list. It only tells: nothing to press, nothing answered, never stored.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import { applyDownload, canRetry, statusLine, storable, type Download } from "../core/downloads";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const kvSet = vi.fn(async (..._a: unknown[]) => {});
const tabsState = signal<{ tabs: { id: string; url: string; private: boolean; agent: boolean }[] }>({ tabs: [] });
const pagesState = signal<Record<string, { wvId?: string; loading: boolean; loadStart?: number; loadCompletion?: number }>>({});
const navigate = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ navigated: true }));
const control = vi.fn(async (..._a: unknown[]) => {});
const pageLeftBy = vi.fn((..._a: unknown[]) => {});
const openTab = vi.fn(async (..._a: unknown[]) => {});

vi.mock("../state", () => ({ settings, tabs: tabsState, activeTab: { peek: () => tabsState.peek().tabs[0] } }));
vi.mock("../pages", () => ({ pages: pagesState, webviewIdOf: (id: string) => pagesState.value[id]?.wvId, control }));
vi.mock("../webview", () => ({ wv: { answerPermission: vi.fn(async () => ({})), navigate } }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {}, copyAndToast: vi.fn(), openTab }));
vi.mock("../landing", () => ({ downloadsLandOn: signal(false), openShelf: vi.fn() }));
vi.mock("../lookAgainPageSignIn", () => ({ pageLeftBy }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async () => undefined, set: kvSet, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const live = await import("../live");
const W = await import("../askWhere");
const { orgPolicy, NO_POLICY } = await import("../orgPolicy");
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

  it("shows nothing for a private download, only the plain host with the switch off, and never stores where it came from", async () => {
    await startDownload("secret.pdf", "Download", { private: true });
    await mount();
    expect(fromLines()).toEqual([]);
    expect(W.downloadOrigins.value).toEqual([]);
    render(null, root);
    await startDownload("report.pdf", "Download");
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await mount();
    // The Lab's wording is gone; the plain host of the page stays, as for every download.
    expect(fromLines()).toEqual(["From files.example"]);
    // Kept beside the list, never on the row the list stores.
    for (const d of live.downloads.value) expect(JSON.stringify(d)).not.toMatch(/from|Download”/i);
    expect(JSON.stringify(kvSet.mock.calls)).not.toMatch(/Mini couldn't tell|Download”/);
  });
});

// Try again on a failed download: the same address is sent to the page that started it, never anywhere else.
const PAGE = "https://www.files.example/q3";
const failedRow = (name: string, over: Partial<Download> = {}): Download =>
  ({ id: `r-${name}`, name, url: `https://files.example/${name}`, state: "failed", startedAt: 1000, endedAt: 2000, tabId: "t1", wvId: "w1", pageUrl: PAGE, ...over });
const onTab = { id: "t1", url: PAGE, private: false, agent: false };
const onPage = { wvId: "w1", loading: false };

describe("canRetry", () => {
  it("offers Try again for a failed or cancelled row whose page is still open and unchanged", () => {
    for (const state of ["failed", "cancelled"] as const) expect(canRetry(failedRow("a.zip", { state }), onTab, onPage)).toBe(true);
  });

  it("gives no retry for started or completed rows", () => {
    for (const state of ["started", "completed"] as const) expect(canRetry(failedRow("a.zip", { state }), onTab, onPage)).toBe(false);
  });

  it("gives no retry when the organisation blocked the download", () => {
    expect(canRetry(failedRow("a.zip", { blocked: true }), onTab, onPage)).toBe(false);
  });

  it("retries only web addresses", () => {
    for (const url of ["blob:https://files.example/1", "data:text/plain,hi", "file:///tmp/a.zip", "ftp://files.example/a.zip", "", "/a.zip", "not an address"]) {
      expect(canRetry(failedRow("a.zip", { url }), onTab, onPage), url).toBe(false);
    }
    for (const url of ["http://files.example/a.zip", "https://files.example/a.zip"]) expect(canRetry(failedRow("a.zip", { url }), onTab, onPage), url).toBe(true);
  });

  it("gives no retry for an address that may have been cut short", () => {
    const long = (n: number) => `https://files.example/${"a".repeat(n - "https://files.example/".length)}`;
    expect(canRetry(failedRow("a.zip", { url: long(2000) }), onTab, onPage)).toBe(false);
    expect(canRetry(failedRow("a.zip", { url: long(1999) }), onTab, onPage)).toBe(true);
  });

  it("gives no retry when the tab is gone or is not the tab that started it", () => {
    expect(canRetry(failedRow("a.zip"), undefined, onPage)).toBe(false);
    expect(canRetry(failedRow("a.zip"), { ...onTab, id: "t2" }, onPage)).toBe(false);
    expect(canRetry(failedRow("a.zip", { tabId: undefined }), onTab, onPage)).toBe(false);
  });

  it("gives no retry once the person has moved on in that tab", () => {
    expect(canRetry(failedRow("a.zip"), { ...onTab, url: "https://www.files.example/q4" }, onPage)).toBe(false);
    // A row from an earlier run never recorded its page.
    expect(canRetry(failedRow("a.zip", { pageUrl: undefined }), onTab, onPage)).toBe(false);
  });

  it("gives no retry when the page is gone, replaced or loading", () => {
    expect(canRetry(failedRow("a.zip"), onTab, undefined)).toBe(false);
    expect(canRetry(failedRow("a.zip"), onTab, { wvId: "w2", loading: false })).toBe(false);
    expect(canRetry(failedRow("a.zip", { wvId: undefined }), onTab, { loading: false })).toBe(false);
    expect(canRetry(failedRow("a.zip"), onTab, { ...onPage, loading: true })).toBe(false);
  });

  it("keeps private and agent tabs apart", () => {
    const priv = { ...onTab, private: true };
    expect(canRetry(failedRow("a.zip", { private: true }), onTab, onPage)).toBe(false);
    expect(canRetry(failedRow("a.zip"), priv, onPage)).toBe(false);
    expect(canRetry(failedRow("a.zip", { private: true }), priv, onPage)).toBe(true);
    expect(canRetry(failedRow("a.zip"), { ...onTab, agent: true }, onPage)).toBe(false);
  });

  it("does not change what a failed row says", () => {
    expect(statusLine(failedRow("a.zip"), 3000)).toBe("Failed. Try the link again");
  });
});

describe("the page a download came from", () => {
  const ctx = (pageUrl?: string) => ({ now: 5, id: () => "n1", tabId: "t1", wvId: "w1", pageUrl });

  it("is never saved", () => {
    const saved = storable([failedRow("a.zip"), failedRow("b.zip", { private: true }), failedRow("c.zip", { state: "started" })]);
    expect(saved.map((d) => d.name)).toEqual(["a.zip", "c.zip"]);
    for (const d of saved) expect("pageUrl" in d).toBe(false);
    expect(saved[1]?.state).toBe("failed");
  });

  it("keeps the first page address", () => {
    let list = applyDownload([], { downloadId: "x", state: "started", url: "https://files.example/a.zip" }, ctx("https://a.example/"));
    list = applyDownload(list, { downloadId: "x", state: "failed" }, ctx("https://b.example/"));
    expect(list).toHaveLength(1);
    expect(list[0]?.pageUrl).toBe("https://a.example/");
  });

  it("is left off when the page is not known, and cut at 2000 characters", () => {
    const row = applyDownload([], { downloadId: "x", state: "started", url: "https://files.example/a.zip" }, ctx())[0];
    expect(row).toBeDefined();
    expect("pageUrl" in (row ?? {})).toBe(false);
    expect(applyDownload([], { downloadId: "y", state: "started", url: "https://files.example/a.zip" }, ctx(`https://a.example/${"p".repeat(3000)}`))[0]?.pageUrl).toHaveLength(2000);
  });

  it("is handed on by noteDownload", () => {
    const row = live.noteDownload({ downloadId: "n", state: "failed", url: "https://files.example/n.zip" }, { tabId: "t1", wvId: "w1", pageUrl: PAGE });
    expect(row.pageUrl).toBe(PAGE);
  });

  // pages.ts is mocked here and is too large to run for one line, so this reads its download case: the one place a real row is
  // given the page it started from. Without it no row ever has a pageUrl and Try again never shows.
  it("is given by the download event in pages.ts, from the tab's address", () => {
    const source = readFileSync(resolve(__dirname, "../pages.ts"), "utf8");
    const at = source.indexOf("function onDownload(");
    expect(at).toBeGreaterThan(-1);
    const call = /noteDownload\(e, \{[^}]*\}\)/.exec(source.slice(at, at + 1500))?.[0] ?? "";
    expect(call).toMatch(/\bpageUrl: tab\.url\b/);
  });
});

describe("Try again on a failed download", () => {
  const buttons = () => [...document.body.querySelectorAll("button")].filter((b) => /^Try(ing)? again/.test(b.textContent ?? ""));
  const rowText = () => document.body.textContent ?? "";
  const hold = () => {
    let release!: (v?: unknown) => void; let fail!: (e: unknown) => void;
    const done = new Promise<unknown>((res, rej) => { release = res; fail = rej; });
    return { done, release, fail };
  };
  const press = (b: Element | undefined) => act(async () => { (b as HTMLButtonElement).click(); });
  const shows = async (r: Download) => {
    live.downloads.value = [r];
    await mount();
    const n = buttons().length;
    render(null, root);
    return n;
  };

  beforeEach(() => {
    tabsState.value = { tabs: [{ ...onTab }] };
    pagesState.value = { t1: { ...onPage } };
    navigate.mockReset(); navigate.mockImplementation(async () => ({ navigated: true }));
    control.mockClear(); kvSet.mockClear(); pageLeftBy.mockReset();
    orgPolicy.value = NO_POLICY;
    live.toasts.value = [];
    live.retryingDownloads.value = new Map();
  });

  it("shows Try again only on a retryable failed row", async () => {
    expect(await shows(failedRow("a.zip"))).toBe(1);
    for (const over of [{ state: "completed" as const, path: "/x/a.zip" }, { state: "started" as const }, { blocked: true }, { url: "blob:https://files.example/1" }]) {
      expect(await shows(failedRow("a.zip", over)), JSON.stringify(over)).toBe(0);
    }
    tabsState.value = { tabs: [] };
    expect(await shows(failedRow("a.zip"))).toBe(0);
    tabsState.value = { tabs: [{ ...onTab, url: "https://www.files.example/q4" }] };
    expect(await shows(failedRow("a.zip"))).toBe(0);
    tabsState.value = { tabs: [{ ...onTab }] };
    pagesState.value = { t1: { wvId: "w2", loading: false } };
    expect(await shows(failedRow("a.zip"))).toBe(0);
    pagesState.value = { t1: { wvId: "w1", loading: true } };
    expect(await shows(failedRow("a.zip"))).toBe(0);
    pagesState.value = { t1: { ...onPage } };
    live.downloads.value = [failedRow("a.zip")];
    await mount();
    expect(rowText()).toContain("Failed. Try the link again");
    expect(buttons().map((b) => b.textContent)).toEqual(["Try again"]);
  });

  it("opens the link in a new tab when the page it came from is gone, as after Mini starts again", async () => {
    const link = () => [...document.body.querySelectorAll("button")].filter((b) => b.textContent === "Open the link again");
    live.downloads.value = [failedRow("a.zip")];
    await mount();
    expect(link()).toHaveLength(0); // Try again is there
    render(null, root);
    for (const over of [{ private: true }, { blocked: true }, { url: "blob:https://files.example/1" }, { state: "completed" as const, path: "/x/a.zip" }]) {
      live.downloads.value = [failedRow("a.zip", { pageUrl: undefined, ...over })];
      await mount();
      expect(link(), JSON.stringify(over)).toHaveLength(0);
      render(null, root);
    }
    live.downloads.value = [failedRow("a.zip", { pageUrl: undefined, tabId: "before-restart" })];
    await mount();
    await press(link()[0]);
    expect(openTab).toHaveBeenCalledExactlyOnceWith("https://files.example/a.zip", { after: "t1", parentId: "t1" });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("says so while another window downloads it, with no way to fetch it twice or take it off the list", async () => {
    live.downloads.value = [failedRow("a.zip", { runningAt: Date.now() }), failedRow("b.zip", { runningAt: Date.now(), pageUrl: undefined, tabId: "theirs" })];
    await mount();
    expect(rowText()).toContain("Downloading in another window");
    expect(document.body.textContent).not.toMatch(/Failed|Try again|Open the link again|Clear/);
    expect(document.body.querySelector('[aria-label^="Remove "]')).toBeNull();
  });

  it("loads the same address in the same page once and removes the failed row", async () => {
    live.downloads.value = [failedRow("a.zip"), failedRow("b.zip")];
    await mount();
    await press(buttons()[0]);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("w1", "https://files.example/a.zip");
    expect(live.downloads.value.map((d) => d.name)).toEqual(["b.zip"]);
    expect(control).not.toHaveBeenCalled();
  });

  it("starts a cancelled download again, and its old row makes room for the new one", async () => {
    live.downloads.value = [failedRow("a.zip", { state: "cancelled" }), failedRow("b.zip")];
    await mount();
    await press(buttons()[0]);
    expect(navigate).toHaveBeenCalledWith("w1", "https://files.example/a.zip");
    expect(live.downloads.value.map((d) => d.name)).toEqual(["b.zip"]);
  });

  it("says the Browser sent the page on, once, before the engine is told", async () => {
    const order: string[] = [];
    pageLeftBy.mockImplementation((...a) => { order.push(`left:${a.join(",")}`); });
    navigate.mockImplementation(async () => { order.push("navigate"); return { navigated: true }; });
    live.downloads.value = [failedRow("a.zip")];
    await mount();
    await press(buttons()[0]);
    expect(pageLeftBy).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["left:t1,browser", "navigate"]);
  });

  it("says nothing about the page when nothing is sent", async () => {
    live.downloads.value = [failedRow("a.zip", { pageUrl: "https://www.files.example/moved" })];
    expect(await live.retryDownload(failedRow("a.zip", { pageUrl: "https://www.files.example/moved" }), onTab, onPage, pageLeftBy)).toBe("skipped");
    expect(pageLeftBy).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("offers nothing and sends nothing for an address the organisation blocks or only allows over https", async () => {
    const cases: [typeof NO_POLICY, Partial<Download>][] = [
      [{ ...NO_POLICY, blockedDomains: ["files.example"] }, {}],
      [{ ...NO_POLICY, httpsOnly: true }, { url: "http://files.example/a.zip" }],
    ];
    for (const [policy, over] of cases) {
      orgPolicy.value = policy;
      const row = failedRow("a.zip", over);
      expect(await shows(row), JSON.stringify(over)).toBe(0);
      live.downloads.value = [row];
      expect(await live.retryDownload(row, onTab, onPage, pageLeftBy)).toBe("skipped");
    }
    expect(navigate).not.toHaveBeenCalled();
    expect(pageLeftBy).not.toHaveBeenCalled();
    orgPolicy.value = NO_POLICY;
    expect(await shows(failedRow("a.zip", { url: "http://files.example/a.zip" }))).toBe(1);
  });

  it("does nothing on a second press while it is running", async () => {
    const gate = hold();
    navigate.mockImplementation(() => gate.done);
    const a = failedRow("a.zip");
    live.downloads.value = [a];
    await mount();
    await press(buttons()[0]);
    expect(buttons()[0]?.textContent).toBe("Trying again…");
    expect((buttons()[0] as HTMLButtonElement).disabled).toBe(true);
    await press(buttons()[0]);
    expect(await live.retryDownload(a, onTab, onPage)).toBe("skipped");
    expect(navigate).toHaveBeenCalledTimes(1);
    await act(async () => { gate.release({ navigated: true }); });
    expect(live.downloads.value).toEqual([]);
    expect(live.retryingDownloads.value.size).toBe(0);
  });

  it("keeps a second row from starting a competing retry in the same view", async () => {
    const first = hold();
    const a = failedRow("a.zip"), b = failedRow("b.zip");
    navigate.mockReturnValueOnce(first.done);
    live.downloads.value = [a, b];
    await mount();
    const [aRetry, bRetry] = buttons();
    try {
      await act(() => { aRetry.click(); bRetry.click(); });
      expect(navigate).toHaveBeenCalledExactlyOnceWith("w1", a.url);
      expect(live.downloads.peek()).toEqual([a, b]);
      expect((buttons()[1] as HTMLButtonElement).disabled).toBe(true);
      expect(await live.retryDownload(b, onTab, onPage)).toBe("skipped");
      await act(async () => first.release({ navigated: true }));
      expect(live.downloads.peek()).toEqual([b]);
      expect((buttons()[0] as HTMLButtonElement).disabled).toBe(false);
      await press(buttons()[0]);
      expect(navigate.mock.calls).toEqual([["w1", a.url], ["w1", b.url]]);
    } finally { first.release({ navigated: true }); }
  });

  it("lets failed rows from independent views each retry once", async () => {
    const [first, second] = [hold(), hold()];
    const a = failedRow("a.zip");
    const b = failedRow("b.zip", { tabId: "t2", wvId: "w2" });
    tabsState.value = { tabs: [onTab, { ...onTab, id: "t2" }] };
    pagesState.value = { t1: onPage, t2: { ...onPage, wvId: "w2" } };
    navigate.mockReturnValueOnce(first.done).mockReturnValueOnce(second.done);
    live.downloads.value = [a, b];
    await mount();
    try {
      await press(buttons()[0]);
      expect((buttons()[1] as HTMLButtonElement).disabled).toBe(false);
      await press(buttons()[1]);
      expect(navigate.mock.calls).toEqual([["w1", a.url], ["w2", b.url]]);
      await act(async () => { first.release(); second.release(); });
      expect(live.downloads.peek()).toEqual([]);
    } finally { first.release(); second.release(); }
  });

  it("keeps the row and says so when the engine refuses", async () => {
    navigate.mockImplementation(async () => { throw new Error("blocked https://files.example/a.zip"); });
    const a = failedRow("a.zip"); const b = failedRow("b.zip");
    live.downloads.value = [a, b];
    await mount();
    await press(buttons()[0]);
    expect(live.downloads.value).toEqual([a, b]);
    expect(live.toasts.value.map((t) => t.text)).toEqual(["Couldn’t start that download again."]);
    expect(buttons().map((x) => x.textContent)).toEqual(["Try again", "Try again"]);
    expect(buttons().some((x) => (x as HTMLButtonElement).disabled)).toBe(false);
    expect(control).not.toHaveBeenCalled();
  });

  it("stops the page that a refused retry left loading", async () => {
    navigate.mockImplementation(async () => { pagesState.value = { t1: { wvId: "w1", loading: true } }; throw new Error("refused"); });
    live.downloads.value = [failedRow("a.zip")];
    await mount();
    await press(buttons()[0]);
    expect(control).toHaveBeenCalledTimes(1);
    expect(control).toHaveBeenCalledWith("t1", "stop");
  });

  it.each(["another address", "a newer load", "a newer completed visit"] as const)(
    "does not stop %s when the old download retry is refused", async next => {
      const gate = hold();
      const failed = failedRow("a.zip");
      const before = { ...onPage, loadStart: 10, loadCompletion: 1 };
      pagesState.value = { t1: before };
      live.downloads.value = [failed];
      navigate.mockReturnValueOnce(gate.done);
      await mount();
      await press(buttons()[0]);
      expect(navigate).toHaveBeenCalledTimes(1);
      await act(async () => {
        if (next === "another address") tabsState.value = { tabs: [{ ...onTab, url: "https://docs.example/new-work" }] };
        pagesState.value = { t1: { ...before, loading: true,
          loadStart: next === "a newer load" ? 11 : 10,
          loadCompletion: next === "a newer completed visit" ? 2 : 1,
        } };
        gate.fail(new Error("synthetic retry refused"));
        await gate.done.catch(() => {});
      });
      expect(control).not.toHaveBeenCalled();
      expect(live.downloads.peek()).toEqual([failed]);
      expect(navigate).toHaveBeenCalledTimes(1);
    },
  );

  it("does not call the engine, or stop a page, when the row cannot be retried", async () => {
    const a = failedRow("a.zip");
    live.downloads.value = [a];
    pagesState.value = { t1: { wvId: "w1", loading: true } };
    expect(await live.retryDownload(a, onTab, pagesState.value.t1)).toBe("skipped");
    expect(await live.retryDownload({ ...a, url: "https://files.example/other.zip" }, onTab, onPage)).toBe("skipped");
    expect(navigate).not.toHaveBeenCalled();
    expect(control).not.toHaveBeenCalled();
  });

  it("leaves other rows alone if the row changed while it ran", async () => {
    const a = failedRow("a.zip"); const b = failedRow("b.zip");
    const gate = hold();
    navigate.mockImplementation(() => gate.done);
    live.downloads.value = [a, b];
    const gone = live.retryDownload(a, onTab, onPage);
    live.downloads.value = [b];
    gate.release({ navigated: true });
    expect(await gone).toBe("started");
    expect(live.downloads.value).toEqual([b]);
    const again = hold();
    navigate.mockImplementation(() => again.done);
    live.downloads.value = [a, b];
    const changed = live.retryDownload(a, onTab, onPage);
    const finished = { ...a, state: "completed" as const, path: "/x/a.zip" };
    live.downloads.value = [finished, b];
    again.release({ navigated: true });
    expect(await changed).toBe("started");
    expect(live.downloads.value).toEqual([finished, b]);
  });

  it("retries a private row only in its own private tab, and never saves", async () => {
    const secret = failedRow("s.zip", { private: true });
    expect(await shows(secret)).toBe(0);
    tabsState.value = { tabs: [{ ...onTab, private: true }] };
    live.downloads.value = [secret];
    await mount();
    await press(buttons()[0]);
    expect(navigate).toHaveBeenCalledWith("w1", "https://files.example/s.zip");
    expect(live.downloads.value).toEqual([]);
    expect(kvSet).not.toHaveBeenCalled();
  });

  it("saves the list as Remove does, only after success, and never with the page address", async () => {
    const gate = hold();
    navigate.mockImplementation(() => gate.done);
    live.downloads.value = [failedRow("a.zip"), failedRow("b.zip")];
    await mount();
    await press(buttons()[0]);
    expect(kvSet).not.toHaveBeenCalled();
    await act(async () => { gate.release({ navigated: true }); });
    expect(kvSet).toHaveBeenCalledTimes(1);
    const saved = kvSet.mock.calls[0]?.[1] as Download[];
    expect(saved.map((d) => d.name)).toEqual(["b.zip"]);
    expect(JSON.stringify(kvSet.mock.calls)).not.toMatch(/pageUrl|files\.example\/q3/);
  });

  it("moves focus to a neighbouring row or the heading after the failed row goes", async () => {
    live.downloads.value = [failedRow("a.zip"), failedRow("b.zip")];
    await mount();
    const first = buttons()[0] as HTMLButtonElement;
    first.focus();
    await press(first);
    expect(first.isConnected).toBe(false);
    const active = document.activeElement;
    expect(active === document.querySelector('fieldset[aria-label="b.zip"]') || active?.tagName === "H2").toBe(true);
    expect(active?.tagName).not.toBe("BUTTON");
  });
});
