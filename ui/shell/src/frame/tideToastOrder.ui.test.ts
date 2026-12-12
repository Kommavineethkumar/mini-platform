// @vitest-environment happy-dom
// Request toasts follow the tide (command.html#tide: "Needs your OK · 2 more under it"). Without Tide the stack drew the
// three newest requests and an older one, the one nearest to lapsing, dropped out of the toasts while it still waited.
// With Tide the toasts keep the three that have waited longest, the longest-waiting in front, and the front one says how
// many more wait. Nothing here answers, snoozes, dismisses or times a request.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";

const stack = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: (p: Record<string, unknown>) => { stack.props.push(p); return null; } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const decide = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../api/client")>();
  return { ...mod, api: new Proxy(mod.api, { get: (t, k) => (k === "decide" ? decide : Reflect.get(t, k)) }) };
});

import { labTide, labTideSnooze } from "../state/labSignals";
import { dismissedRequests, pendingRequests, toasts } from "../state/store";
import { quietHeldRequests } from "../state/quietSignals";
import { clearSnoozes, snoozeRequest } from "../state/requestSnooze";
import { Toasts } from "./Overlays";
import { moreWaiting, moreWaitingText, requestToastOrder } from "./tideToastOrder";
import { CLICK_GUARD_MS } from "../state/trustModel";
import { guardArmed } from "./tideCells";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const MIN = 60_000;
/** A low-risk question made `age` ago (the host lets it lapse ten minutes after it was made). */
const ask = (id: string, age: number, summary = `Question ${id}`): ApprovalRequest => ({
  id, kind: "question", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary, risk: "low", status: "pending",
  limits: {}, createdAt: Date.now() - age, expiresAt: Date.now() - age + 10 * MIN, routedTo: "user",
  detail: { prompt: summary, choices: [{ id: "a", label: "A" }], allowText: true },
});

interface Item { id: string | number; text: string; sub?: string; dismissible?: boolean; actions?: { label: string; run: () => void }[] }
let root: HTMLElement;
const items = () => must(stack.props.at(-1), "toast stack props").items as Item[];
/** The request toasts in stack order: the last is the front of the stack. */
const reqs = () => items().filter((t) => typeof t.id === "string" && t.id.startsWith("req:"));
const ids = () => reqs().map((t) => String(t.id).slice(4));
const front = () => must(reqs().at(-1), "front request toast");
const draw = () => act(() => { render(h(Toasts, {}), root); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
  stack.props = [];
  toasts.value = [];
  pendingRequests.value = [];
  dismissedRequests.value = new Set();
  quietHeldRequests.value = new Set();
  clearSnoozes();
  decide.mockReset();
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labTide.value = false; labTideSnooze.value = false;
  pendingRequests.value = [];
  quietHeldRequests.value = new Set();
  clearSnoozes();
  vi.useRealTimers();
});

describe("the order, the rules", () => {
  const at = (id: string, createdAt: number) => ({ id, createdAt });
  const list = [at("a", 100), at("b", 200), at("c", 300), at("d", 400)];
  it("without Tide: the newest three, the newest last (in front)", () => {
    expect(requestToastOrder(list, false).map((r) => r.id)).toEqual(["b", "c", "d"]);
  });
  it("with Tide: the three that waited longest, the longest-waiting last (in front)", () => {
    expect(requestToastOrder(list, true).map((r) => r.id)).toEqual(["c", "b", "a"]);
    // Arrival order does not matter, only when each was made; seconds and milliseconds read alike.
    expect(requestToastOrder([at("d", 400_000), at("a", 100), at("c", 300_000), at("b", 200)], true).map((r) => r.id)).toEqual(["c", "b", "a"]);
    // Made at the same moment: they keep their arrival order.
    expect(requestToastOrder([at("x", 5), at("y", 5)], true).map((r) => r.id)).toEqual(["y", "x"]);
    expect(requestToastOrder([], true)).toEqual([]);
  });
  it("counts every other request still waiting that Quiet hour or Focus does not hold", () => {
    const p = [{ id: "a", status: "pending" }, { id: "b", status: "pending" }, { id: "c", status: "allowed" }, { id: "d", status: "pending" }] as const;
    expect(moreWaiting(p, new Set(), "a")).toBe(2);
    expect(moreWaiting(p, new Set(["d"]), "a")).toBe(1);
    expect(moreWaitingText(0)).toBe("");
    expect(moreWaitingText(1)).toBe("1 more waiting");
    expect(moreWaitingText(4)).toBe("4 more waiting");
  });
});

describe("request toasts under Tide", () => {
  it("without Tide the newest three show and no count is added", () => {
    pendingRequests.value = [ask("r1", 8 * MIN), ask("r2", 6 * MIN), ask("r3", 4 * MIN), ask("r4", 2 * MIN)];
    draw();
    expect(ids()).toEqual(["r2", "r3", "r4"]);
    expect(reqs().some((t) => t.sub?.includes("more waiting"))).toBe(false);
  });

  it("the one nearest to lapsing keeps its toast, in front, and says how many more wait", () => {
    labTide.value = true;
    pendingRequests.value = [ask("r1", 8 * MIN), ask("r2", 6 * MIN), ask("r3", 4 * MIN), ask("r4", 2 * MIN)];
    draw();
    expect(ids()).toEqual(["r3", "r2", "r1"]);
    expect(front().sub).toMatch(/ · 3 more waiting$/);
    // Only the front one carries the count; the others keep their own line.
    expect(reqs().filter((t) => t.sub?.includes("more waiting"))).toHaveLength(1);
    // Nothing was answered or put away by the new order.
    expect(decide).not.toHaveBeenCalled();
    expect(dismissedRequests.value.size).toBe(0);
  });

  it("a request whose toast was closed is still counted, since it still waits", () => {
    labTide.value = true;
    pendingRequests.value = [ask("r1", 8 * MIN), ask("r2", 6 * MIN)];
    draw();
    act(() => { (must(stack.props.at(-1), "props").onDismiss as (id: string, reason: string) => void)("req:r1", "close"); });
    draw();
    expect(ids()).toEqual(["r2"]);
    expect(front().sub).toMatch(/ · 1 more waiting$/);
    expect(decide).not.toHaveBeenCalled();
  });

  it("a request that arrives later sits behind and raises the count; the front stays where it was", () => {
    labTide.value = true;
    pendingRequests.value = [ask("r1", 3 * MIN)];
    draw();
    expect(ids()).toEqual(["r1"]);
    expect(front().sub).not.toMatch(/more waiting/);
    pendingRequests.value = [...pendingRequests.value, ask("r2", 0)];
    draw();
    expect(ids()).toEqual(["r2", "r1"]);
    expect(front().sub).toMatch(/ · 1 more waiting$/);
  });

  it("a newer request arriving behind does not move the front one, so its click guard is not started again", () => {
    labTide.value = true;
    pendingRequests.value = [ask("r1", 3 * MIN)];
    draw();
    act(() => { vi.advanceTimersByTime(CLICK_GUARD_MS); });
    draw();
    expect(guardArmed("r1")).toBe(true);
    pendingRequests.value = [...pendingRequests.value, ask("r2", 0)];
    draw();
    expect(guardArmed("r1")).toBe(true);
    // The newcomer behind it starts its own guard.
    expect(guardArmed("r2")).toBe(false);
  });

  it("once the front one is answered elsewhere, the next longest-waiting comes to the front", () => {
    labTide.value = true;
    pendingRequests.value = [ask("r1", 8 * MIN), ask("r2", 6 * MIN), ask("r3", 4 * MIN), ask("r4", 2 * MIN)];
    draw();
    pendingRequests.value = pendingRequests.value.filter((r) => r.id !== "r1");
    draw();
    expect(ids()).toEqual(["r4", "r3", "r2"]);
    expect(front().sub).toMatch(/ · 2 more waiting$/);
  });

  it("counts a snoozed request as still waiting, but not one Quiet hour holds", () => {
    labTide.value = true; labTideSnooze.value = true;
    pendingRequests.value = [ask("r1", 5 * MIN), ask("r2", 3 * MIN), ask("r3", MIN)];
    snoozeRequest("r1", ["r1", "r2", "r3"], Date.now(), pendingRequests.value[0]?.expiresAt);
    quietHeldRequests.value = new Set(["r3"]);
    draw();
    // r1 is snoozed (no toast) and r3 is held: only r2 shows, and it says one more (r1) still waits.
    expect(ids()).toEqual(["r2"]);
    expect(front().sub).toMatch(/ · 1 more waiting$/);
  });

  it("the count names none of the other requests", () => {
    labTide.value = true;
    pendingRequests.value = [ask("r1", 4 * MIN, "Push to harbour/api"), ask("r2", MIN, "Read the Q3 folder")];
    draw();
    const sub = must(front().sub, "front line");
    expect(sub).toMatch(/1 more waiting$/);
    expect(sub).not.toMatch(/Q3/);
  });
});
