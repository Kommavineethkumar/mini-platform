// @vitest-environment happy-dom
// Something done in Mini's own screens that belongs to an app goes to the view the person sees, not to one out of sight.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InstalledApp } from "@mini/types";
import * as bridge from "./bridge";
import { appCommand } from "./appCommand";
import { apps, contexts, focusedId, layout, winW } from "../state/store";
import { visibleFrames } from "../state/frames";

const appId = "dev.mini.reader";
const app = { id: appId, enabled: true, manifest: { name: "Reader", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }, { id: "side", slots: ["pane"] }], actions: [] } } as unknown as InstalledApp;
let frames: ReturnType<typeof bridge.registerFrame>[] = [];
let asked: string[] = [];
const pane = (id: string, viewId = "main") => ({ id, appId, viewId, slot: "pane" as const });
const show = (mode: 1 | 2 | 3, items: ReturnType<typeof pane>[], shown: string[], focus: string | null = null) => {
  layout.value = { mode, items };
  frames = items.map((i) => {
    const r = bridge.registerFrame({ itemId: i.id, appId: i.appId, hostOrigin: "http://localhost", win: { postMessage: vi.fn() } as unknown as Window, handler: vi.fn() });
    bridge.markReady(r.ctx);
    return r;
  });
  visibleFrames.value = new Set(shown);
  focusedId.value = focus;
};

beforeEach(() => {
  apps.value = [app]; winW.value = 1600; asked = [];
  contexts.value = { active: { workspace: "local:a" }, local: [], accounts: [] } as never;
  vi.spyOn(bridge, "callFrame").mockImplementation(async (ctx) => { asked.push(ctx.itemId); return { output: "taken" }; });
});
afterEach(() => { for (const f of frames) f.unregister(); frames = []; visibleFrames.value = new Set(); focusedId.value = null; vi.restoreAllMocks(); });

it("goes to the view on screen, not to one opened before it that is behind the column", async () => {
  show(1, [pane("behind1"), pane("shown1")], ["shown1"]); // frames are registered in the order they were opened
  expect(await appCommand(appId, "status.click")).toBe("taken");
  expect(asked).toEqual(["shown1"]);
});

it("goes to a second kind of view on screen before a main view out of sight, and on to that one when it does not take it", async () => {
  show(1, [pane("main1"), pane("side1", "side")], ["side1"]);
  vi.mocked(bridge.callFrame).mockImplementation(async (ctx) => { asked.push(ctx.itemId); return ctx.itemId === "side1" ? { error: { code: "not_found", message: "This view does not handle x." } } : { output: "main" }; });
  expect(await appCommand(appId, "status.click")).toBe("main");
  expect(asked).toEqual(["side1", "main1"]);
});

it("of two views on screen, goes to the one with focus, or that had it last", async () => {
  show(3, [pane("a1"), pane("b1"), { ...pane("other"), appId: "dev.mini.notes" }], ["a1", "b1", "other"], "b1");
  await appCommand(appId, "status.click");
  focusedId.value = "other";
  await appCommand(appId, "status.click");
  expect(asked).toEqual(["b1", "b1"]);
});

it("with none on screen, goes to the one used last", async () => {
  show(1, [pane("a2"), pane("b2"), pane("c2")], []);
  focusedId.value = "b2"; focusedId.value = "a2"; focusedId.value = "c2"; focusedId.value = "b2"; focusedId.value = null;
  await appCommand(appId, "status.click");
  expect(asked).toEqual(["b2"]);
});
