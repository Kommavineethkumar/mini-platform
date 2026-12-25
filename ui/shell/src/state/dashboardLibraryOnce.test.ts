// A Dashboard that opens asks for the Library's widgets twice (its hello, and when its shelf comes on screen). The catalogue is
// large, so one read answers both, and the first screen goes before it.
import { expect, it, vi } from "vitest";

const later: (() => unknown)[] = [], sent: unknown[] = [];
const api = { widgets: vi.fn(async () => []), catalog: vi.fn(async () => []) };
vi.mock("./firstScreen", () => ({ afterFirstScreen: (job: () => unknown) => { later.push(job); } }));
vi.mock("../api/client", () => ({ get api() { return api; } }));
vi.mock("../frame/bridge", () => ({ broadcast: (m: unknown) => { sent.push(m); } }));
vi.mock("./store", () => ({ apps: { peek: () => [] }, openCore: vi.fn(), failToast: vi.fn(), toast: vi.fn() }));
vi.mock("./widgets", () => ({ DASHBOARD_APP: "dev.mini.dashboard", placeWidget: vi.fn() }));

it("reads the catalogue once for a Dashboard that opens, after the first screen", async () => {
  const { postLibraryToDashboard } = await import("./dashboardCatalog");
  const both = Promise.all([postLibraryToDashboard(), postLibraryToDashboard()]);
  await Promise.resolve();
  expect(api.catalog).not.toHaveBeenCalled();
  for (const job of later.splice(0)) await job();
  await both;
  expect([api.catalog.mock.calls.length, api.widgets.mock.calls.length, sent.length]).toEqual([1, 1, 1]);
  await postLibraryToDashboard(); // what was read a moment ago is sent again without a read
  expect([api.catalog.mock.calls.length, sent.length]).toEqual([1, 2]);
});
