// @vitest-environment happy-dom
// "Record a slow moment" in Settings › Diagnostics › More options: where the row sits, what it says in each state, and that one
// press of Record then Stop and save leaves exactly one download. The host is stood in for; the clock is a fake one.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, bootstrap } from "../../api/client";
import { apps } from "../../state/store";
import { Diagnostics } from "../settings/Diagnostics";
import { SlowMomentRow } from "../settings/SlowMomentRow";
import { slowMoment } from "../settings/slowMomentLive";
import type { DiagnosticsOffer } from "../settings/diagnosticsModel";

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

function must<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing: ${what}`); return v; }
let root: HTMLDivElement;
const navigate = vi.fn();
const toast = vi.fn();
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const buttons = () => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim());
const press = (label: string) => act(() => { must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label), `the "${label}" button`).click(); });
const row = () => must(root.querySelector('[data-setting="slow-moment"]'), "the row");
const SNAPSHOT = { cpuPercent: 14, memoryBytes: 1_200_000, diskBytes: 9, processes: 6, uptimeMs: 5, groups: [{ name: "Mini", cpuPercent: 10, memoryBytes: 800_000, processes: 4 }], health: "ok", note: "x" };
const OPEN: DiagnosticsOffer = { kind: "open" };
const draw = (offer: DiagnosticsOffer) => act(() => { render(h(SlowMomentRow, { offer, navigate }), root); });

/** What the page did with the file: each download is an anchor clicked with a `download` name. */
const downloads: string[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 16, 14, 30, 0));
  root = document.createElement("div"); document.body.appendChild(root);
  downloads.length = 0;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.download); });
  (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => "blob:mini-test";
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
  vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: SNAPSHOT, invocation: "i1" });
  navigate.mockClear(); toast.mockClear();
});
afterEach(() => {
  act(() => { slowMoment.stop(); slowMoment.dismiss(); });
  act(() => render(null, root)); root.remove();
  vi.restoreAllMocks(); vi.useRealTimers(); apps.value = [];
});

describe("where the row sits", () => {
  const props = { navigate, toast, openApp: vi.fn() };
  const page = async () => { apps.value = [{ id: "dev.mini.sysmon", version: "1.1.1", enabled: true, source: "local" } as never]; act(() => { render(h(Diagnostics, props), root); }); await settle(); };
  /** Rows a person can see: not inside a "More options" that is closed. */
  const visibleRows = () => [...root.querySelectorAll(".set-row")].filter((r) => !r.closest("details.set-disc:not([open])"));

  it("the row is inside More options and not in the first six rows", async () => {
    await page();
    const disc = must(root.querySelector<HTMLDetailsElement>('details.set-disc[data-more="slow-moment-more"]'), "the disclosure");
    expect(disc.open).toBe(false);
    expect(disc.querySelector("summary")?.textContent).toContain("More options");
    expect(disc.querySelector('[data-setting="slow-moment"]')).not.toBeNull();
    // Closed, so it is not one of the rows shown, and it comes after every row that is.
    expect(visibleRows()).not.toContain(row());
    expect(visibleRows().length).toBeGreaterThan(0);
  });
  it("Diagnostics still shows at most six visible rows", async () => {
    await page();
    expect(visibleRows().length).toBeLessThanOrEqual(6);
  });
});

describe("the row", () => {
  it("with System Monitor missing the row offers the Library and no Record button", () => {
    draw({ kind: "missing" });
    expect(row().textContent).toContain("Slow-moment recording uses System Monitor.");
    expect(buttons()).toEqual(["Open Library"]);
    press("Open Library");
    expect(navigate).toHaveBeenCalledWith("library", { tab: "apps" });
    expect(api.invoke).not.toHaveBeenCalled();
  });
  it("offers to turn System Monitor on when it is installed but off", () => {
    draw({ kind: "disabled" });
    expect(row().textContent).toContain("System Monitor is off.");
    expect(buttons()).toEqual(["Turn on"]);
    press("Turn on");
    expect(navigate).toHaveBeenCalledWith("library", { appId: "dev.mini.sysmon" });
  });
  it("starts with one button and says what it saves", () => {
    draw(OPEN);
    expect(buttons().filter((b) => b !== "?" && b)).toEqual(["Record 30 seconds"]);
    expect(row().textContent).toContain("Nothing is uploaded.");
    expect(api.invoke).not.toHaveBeenCalled();
  });

  it("Record shows a countdown, Stop saves one download", async () => {
    draw(OPEN);
    press("Record 30 seconds"); await settle();
    expect(api.invoke).toHaveBeenCalledWith({ action: "sysmon.snapshot.v1", input: {} });
    expect(row().textContent).toContain("Recording. Do the thing that feels slow. 30 seconds left.");
    expect(buttons()).toContain("Stop and save");
    expect(buttons()).not.toContain("Record 30 seconds");
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(row().textContent).toContain("20 seconds left.");
    expect(row().querySelector('[aria-live="polite"]')?.textContent).toBe("Recording. About 20 seconds left.");
    press("Stop and save"); await settle();
    expect(downloads).toEqual(["mini-slow-moment-2026-12-16-1430.json"]);
    expect(row().textContent).toContain("Saved mini-slow-moment-2026-12-16-1430.json to your downloads.");
    expect(buttons()).toEqual(["Record again"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(40_000); });
    expect(downloads).toHaveLength(1);
  });
  it("saves by itself when the 30 seconds are up", async () => {
    draw(OPEN);
    press("Record 30 seconds"); await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
    expect(downloads).toHaveLength(1);
    expect(row().textContent).toContain("Saved ");
  });
  it("a blocked download shows the retry line and keeps the samples", async () => {
    draw(OPEN);
    const create = vi.fn(() => { throw new Error("blocked"); });
    (URL as unknown as { createObjectURL: () => string }).createObjectURL = create as never;
    press("Record 30 seconds"); await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    press("Stop and save"); await settle();
    expect(row().textContent).toContain("Mini could not save the file. Your system did not allow it.");
    expect(buttons()).toEqual(["Try saving again"]);
    expect(downloads).toHaveLength(0);
    (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => "blob:mini-test";
    press("Try saving again"); await settle();
    expect(downloads).toEqual(["mini-slow-moment-2026-12-16-1430.json"]);
  });
  it("says so when System Monitor is not allowed to read", async () => {
    vi.mocked(api.invoke).mockResolvedValue({ status: "denied", error: { code: "capability_not_granted", message: "no" }, invocation: "i2" } as never);
    draw(OPEN);
    press("Record 30 seconds"); await settle();
    expect(row().textContent).toContain("Mini could not read its resource use because System Monitor is not allowed to. Check its permissions in the Library, then try again.");
    expect(buttons()).toEqual(["Try again"]);
    expect(downloads).toHaveLength(0);
  });
  it("keeps recording when the person leaves Settings and comes back", async () => {
    draw(OPEN);
    press("Record 30 seconds"); await settle();
    act(() => render(null, root));
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(slowMoment.state().phase).toBe("recording");
    draw(OPEN);
    expect(row().textContent).toContain("24 seconds left.");
  });
});
