// @vitest-environment happy-dom
// Tide (command.html#tide): "an item opens in the pane that owns it", for a request on the island's card and in the Missed
// notices tray too. Round seventy gave a request's toast Go to <app>; the island card's row and the tray's row now offer
// the same button when the pane the request belongs to is on screen and not in front. Only the press moves focus and
// closes the card or tray; nothing is answered, the request keeps waiting, and Approve's guard starts again when the
// button comes or goes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../state/store")>();
  return { ...mod, refreshRequests: async () => undefined, requestAnswered: async () => undefined };
});
const decide = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../api/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../api/client")>();
  (mod.api as { decide: unknown }).decide = decide;
  return mod;
});

import { labGlance, labTide, labTideLine, labTideSnooze } from "../state/labSignals";
import { apps, clearTide, dismissedRequests, focusedId, islandOpen, layout, pendingRequests, reviewRequestId, toasts } from "../state/store";
import { glanceManual } from "../state/glanceSafeStore";
import { presenter } from "../state/islandWire";
import { toolbarStates } from "../state/toolbar";
import { clearSnoozes } from "../state/requestSnooze";
import { emptyLayout, type ShellLayout } from "../state/layout";
import { CLICK_GUARD_MS, type ApprovalCard } from "../state/trustModel";
import { IslandCard } from "./Island";
import { TideLine } from "./TideLine";

const AGENT = "dev.mini.agent";
const BROWSER = "dev.mini.browser";
const NOTES = "dev.mini.notes";
const app = (id: string, name: string) => ({
  id, enabled: true, scope: { kind: "user" },
  manifest: { name, capabilities: [], views: [{ id: "main", slots: ["pane"] }], entry: { ui: "ui/index.html" } },
}) as never;
const pane = (id: string, appId: string) => ({ id, appId, viewId: "main", slot: "pane" as const });
const three = (): ShellLayout => ({ ...emptyLayout(3), items: [pane("b1", BROWSER), pane("a1", AGENT), pane("n1", NOTES)] });

/** A low-risk card with every cell known, so the row answers in place. */
const card = (): ApprovalCard => ({
  v: 1, kind: "edit", risk: "low", riskClass: "write_local", title: "Fill the form",
  who: { kind: "agent", name: "Agent" },
  what: { text: "Type 2 fields", source: "mini" },
  where: { text: "Browser · example.com", source: "mini" },
  cost: { text: "Free", source: "mini" },
  undo: { text: "You can clear them", state: "undoable", source: "mini" },
  offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once" }],
  flags: [], routedTo: "user", expiresAt: Date.now() + 600_000,
});
/** The Agent asking to act in the Browser. */
const ask = (id: string, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "run_1", appId: AGENT }, appId: BROWSER, summary: `Fill the form ${id}`,
  detail: { card: card() }, risk: "low", status: "pending", limits: null, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  ...over,
} as ApprovalRequest);

let root: HTMLElement;
const button = (el: Element, text: string) => [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
const labels = (el: Element) => [...el.querySelectorAll<HTMLButtonElement>("button")].map((b) => b.textContent);
const press = async (b: HTMLButtonElement | undefined) => { if (!b) throw new Error("missing button"); await act(async () => { b.click(); }); };
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => setTimeout(() => f(Date.now()), 16));
  presenter.value = "builtin";
  toasts.value = [];
  clearTide();
  dismissedRequests.value = new Set();
  reviewRequestId.value = null;
  toolbarStates.value = {};
  clearSnoozes();
  decide.mockClear();
  apps.value = [app(BROWSER, "Browser"), app(AGENT, "Agent"), app(NOTES, "Notes")];
  layout.value = three();
  focusedId.value = "n1";
  labTide.value = true;
  pendingRequests.value = [ask("a")];
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  islandOpen.value = false;
  labTide.value = false; labTideLine.value = false; labTideSnooze.value = false;
  labGlance.value = false;
  glanceManual.value = "you";
  pendingRequests.value = [];
  toasts.value = [];
  toolbarStates.value = {};
  apps.value = [];
  layout.value = emptyLayout();
  focusedId.value = null;
  clearTide();
  clearSnoozes();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the island card's request row", () => {
  const draw = () => act(() => { islandOpen.value = true; render(h(IslandCard, {}), root); });
  const row = () => { const r = root.querySelector<HTMLElement>(".isl-need"); if (!r) throw new Error("missing row"); return r; };

  it("offers Go to Browser; only the press moves focus and closes the card, and nothing is answered", async () => {
    draw();
    expect(labels(row())).toEqual(["Go to Browser", "Not now", "Don't allow", "Allow once"]);
    await press(button(row(), "Go to Browser"));
    expect(focusedId.value).toBe("b1");
    expect(islandOpen.value).toBe(false);
    expect(decide).not.toHaveBeenCalled();
    expect(pendingRequests.value.map((r) => r.id)).toEqual(["a"]);
    expect(reviewRequestId.value).toBeNull();
  });

  it("goes once the pane is in front, and starts Approve's guard again when it comes or goes", async () => {
    draw();
    wait(CLICK_GUARD_MS + 10);
    expect(button(row(), "Allow once")?.disabled).toBe(false);
    act(() => { focusedId.value = "b1"; });
    expect(labels(row())).toEqual(["Not now", "Don't allow", "Allow once"]);
    expect(button(row(), "Allow once")?.disabled).toBe(true);
    await press(button(row(), "Allow once"));
    expect(decide).not.toHaveBeenCalled();
    wait(CLICK_GUARD_MS + 10);
    expect(button(row(), "Allow once")?.disabled).toBe(false);
    act(() => { focusedId.value = "n1"; });
    expect(labels(row())[0]).toBe("Go to Browser");
    expect(button(row(), "Allow once")?.disabled).toBe(true);
  });

  it("sits beside Review for a request that is not answered in place, and goes to the Agent for its question", () => {
    pendingRequests.value = [ask("q", { kind: "question", appId: undefined, detail: { prompt: "Which one?", choices: [{ id: "x", label: "X" }] } })];
    draw();
    expect(labels(row())).toEqual(["Go to Agent", "Not now", "Review"]);
  });

  it("has no button with Tide off, while someone else may be looking, or with nothing on screen to go to", () => {
    labTide.value = false;
    draw();
    expect(labels(row())).not.toContain("Go to Browser");
    act(() => { labTide.value = true; });
    expect(labels(row())).toContain("Go to Browser");
    labGlance.value = true;
    act(() => { glanceManual.value = "beside"; });
    expect(labels(row()).some((l) => l?.startsWith("Go to"))).toBe(false);
    act(() => { glanceManual.value = "you"; });
    expect(labels(row())).toContain("Go to Browser");
    act(() => { layout.value = { ...emptyLayout(1), items: [pane("n1", NOTES)] }; });
    expect(labels(row()).some((l) => l?.startsWith("Go to"))).toBe(false);
  });

  it("keeps the card open when the pane closed before the press", async () => {
    draw();
    const go = button(row(), "Go to Browser");
    // The layout changes under the button in the same moment as the press: the press reads it again and does nothing.
    layout.value = { ...emptyLayout(1), items: [pane("n1", NOTES)] };
    await press(go);
    expect(focusedId.value).toBe("n1");
    expect(islandOpen.value).toBe(true);
  });
});

describe("the Missed notices tray's request row", () => {
  const draw = () => act(() => { render(h(TideLine, {}), root); });
  const openTray = () => act(() => { root.querySelector<HTMLButtonElement>("button.tide-count")?.click(); });
  const row = () => { const r = root.querySelector<HTMLElement>(".tide-ask"); if (!r) throw new Error("missing request row"); return r; };

  it("offers Go to Browser before its answer; only the press moves focus and closes the tray, nothing is answered", async () => {
    labTideLine.value = true;
    draw();
    openTray();
    expect(labels(row())).toEqual(["Go to Browser", "Don't allow", "Allow once"]);
    await press(button(row(), "Go to Browser"));
    expect(focusedId.value).toBe("b1");
    expect(root.querySelector(".tide-ask")).toBeNull();
    expect(decide).not.toHaveBeenCalled();
    expect(pendingRequests.value.map((r) => r.id)).toEqual(["a"]);
    // The request still waits in the tide: open the tray again and it is there, now with no Go to.
    openTray();
    expect(labels(row())).toEqual(["Don't allow", "Allow once"]);
  });

  it("starts Approve's guard again when the button comes or goes", () => {
    labTideLine.value = true;
    draw();
    openTray();
    wait(CLICK_GUARD_MS + 10);
    expect(button(row(), "Allow once")?.disabled).toBe(false);
    act(() => { focusedId.value = "b1"; });
    expect(button(row(), "Allow once")?.disabled).toBe(true);
  });
});
