// @vitest-environment happy-dom
// "Set it up…" hands the reading over to Recipes, not while nothing may be asked.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import { fakeDeps, snapshot } from "./fixtures";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));
const show = async (snap = snapshot(), watch?: (s: unknown) => void) => {
  const live = new Live(fakeDeps([snap]).deps);
  await live.start();
  await act(() => { render(<App mode="diagnostics" live={live} actions={{ copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(), ...(watch ? { watch } : {}) }} appVersion="1" openDiagnostics={() => {}} />, host); });
  return live;
};
const setUp = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Set it up…");

it("offers to look by itself once the disk is counted, and hands over what Mini takes now", async () => {
  const watch = vi.fn(), snap = snapshot();
  const live = await show(snap, watch);
  await act(() => setUp()?.click());
  expect(watch).toHaveBeenCalledWith(snap);
  await act(() => { live.taken = "word"; live.setPaused(true); });
  expect(setUp()).toBeUndefined();
  await show({ ...snap, disk: { ...snap.disk, scannedAt: null } }, watch);
  expect(setUp()).toBeUndefined();
});
