// @vitest-environment happy-dom
// The weekly look by Recipes is under More for Limits, the one place that offers to tell the person; not while nothing may be asked.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { startAlerts } from "../src/alerts/feed";
import { startTimeline } from "../src/timeline/feed";
import { App } from "../src/ui/App";
import { fakeDeps, settle, snapshot } from "./fixtures";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));
const show = async (snap = snapshot(), watch?: (s: unknown) => void) => {
  const live = new Live(fakeDeps([snap]).deps);
  const cap = async () => ({ values: {}, schedules: [], samples: [], swapped: true }) as never, feed = startTimeline(live, { cap });
  startAlerts(feed, cap);
  await live.start();
  await import("../src/alerts/LimitsCard");
  await act(() => { render(<App mode="diagnostics" live={live} actions={{ copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(), ...(watch ? { watch } : {}) }} appVersion="1" openDiagnostics={() => {}} />, host); });
  await act(settle);
  return live;
};
const setUp = async () => {
  await act(async () => { host.querySelector<HTMLElement>('[aria-label="More for Limits"]')?.click(); await settle(); });
  const row = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent === "Get a weekly check instead…");
  if (!row) await act(async () => { host.querySelector<HTMLElement>('[aria-label="More for Limits"]')?.click(); await settle(); });
  return row;
};

it("offers to look by itself once the disk is counted, and hands over what Mini takes now", async () => {
  const watch = vi.fn(), snap = snapshot();
  const live = await show(snap, watch);
  const row = await setUp();
  await act(() => row?.click());
  expect(watch).toHaveBeenCalledWith(snap);
  // Nothing else on the page offers it as well.
  expect(host.textContent).not.toMatch(/every week|Set it up/);
  await act(() => { live.taken = "word"; live.setPaused(true); });
  expect(await setUp()).toBeUndefined();
  await show({ ...snap, disk: { ...snap.disk, scannedAt: null } }, watch);
  expect(await setUp()).toBeUndefined();
});
