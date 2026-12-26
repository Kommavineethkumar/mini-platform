// @vitest-environment happy-dom
// The calm Diagnostics page: Copy diagnostics and More in the header, at most one banner, Processes and Health folded under
// Technical details. Every control that moved is still reachable from here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import type { Actions } from "../src/ui/Diagnostics";
import { METRICS_CAP } from "../src/accessTaken";
import type { AddOnFocus } from "../src/core/addOns";
import type { MetricsGroup } from "../src/core/types";
import { fakeDeps, settle, snapshot } from "./fixtures";

const host = document.createElement("div");
document.body.append(host);
beforeEach(() => localStorage.clear());
afterEach(() => render(null, host));

const q = (s: string) => host.querySelector(s) as HTMLElement | null;
const qa = (s: string) => [...host.querySelectorAll(s)] as HTMLElement[];
const moreButton = () => q('button[aria-label="More"]') as HTMLElement;
// The menu renders in a portal on document.body, so its parts are found on the document.
const more = () => act(() => { moreButton().click(); });
const menu = () => document.querySelector("[role=menu]");
const rows = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
const row = (t: string) => rows().find((b) => b.textContent?.includes(t)) ?? null;
const pick = (t: string): HTMLElement => {
  const r = row(t);
  if (!r) throw new Error(`no More row "${t}"`);
  return r;
};
const flush = () => act(async () => { await settle(); });
const details = () => q("details.sm-disc") as HTMLDetailsElement;

const EDITOR = "dev.mini.editor";
const focus: AddOnFocus = { host: EDITOR, hostName: "Editor", apps: [{ id: "dev.x.blame", name: "Blame" }] };
const blame: MetricsGroup = { id: "webview:dev.x.blame", kind: "webview", label: "Blame", appId: "dev.x.blame", processes: 1, cpu: 1, rssBytes: 10 * 1024 * 1024, procs: [] };

it("keeps the page's places while the first numbers are read, and shows nothing for a read that is over at once", async () => {
  vi.useFakeTimers();
  try {
    const live = new Live(fakeDeps(() => snapshot()).deps);
    const actions: Actions = { copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(async () => ({ freedBytes: 0, folders: 0, skippedRunning: [] })) };
    await act(() => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1.0.0" openDiagnostics={vi.fn()} openLibrary={vi.fn()} addOns={null} />, host); });
    expect(q("main [role=status]")?.textContent).toBe("Reading how much Mini uses…");
    expect(q(".tile")).toBeNull();
    await act(() => { vi.advanceTimersByTime(1000); });
    expect(qa(".sm-wait .tile-l").map((e) => e.textContent)).toEqual(["Processor", "Memory", "Disk", "Health"]);
    expect(qa(".sm-wait h2").map((e) => e.textContent)).toEqual(["Memory right now", "Disk"]);
  } finally { vi.useRealTimers(); }
});

async function mount(addOns: AddOnFocus | null = null) {
  const base = snapshot();
  const snap = snapshot({ groups: [...base.groups, blame] });
  const f = fakeDeps((n) => ({ ...snap, t: 1000 + n * 2000 }));
  const live = new Live(f.deps);
  await live.start();
  await f.fire(2000); await f.fire(2000);
  const actions: Actions = { copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(async () => ({ freedBytes: 0, folders: 0, skippedRunning: [] })) };
  await act(() => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1.0.0" openDiagnostics={vi.fn()} openLibrary={vi.fn()} addOns={addOns} />, host); });
  return { live, f, actions };
}

describe("Diagnostics header and More", () => {
  it("leads with whether Mini is fine, in words, and keeps its actions in More", async () => {
    const { actions } = await mount();
    const head = q("header[data-mini-region=page-head]") as HTMLElement;
    expect(head.querySelector(".sm-answer")?.textContent?.trim()).toBe("Mini is running smoothly.");
    expect([...head.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["More"]);
    // Then the numbers, what takes memory and disk, and the charts after it.
    expect(qa("main > .tiles, main > section").map((e) => e.getAttribute("aria-label") ?? "tiles")).toEqual(["tiles", "Memory right now", "Disk", "Processor", "Memory"]);
    await more();
    await act(async () => { pick("Copy diagnostics").click(); await settle(); });
    expect(actions.copy).toHaveBeenCalledOnce();
  });

  it("opens a menu with Refresh, the charts switch, Measure disk again and Open cache folder", async () => {
    await mount();
    expect(moreButton().getAttribute("aria-haspopup")).toBe("menu");
    await more();
    expect(moreButton().getAttribute("aria-expanded")).toBe("true");
    expect(menu()).not.toBeNull();
    expect(rows().map((r) => r.textContent)).toEqual(["Refresh", "Pause updates", "Show charts as tables", "Measure disk again", "Open cache folder", "Copy diagnostics"]);
    await more();
    expect(menu()).toBeNull();
  });

  it("each row does its job and closes the menu", async () => {
    const { f, actions } = await mount();
    const reads = () => f.calls.filter((c) => c.op === "snapshot").length;
    const before = reads();
    await more();
    await act(async () => { pick("Refresh").click(); await settle(); });
    expect(menu()).toBeNull();
    expect(reads()).toBeGreaterThan(before);

    await more();
    await act(async () => { pick("Measure disk again").click(); await settle(); });
    expect(menu()).toBeNull();
    expect(f.calls.some((c) => c.op === "disk")).toBe(true);

    await more();
    await act(async () => { pick("Open cache folder").click(); await settle(); });
    await flush();
    expect(menu()).toBeNull();
    expect(actions.openCacheFolder).toHaveBeenCalledOnce();
    expect(q("section[aria-label=Disk] .sm-said")?.textContent).toBe("Opened the cache folder.");

    await more();
    await act(() => { pick("Show charts as tables").click(); });
    expect(menu()).toBeNull();
    expect(qa("section[aria-label=Processor] table, section[aria-label=Memory] table")).toHaveLength(2);
  });
});

describe("a calm page", () => {
  it("shows one banner at a time, and the add-on rows stay marked behind it", async () => {
    const { live } = await mount(focus);
    expect(qa("main .mini-banner").map((b) => b.dataset.testid)).toEqual(["addon-focus"]);
    await act(() => { live.access({ lost: [METRICS_CAP], back: [] }); });
    const banners = qa("main .mini-banner");
    expect(banners).toHaveLength(1);
    expect(banners[0]?.hasAttribute("data-access-taken")).toBe(true);
    expect(q("tr[data-addon-mark]")).not.toBeNull();
  });

  it("keeps Technical details closed at rest, and remembers it was opened", async () => {
    await mount();
    expect(details().open).toBe(false);
    expect(details().querySelector("summary")?.textContent).toBe("Technical details");
    expect(details().querySelector("section[aria-label=Processes]")).not.toBeNull();
    expect(details().querySelector("section[aria-label=Health]")).not.toBeNull();
    await act(() => { details().querySelector("summary")?.click(); });
    await flush();
    expect(details().open).toBe(true);
    expect(localStorage.getItem("sysmon.technicalDetails")).toBe("1");
    render(null, host);
    await mount();
    expect(details().open).toBe(true);
  });

  it("does not remember an opening it did by itself for a hand-off", async () => {
    await mount(focus);
    expect(details().open).toBe(true);
    expect(localStorage.getItem("sysmon.technicalDetails")).toBeNull();
  });

  it("names nothing in front with engine or event loop words", async () => {
    await mount();
    const words = qa("main button:not([data-part]), main summary").map((e) => e.textContent ?? "");
    for (const w of words) expect(w).not.toMatch(/engine|event loop/i);
    // The technical word is still there for those who look for it.
    expect(q('dt[title="Event loop lag"]')?.textContent).toBe("Response delay");
  });
});
