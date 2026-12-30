// @vitest-environment happy-dom
// Requests in the tide (command.html#tide: "A request that needs your OK is different: it can never be swiped away. It
// shows the four-cell card and can only be answered or snoozed, with its wait shown"). With Tide and Missed notices on, a
// request still waiting sits first in the tide's tray, raises the line to its full height, shows its wait and cells, and
// leaves only when the host says it is no longer waiting. Swipes, arrows and Clear all never touch it; it is answered
// only on a press, by the island card's rule and click guard.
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
import { clearTide, dismissedRequests, pendingRequests, reviewRequestId, tide, toast, toastTimedOut, toasts } from "../state/store";
import { glanceManual } from "../state/glanceSafeStore";
import { clearSnoozes, snoozeState } from "../state/requestSnooze";
import { CLICK_GUARD_MS, type ApprovalCard } from "../state/trustModel";
import { TIDE_LEVELS, TideLine, tideHeight, tideLevel } from "./TideLine";
import { TIDE_ASKS_MAX, askMeta, tideAsks, tideCountLabel, tideCountText } from "./tideAsks";

const card = (over: Partial<ApprovalCard> = {}): ApprovalCard => ({
  v: 1, kind: "edit", risk: "low", riskClass: "write_local", title: "Edit the note Q3 plan",
  who: { kind: "agent", name: "Agent" },
  what: { text: "Edit 3 lines in Q3 plan", source: "mini" },
  where: { text: "Notes · Finance notebook", source: "mini" },
  cost: { text: "Free", source: "mini" },
  undo: { text: "Rewind restores it", state: "undoable", source: "mini" },
  offers: [
    { id: "deny", decision: "deny", label: "Don't allow" },
    { id: "once", decision: "allow_once", label: "Allow once" },
  ],
  flags: [], routedTo: "user", expiresAt: Date.now() + 600_000, ...over,
});
const ask = (id: string, c: ApprovalCard | null = card(), over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, appId: "dev.mini.notes", summary: `Edit the note ${id}`,
  detail: c ? { card: c } : null, risk: "low", status: "pending", limits: null, createdAt: Date.now() - 4 * 60_000, expiresAt: Date.now() + 3 * 60_000, routedTo: "user", ...over,
} as ApprovalRequest);

let root: HTMLElement;
const draw = () => act(() => { render(h(TideLine, {}), root); });
const count = () => root.querySelector<HTMLButtonElement>("button.tide-count");
const openTray = () => act(() => { count()?.click(); });
const asks = () => [...root.querySelectorAll<HTMLElement>(".tide-ask")];
const row = (i = 0) => { const r = asks()[i]; if (!r) throw new Error(`missing request row ${i}`); return r; };
const button = (el: Element, text: string) => [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
const labels = (el: Element) => [...el.querySelectorAll<HTMLButtonElement>("button")].map((b) => b.textContent);
const press = async (b: HTMLButtonElement | undefined) => { if (!b) throw new Error("missing button"); await act(async () => { b.click(); }); };
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const level = () => (root.querySelector<HTMLElement>(".tide")?.style.getPropertyValue("--tide-lv") ?? "");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
  labTide.value = true;
  labTideLine.value = true;
  toasts.value = [];
  clearTide();
  dismissedRequests.value = new Set();
  reviewRequestId.value = null;
  pendingRequests.value = [ask("a")];
  decide.mockClear();
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labTide.value = false;
  labTideLine.value = false;
  labTideSnooze.value = false;
  labGlance.value = false;
  glanceManual.value = "you";
  pendingRequests.value = [];
  toasts.value = [];
  clearTide();
  clearSnoozes();
  vi.useRealTimers();
});

describe("the words and the height", () => {
  it("holds every waiting request, longest-waiting first, and none with Tide off", () => {
    const old = ask("old", card(), { createdAt: Date.now() - 9 * 60_000 });
    const done = ask("done", card(), { status: "allowed" } as Partial<ApprovalRequest>);
    expect(tideAsks([ask("new"), done, old], true).map((r) => r.id)).toEqual(["old", "new"]);
    expect(tideAsks([ask("new")], false)).toEqual([]);
  });

  it("counts requests before missed notices", () => {
    expect(tideCountText(3, 0)).toBe("3 missed");
    expect(tideCountText(0, 2)).toBe("2 waiting");
    expect(tideCountText(3, 1)).toBe("1 waiting · 3 missed");
    expect(tideCountLabel(3, 1, 2)).toBe("1 request waits for your answer, 3 missed notices, 2 need you");
    expect(tideCountLabel(0, 2)).toBe("2 requests wait for your answer");
  });

  it("rises all the way while a request waits (urgency is height)", () => {
    expect(tideHeight(1, 0)).toBe(tideLevel(1));
    expect(tideHeight(0, 1)).toBe(TIDE_LEVELS);
    expect(tideHeight(2, 3)).toBe(TIDE_LEVELS);
  });

  it("says who asks, how long it has waited and when it expires, or only the kind while someone else looks", () => {
    const r = ask("a");
    expect(askMeta(r, Date.now(), false)).toMatch(/^Agent · Action · waiting 4 min · expires in [23] min$/);
    expect(askMeta(r, Date.now(), true, "Action")).toBe("Action · waiting 4 min");
  });
});

describe("a request in the tide", () => {
  it("shows the line with no missed notices, at full height, and the request first in the tray", () => {
    draw();
    expect(count()?.textContent).toBe("1 waiting");
    expect(count()?.getAttribute("aria-label")).toBe("1 request waits for your answer");
    expect(level()).toBe(String(TIDE_LEVELS));
    openTray();
    expect(root.querySelector(".tide-asks .tide-title")?.textContent).toBe("Waiting for your answer");
    expect(row().textContent).toContain("Edit the note a");
    expect(row().textContent).toContain("waiting 4 min");
    expect(row().querySelector("[data-tide-cells]")?.textContent).toContain("Notes · Finance notebook");
    expect(labels(row())).toEqual(["Don't allow", "Allow once"]);
    expect(root.querySelector(".tide-head")).toBeNull();
  });

  it("is answered only on a press, after the click guard, once", async () => {
    draw();
    openTray();
    await press(button(row(), "Allow once"));
    expect(decide).not.toHaveBeenCalled();
    wait(CLICK_GUARD_MS);
    await press(button(row(), "Allow once"));
    expect(decide).toHaveBeenCalledTimes(1);
    expect((decide.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["a", "allow_once"]);
  });

  it("is never swiped, arrowed or cleared away", () => {
    away();
    const id = toast("Moved to Work.");
    act(() => { toastTimedOut(id); });
    draw();
    expect(count()?.textContent).toBe("1 waiting · 1 missed");
    openTray();
    const r = row();
    act(() => { r.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    act(() => { r.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    act(() => { r.dispatchEvent(new WheelEvent("wheel", { deltaX: -400, bubbles: true })); });
    wait(500);
    expect(asks()).toHaveLength(1);
    act(() => { button(root, "Clear all")?.click(); });
    expect(tide.value).toEqual([]);
    expect(pendingRequests.value.map((x) => x.id)).toEqual(["a"]);
    expect(count()?.textContent).toBe("1 waiting");
    expect(decide).not.toHaveBeenCalled();
  });

  it("leaves when the host says it no longer waits, and the line goes with it", () => {
    draw();
    expect(count()).not.toBeNull();
    act(() => { pendingRequests.value = []; });
    expect(root.querySelector(".tide")).toBeNull();
  });

  it("keeps Review for a card that can't be answered in place, and Review opens the full card", () => {
    pendingRequests.value = [ask("hi", card({ risk: "high" }), { risk: "high" }), ask("q", card(), { kind: "question" })];
    draw();
    openTray();
    expect(labels(row(0))).toEqual(["Review"]);
    expect(row(0).querySelector("[data-tide-cells]")).toBeNull();
    expect(labels(row(1))).toEqual(["Answer"]);
    act(() => { button(row(0), "Review")?.click(); });
    expect(reviewRequestId.value).toBe("hi");
    expect(root.querySelector(".tide-tray")).toBeNull();
    expect(decide).not.toHaveBeenCalled();
  });

  it("says only who asks, with Review, while someone else may be looking", () => {
    labGlance.value = true;
    glanceManual.value = "beside";
    draw();
    openTray();
    expect(row().textContent).not.toContain("Edit the note a");
    expect(row().querySelector("[data-tide-cells]")).toBeNull();
    expect(labels(row())).toEqual(["Review"]);
  });

  it("offers Snooze only when requests wait for an answer, and a snooze keeps the row", () => {
    pendingRequests.value = [ask("a", card(), { expiresAt: Date.now() + 9 * 60_000 })];
    draw();
    openTray();
    expect(labels(row()).some((l) => l?.startsWith("Snooze"))).toBe(false);
    act(() => { labTideSnooze.value = true; });
    const snooze = [...row().querySelectorAll("button")].find((b) => b.textContent?.startsWith("Snooze"));
    expect(snooze?.textContent).toBe("Snooze 7 min");
    act(() => { snooze?.click(); });
    expect(snoozeState("a")).toBe("snoozed");
    expect(asks()).toHaveLength(1);
    expect(row().textContent).toContain("Snoozed");
    expect(decide).not.toHaveBeenCalled();
  });

  it("counts the rest past the most it draws", () => {
    pendingRequests.value = Array.from({ length: TIDE_ASKS_MAX + 2 }, (_, i) => ask(`r${i}`));
    draw();
    openTray();
    expect(asks()).toHaveLength(TIDE_ASKS_MAX);
    expect(button(root, "2 more waiting. Open requests")).toBeDefined();
  });

  it("holds nothing with Tide off", () => {
    labTide.value = false;
    draw();
    expect(root.querySelector(".tide")).toBeNull();
  });
});

/** The window loses focus, so a toast that runs out collects in the tide. */
function away() {
  vi.spyOn(document, "hasFocus").mockImplementation(() => false);
  window.dispatchEvent(new Event("blur"));
}
