// @vitest-environment happy-dom
// "Open board" on a computer that does not have the Board app yet: it says which app, with the way to get it.
import { afterEach, expect, it, vi } from "vitest";
import type { Session } from "./session";

const fx = vi.hoisted(() => ({ appsAt: vi.fn(), openView: vi.fn(), toast: vi.fn() }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), appsAt: fx.appsAt, mini: { ui: { openView: fx.openView } } }));
vi.mock("./kitx", async (orig) => ({ ...(await orig<typeof import("./kitx")>()), toast: fx.toast }));
const { openBoard, TEAMBOARD_APP } = await import("./sections/Projects");

const s = { account: "acct", org: { id: "org_1" } } as unknown as Session;
const where = { workspaceId: "ws1", projectId: "p1" };
const context = { account: "acct", org: "org_1", workspace: "acct/ws1", project: "p1" };
afterEach(() => { vi.resetAllMocks(); });

it("opens the board where it is installed, and where Mini cannot say", async () => {
  fx.appsAt.mockResolvedValueOnce([{ id: TEAMBOARD_APP, name: "Board", enabled: true }]).mockRejectedValueOnce(new Error("offline"));
  await openBoard(s, where);
  await openBoard(s, where);
  expect(fx.appsAt).toHaveBeenCalledWith(context);
  expect(fx.openView.mock.calls.map(([v]) => [v.app, v.context])).toEqual([[TEAMBOARD_APP, context], [TEAMBOARD_APP, context]]);
  expect(fx.toast).not.toHaveBeenCalled();
});

it.each([
  ["missing", [], "The Board app is not installed yet.", "Get Board", { tab: "apps", show: "dev.mini.teamboard" }],
  ["turned off", [{ id: "dev.mini.teamboard", name: "Board", enabled: false }], "The Board app is turned off here.", "Show it in the Library", { appId: "dev.mini.teamboard" }],
])("names the app when it is %s, and leads to it in the Library", async (_how, apps, words, label, params) => {
  fx.appsAt.mockResolvedValue(apps);
  await openBoard(s, where);
  expect(fx.openView).not.toHaveBeenCalled();
  expect(fx.toast).toHaveBeenCalledWith(words, "error", expect.objectContaining({ label }));
  fx.toast.mock.calls[0]?.[2].run();
  expect(fx.openView).toHaveBeenCalledWith({ app: "core", view: "library", params });
});
