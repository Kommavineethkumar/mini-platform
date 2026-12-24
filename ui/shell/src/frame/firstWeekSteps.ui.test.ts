// @vitest-environment happy-dom
// First-week steps that do something at once (frame/firstWeekSteps.ts): each is suggested only while it is true, and pressing the
// bar's row does it.
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import "./AppFrame";
import { api, bootstrap } from "../api/client";
import { USEFUL_STEPS } from "./firstWeekSteps";
import { FIRST_WEEK_DO, FIRST_WEEK_SKIP, firstWeekPaletteCommands, runFirstWeekCommand } from "./firstWeekCommands";
import { hintMemory } from "../state/firstHints";
import { refreshWeek, resetFirstWeekForTest, theWeekStep, wireFirstWeek } from "../state/firstWeek";
import { launcher, wireLauncher } from "../state/launcher";
import { resetMomentsForTest, wireMoments } from "../state/moments";
import { resetOpenAppsForTest, wireOpenApps } from "../state/openApps";
import { savedLayouts } from "../state/savedLayouts";
import { emptyLayout } from "../state/layout";
import { apps, boot, contexts, layout, onboarded, openView, winW } from "../state/store";

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name, entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "providers").mockResolvedValue([{ id: "p" }] as never);
  vi.spyOn(api, "acpRegistrations").mockResolvedValue([]);
  localStorage.clear(); hintMemory.value = { seen: [], off: false };
  boot.value = { state: "ready" }; onboarded.value = true; winW.value = 1400;
  contexts.value = { local: [{ id: "w", name: "W" }], accounts: [], active: { workspace: "w" } } as never;
  apps.value = [["b.browser", "Browser"], ["b.notes", "Notes"], ["b.dash", "Dashboard"], ["b.files", "Files"], ["b.reader", "Reader"]].map(([id = "", name = ""]) => app(id, name));
  layout.value = emptyLayout(); savedLayouts.value = []; launcher.replacePinned(null);
  resetOpenAppsForTest(); wireOpenApps(); wireLauncher(); resetMomentsForTest(); wireMoments(() => {});
  resetFirstWeekForTest(); wireFirstWeek(() => false, USEFUL_STEPS);
});
afterEach(() => { resetMomentsForTest(); resetOpenAppsForTest(); resetFirstWeekForTest(); vi.restoreAllMocks(); });

describe("the useful steps", () => {
  it("wait until there is something to do, then lead from one to the next", async () => {
    await refreshWeek();
    expect(theWeekStep.value).toBeNull();
    openView({ appId: "b.reader" });
    await refreshWeek();
    expect(theWeekStep.value).toBeNull();
    openView({ appId: "b.notes" });
    await refreshWeek();
    expect(firstWeekPaletteCommands()[0]?.title).toBe("Put two apps side by side");
    expect(runFirstWeekCommand(FIRST_WEEK_DO)).toBe(true);
    expect(layout.value.items.map((i) => i.appId)).toEqual(["b.notes", "b.reader"]);
    await refreshWeek();
    expect(theWeekStep.value).toBe("arrangement");
    runFirstWeekCommand(FIRST_WEEK_DO);
    expect(savedLayouts.value).toMatchObject([{ name: "Notes + Reader", pinned: true }]);
    openView({ appId: "b.dash" });
    await refreshWeek();
    expect(theWeekStep.value).toBe("pin");
    runFirstWeekCommand(FIRST_WEEK_DO);
    expect(launcher.pinned.value?.slice(0, 3)).toEqual(launcher.recent.value.slice(0, 3));
    expect(launcher.pinned.value?.slice(0, 4)).toContain("b.reader");
    await refreshWeek();
    expect(theWeekStep.value).toBeNull();
  });
  it("Not now puts one off for good, and one the person already did is never suggested", async () => {
    openView({ appId: "b.reader" }); openView({ appId: "b.notes" });
    await refreshWeek();
    expect(theWeekStep.value).toBe("beside");
    runFirstWeekCommand(FIRST_WEEK_SKIP);
    await refreshWeek();
    expect(theWeekStep.value).not.toBe("beside");
    resetFirstWeekForTest(); localStorage.removeItem("mini.firstWeek.v1"); wireFirstWeek(() => false, USEFUL_STEPS);
    openView({ appId: "b.reader", placement: "beside" });
    layout.value = { ...emptyLayout(), items: layout.value.items.slice(0, 1) };
    await refreshWeek();
    expect(theWeekStep.value).not.toBe("beside");
  });
});
