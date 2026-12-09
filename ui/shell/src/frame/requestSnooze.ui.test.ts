// @vitest-environment happy-dom
// Tide (command.html#tide): "A request that needs your OK is different: it can never be swiped away. It can only be
// answered or snoozed, with its wait shown." With the lab on, a request's toast is not dismissible, offers Snooze beside
// its answer, and says how long it has waited; Snooze takes the toast away for ten minutes without answering anything,
// and it comes back after, however old the request is. With the lab off nothing changes.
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
import { dismissedRequests, islandEntries, islandOpen, pendingRequests, toasts } from "../state/store";
import { REQUEST_SNOOZE_MS, clearSnoozes, snoozeState, waitText } from "../state/requestSnooze";
import { Toasts } from "./Overlays";
import { IslandCard } from "./Island";
import { presenter } from "../state/islandWire";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const MIN = 60_000;
const ask = (createdAt: number): ApprovalRequest => ({
  id: "req_1", kind: "question", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Which day works?", risk: "low", status: "pending",
  limits: {}, createdAt, expiresAt: createdAt + 3_600_000, routedTo: "user",
  detail: { prompt: "Which day works?", choices: [{ id: "tue", label: "Tuesday" }], allowText: true },
});

interface Item { id: string | number; text: string; sub?: string; dismissible?: boolean; actions?: { label: string; kind?: string; run: () => void }[] }
let root: HTMLElement;
const items = () => must(stack.props.at(-1), "toast stack props").items as Item[];
const req = () => items().find((t) => t.id === "req:req_1");
const draw = () => act(() => { render(h(Toasts, {}), root); });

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

describe("waitText", () => {
  it("says the wait in plain words", () => {
    expect(waitText(20_000)).toBe("waiting under a minute");
    expect(waitText(4 * MIN + 5000)).toBe("waiting 4 min");
    expect(waitText(130 * MIN)).toBe("waiting 2 h");
  });
});

describe("approval requests under Tide", () => {
  it("lab on: the toast can't be put away, offers Snooze before its answer, and shows its wait as it grows", () => {
    labTide.value = true; labTideSnooze.value = true;
    pendingRequests.value = [ask(Date.now())];
    draw();
    const r = must(req(), "request toast");
    expect(r.dismissible).toBe(false);
    expect(r.actions?.map((a) => [a.label, a.kind])).toEqual([["Snooze", "ghost"], ["Answer", "primary"]]);
    expect(r.sub).toMatch(/· waiting under a minute$/);
    act(() => { vi.advanceTimersByTime(4 * MIN); });
    draw();
    expect(req()?.sub).toMatch(/· waiting 4 min$/);
  });

  it("Snooze takes the toast away for ten minutes without answering, then raises it again past the freshness window", () => {
    labTide.value = true; labTideSnooze.value = true;
    // Nine minutes old: without the snooze it would stop toasting in a minute (the usual freshness window).
    pendingRequests.value = [ask(Date.now() - 9 * MIN)];
    draw();
    act(() => { must(must(req(), "request toast").actions?.find((a) => a.label === "Snooze"), "Snooze action").run(); });
    draw();
    expect(req()).toBeUndefined();
    expect(snoozeState("req_1")).toBe("snoozed");
    // Nothing was answered: the request is still pending and still waits in the island.
    expect(decide).not.toHaveBeenCalled();
    expect(pendingRequests.value.map((r) => r.id)).toEqual(["req_1"]);
    expect(dismissedRequests.value.has("req_1")).toBe(false);
    expect(islandEntries.value.length).toBeGreaterThan(0);
    act(() => { vi.advanceTimersByTime(REQUEST_SNOOZE_MS - 1000); });
    draw();
    expect(req()).toBeUndefined();
    act(() => { vi.advanceTimersByTime(1000); });
    draw();
    expect(snoozeState("req_1")).toBe("due");
    expect(req()?.sub).toMatch(/· waiting 19 min$/);
    expect(req()?.dismissible).toBe(false);
  });

  it("a request nobody answered or snoozed keeps its toast past the freshness window, and an earlier Not now does not hide it", () => {
    labTide.value = true; labTideSnooze.value = true;
    pendingRequests.value = [ask(Date.now() - 25 * MIN)];
    dismissedRequests.value = new Set(["req_1"]);
    draw();
    expect(req()?.sub).toMatch(/· waiting 25 min$/);
    expect(req()?.dismissible).toBe(false);
    // The same request without the lab: too old to toast, and put away.
    labTideSnooze.value = false;
    draw();
    expect(req()).toBeUndefined();
  });

  it("the island's Not now becomes Snooze: the row stays, the toast leaves, nothing is dismissed or answered", () => {
    labTide.value = true; labTideSnooze.value = true;
    pendingRequests.value = [ask(Date.now())];
    presenter.value = "builtin";
    islandOpen.value = true;
    const card = document.createElement("div");
    document.body.appendChild(card);
    act(() => { render(h(IslandCard, {}), card); });
    const labels = () => [...card.querySelectorAll("button")].map((b) => b.textContent);
    expect(labels()).toContain("Snooze");
    expect(labels()).not.toContain("Not now");
    act(() => { must([...card.querySelectorAll("button")].find((b) => b.textContent === "Snooze"), "Snooze button").click(); });
    expect(snoozeState("req_1")).toBe("snoozed");
    expect(dismissedRequests.value.size).toBe(0);
    expect(decide).not.toHaveBeenCalled();
    draw();
    expect(req()).toBeUndefined();
    // Lab off: the island offers Not now again.
    labTideSnooze.value = false;
    islandOpen.value = true;
    act(() => { render(h(IslandCard, {}), card); });
    expect(labels()).toContain("Not now");
    expect(labels()).not.toContain("Snooze");
    act(() => { render(null, card); });
    card.remove();
    islandOpen.value = false;
  });

  it("turning the lab off forgets every snooze and leaves no timer behind", () => {
    labTide.value = true; labTideSnooze.value = true;
    pendingRequests.value = [ask(Date.now())];
    draw();
    act(() => { must(must(req(), "request toast").actions?.find((a) => a.label === "Snooze"), "Snooze action").run(); });
    draw();
    expect(req()).toBeUndefined();
    labTideSnooze.value = false;
    draw();
    expect(snoozeState("req_1")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(must(req(), "request toast").actions?.map((a) => a.label)).toEqual(["Answer"]);
  });

  it("lab off: the toast is dismissible as before, has no Snooze and no wait, and snoozes are not read", () => {
    labTide.value = true; labTideSnooze.value = true;
    pendingRequests.value = [ask(Date.now())];
    draw();
    act(() => { must(must(req(), "request toast").actions?.[0], "first action").run(); });
    labTide.value = false; labTideSnooze.value = false;
    draw();
    const r = must(req(), "request toast");
    expect("dismissible" in r).toBe(false);
    expect(r.actions?.map((a) => a.label)).toEqual(["Answer"]);
    expect(r.sub).not.toMatch(/waiting/);
  });
});
