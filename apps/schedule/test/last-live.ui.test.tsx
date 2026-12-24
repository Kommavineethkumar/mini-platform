// @vitest-environment happy-dom
// When this computer last had the team's schedule up to date is kept, for the answers other apps get (liveKey.ts).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, lab, root, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { liveKey } from "../src/liveKey";

const NOW = new Date(2024, 1, 7, 9).getTime(), HOUR = 3_600_000;
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); };
const kept = () => lab.kv.get(liveKey(String(lab.shared.scope.key)));
/** The clock of these tests moves a little by itself while they wait. */
const near = (at: number) => { const v = kept(); return typeof v === "number" && v >= at && v < at + 60_000; };
beforeEach(() => setUp(NOW));
afterEach(tearDown);

it("keeps the time while the team's schedule is live, and once more on leaving", async () => {
  await start();
  await vi.waitFor(() => expect(near(NOW)).toBe(true));
  vi.setSystemTime(NOW + HOUR);
  await act(async () => render(null, root));
  expect(near(NOW + HOUR)).toBe(true);
});

it("keeps none while it cannot be reached", async () => {
  lab.shared.status = "offline";
  await start();
  await act(async () => render(null, root));
  expect(kept()).toBeUndefined();
});
