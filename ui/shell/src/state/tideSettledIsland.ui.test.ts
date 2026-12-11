// @vitest-environment happy-dom
// Tide (command.html#tide): the settled line in the Island app (LABS-BUILT round fifty, "Not built: the line in the Island
// app"). The lines the shell's own island card keeps for a request settled away from this window (answered on the phone, by
// an admin, or lapsed) also reach the Island app as quiet, ended entries with no buttons, last in its list. Its open only goes
// to the request on the Requests page and its close only forgets the line; nothing is answered, sent or snoozed. While someone
// else may be looking it says only where the request was settled.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effect } from "@preact/signals";
import type { ApprovalRequest } from "@mini/types";
import { parseIslandState } from "@mini/sdk/island";

const nav = vi.hoisted(() => vi.fn());
vi.mock("./store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./store")>();
  return { ...mod, navigate: nav };
});
const pages = vi.hoisted(() => ({ list: [{ id: "requests" }] as { id: string }[] }));
vi.mock("./pages", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./pages")>();
  return { ...mod, getPages: () => pages.list };
});

import { labGlance, labTide } from "./labSignals";
import { glanceManual } from "./glanceSafeStore";
import { pendingRequests } from "./store";
import { SETTLED_KEEP_MS, clearSettled, noteSettled, settledLines, type SettledLine } from "./tideSettled";
import { SETTLED_APP, islandSettled, routeSettled, settledActivities, settledIdOf, settledKey, watchSettledExpiry } from "./tideSettledIsland";

const MIN = 60_000;
const T0 = Date.parse("2026-12-11T10:00:00Z");
const line = (over: Partial<SettledLine> = {}): SettledLine => ({
  id: "req_1", text: "You allowed a request from Release bot on your phone: git push to harbour/api.",
  short: "A request was answered on your phone.", icon: "check", how: "phone", at: T0, ...over,
});
const waiting = (id: string) => ({
  id, kind: "action", actor: { kind: "app", appId: "dev.release.bot" }, summary: "git push", risk: "medium", status: "pending",
  limits: {}, createdAt: T0 - MIN, expiresAt: T0 + 9 * MIN, routedTo: "user", detail: {},
}) as unknown as ApprovalRequest;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  labTide.value = true;
  labGlance.value = false;
  glanceManual.value = "you";
  pages.list = [{ id: "requests" }];
  nav.mockClear();
});
afterEach(() => {
  clearSettled();
  pendingRequests.value = [];
  labTide.value = false;
  labGlance.value = false;
  glanceManual.value = "you";
  vi.useRealTimers();
});

describe("settled lines as Island app entries", () => {
  it("are quiet, ended, Mini's own and carry no buttons", () => {
    const [a] = settledActivities([line()], new Set(), T0, false);
    expect(a).toMatchObject({
      key: settledKey("req_1"), appId: SETTLED_APP, appName: "Mini", kind: "generic", priority: "low", icon: "check", tint: "ok",
      title: "You allowed a request from Release bot on your phone: git push to harbour/api.", endedAt: T0, stale: false,
    });
    if (!a) throw new Error("missing settled entry");
    expect(a.actions).toBeUndefined();
    expect(settledIdOf(a.key)).toBe("req_1");
    expect(a.key.endsWith("/@island")).toBe(false);
  });

  it("tint by how it ended, newest first, and say only where while someone else may be looking", () => {
    const list = [line({ id: "b", icon: "clock", how: "lapsed", at: T0 }), line({ id: "a", icon: "x", how: "org", at: T0 - MIN })];
    const out = settledActivities(list, new Set(), T0, true);
    expect(out.map((a) => [settledIdOf(a.key), a.tint])).toEqual([["b", "warn"], ["a", "danger"]]);
    expect(out.every((a) => a.title === "A request was answered on your phone.")).toBe(true);
  });

  it("leave out lines past their 15 minutes and requests that are waiting again", () => {
    const list = [line({ id: "old", at: T0 - SETTLED_KEEP_MS }), line({ id: "again" }), line({ id: "kept" })];
    expect(settledActivities(list, new Set(["again"]), T0, false).map((a) => settledIdOf(a.key))).toEqual(["kept"]);
  });

  it("pass the Island app's own check of the list", () => {
    const items = settledActivities([line()], new Set(), T0, false);
    expect(parseIslandState({ v: 1, now: T0, items, reduceMotion: false, hold: false })?.items).toHaveLength(1);
  });

  it("follow Tide, the waiting requests and Glance", () => {
    noteSettled(line());
    expect(islandSettled().map((a) => a.title)).toEqual([line().text]);
    pendingRequests.value = [waiting("req_1")];
    expect(islandSettled()).toEqual([]);
    pendingRequests.value = [];
    labGlance.value = true;
    glanceManual.value = "beside";
    expect(islandSettled().map((a) => a.title)).toEqual([line().short]);
    labTide.value = false;
    expect(islandSettled()).toEqual([]);
  });

  it("run out on their own: the watcher wakes when the oldest line's time is up", () => {
    const stop = watchSettledExpiry();
    noteSettled(line({ id: "a", at: T0 - 14 * MIN }));
    noteSettled(line({ id: "b", at: T0 }));
    const seen: (string | null)[][] = [];
    const stopRead = effect(() => { seen.push(islandSettled().map((a) => settledIdOf(a.key))); });
    expect(seen.at(-1)).toEqual(["b", "a"]);
    vi.advanceTimersByTime(MIN + 100);
    expect(seen.at(-1)).toEqual(["b"]);
    vi.advanceTimersByTime(14 * MIN);
    expect(seen.at(-1)).toEqual([]);
    stopRead();
    stop();
  });
});

describe("what the Island app reports for a settled entry", () => {
  it("is not a settled entry: routed as before", () => {
    expect(routeSettled("dismiss", "core.requests/@island")).toBeNull();
    expect(routeSettled("open", "dev.release.bot/run-1")).toBeNull();
    expect(routeSettled("open", "core.requests/tide.settled:")).toBeNull();
  });

  it("close only forgets the line", () => {
    noteSettled(line());
    expect(routeSettled("dismiss", settledKey("req_1"))).toBe("ok");
    expect(settledLines.value).toEqual([]);
    expect(nav).not.toHaveBeenCalled();
  });

  it("open goes to the request on the Requests page, and does nothing without that page", () => {
    noteSettled(line());
    expect(routeSettled("open", settledKey("req_1"))).toBe("ok");
    expect(nav).toHaveBeenCalledWith("requests/req_1");
    expect(settledLines.value).toHaveLength(1);
    nav.mockClear();
    pages.list = [];
    expect(routeSettled("open", settledKey("req_1"))).toBe("ignored");
    expect(nav).not.toHaveBeenCalled();
  });

  it("does nothing once Tide is off, the line is gone or has run out, or for an action", () => {
    noteSettled(line());
    expect(routeSettled("action", settledKey("req_1"))).toBe("ignored");
    labTide.value = false;
    expect(routeSettled("open", settledKey("req_1"))).toBe("ignored");
    expect(routeSettled("dismiss", settledKey("req_1"))).toBe("ignored");
    labTide.value = true;
    expect(routeSettled("open", settledKey("req_2"))).toBe("ignored");
    expect(routeSettled("dismiss", settledKey("req_1"), T0 + SETTLED_KEEP_MS)).toBe("ignored");
    expect(settledLines.value).toHaveLength(1);
    expect(nav).not.toHaveBeenCalled();
  });
});
