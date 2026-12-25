// @vitest-environment happy-dom
// Labs, Ask from where it asked, round fifty-eight: a download's quiet note says what on the page was just used (askDownload.ts),
// and site information on the tab lists the downloads started from that page. It only tells: the download went on before any of
// this ran, and nothing here answers, holds or blocks anything.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const wv = { answerPermission: vi.fn(async (..._a: unknown[]) => ({})) };

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const { noteDownloadStart } = await import("../askDownload");
const { TaskPermissions } = await import("./Prompts");
const W = await import("../askWhere");
const DM = await import("../askDownloadMarks");

const tab = { id: "t1", url: "https://www.files.example/q3", private: false, agent: false };
const name = (p: string) => p;
const pressed = (n: string) => ({ kind: "element", box: { x: 10, y: 10, w: 80, h: 24 }, name: n, vw: 800, vh: 600 });
const start = (over: Partial<Parameters<typeof noteDownloadStart>[0]> = {}) => ({ tab, rowId: "d1", name: "report.pdf", say: true, plain: "Downloading report.pdf", at: Date.now(), ...over });
const how = (n: string | null, toast = vi.fn()) => ({ run: vi.fn(async () => null), engine: vi.fn(async () => (n ? pressed(n) : { kind: "none", armed: true })), toast });

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  W.downloadFroms.value = []; W.popupFroms.value = []; W.taskAnswers.value = []; W.onceAnswers.value = []; W.agentNoes.value = [];
  DM.resetDownloadButtonMarksForTests();
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

describe("the note a download leaves", () => {
  it("asks the engine what was pressed a little further back, without drawing, and names it", async () => {
    const h1 = how("Download");
    const at = Date.now();
    await noteDownloadStart(start({ at }), h1);
    const args = h1.engine.mock.calls[0] as unknown as [string, { origin: string; draw: boolean; pressedWithin: number }];
    expect(args[0]).toBe("t1");
    expect(args[1]).toMatchObject({ origin: "https://www.files.example", draw: false });
    expect(args[1].pressedWithin).toBeGreaterThanOrEqual(4000);
    // The look never used the page-script guess; the page script ran only to try the round sixty-two chip.
    expect((h1.run.mock.calls as unknown as [string, string][]).every(([, s]) => s.includes("GREY=true"))).toBe(true);
    expect(h1.toast).toHaveBeenCalledWith("Downloading report.pdf, from “Download” on files.example.");
    expect(W.downloadFroms.value).toEqual([expect.objectContaining({ rowId: "d1", tabId: "t1", pageUrl: tab.url, from: { kind: "control", name: "Download" } })]);
  });

  it("says Mini couldn't tell when the engine found nothing, and never guesses", async () => {
    const h1 = how(null);
    await noteDownloadStart(start(), h1);
    expect(h1.run).not.toHaveBeenCalled();
    expect(h1.toast).toHaveBeenCalledWith("Downloading report.pdf. Mini couldn't tell what started it.");
    expect(W.downloadFroms.value[0]?.from).toBeUndefined();
  });

  it("names the agent on its own tab", async () => {
    const h1 = how("Export");
    await noteDownloadStart(start({ tab: { ...tab, agent: true } }), h1);
    expect(h1.toast).toHaveBeenCalledWith("files.example started downloading report.pdf when the agent used “Export”.");
    expect(W.downloadFroms.value[0]?.from).toEqual({ kind: "control", name: "Export", agent: true });
  });

  it("does not wait long for a slow page", async () => {
    const toast = vi.fn();
    await noteDownloadStart(start(), { run: () => new Promise(() => {}), engine: () => new Promise(() => {}), toast }, 20);
    expect(toast.mock.calls[0]?.[0]).toBe("Downloading report.pdf. Mini couldn't tell what started it.");
  });

  it("keeps today's words and looks at nothing where there is no web page", async () => {
    const h1 = how("Download");
    await noteDownloadStart(start({ tab: { ...tab, url: "mini://newtab" } }), h1);
    expect(h1.engine).not.toHaveBeenCalled();
    expect(h1.toast).toHaveBeenCalledWith("Downloading report.pdf");
    expect(W.downloadFroms.value).toEqual([]);
  });

  it("says nothing of its own when the organisation's line was already shown, but still keeps where it came from", async () => {
    const h1 = how("Download");
    await noteDownloadStart(start({ say: false }), h1);
    expect(h1.toast).not.toHaveBeenCalled();
    expect(W.downloadFroms.value).toHaveLength(1);
  });

  it("names it on a private tab but keeps nothing", async () => {
    const h1 = how("Download");
    await noteDownloadStart(start({ tab: { ...tab, private: true } }), h1);
    expect(h1.toast).toHaveBeenCalledTimes(1);
    expect(W.downloadFroms.value).toEqual([]);
  });

  it("shows today's words when the switch went off while the page was asked", async () => {
    const toast = vi.fn();
    await noteDownloadStart(start(), { run: async () => null, engine: async () => { settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false }; return pressed("Go"); }, toast });
    expect(toast).toHaveBeenCalledWith("Downloading report.pdf");
    expect(W.downloadFroms.value).toEqual([]);
  });

  it("goes when the tab closes or leaves the page, or the switch goes off", async () => {
    await noteDownloadStart(start(), how("Download"));
    W.endFinishedTasks([{ id: "t1", url: tab.url }]);
    expect(W.downloadFroms.value).toHaveLength(1);
    W.endFinishedTasks([{ id: "t1", url: "https://www.files.example/q4" }]);
    expect(W.downloadFroms.value).toEqual([]);
    await noteDownloadStart(start(), how("Download"));
    W.endFinishedTasks([]);
    expect(W.downloadFroms.value).toEqual([]);
    await noteDownloadStart(start(), how("Download"));
    expect(W.downloadFroms.value).toHaveLength(1);
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await act(async () => {});
    expect(W.downloadFroms.value).toEqual([]);
  });
});

describe("site information on the tab", () => {
  it("lists the downloads started from this page and what was used, with nothing to press", async () => {
    await noteDownloadStart(start(), how("Download"));
    await noteDownloadStart(start({ rowId: "d2", name: "setup.exe" }), how(null));
    await act(() => { render(h(TaskPermissions, { tab, name }), root); });
    const sec = root.querySelector("[data-downloads-from]") as HTMLElement;
    expect(sec.textContent).toBe("Downloads started from this pagereport.pdf, started when you used “Download”setup.exe. Mini couldn't tell what started it.");
    expect(sec.querySelector("button")).toBeNull();
    expect(wv.answerPermission).not.toHaveBeenCalled();
  });

  it("shows nothing on another page, a private tab, or with the switch off", async () => {
    await noteDownloadStart(start(), how("Download"));
    await act(() => { render(h(TaskPermissions, { tab: { ...tab, url: "https://www.files.example/q4" }, name }), root); });
    expect(root.querySelector("[data-downloads-from]")).toBeNull();
    await act(() => { render(h(TaskPermissions, { tab: { ...tab, private: true }, name }), root); });
    expect(root.querySelector("[data-downloads-from]")).toBeNull();
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await act(() => { render(h(TaskPermissions, { tab, name }), root); });
    expect(root.querySelector("[data-downloads-from]")).toBeNull();
  });
});

describe("the mark on the control that started it (round sixty-two)", () => {
  const drew = (n: string | null = "Download", box = { x: 10, y: 10, w: 80, h: 24 }) => {
    const calls: [string, string][] = [];
    const run = vi.fn(async (t: string, script: string) => { calls.push([t, script]); return script.includes("GREY=") ? { drawn: true } : 0; });
    const engine = async () => (n ? { ...pressed(n), box } : { kind: "none", armed: true });
    return { run, calls, how: { run, engine, toast: () => {} } };
  };
  const marksDrawn = (calls: [string, string][]) => calls.filter(([, s]) => s.includes("GREY="));
  const cleared = (calls: [string, string][], id: string) => calls.some(([, s]) => !s.includes("GREY=") && s.includes("remove()") && s.includes(JSON.stringify(id)));

  it("leaves a quiet download chip on the control used, at the box found, on the page's own origin", async () => {
    const { calls, how } = drew();
    await noteDownloadStart(start(), how);
    const [mark] = marksDrawn(calls);
    expect(mark?.[0]).toBe("t1");
    expect(mark?.[1]).toContain('"before:download:d1"');
    expect(mark?.[1]).toContain("GREY=true");
    expect(mark?.[1]).toContain("NO=false");
    expect(mark?.[1]).toContain('AT={"x":10,"y":10,"w":80,"h":24}');
    expect(mark?.[1]).toContain('WANT="https://www.files.example"');
    expect(mark?.[1]).toContain("M8 2.4v8");
    expect(DM.downloadButtonMarks()).toEqual([{ id: "before:download:d1", rowId: "d1", tabId: "t1" }]);
    expect(wv.answerPermission).not.toHaveBeenCalled();
  });

  it("draws nothing when nothing was found, on a private tab, without a web page, or with the switch off", async () => {
    const a = drew(null);
    await noteDownloadStart(start(), a.how);
    const b = drew();
    await noteDownloadStart(start({ tab: { ...tab, private: true } }), b.how);
    const c = drew();
    await noteDownloadStart(start({ tab: { ...tab, url: "mini://newtab" } }), c.how);
    const d = drew();
    await noteDownloadStart(start(), { ...d.how, engine: async () => { settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false }; return pressed("Go"); } });
    expect([...marksDrawn(a.calls), ...marksDrawn(b.calls), ...marksDrawn(c.calls), ...marksDrawn(d.calls)]).toEqual([]);
    expect(DM.downloadButtonMarks()).toEqual([]);
  });

  it("draws nothing for an embedded frame", async () => {
    const { calls, run } = drew();
    await noteDownloadStart(start(), { run, engine: async () => ({ kind: "frame", box: { x: 0, y: 0, w: 300, h: 200 }, name: "", vw: 800, vh: 600 }), toast: () => {} });
    expect(marksDrawn(calls)).toEqual([]);
    expect(DM.downloadButtonMarks()).toEqual([]);
  });

  it("is not kept when the page didn't draw it", async () => {
    await noteDownloadStart(start(), { run: async () => ({ drawn: false }), engine: async () => pressed("Download"), toast: () => {} });
    expect(DM.downloadButtonMarks()).toEqual([]);
    expect(W.downloadFroms.value).toHaveLength(1);
  });

  it("goes when the tab leaves the page or closes, or the switch goes off", async () => {
    const { calls, how } = drew();
    await noteDownloadStart(start(), how);
    W.endFinishedTasks([{ id: "t1", url: tab.url }]);
    expect(DM.downloadButtonMarks()).toHaveLength(1);
    W.endFinishedTasks([{ id: "t1", url: "https://www.files.example/q4" }]);
    expect(cleared(calls, "before:download:d1")).toBe(true);
    expect(DM.downloadButtonMarks()).toEqual([]);

    await noteDownloadStart(start({ rowId: "d2" }), how);
    expect(DM.downloadButtonMarks()).toHaveLength(1);
    W.endFinishedTasks([]);
    expect(cleared(calls, "before:download:d2")).toBe(true);
    expect(DM.downloadButtonMarks()).toEqual([]);

    await noteDownloadStart(start({ rowId: "d3" }), how);
    expect(DM.downloadButtonMarks()).toHaveLength(1);
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    await act(async () => {});
    expect(cleared(calls, "before:download:d3")).toBe(true);
    expect(DM.downloadButtonMarks()).toEqual([]);
  });

  it("keeps one chip per control: a second download from the same button takes the first one's place", async () => {
    const { calls, how } = drew();
    await noteDownloadStart(start(), how);
    await noteDownloadStart(start({ rowId: "d2", name: "report (1).pdf" }), how);
    expect(DM.downloadButtonMarks().map((m) => m.rowId)).toEqual(["d2"]);
    expect(cleared(calls, "before:download:d1")).toBe(true);
    // Site information still lists both downloads; only the chip on the page is one.
    expect(W.downloadFroms.value.map((d) => d.rowId)).toEqual(["d1", "d2"]);
  });

  it("keeps at most four on one tab, the oldest going first", async () => {
    const calls: [string, string][] = [];
    const run = vi.fn(async (t: string, script: string) => { calls.push([t, script]); return script.includes("GREY=") ? { drawn: true } : 0; });
    for (const [i, id] of ["r1", "r2", "r3", "r4", "r5"].entries()) {
      await noteDownloadStart(start({ rowId: id }), { run, engine: async () => ({ ...pressed(`File ${i}`), box: { x: 10, y: 40 * i, w: 80, h: 24 } }), toast: () => {} });
    }
    expect(DM.downloadButtonMarks().map((m) => m.rowId)).toEqual(["r2", "r3", "r4", "r5"]);
    expect(cleared(calls, "before:download:r1")).toBe(true);
  });
});
