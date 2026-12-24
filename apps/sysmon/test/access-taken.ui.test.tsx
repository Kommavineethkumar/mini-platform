// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import type { Actions } from "../src/ui/Diagnostics";
import { METRICS_CAP } from "../src/accessTaken";
import { fakeDeps, settle, snapshot } from "./fixtures";
import type { MetricsSnapshot } from "../src/core/types";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));

const qa = (s: string) => [...host.querySelectorAll(s)] as HTMLElement[];
const button = (text: string) => qa("button").find((b) => b.textContent?.includes(text));
// The header's More menu renders in a portal on document.body; pressing More again closes it.
const more = () => act(() => { (host.querySelector('button[aria-label="More"]') as HTMLElement).click(); });
const rows = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].map((b) => b.textContent ?? "");
const row = (t: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.includes(t)) ?? null;
const pick = (t: string): HTMLElement => {
  const r = row(t);
  if (!r) throw new Error(`no More row "${t}"`);
  return r;
};
const taken = () => host.querySelector<HTMLElement>("[data-access-taken]");
const refused = () => Object.assign(new Error("not granted"), { code: "capability_not_granted" });
const flush = () => act(async () => { await settle(); });

async function mount(mode: "diagnostics" | "compact", answers: MetricsSnapshot[] | ((n: number) => MetricsSnapshot | Error) = [snapshot({ t: 1000 }), snapshot({ t: 3000 })], act_: Partial<Actions> = {}) {
  const f = fakeDeps(answers);
  const live = new Live(f.deps);
  await live.start();
  const actions: Actions = { copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(async () => ({ freedBytes: 0, folders: 0, skippedRunning: [] })), ...act_ };
  const openLibrary = vi.fn();
  await act(() => { render(<App mode={mode} live={live} actions={actions} appVersion="1.0.0" openDiagnostics={vi.fn()} openLibrary={openLibrary} />, host); });
  return { live, f, actions, openLibrary };
}

describe("Diagnostics when Mini's resource use is taken back", () => {
  it("shows one banner with Open in Library, keeps the numbers and offers nothing that would ask", async () => {
    const { live, f, openLibrary } = await mount("diagnostics");
    await more();
    expect(row("Measure disk again")).toBeTruthy();
    expect(row("Open cache folder")).toBeTruthy();
    await more();
    expect(button("Clear cache")).toBeTruthy();
    await act(() => { live.access({ lost: [METRICS_CAP], back: [] }); });
    const banner = taken();
    expect(banner?.dataset.accessTaken).toBe("word");
    expect(banner?.textContent).toContain("System Monitor can no longer see Mini's resource use.");
    expect(banner?.textContent).toContain("You took it back, so it stopped asking.");
    expect(banner?.textContent).toContain("are not updated");
    expect(qa("[data-access-taken]")).toHaveLength(1);
    expect(host.textContent).toContain("12%");
    expect(host.textContent).toContain("(stopped: not allowed)");
    expect(button("Clear cache")).toBeUndefined();
    await more();
    expect(rows()).toEqual(["Refresh", "Show charts as tables", "Copy diagnostics"]);
    await more();
    expect(f.pending()).toHaveLength(0);
    const open = button("Open in Library");
    expect(open).toBeTruthy();
    await act(() => { open?.click(); });
    expect(openLibrary).toHaveBeenCalledOnce();
  });

  it("goes back to live numbers when it is put back, with no banner", async () => {
    const { live } = await mount("diagnostics", [snapshot({ t: 1000 }), snapshot({ t: 3000, totals: { cpu: 40, rssBytes: 640 * 1024 * 1024, processes: 7 } })]);
    await act(() => { live.access({ lost: [METRICS_CAP], back: [] }); });
    await act(() => { live.access({ lost: [], back: [METRICS_CAP] }); });
    await flush();
    expect(taken()).toBeNull();
    expect(host.textContent).toContain("40%");
    await more();
    expect(row("Measure disk again")).toBeTruthy();
    await more();
  });

  it("says it is not allowed, with no raw error, when the host refuses from the first look", async () => {
    const { f } = await mount("diagnostics", () => refused());
    const banner = taken();
    expect(banner?.dataset.accessTaken).toBe("refusal");
    expect(banner?.textContent).toContain("System Monitor is not allowed to see Mini's resource use.");
    expect(banner?.textContent).not.toContain("are not updated");
    expect(button("Open in Library")).toBeTruthy();
    expect(host.textContent).not.toContain("not granted");
    expect(f.pending()).toHaveLength(0);
  });

  it("Refresh looks once: refused again it says so, allowed again the numbers come back", async () => {
    let allow = false;
    const { live } = await mount("diagnostics", (n) => (n === 0 ? snapshot({ t: 1000 }) : allow ? snapshot({ t: 9000 }) : refused()));
    await act(() => { live.access({ lost: [METRICS_CAP], back: [] }); });
    await more();
    await act(async () => { pick("Refresh").click(); await settle(); });
    expect(taken()?.textContent).toContain("still not allowed");
    allow = true;
    await more();
    await act(async () => { pick("Refresh").click(); await settle(); });
    expect(taken()).toBeNull();
  });

  it("a cache action the host refuses stops the feed with the banner, not the raw words", async () => {
    const { live, actions } = await mount("diagnostics", undefined, { openCacheFolder: vi.fn(async () => { throw refused(); }) });
    await more();
    await act(async () => { pick("Open cache folder").click(); await settle(); });
    expect(actions.openCacheFolder).toHaveBeenCalledOnce();
    expect(live.taken).toBe("refusal");
    expect(taken()).toBeTruthy();
    expect(host.textContent).not.toContain("not granted");
  });
});

describe("the sidebar status when Mini's resource use is taken back", () => {
  it("shows the short banner with Open in Library and the last numbers", async () => {
    const { live, openLibrary } = await mount("compact");
    await act(() => { live.access({ lost: [METRICS_CAP], back: [] }); });
    expect(taken()?.textContent).toContain("It stopped asking. Shown:");
    expect(host.textContent).toContain("640 MB");
    await act(() => { button("Open in Library")?.click(); });
    expect(openLibrary).toHaveBeenCalledOnce();
  });

  it("shows only the banner when nothing was read before the refusal", async () => {
    await mount("compact", () => refused());
    expect(taken()?.textContent).toContain("System Monitor is not allowed to see Mini's resource use.");
    expect(host.textContent).not.toContain("Reading how much Mini uses");
  });
});
