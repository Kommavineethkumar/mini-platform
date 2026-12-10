// @vitest-environment happy-dom
// Tide (command.html#tide) and a request's expiry. CRITIQUE.md: "A request that expires in 4:52 ... can be snoozed". The
// host lets a request lapse ten minutes after it was made, so a plain ten-minute snooze hid every request until it had
// lapsed, unanswered. A snooze now ends two minutes before the request expires and says how long it is ("Snooze 6 min");
// with less than a minute of snooze left it is not offered, so the request stays in view. Under Tide a request's toast
// says when it expires once that is near. Nothing here answers, hides or dismisses a request.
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
import { dismissedRequests, islandOpen, pendingRequests, toasts } from "../state/store";
import { REQUEST_SNOOZE_MS, SNOOZE_LEAD_MS, clearSnoozes, expiryText, snoozeEnd, snoozeLabel, snoozeRequest, snoozeState, snoozedRequests } from "../state/requestSnooze";
import { Toasts } from "./Overlays";
import { IslandCard } from "./Island";
import { presenter } from "../state/islandWire";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const MIN = 60_000;
/** A question made `age` ago that lapses `ttl` after it was made (the host's is ten minutes). */
const ask = (age: number, ttl = 10 * MIN): ApprovalRequest => ({
  id: "req_1", kind: "question", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Which day works?", risk: "low", status: "pending",
  limits: {}, createdAt: Date.now() - age, expiresAt: Date.now() - age + ttl, routedTo: "user",
  detail: { prompt: "Which day works?", choices: [{ id: "tue", label: "Tuesday" }], allowText: true },
});

interface Item { id: string | number; text: string; sub?: string; dismissible?: boolean; actions?: { label: string; kind?: string; run: () => void }[] }
let root: HTMLElement;
const items = () => must(stack.props.at(-1), "toast stack props").items as Item[];
const req = () => items().find((t) => t.id === "req:req_1");
const labels = () => must(req(), "request toast").actions?.map((a) => a.label);
const draw = () => act(() => { render(h(Toasts, {}), root); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-09T10:00:00Z"));
  stack.props = [];
  toasts.value = [];
  pendingRequests.value = [];
  dismissedRequests.value = new Set();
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
  clearSnoozes();
  vi.useRealTimers();
});

describe("snooze and expiry, the rules", () => {
  const now = Date.parse("2026-12-09T10:00:00Z");
  it("a snooze ends two minutes before the request expires, never later than the full snooze", () => {
    expect(snoozeEnd(now, now + 60 * MIN)).toBe(now + REQUEST_SNOOZE_MS);
    expect(snoozeEnd(now, now + 9 * MIN)).toBe(now + 9 * MIN - SNOOZE_LEAD_MS);
    expect(snoozeEnd(now, null)).toBe(now + REQUEST_SNOOZE_MS);
    // Host times in seconds are read as seconds.
    expect(snoozeEnd(now, (now + 9 * MIN) / 1000)).toBe(now + 7 * MIN);
  });
  it("is not offered with less than a minute of it left, nor once the request has expired", () => {
    expect(snoozeEnd(now, now + 3 * MIN)).toBe(now + MIN);
    expect(snoozeEnd(now, now + 3 * MIN - 1)).toBeNull();
    expect(snoozeEnd(now, now - MIN)).toBeNull();
  });
  it("its button says how long when the expiry cuts it short", () => {
    expect(snoozeLabel(now, now + 60 * MIN)).toBe("Snooze");
    expect(snoozeLabel(now, now + 8 * MIN + 30_000)).toBe("Snooze 6 min");
    expect(snoozeLabel(now, now + 2 * MIN)).toBeNull();
  });
  it("says when a request expires only once that is near", () => {
    expect(expiryText(now, now + 6 * MIN)).toBeUndefined();
    expect(expiryText(now, now + 4 * MIN + 30_000)).toBe("expires in 4 min");
    expect(expiryText(now, now + 20_000)).toBe("expires in under a minute");
    expect(expiryText(now, now - 1)).toBeUndefined();
    expect(expiryText(now, undefined)).toBeUndefined();
  });
  it("a snooze that would run too close to the expiry changes nothing", () => {
    expect(snoozeRequest("req_1", ["req_1"], now, now + 2 * MIN)).toBe(false);
    expect(snoozedRequests.value.size).toBe(0);
    expect(snoozeRequest("req_1", ["req_1"], now, now + 9 * MIN)).toBe(true);
    expect(snoozedRequests.value.get("req_1")).toBe(now + 7 * MIN);
  });
});

describe("a request's toast under Tide", () => {
  it("Snooze is cut short by the request's expiry, and the request is raised again before it lapses", () => {
    labTide.value = true; labTideSnooze.value = true;
    // One minute old, as the host makes them: it lapses in nine minutes.
    pendingRequests.value = [ask(MIN)];
    draw();
    expect(labels()).toEqual(["Snooze 7 min", "Answer"]);
    act(() => { must(must(req(), "request toast").actions?.[0], "Snooze").run(); });
    draw();
    expect(req()).toBeUndefined();
    expect(decide).not.toHaveBeenCalled();
    expect(dismissedRequests.value.size).toBe(0);
    wait(7 * MIN);
    draw();
    // Back with two minutes to go, and saying so. Not enough time is left for another snooze.
    expect(snoozeState("req_1")).toBe("due");
    expect(req()?.sub).toMatch(/· waiting 8 min · expires in 2 min$/);
    expect(labels()).toEqual(["Answer"]);
    expect(req()?.dismissible).toBe(false);
  });

  it("Tide alone: the toast says when the request expires once near, and the clock moves it without a redraw from outside", () => {
    labTide.value = true;
    pendingRequests.value = [ask(0)];
    draw();
    expect(req()?.sub).not.toMatch(/expires/);
    expect(labels()).toEqual(["Answer"]);
    // Five minutes on, the wake set for the window draws it; then the 30 s clock keeps it current.
    wait(5 * MIN + 100);
    expect(req()?.sub).toMatch(/· expires in 4 min$/);
    wait(2 * MIN);
    expect(req()?.sub).toMatch(/· expires in 2 min$/);
    expect(req()?.sub).not.toMatch(/waiting/);
  });

  it("Tide off: no expiry line and no clock", () => {
    pendingRequests.value = [ask(8 * MIN)];
    const base = vi.getTimerCount();
    draw();
    expect(req()?.sub).not.toMatch(/expires/);
    expect(vi.getTimerCount()).toBe(base);
  });

  it("the island's Snooze follows the same rule, and is not offered when the request expires too soon", () => {
    labTide.value = true; labTideSnooze.value = true;
    presenter.value = "builtin";
    const card = document.createElement("div");
    document.body.appendChild(card);
    const buttons = () => [...card.querySelectorAll("button")].map((b) => b.textContent);
    pendingRequests.value = [ask(2 * MIN)];
    islandOpen.value = true;
    act(() => { render(h(IslandCard, {}), card); });
    expect(buttons()).toContain("Snooze 6 min");
    act(() => { must([...card.querySelectorAll("button")].find((b) => b.textContent === "Snooze 6 min"), "Snooze button").click(); });
    expect(snoozedRequests.value.get("req_1")).toBe(Date.now() + 6 * MIN);
    // Too close to its expiry: no Snooze and no Not now; Review is still there.
    clearSnoozes();
    pendingRequests.value = [ask(8 * MIN)];
    islandOpen.value = true;
    act(() => { render(h(IslandCard, {}), card); });
    expect(buttons().some((b) => b?.startsWith("Snooze"))).toBe(false);
    expect(buttons()).not.toContain("Not now");
    expect(buttons()).toContain("Review");
    act(() => { render(null, card); });
    card.remove();
    islandOpen.value = false;
  });
});
