// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Live } from "../src/live";
import type { MetricsDisk } from "../src/core/types";
import { App } from "../src/ui/App";
import type { Actions } from "../src/ui/Diagnostics";
import { fakeDeps, settle, snapshot } from "./fixtures";
import { kindsDisk } from "./space.fixtures";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));
const q = (s: string) => host.querySelector<HTMLElement>(s);
const qa = (s: string) => [...host.querySelectorAll<HTMLElement>(s)];
const button = (t: string) => qa("button").find((b) => b.textContent?.includes(t));
const press = (el: HTMLElement | null | undefined) => act(async () => { if (!el) throw new Error("no such control"); el.focus(); el.click(); await settle(); });
const key = (el: HTMLElement, k: string) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); await settle(); });
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });

async function openMap(disk: MetricsDisk, over: Partial<Actions> = {}) {
  const f = fakeDeps(() => snapshot({ disk }));
  const live = new Live(f.deps);
  await live.start();
  const actions = { copy: async () => true, openCacheFolder: async () => {}, openPage: vi.fn(), clearCaches: vi.fn(async () => ({ freedBytes: 1, folders: 1, skippedRunning: [] as string[] })), measureDisk: async () => disk, ...over };
  await act(() => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1" openDiagnostics={() => {}} />, host); });
  await press(button("Open space map"));
  return { live, actions, f };
}

describe("the space map", () => {
  it("opens from the Disk card and says the same as a map and as a list, then goes back to where it was opened", async () => {
    await openMap(kindsDisk());
    expect(document.activeElement?.textContent).toBe("Space map");
    expect(qa(".sp-row").map((t) => t.dataset.id)).toEqual(["engines", "caches", "browser", "data", "apps"]);
    expect(qa(".sp-tile").map((t) => t.dataset.id)).toEqual(["engines", "caches", "browser", "data"]);
    expect(q(".sp-legend")?.textContent).toContain("Too small to draw: App packages.");
    expect(q(".sp-tile[data-id=caches]")?.getAttribute("aria-label")).toMatch(/^Caches, 400 MB, 17%\. 380 MB can be freed\. Open to see inside\.$/);
    expect(q(".sp-row[data-id=caches]")?.textContent).toContain("380 MB can be freed");
    await press(button("Diagnostics"));
    await tick();
    expect(document.activeElement?.textContent).toBe("Open space map");
  });

  it("is one Tab stop: arrows move, Enter opens, Escape goes back out to the same tile", async () => {
    await openMap(kindsDisk());
    expect(qa(".sp-tile").filter((t) => t.tabIndex === 0)).toHaveLength(1);
    const first = q(".sp-tile[data-id=engines]") as HTMLElement;
    first.focus();
    await key(first, "ArrowRight");
    expect((document.activeElement as HTMLElement).dataset.id).toBe("caches");
    await press(document.activeElement as HTMLElement);
    expect(q("[aria-current=page]")?.textContent).toBe("Caches");
    expect((document.activeElement as HTMLElement).dataset.id).toBe("caches/pages");
    await key(document.activeElement as HTMLElement, "Escape");
    expect(q("[aria-current=page]")?.textContent).toBe("All of Mini");
    expect((document.activeElement as HTMLElement).dataset.id).toBe("caches");
  });

  it("says what a part is and where to make it smaller", async () => {
    const { actions } = await openMap(kindsDisk());
    await press(q(".sp-row[data-id=engines]"));
    expect(q(".sp-tile[data-id=engines]")?.getAttribute("aria-pressed")).toBe("true");
    expect(q(".sp-about")?.textContent).toContain("Browsers you downloaded");
    await press(button("Open browser engines"));
    expect(actions.openPage).toHaveBeenCalledOnce();
  });

  it("tells what a pressed part is, and the end of a count that was asked for", async () => {
    const disk = kindsDisk(), { live } = await openMap(disk);
    const told = () => q("main > [role=status]")?.textContent;
    await press(q(".sp-tile[data-id=engines]"));
    expect(told()).toContain("Browsers you downloaded");
    expect(q(".sp-row[data-id=caches]")?.getAttribute("aria-label")).toBe(q(".sp-tile[data-id=caches]")?.getAttribute("aria-label"));
    const real = live.refreshDisk.bind(live);
    live.refreshDisk = async () => { disk.scannedAt = (disk.scannedAt ?? 0) + 1000; await real(); };
    await press(button("Count again"));
    await tick();
    expect(told()).toMatch(/^Counted\. Mini uses .* GB\.$/);
  });

  it("clears only what stays ticked, only after the button, and tells what two counts say", async () => {
    const before = kindsDisk({ scannedAt: 1_700_000_000_000 });
    const after = { ...before, scannedAt: 1_700_000_005_000, totalBytes: before.totalBytes - 100 * 1024 ** 2, categories: before.categories.map((c) => c.id === "caches" ? { ...c, bytes: 300 * 1024 ** 2, clearableBytes: 280 * 1024 ** 2, parts: c.parts?.slice(0, 1) } : c) };
    let cleared = false;
    const clearCaches = vi.fn(async () => { cleared = true; return { freedBytes: 999 * 1024 ** 2, folders: 1, skippedRunning: ["dev.mini.engine.chromium"] }; });
    await openMap(before, { clearCaches, measureDisk: async () => (cleared ? after : before) });
    await press(button("Free up 380 MB…"));
    expect(clearCaches).not.toHaveBeenCalled();
    expect(q(".sp-kept")?.textContent).toMatch(/What stays.*Sign-ins/);
    await act(async () => { qa(".sp-choices input")[0].click(); await settle(); });
    await press(button("Clear 100 MB"));
    await tick();
    expect(clearCaches).toHaveBeenCalledWith(["scripts"]);
    // Not the 999 MB the clearing itself reported.
    expect(q(".sp-done h2")?.getAttribute("aria-label")).toBe("100 MB freed");
    expect(q(".sp-done")?.textContent).toContain("Chromium is open");
    await press(button("Back to the map"));
    expect(q(".sp-map")).not.toBeNull();
  });

  it("keeps everything on Keep everything, and offers no clearing with nothing ticked", async () => {
    const { actions } = await openMap(kindsDisk());
    await press(button("Free up 380 MB…"));
    for (const i of qa(".sp-choices input")) await act(async () => { i.click(); await settle(); });
    expect((qa(".sp-foot button")[1] as HTMLButtonElement).disabled).toBe(true);
    await press(button("Keep everything"));
    expect(actions.clearCaches).not.toHaveBeenCalled();
    expect(q(".sp-map")).not.toBeNull();
  });

  it("says a failure in words and stays on the review to try again", async () => {
    await openMap(kindsDisk(), { clearCaches: async () => { throw new Error("Mini could not clear them."); } });
    await press(button("Free up 380 MB…"));
    await press(button("Clear 380 MB"));
    await tick();
    expect(q("[role=alert]")?.textContent).toBe("Mini could not clear them.");
    expect(button("Clear 380 MB")).toBeTruthy();
  });

  it("works with an older Mini: folders without kinds, and one line for all the caches", async () => {
    const { actions } = await openMap(snapshot().disk);
    expect(q(".sp-tile[data-id=caches]")?.getAttribute("aria-label")).not.toContain("Open to see");
    await press(button("Free up 380 MB…"));
    expect(qa(".sp-choices input")).toHaveLength(1);
    await press(button("Clear 380 MB"));
    await tick();
    expect(actions.clearCaches).toHaveBeenCalledWith(undefined);
  });

  it("has words for the first count, for no count, for nothing there and for nothing to free", async () => {
    const none = { scanning: true, scannedAt: null, partial: false, totalBytes: 0, categories: [] } satisfies MetricsDisk;
    await openMap(none);
    expect(q("[role=status].note")?.textContent).toContain("Adding up Mini's folders");
    render(null, host);
    const { f } = await openMap({ ...none, scanning: false });
    await press(button("Count now"));
    expect(f.calls.some((c) => c.op === "disk")).toBe(true);
    render(null, host);
    await openMap({ ...none, scanning: false, scannedAt: 5 });
    expect(host.textContent).toContain("Mini takes almost no space yet.");
    render(null, host);
    const d = snapshot().disk;
    await openMap({ ...d, categories: d.categories.map((c) => ({ ...c, clearableBytes: 0 })) });
    expect(button("Free up")).toBeUndefined();
    expect(host.textContent).toContain("Nothing to free right now");
  });
});
