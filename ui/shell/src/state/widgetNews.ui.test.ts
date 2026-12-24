// @vitest-environment happy-dom
// A teammate's change shows in the widgets that are on screen: the host's word of it (`portal.invalidate`) reads that app's widgets again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { eventTaps } from "./store";
import { NEWS_GAP_MS } from "./widgetNews";
import { unwatchWidgets, watchWidgets, wireWidgets } from "./widgets";

const BOARD = "dev.mini.teamboard";
let visibility: DocumentVisibilityState = "visible";
const show = (v: DocumentVisibilityState) => { visibility = v; document.dispatchEvent(new Event("visibilitychange")); };
const tell = (e: Record<string, unknown>) => { for (const tap of eventTaps) tap({ type: "portal.invalidate", at: 1, account: "a", scopes: ["tasks"], ...e } as unknown as MiniEvent); };
/** What was read past the host's cache, by widget. */
let forced: string[] = [], clock = Date.now();

beforeEach(async () => {
  vi.useFakeTimers();
  clock += 60_000;
  vi.setSystemTime(clock);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 } as never);
  vi.spyOn(api, "widgetRead").mockImplementation((async (app: string, widget: string, _input: unknown, force?: boolean) => {
    if (force) forced.push(widget);
    return { key: `${app}/${widget}/{}`, appId: app, widget, status: "ok", data: { kind: "empty" }, updatedAt: 1, refreshSec: 300, effectiveRefreshSec: 300, throttled: false, visible: true };
  }) as never);
  wireWidgets();
  await watchWidgets("sidebar", [{ app: BOARD, widget: "my-open" }, { app: BOARD, widget: "due-soon" }, { app: "dev.mini.notes", widget: "recent" }]);
  forced = [];
});
afterEach(async () => { visibility = "visible"; await unwatchWidgets("sidebar"); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("news from the team", () => {
  it("reads the app's widgets that are on screen, once for several changes, and no other app's", async () => {
    tell({ appId: BOARD }); tell({ appId: BOARD }); tell({});
    await vi.advanceTimersByTimeAsync(600);
    expect(forced).toEqual(["my-open", "due-soon"]);
  });
  it("goes on at a measured pace while the team goes on, and does not miss the last change", async () => {
    for (let i = 0; i < 20; i++) { tell({ appId: BOARD }); await vi.advanceTimersByTimeAsync(NEWS_GAP_MS / 10); }
    await vi.advanceTimersByTimeAsync(NEWS_GAP_MS);
    expect(forced.filter((w) => w === "my-open").length).toBeLessThanOrEqual(4);
    forced = [];
    await vi.advanceTimersByTimeAsync(NEWS_GAP_MS);
    tell({ appId: BOARD });
    await vi.advanceTimersByTimeAsync(600);
    expect(forced).toEqual(["my-open", "due-soon"]);
  });
  it("costs nothing in a hidden window, and is read when that is shown", async () => {
    show("hidden");
    tell({ appId: BOARD });
    await vi.advanceTimersByTimeAsync(600);
    expect(forced).toEqual([]);
    show("visible");
    await vi.advanceTimersByTimeAsync(1);
    expect(forced).toEqual(["my-open", "due-soon"]);
  });
});
