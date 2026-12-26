// One press on a finished download (Labs, `labsDownloads`): a copy in the workspace's folder, opened in the app for it. What crosses,
// what is said, and what a double press, another workspace, a missing app and an older Mini do.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { setProjectHere } from "@mini/kit";
import { DEFAULT_SETTINGS } from "../core/types";

const storage = new Map<string, unknown>();
type Intent = { intent: string; data: Record<string, unknown> };
const cap = vi.fn(async (_cap: string, _op: string, _args: unknown): Promise<unknown> => ({}));
const send = vi.fn(async (_i: Intent): Promise<{ ok: boolean; status?: string }> => ({ ok: true }));
const context = { workspace: "w1" };
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, viewInstance: () => "pane", viewId: () => "main", viewParams: () => ({}),
  mini: { app: { id: "dev.mini.browser" }, context, on: () => () => {}, cap: (...a: [string, string, unknown]) => cap(...a),
    kv: { get: async (k: string) => storage.get(k), set: async (k: string, v: unknown) => { storage.set(k, v); } },
    ui: { toast: vi.fn(), toastError: vi.fn() }, intents: { send: (i: Intent) => send(i) },
  },
}));
vi.mock("../tabActions", () => ({ copyText: vi.fn(async () => true), copyAndToast: vi.fn() }));

const live = await import("../live");
const state = await import("../state");
const L = await import("../landing");
const K = await import("../keepDownload");
const { notePdfLink } = await import("../pdfLinks");
const { DownloadLanding } = await import("./Landing");
const { DownloadsPopover } = await import("./Downloads");
const { SETTLE_MS } = await import("../core/landing");

let root: HTMLElement;
const on = (v: boolean) => { state.settings.value = { ...DEFAULT_SETTINGS, labsDownloads: v }; };
const show = () => act(() => { render(h(DownloadLanding, {}), root); });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const buttons = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")];
const btn = (text: string) => must(buttons().find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text));
const has = (text: string) => buttons().some((b) => b.textContent?.trim() === text);
/** A press, and everything it waits for. */
const settled = async (run: () => void) => { run(); for (let i = 0; i < 20; i++) await Promise.resolve(); };
const press = (text: string) => act(() => settled(() => btn(text).click()));
const text = () => root.textContent ?? "";
const finish = (name: string, over: Record<string, unknown> = {}, ctx: { private?: boolean; blocked?: boolean } = {}) => act(() => {
  const at = { wvId: "wv", tabId: "t1", pageUrl: "https://a.test/page", ...ctx };
  live.noteDownload({ downloadId: name, state: "started", suggestedFilename: name, url: `https://a.test/${name}` }, at);
  live.noteDownload({ downloadId: name, state: "completed", path: `/home/me/Downloads/${name}`, keepId: "kd_0011223344", ...over }, at);
});
const refuse = (reason: string, code = "conflict") => cap.mockRejectedValueOnce(Object.assign(new Error("host words"), { code, detail: { reason } }));
const said = () => live.toasts.value.map((t) => t.text);

beforeEach(() => {
  storage.clear(); live.downloads.value = []; live.toasts.value = []; L.resetLandingForTest(); K.resetKeepForTest(); context.workspace = "w1";
  cap.mockReset().mockImplementation(async (_c, _o, a) => { const k = a as { folder: string; name: string }; return { path: k.folder ? `${k.folder}/${k.name}` : k.name, size: 3, copied: true }; });
  send.mockReset().mockResolvedValue({ ok: true });
  root = document.createElement("div"); document.body.append(root);
  on(true);
});
afterEach(() => { act(() => render(null, root)); root.remove(); act(() => setProjectHere(null)); on(false); vi.useRealTimers(); });

describe("one press on a finished download", () => {
  it("keeps a copy in the project's folder and opens a table in Tables", async () => {
    act(() => setProjectHere({ name: "Launch", color: "", ids: new Set(["t1"]), pages: [], folder: "marketing" }));
    show(); finish("q3.csv");
    expect(text()).toContain("Keeps a copy in Launch, in marketing/downloads");
    expect(cap).not.toHaveBeenCalled();
    await press("Open in Tables");
    expect(cap.mock.calls).toEqual([["host.webview", "keepDownload", { keepId: "kd_0011223344", folder: "marketing/downloads", name: "q3.csv", workspace: "w1" }]]);
    expect(send).toHaveBeenCalledTimes(1);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's literal placeholder, not a template
    expect(send.mock.calls[0]?.[0]).toEqual({ intent: "open.file", data: { path: "${workspace}/marketing/downloads/q3.csv", mime: "application/csv", kinFrom: "t1", source: { kind: "page", url: "https://a.test/q3.csv" } } });
    expect(text()).toContain("Kept in this workspace, in marketing/downloads");
    await press("Show in Files");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's literal placeholder, not a template
    expect(send.mock.calls[1]?.[0]).toEqual({ intent: "show.file", data: { path: "${workspace}/marketing/downloads/q3.csv" } });
  });

  it("goes back to the folder of the copy, whatever project the person is in by then", async () => {
    show(); finish("notes.md");
    await press("Open in Editor");
    act(() => setProjectHere({ name: "Launch", color: "", ids: new Set(["t1"]), pages: [], folder: "marketing" }));
    await press("Open in Editor");
    expect(cap.mock.calls.map((c) => (c[2] as { folder: string }).folder)).toEqual(["downloads", "downloads"]);
  });

  it("only shows a program in Files, with the warning about its name in sight", async () => {
    show(); finish("invoice.pdf.exe");
    expect(text()).toContain("Looks like a .pdf file, but it is a .exe program.");
    await press("Keep in Files");
    expect(send.mock.calls.map((c) => c[0].intent)).toEqual(["show.file"]);
  });

  it("makes one copy for two presses, and the card waits for it", async () => {
    vi.useFakeTimers();
    let done!: (v: unknown) => void;
    cap.mockImplementationOnce(() => new Promise((r) => { done = r; }));
    show(); finish("q3.csv");
    act(() => { const b = btn("Open in Tables"); b.click(); b.click(); });
    expect(cap).toHaveBeenCalledTimes(1);
    expect(btn("Keeping a copy…").disabled).toBe(true);
    act(() => { vi.advanceTimersByTime(SETTLE_MS * 2); });
    expect(root.querySelector(".dll-card")).not.toBeNull();
    await act(async () => { done({ path: "downloads/q3.csv", size: 3, copied: true }); await vi.advanceTimersByTimeAsync(0); });
    expect(send).toHaveBeenCalledTimes(1);
    expect(has("Open in Tables")).toBe(true);
  });

  it("puts it in another folder the person types, and refuses one outside", async () => {
    show(); finish("q3.csv");
    await press("Keep q3.csv in another folder");
    const field = must(root.querySelector<HTMLInputElement>(".keep-in input"));
    expect(field.value).toBe("downloads");
    const type = (v: string) => act(() => { field.value = v; field.dispatchEvent(new Event("input", { bubbles: true })); });
    type("../elsewhere");
    await press("Keep here");
    expect(must(root.querySelector('[role="alert"]')).textContent).toMatch(/inside the workspace’s folder/);
    expect(cap).not.toHaveBeenCalled();
    type("reports/2026");
    await act(() => settled(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }));
    expect(cap.mock.calls[0]?.[2]).toMatchObject({ folder: "reports/2026" });
    expect(root.querySelector(".keep-in")).toBeNull();
    expect(text()).toContain("Kept in this workspace, in reports/2026");
    await press("Keep q3.csv in another folder");
    const again = must(root.querySelector<HTMLInputElement>(".keep-in input"));
    expect(again.value).toBe("reports/2026");
    act(() => { again.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(root.querySelector(".keep-in")).toBeNull();
    expect(cap).toHaveBeenCalledTimes(1);
  });
});

describe("when it can't", () => {
  it("says why on the card, and keeps today's ways in reach", async () => {
    show(); finish("q3.csv");
    refuse("no_workspace_folder", "forbidden");
    await press("Open in Tables");
    expect(must(root.querySelector(".keep-no")).textContent).toBe("This workspace has no folder on this computer. Choose one in Settings › Accounts › Workspaces.");
    expect(text()).not.toContain("host words");
    expect(send).not.toHaveBeenCalled();
    btn("Copy the location of q3.csv");
    await press("Open in Tables");
    expect(root.querySelector(".keep-no")).toBeNull();
  });

  it("says it aloud when the card is gone by then", async () => {
    let fail!: (e: unknown) => void;
    cap.mockImplementationOnce(() => new Promise((_r, no) => { fail = no; }));
    show(); finish("q3.csv");
    act(() => btn("Open in Tables").click());
    act(() => L.closeStrip());
    await act(async () => { fail(Object.assign(new Error("x"), { detail: { reason: "disk_full" } })); });
    expect(said()).toContain("There is not enough room on the disk for a copy.");
  });

  it("says where the copy is when its app is not here", async () => {
    show(); finish("q3.csv");
    send.mockResolvedValueOnce({ ok: false, status: "none" });
    await press("Open in Tables");
    expect(must(root.querySelector(".keep-no")).textContent).toBe("Tables is not here to open it. The copy is in this workspace, in downloads.");
    expect(has("Show in Files")).toBe(true);
    send.mockRejectedValueOnce(new Error("gone"));
    await press("Open in Tables");
    expect(must(root.querySelector(".keep-no")).textContent).toMatch(/couldn’t reach Tables/);
  });

  it("opens nothing in another workspace, and forgets no copy into it", async () => {
    cap.mockImplementationOnce(async () => { context.workspace = "w2"; return { path: "downloads/q3.csv", size: 3, copied: true }; });
    show(); finish("q3.csv");
    await press("Open in Tables");
    expect(send).not.toHaveBeenCalled();
    expect(live.downloads.value[0]).not.toHaveProperty("kept");
    expect(said()).toContain("q3.csv was kept in the workspace you were in.");
  });

  it("does not believe a path that leads out", async () => {
    show(); finish("q3.csv");
    cap.mockResolvedValueOnce({ path: "../../etc/passwd" });
    await press("Open in Tables");
    expect(send).not.toHaveBeenCalled();
    expect(text()).toContain("Couldn’t keep a copy. Try again.");
  });
});

describe("after Mini was started again", () => {
  const saved = (over: Record<string, unknown>) => ({ id: "old", name: "q3.csv", url: "", state: "completed", startedAt: Date.now() - 1000, path: "/home/me/Downloads/q3.csv", ...over });
  const load = async (row: Record<string, unknown>) => { storage.set("browser.downloads", [row]); await act(async () => { await L.openShelf(); }); };

  it("opens the copy made before, and says when there is none", async () => {
    show();
    await load(saved({ keepId: "kd_0011223344", kept: { path: "a/q3.csv", workspace: "w1" } }));
    refuse("not_known", "not_found");
    await press("Open in Tables");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's literal placeholder, not a template
    expect(send.mock.calls[0]?.[0].data.path).toBe("${workspace}/a/q3.csv");
    live.downloads.value = [];
    await load(saved({ keepId: "kd_0011223344" }));
    refuse("not_known", "not_found");
    await press("Open in Tables");
    expect(said().at(-1)).toContain("before Mini was started again");
    expect(send).toHaveBeenCalledTimes(1);
    // It would fail the same way each time, now and after the next start, so it is not offered again.
    expect(has("Open in Tables")).toBe(false);
    await vi.waitFor(() => expect(JSON.stringify(storage.get("browser.downloads"))).not.toContain("kd_0011223344"));
    expect(live.downloads.value).toHaveLength(1);
  });

  it("reads a saved copy field by field and keeps the rest of the list", async () => {
    show();
    await load(saved({ keepId: 7, kept: { path: "../../x", workspace: "w1" } }));
    expect(live.downloads.value).toHaveLength(1);
    expect(live.downloads.value[0]).not.toHaveProperty("kept");
    expect(live.downloads.value[0]).not.toHaveProperty("keepId");
  });

  it("saves the copy with its row", async () => {
    show(); finish("q3.csv");
    await press("Open in Tables");
    await vi.waitFor(() => expect(storage.get("browser.downloads")).toMatchObject([{ kept: { path: "downloads/q3.csv", workspace: "w1" } }]));
  });
});

describe("what stays as it was", () => {
  it("an older Mini, a private tab and a blocked file get nothing new", () => {
    show();
    finish("a.csv", { keepId: undefined });
    finish("b.csv", {}, { private: true });
    finish("c.csv", {}, { blocked: true });
    expect(root.querySelectorAll(".dll-card").length).toBe(2);
    expect(root.querySelector(".keep")).toBeNull();
    expect(JSON.stringify(live.downloads.value)).not.toContain("kd_");
  });

  it("an older Mini keeps Open for a PDF, sent as before", async () => {
    show(); finish("a.pdf", { keepId: undefined });
    await press("Open a.pdf in Reader");
    expect(cap).not.toHaveBeenCalled();
    expect(send.mock.calls[0]?.[0].data.path).toBe("/home/me/Downloads/a.pdf");
  });

  it("with the switch off the Downloads list has its old button", async () => {
    on(false); finish("a.pdf");
    act(() => { render(h(DownloadsPopover, { x: 0, y: 0, onClose: () => {} }), root); });
    await press("Open in Reader");
    expect(cap).not.toHaveBeenCalled();
    expect(send.mock.calls[0]?.[0].data.path).toBe("/home/me/Downloads/a.pdf");
  });

  it("with it on the list has the new one", async () => {
    finish("a.pdf");
    act(() => { render(h(DownloadsPopover, { x: 0, y: 0, onClose: () => {} }), root); });
    await press("Open in Reader");
    expect(cap).toHaveBeenCalledTimes(1);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's literal placeholder, not a template
    expect(send.mock.calls[0]?.[0].data).toMatchObject({ path: "${workspace}/PDFs/a.pdf", mime: "application/pdf" });
  });

  it("a PDF link opens the one copy that its card then shows", async () => {
    finish("a.pdf");
    const note = vi.fn();
    state.tabs.value = { ...state.tabs.value, tabs: [{ ...must(state.tabs.value.tabs[0] ?? ({} as never)), id: "t1", url: "https://a.test/page", private: false, agent: false }] };
    await act(async () => { notePdfLink([], live.downloads.value, { open: K.openPdf, note }); await new Promise((r) => setTimeout(r)); });
    expect(note).toHaveBeenCalledTimes(1);
    expect(cap.mock.calls[0]?.[2]).toMatchObject({ folder: "PDFs" });
    expect(live.downloads.value[0]?.kept?.path).toBe("PDFs/a.pdf");
  });
});
