import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineInfo, EngineProgress, SwitchResult } from "../../api/client";
import { api, hostListsCatalogEngines, mergeCatalogEngines, normalizeEngines } from "../../api/client";
import { createEngineBus, createSwitchWatcher, type EngineEvent } from "../settings/engineLive";
import {
  OPEN_TABS_LINE, PENDING_KEY, applyProgress, involvesCef, currentEngineId, engineStatus, engineTitle, featureRows, featureSummary, kindOf, loadPending, onboardingCards, pickLabel, pickPlan, platformOf,
  progressFraction, progressText, ramNote, savePending, sellingPoint, shortName, sizeText, startProblem, switchCopy, switchOutcome, switchResultLine, switchToast, switchWarnings,
} from "../settings/engineLogic";

const MB = 1024 * 1024;
const system = (o: Partial<EngineInfo> = {}): EngineInfo => ({ id: "system", family: "webkit", label: "System", builtIn: true, installed: true, downloaded: true, available: true, features: { devtools: true, drm: ["FairPlay"] }, ...o });
const chromium = (o: Partial<EngineInfo> = {}): EngineInfo => ({ id: "dev.mini.engine.chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: false, version: "157.0.8103.38", downloadBytes: 203 * MB, available: true, features: { extensions: "chrome", devtools: true }, ...o });
const webkit = (o: Partial<EngineInfo> = {}): EngineInfo => ({ id: "dev.mini.engine.webkit", family: "webkit", label: "WebKit", builtIn: false, installed: false, downloaded: false, downloadBytes: 65 * MB, available: true, features: {}, ...o });

describe("names and sizes", () => {
  it("labels the built-in engine per platform", () => {
    expect(engineTitle(system(), "mac")).toBe("Built-in · WebKit (Safari's engine)");
    expect(engineTitle(system(), "linux")).toBe("Built-in · WebKit (GTK)");
    expect(engineTitle(system({ family: "chromium" }), "windows")).toBe("Built-in · WebView2 (Microsoft Edge's engine)");
    expect(engineTitle(system({ label: "WebKitGTK 2.52" }), "linux")).toBe("Built-in · WebKitGTK 2.52");
    expect(engineTitle(system({ label: "WebKit (built in)" }), "mac")).toBe("Built-in · WebKit");
    expect(engineTitle(system({ label: "Built-in · Custom" }), "mac")).toBe("Built-in · Custom");
  });
  it("names the packs", () => {
    expect(engineTitle(chromium(), "mac")).toBe("Chromium · developer preview");
    expect(engineTitle(webkit(), "windows")).toBe("WebKit");
    expect([shortName(system()), shortName(chromium()), shortName(webkit())]).toEqual(["Built-in", "Chromium", "WebKit"]);
  });
  it("reads the platform from the user agent", () => {
    expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("mac");
    expect(platformOf("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
    expect(platformOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
    expect(platformOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)")).toBe("other");
  });
  it("shows 0 MB for built-in and the download size for packs", () => {
    expect(sizeText(system())).toBe("0 MB");
    expect(sizeText(chromium())).toBe("203 MB");
    expect(sizeText(chromium({ downloadBytes: undefined }))).toBe("about 200 MB");
    expect(sizeText(webkit({ downloadBytes: undefined }))).toBe("Size not known yet");
    expect(ramNote(system())).toMatch(/Lightest/);
    expect(ramNote(chromium())).toMatch(/400 MB/);
  });
  it("derives how pixels are shown when the host does not say", () => {
    expect(kindOf(system())).toBe("native");
    expect(kindOf(chromium())).toBe("offscreen");
    expect(kindOf(chromium({ kind: "native" }))).toBe("native");
  });
  it("names only the features the host reports, once it reports any", () => {
    expect(sellingPoint(chromium({ features: { devtools: "cdp", drm: [] } }))).toBe("For developers: DevTools.");
    expect(sellingPoint(chromium({ features: { drm: [] } }))).toBe("For developers and testing.");
    expect(sellingPoint(chromium({ features: {} }))).toBe("For developers: DevTools and Chromium compatibility.");
  });
  it("lists features", () => {
    expect(featureRows(chromium()).map((r) => [r.label, r.value, r.on])).toEqual([["Extensions", "Chrome extensions", true], ["DevTools", "Supported", true], ["DRM video", "Protected video plays in Built-in", false]]);
    expect(featureRows(system({ features: { devtools: true, drm: [] } })).find((r) => r.label === "DRM video")!.value).toBe("Not supported");
    expect(featureSummary(system())).toEqual(["DevTools", "DRM (FairPlay)"]);
    expect(featureRows(webkit()).every((r) => !r.on)).toBe(true);
  });
});

describe("status", () => {
  const p = (phase: EngineProgress["phase"], extra: Partial<EngineProgress> = {}): EngineProgress => ({ id: "x", phase, ...extra });
  it("picks one status per row", () => {
    expect(engineStatus(system(), "system")).toBe("current");
    expect(engineStatus(system(), "dev.mini.engine.chromium")).toBe("ready");
    expect(engineStatus(chromium({ downloaded: true }), "system")).toBe("ready");
    expect(engineStatus(chromium(), "system")).toBe("not-downloaded");
    expect(engineStatus(chromium({ installed: false }), "system")).toBe("not-installed");
    expect(engineStatus(chromium({ available: false, reason: "No." }), "system")).toBe("unavailable");
    expect(engineStatus(chromium(), "system", p("downloading", { received: 1, total: 2 }))).toBe("downloading");
    expect(engineStatus(chromium(), "system", p("verifying"))).toBe("downloading");
    expect(engineStatus(chromium(), "system", p("error", { error: "disk full" }))).toBe("error");
    expect(engineStatus(chromium({ downloaded: true }), "dev.mini.engine.chromium")).toBe("current");
  });
  it("finds the current engine from the host flag, then the setting, then Built-in", () => {
    expect(currentEngineId([system(), chromium({ current: true })])).toBe("dev.mini.engine.chromium");
    expect(currentEngineId([system(), chromium()], "dev.mini.engine.chromium")).toBe("dev.mini.engine.chromium");
    expect(currentEngineId([system(), chromium()], "gone")).toBe("system");
    expect(currentEngineId([])).toBe("system");
  });
  it("folds progress events", () => {
    let m = applyProgress({}, { id: "a", phase: "downloading", received: 50 * MB, total: 200 * MB });
    expect(progressFraction(m.a)).toBe(0.25);
    expect(progressText(m.a)).toBe("Downloading 50 MB of 200 MB · 25%");
    m = applyProgress(m, { id: "a", phase: "verifying" });
    expect(progressText(m.a)).toBe("Checking the download");
    m = applyProgress(m, { id: "b", phase: "error", error: "offline" });
    expect(progressText(m.b)).toBe("Download stopped: offline");
    m = applyProgress(m, { id: "a", phase: "ready" });
    expect(Object.keys(m)).toEqual(["b"]);
    expect(progressFraction({ id: "a", phase: "downloading" })).toBeUndefined();
    expect(progressText({ id: "a", phase: "downloading" })).toBe("Downloading");
    expect(progressText({ id: "a", phase: "downloading", received: 7 * MB, total: 0 })).toBe("Downloading 7.0 MB");
  });
});

describe("first-run cards", () => {
  it("offers Built-in first and recommended, then Chromium with its size", () => {
    const cards = onboardingCards([chromium(), system()], "mac");
    expect(cards.map((c) => c.engine.id)).toEqual(["system", "dev.mini.engine.chromium"]);
    expect(cards[0]).toMatchObject({ title: "Built-in · WebKit (Safari's engine)", size: "0 MB", tag: "Recommended", recommended: true, downloads: false, disabled: false });
    expect(cards[1]).toMatchObject({ title: "Chromium · developer preview", size: "203 MB", downloads: true, disabled: false });
    expect(cards[1]!.sub).toMatch(/Chrome extensions, DevTools/);
    expect(cards[1]!.ram).toMatch(/400 MB/);
    expect(cards[1]!.note).toBe("Intended for developers. A testing build (Chrome for Testing); updates come through Mini.");
    expect(cards[0]!.note).toBeUndefined();
  });
  it("offers WebKit only where the host offers it", () => {
    expect(onboardingCards([system({ family: "chromium" }), webkit(), chromium()], "windows").map((c) => c.title)).toEqual(["Built-in · WebView2 (Microsoft Edge's engine)", "WebKit", "Chromium · developer preview"]);
    expect(onboardingCards([system(), webkit({ available: false, reason: "Safari's engine is already built in on a Mac." }), chromium()], "mac").map((c) => c.engine.id)).toEqual(["system", "dev.mini.engine.chromium"]);
  });
  it("greys out an unavailable engine and says why", () => {
    const [, c] = onboardingCards([system(), chromium({ available: false, reason: "Chromium is not offered on this computer yet." })], "linux");
    expect(c).toMatchObject({ disabled: true, reason: "Chromium is not offered on this computer yet." });
    const [, d] = onboardingCards([system(), chromium({ available: false })], "linux");
    expect(d!.reason).toBe("Not available on this computer.");
  });
  it("does not say downloads when the engine is on disk already", () => {
    expect(onboardingCards([system(), chromium({ downloaded: true })], "mac")[1]!.downloads).toBe(false);
  });
  it("plans what picking a card does", () => {
    expect(pickPlan(system(), "system")).toBe("stay");
    expect(pickPlan(system(), "dev.mini.engine.chromium")).toBe("switch");
    expect(pickPlan(chromium({ downloaded: true }), "system")).toBe("switch");
    expect(pickPlan(chromium(), "system")).toBe("download");
    expect(pickPlan(chromium({ installed: false }), "system")).toBe("install");
    expect(pickLabel(chromium(), "system")).toBe("Download Chromium and continue");
    expect(pickLabel(system(), "system")).toBe("Continue");
    expect(pickLabel(undefined, "system")).toBe("Continue");
  });
});

describe("switching copy", () => {
  it("lists what carries over and what may not", () => {
    const c = switchCopy(system(), chromium({ downloaded: true }));
    expect(c.title).toBe("Switch to Chromium?");
    expect(c.confirm).toBe("Switch to Chromium");
    expect(c.carries).toEqual(["Open tabs", "History", "Bookmarks", "Saved passwords", "Cookies"]);
    expect(c.mayNot).toHaveLength(1);
    expect(c.mayNot[0]).toMatch(/Site storage/);
    expect(c.warning).toMatch(/Some sites may sign you out/);
    expect(c.lead).toContain("New tabs will use Chromium");
    expect(c.lead).toContain("keep their current engine");
  });
  it("words the result line from the host's counts, also when nothing moved (ENG-03)", () => {
    const r = (moved: number, skipped: number, notMoved = ["localStorage", "indexedDB", "serviceWorkers", "cache"]): SwitchResult => ({ cookies: { moved, skipped }, notMoved, warnings: [] });
    expect(switchResultLine(r(412, 9), chromium())).toBe("Switched to Chromium. Moved 412 cookies; 9 skipped. Not moved: local storage, IndexedDB, service workers and cache.");
    expect(switchResultLine(r(1, 0, ["localStorage"]), chromium())).toBe("Switched to Chromium. Moved 1 cookie; none skipped. Not moved: local storage.");
    // Nothing moved is still said, with the skipped count.
    expect(switchResultLine(r(0, 0, []), system())).toBe("Switched to Built-in. No cookies moved; none skipped.");
    expect(switchResultLine(r(0, 37, []), chromium())).toBe("Switched to Chromium. No cookies moved; 37 skipped.");
    // No cookies were asked for (Use Built-in).
    expect(switchResultLine(r(0, 0, ["cache"]), system(), false)).toBe("Switched to Built-in. Cookies were not carried over. Not moved: cache.");
    // A count the host did not send is said to be missing, never worked out.
    const noSkip = { cookies: { moved: 5 }, notMoved: [], warnings: [] } as unknown as SwitchResult;
    expect(switchResultLine(noSkip, chromium())).toBe("Switched to Chromium. Moved 5 cookies; Mini did not say how many were skipped.");
    expect(switchResultLine(undefined)).toBe("Engine switched. Mini did not say how many cookies moved or were skipped.");
    expect(switchResultLine({ cookies: { skipped: 2 }, notMoved: ["somethingNew"], warnings: [] } as unknown as SwitchResult, chromium())).toBe("Switched to Chromium. Mini did not say how many cookies moved; 2 skipped. Not moved: somethingNew.");
    const r1 = r(1, 0);
    expect(switchWarnings({ ...r1, warnings: ["3 cookies skipped", " "] })).toEqual(["3 cookies skipped"]);
  });
});

describe("changing how Mini browses to or from the CEF way (C7)", () => {
  const cef = (o: Partial<EngineInfo> = {}): EngineInfo => chromium({ id: "cef", label: "CEF", downloaded: true, ...o });
  const none = (): SwitchResult => ({ cookies: { moved: 0, skipped: 0 }, notMoved: [], warnings: [] });
  const HOST = "Sign-ins are not carried over yet.";

  it("applies only when exactly one side is the CEF way", () => {
    expect(involvesCef(system(), cef())).toBe(true);
    expect(involvesCef(cef(), system())).toBe(true);
    expect(involvesCef(cef(), chromium())).toBe(true);
    expect(involvesCef(chromium(), cef())).toBe(true);
    expect(involvesCef(undefined, cef())).toBe(true);
    expect(involvesCef(cef(), cef())).toBe(false);
    expect(involvesCef(system(), chromium())).toBe(false);
    expect(involvesCef(chromium(), system())).toBe(false);
    expect(involvesCef(system(), webkit())).toBe(false);
  });
  it("adds the open-tabs line for a change to or from CEF, and not for the others", () => {
    expect(switchCopy(system(), cef()).notes).toEqual([OPEN_TABS_LINE]);
    expect(switchCopy(cef(), system()).notes).toEqual([OPEN_TABS_LINE]);
    expect(switchCopy(system(), chromium({ downloaded: true })).notes).toEqual([]);
    expect(switchCopy(chromium(), system()).notes).toEqual([]);
    expect(OPEN_TABS_LINE).toBe("Tabs that are already open keep browsing the way they do now.");
  });
  it("writes no sentence about sign-ins or cookies of its own for CEF", () => {
    for (const c of [switchCopy(system(), cef()), switchCopy(cef(), system())]) {
      const all = [c.title, c.label, c.lead, c.confirm, c.keep, c.warning ?? "", ...c.notes, ...c.carries, ...c.mayNot].join(" | ");
      expect(c.warning).toBeUndefined();
      expect(all).not.toMatch(/sign|cookie/i);
      expect(all).not.toMatch(/engine|chromium|cef/i);
      expect(c.confirm).toBe("Change how Mini browses");
      expect(c.label).toBe("Change how Mini browses");
      expect(c.carries).not.toContain("Open tabs");
      expect(c.keep).toBe("Keep as it is");
    }
  });
  it("keeps the existing copy and Cancel button for the other changes", () => {
    const c = switchCopy(system(), chromium({ downloaded: true }));
    expect(c.keep).toBe("Cancel");
    expect(c.warning).toMatch(/Some sites may sign you out/);
    expect(c.carries).toContain("Cookies");
    expect(c.label).toBe("Switch engine");
  });
  it("shows each host warning once, trimmed, and nothing when the list is empty", () => {
    expect(switchWarnings({ ...none(), warnings: [HOST, ` ${HOST} `, HOST, "Another."] })).toEqual([HOST, "Another."]);
    expect(switchWarnings(none())).toEqual([]);
    expect(switchWarnings(undefined)).toEqual([]);
    expect(switchWarnings({ ...none(), warnings: undefined } as unknown as SwitchResult)).toEqual([]);
    expect(switchWarnings({ ...none(), warnings: "no" } as unknown as SwitchResult)).toEqual([]);
  });
  it("puts the host's warnings after the result line, once, and no sign-in sentence of its own", () => {
    const line = switchOutcome({ ...none(), warnings: [HOST, HOST] }, cef(), true, system());
    expect(line).toBe(`Switched. No cookies moved; none skipped. ${HOST}`);
    expect(line.split(HOST)).toHaveLength(2);
    const empty = switchOutcome(none(), cef(), true, system());
    expect(empty).toBe(switchResultLine(none(), cef(), true, system()));
    expect(empty).not.toMatch(/sign-in/i);
  });
  it("names no engine after a change to or from CEF, and keeps the names for the others", () => {
    expect(switchResultLine(none(), cef(), true, system())).toMatch(/^Switched\. /);
    expect(switchResultLine(none(), cef())).toMatch(/^Switched\. /);
    expect(switchResultLine(none(), system(), false, cef())).toMatch(/^Switched\. /);
    expect(switchResultLine(none(), chromium(), true, system())).toMatch(/^Switched to Chromium\. /);
    expect(switchToast(system(), cef())).toBe(`Mini now browses the new way. ${OPEN_TABS_LINE}`);
    expect(switchToast(cef(), system())).not.toMatch(/engine|chromium/i);
    expect(switchToast(system(), chromium())).toBe("Default engine is now Chromium. Open tabs keep their engine.");
  });
});

// ---------------------------------------------------------------- live events and the switch watcher

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

describe("engine bus", () => {
  it("shares one socket, filters to engine events and closes with the last listener", () => {
    let emit: (e: any) => void = () => {};
    const close = vi.fn();
    const factory = vi.fn((o: any) => { emit = o.onEvent; return { close }; });
    const bus = createEngineBus(() => "ws://x", factory as any);
    const a: EngineEvent[] = [], b: EngineEvent[] = [];
    const offA = bus.subscribe((e) => a.push(e));
    const offB = bus.subscribe((e) => b.push(e));
    expect(factory).toHaveBeenCalledTimes(1);
    emit({ type: "activity.appended", at: 1 });
    emit({ type: "engine.progress", at: 2, id: "x", phase: "downloading" });
    emit({ type: "engine.changed", at: 3, from: "system", to: "x" });
    expect(a.map((e) => e.type)).toEqual(["engine.progress", "engine.changed"]);
    offA();
    expect(close).not.toHaveBeenCalled();
    emit({ type: "engine.changed", at: 4, to: "system" });
    expect(a).toHaveLength(2);
    expect(b).toHaveLength(3);
    offB();
    expect(close).toHaveBeenCalledTimes(1);
    expect(bus.size).toBe(0);
  });
});

describe("switch when ready", () => {
  const result: SwitchResult = { cookies: { moved: 0, skipped: 0 }, notMoved: [], warnings: [] };
  function setup(list: EngineInfo[] = [system(), chromium()]) {
    let emit: (e: EngineEvent) => void = () => {};
    const off = vi.fn();
    const bus = { subscribe: vi.fn((fn: (e: EngineEvent) => void) => { emit = fn; return off; }) };
    const storage = memory();
    const toast = vi.fn();
    const switchEngine = vi.fn(async (_to: string, _m?: boolean) => result);
    const w = createSwitchWatcher({ bus, api: { engines: async () => list, switchEngine }, toast, storage, now: () => 1000 });
    return { w, emit: (e: EngineEvent) => emit(e), bus, storage, toast, switchEngine, off };
  }

  it("remembers the pick, then switches when the download is ready", async () => {
    const s = setup();
    s.w.arm("dev.mini.engine.chromium");
    expect(loadPending(s.storage, 1000)).toEqual({ id: "dev.mini.engine.chromium", at: 1000 });
    s.emit({ type: "engine.progress", id: "other", phase: "ready" });
    s.emit({ type: "engine.progress", id: "dev.mini.engine.chromium", phase: "downloading", received: 1, total: 2 });
    expect(s.switchEngine).not.toHaveBeenCalled();
    s.emit({ type: "engine.progress", id: "dev.mini.engine.chromium", phase: "ready" });
    await vi.waitFor(() => expect(s.switchEngine).toHaveBeenCalledWith("dev.mini.engine.chromium", true));
    await vi.waitFor(() => expect(s.toast).toHaveBeenCalled());
    expect(s.toast.mock.calls[0]![0]).toMatch(/Chromium is ready/);
    expect(String(s.toast.mock.calls[0]?.[0])).toMatch(/cookies? moved|Moved \d+ cookies?/);
    expect(s.storage.m.has(PENDING_KEY)).toBe(false);
    expect(s.off).toHaveBeenCalled();
  });

  it("shows the host's warnings once in the toast when the switch was to the CEF way", async () => {
    const HOST = "Sign-ins are not carried over yet.";
    const s = setup([system(), chromium({ id: "cef", label: "CEF", downloaded: true })]);
    s.switchEngine.mockResolvedValueOnce({ ...result, warnings: [HOST, HOST] });
    s.w.arm("cef");
    s.emit({ type: "engine.progress", id: "cef", phase: "ready" });
    await vi.waitFor(() => expect(s.toast).toHaveBeenCalled());
    const text = String(s.toast.mock.calls[0]?.[0]);
    expect(text.split(HOST)).toHaveLength(2);
    expect(text).toMatch(/^Chromium is ready\. Switched\. /);
  });

  it("gives up with a plain message when the download fails", () => {
    const s = setup();
    s.w.arm("dev.mini.engine.chromium");
    s.emit({ type: "engine.progress", id: "dev.mini.engine.chromium", phase: "error", error: "offline" });
    expect(s.toast.mock.calls[0]![0]).toMatch(/did not finish: offline.*stays on Built-in/);
    expect(s.storage.m.has(PENDING_KEY)).toBe(false);
    expect(s.switchEngine).not.toHaveBeenCalled();
  });

  it("switches on resume when the download finished while the page was closed", async () => {
    const s = setup([system(), chromium({ downloaded: true })]);
    savePending(s.storage, { id: "dev.mini.engine.chromium", at: 900 });
    await s.w.resume();
    expect(s.switchEngine).toHaveBeenCalledTimes(1);
  });

  it("keeps listening on resume when the download is still running, and drops stale or finished intents", async () => {
    const s = setup();
    savePending(s.storage, { id: "dev.mini.engine.chromium", at: 900 });
    await s.w.resume();
    expect(s.bus.subscribe).toHaveBeenCalledTimes(1);
    expect(s.switchEngine).not.toHaveBeenCalled();

    const old = setup();
    savePending(old.storage, { id: "dev.mini.engine.chromium", at: -90_000_000 });
    await old.w.resume();
    expect(old.bus.subscribe).not.toHaveBeenCalled();
    expect(old.storage.m.has(PENDING_KEY)).toBe(false);

    const done = setup([system(), chromium({ current: true, downloaded: true })]);
    savePending(done.storage, { id: "dev.mini.engine.chromium", at: 900 });
    await done.w.resume();
    expect(done.switchEngine).not.toHaveBeenCalled();
    expect(done.storage.m.has(PENDING_KEY)).toBe(false);
  });

  it("reports a failed switch without losing the download", async () => {
    const s = setup();
    s.switchEngine.mockRejectedValueOnce(new Error("busy"));
    s.w.arm("dev.mini.engine.chromium");
    s.emit({ type: "engine.progress", id: "dev.mini.engine.chromium", phase: "ready" });
    await vi.waitFor(() => expect(s.toast).toHaveBeenCalled());
    expect(s.toast.mock.calls[0]![0]).toMatch(/stayed on Built-in.*busy.*Settings/);
  });

  it("passes on the host's reason when the engine would not start, without repeating itself", async () => {
    const s = setup();
    s.switchEngine.mockRejectedValueOnce(new Error("Mini did not switch: macOS stopped the engine as it started. Download the engine again; if it keeps happening, use Built-in."));
    s.w.arm("dev.mini.engine.chromium");
    s.emit({ type: "engine.progress", id: "dev.mini.engine.chromium", phase: "ready" });
    await vi.waitFor(() => expect(s.toast).toHaveBeenCalled());
    const t = s.toast.mock.calls[0]![0] as string;
    expect(t).toContain("Chromium downloaded, but Mini stayed on Built-in: macOS stopped the engine as it started.");
    expect(t).not.toContain("Mini did not switch");
    expect(t).toContain("Try again");
  });
});

// ---------------------------------------------------------------- client

describe("engine client", () => {
  const calls: { url: string; init: RequestInit }[] = [];
  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(url.endsWith("/engines") ? [system()] : { cookies: { moved: 2, skipped: 0 }, notMoved: [], warnings: [] }), { status: 200 });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads the host's list object: current from the top level or from selected, and a download in flight", () => {
    const rows = normalizeEngines({ engines: [{ id: "system", family: "webkit", selected: false }, { id: "dev.mini.engine.chromium", family: "chromium", download: { phase: "downloading", received: 5, total: 10 } }, { family: "x" }], current: "dev.mini.engine.chromium", platform: "linux-x64" });
    expect(rows.map((r) => [r.id, r.current])).toEqual([["system", undefined], ["dev.mini.engine.chromium", true]]);
    expect(rows[1]!.download).toMatchObject({ phase: "downloading", received: 5 });
    expect(normalizeEngines([{ id: "system", selected: true }])[0]!.current).toBe(true);
    expect(normalizeEngines("nope")).toEqual([]);
  });

  it("adds an engine pack the catalog offers but is not installed, once", () => {
    const cat = [{ packageId: "dev.mini.engine.chromium", name: "Chromium", availability: "available" }, { packageId: "dev.mini.notes", name: "Notes" }, { packageId: "dev.mini.engine.other", name: "x" }];
    const out = mergeCatalogEngines([system()], cat);
    expect(out.map((e) => [e.id, e.family, e.installed, e.downloaded])).toEqual([["system", "webkit", true, true], ["dev.mini.engine.chromium", "chromium", false, false]]);
    expect(mergeCatalogEngines(out, cat)).toHaveLength(2);
    expect(mergeCatalogEngines([system()], { nope: 1 })).toHaveLength(1);
    // the same pack offered by two catalogs (this computer's and the organisation's) is still one row
    expect(mergeCatalogEngines([system()], [cat[0], { ...cat[0], name: "Chromium (Acme)" }]).filter((e) => e.id === "dev.mini.engine.chromium")).toHaveLength(1);
    expect(onboardingCards(out, "linux")[1]).toMatchObject({ size: "about 200 MB", downloads: true, disabled: false });
  });

  it("uses the host's row for a catalog pack that is not installed, and merges the catalog only for an older host", async () => {
    // EUX7: the host lists the pack itself, with this computer's size and the pack's features, and says so.
    const row = { id: "dev.mini.engine.chromium", family: "chromium", label: "Chromium", builtIn: false, installed: false, downloaded: false, available: true, downloadBytes: 194 * MB, features: { extensions: false, devtools: "cdp", drm: [] } };
    const body = { engines: [system(), row], current: "system", platform: "linux64", catalogPacks: true };
    expect(hostListsCatalogEngines(body)).toBe(true);
    expect([hostListsCatalogEngines([system()]), hostListsCatalogEngines({ engines: [] }), hostListsCatalogEngines({ catalogPacks: "yes" }), hostListsCatalogEngines(null)]).toEqual([false, false, false, false]);
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(url.endsWith("/engines") ? body : [{ packageId: "dev.mini.engine.chromium", name: "Chromium (catalog)" }]), { status: 200 });
    }));
    const list = await api.engines();
    expect(calls.map((c) => c.url)).toEqual(["/api/v1/engines"]); // no catalog fetch
    expect(list.map((e) => [e.id, e.installed, e.label])).toEqual([["system", true, "System"], ["dev.mini.engine.chromium", false, "Chromium"]]);
    const [, card] = onboardingCards(list, "linux");
    expect(card).toMatchObject({ size: "194 MB", downloads: true, disabled: false });
    expect(card?.sub).toBe("For developers: DevTools."); // the pack's own features: no Chrome extensions
    expect(featureRows(list[1] as EngineInfo)[0]).toEqual({ label: "Extensions", value: "Not supported", on: false });
  });

  it("calls the contract's endpoints", async () => {
    expect(await api.engines()).toHaveLength(1);
    await api.downloadEngine("dev.mini.engine.chromium");
    await api.dropEngineDownload("dev.mini.engine.chromium");
    const r = await api.switchEngine("dev.mini.engine.chromium");
    expect(r.cookies.moved).toBe(2);
    await api.checkEngine("dev.mini.engine.chromium");
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      "GET /api/v1/engines",
      "GET /api/v1/catalog?context=current",
      "POST /api/v1/engines/dev.mini.engine.chromium/download",
      "DELETE /api/v1/engines/dev.mini.engine.chromium/download",
      "POST /api/v1/engines/switch",
      "POST /api/v1/engines/dev.mini.engine.chromium/check",
    ]);
    expect(JSON.parse(String(calls[4]!.init.body))).toEqual({ engine: "dev.mini.engine.chromium", copyCookies: true });
  });
});

describe("an engine that cannot start", () => {
  const why = { message: "  macOS stopped the engine as it started.  ", cause: "blocked_by_os" };
  it("is a problem only for an engine a person can pick: downloaded, available, not built in, with a reason", () => {
    expect(startProblem(chromium({ downloaded: true, startError: why }))).toBe("macOS stopped the engine as it started.");
    expect(startProblem(chromium({ downloaded: true }))).toBeUndefined();
    expect(startProblem(chromium({ downloaded: true, startError: null }))).toBeUndefined();
    expect(startProblem(chromium({ downloaded: true, startError: { message: "  " } }))).toBeUndefined();
    expect(startProblem(chromium({ downloaded: false, startError: why }))).toBeUndefined();
    expect(startProblem(chromium({ downloaded: true, available: false, startError: why }))).toBeUndefined();
    expect(startProblem(system({ startError: why }))).toBeUndefined();
  });
  it("is kept by the list parser", () => {
    const rows = normalizeEngines({ engines: [{ id: "dev.mini.engine.chromium", family: "chromium", startError: { message: "m", cause: "exited", at: 5 } }] });
    expect(rows[0]!.startError).toEqual({ message: "m", cause: "exited", at: 5 });
  });
});
