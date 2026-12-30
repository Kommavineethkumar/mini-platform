// @vitest-environment happy-dom
// Tide (command.html#tide; FLOWS NTF-10, "Pending requests show Not now/Review instead of inline Don't allow/Allow once"):
// with the lab on, a request's row in the island's card shows the card's four cells in the Line form and offers Deny and
// Approve in place of Review, by the toast's own rule. Approve keeps the click-through guard; every press reads the
// request again and sends nothing once anything changed. With the lab off, or while someone else may be looking, or for a
// card that can't be answered in place, the row is as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
// The host is not running: reading the list again after an answer is a no-op here.
vi.mock("../state/store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../state/store")>();
  return { ...mod, refreshRequests: async () => undefined, requestAnswered: async () => undefined };
});
const decide = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../api/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../api/client")>();
  // The row decides through `decideShown`, which calls the client module's own `api`: replace `decide` there.
  (mod.api as { decide: unknown }).decide = decide;
  return mod;
});

import { labGlance, labTide, labTideSnooze } from "../state/labSignals";
import { clearSnoozes } from "../state/requestSnooze";
import { dismissedRequests, islandOpen, pendingRequests, reviewRequestId, toasts } from "../state/store";
import { glanceManual } from "../state/glanceSafeStore";
import { presenter } from "../state/islandWire";
import { CLICK_GUARD_MS, cardKey, type ApprovalCard } from "../state/trustModel";
import { IslandCard } from "./Island";
import { islandAnswerOf, islandDecide, stillAnswerable } from "./tideIsland";

/** A low-risk note edit as the host's card.rs sends it: every cell known and short. */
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
    { id: "task", decision: "allow_task", label: "Allow for this task", primary: true },
  ],
  flags: [], routedTo: "user", expiresAt: Date.now() + 600_000, ...over,
});
const ask = (id: string, c: ApprovalCard | null = card(), over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, appId: "dev.mini.notes", summary: `Edit the note ${id}`,
  detail: c ? { card: c } : null, risk: "low", status: "pending", limits: null, createdAt: Date.now(), expiresAt: Date.now() + 3_600_000, routedTo: "user", ...over,
} as ApprovalRequest);

let root: HTMLElement;
const draw = () => act(() => { islandOpen.value = true; render(h(IslandCard, {}), root); });
const rows = () => [...root.querySelectorAll<HTMLElement>(".isl-need")];
const row = (i = 0) => { const r = rows()[i]; if (!r) throw new Error(`missing row ${i}`); return r; };
const button = (el: Element, text: string) => [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);
const labels = (el: Element) => [...el.querySelectorAll<HTMLButtonElement>("button")].map((b) => b.textContent);
const press = async (b: HTMLButtonElement | undefined) => { if (!b) throw new Error("missing button"); await act(async () => { b.click(); }); };
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
  presenter.value = "builtin";
  labTide.value = true;
  toasts.value = [];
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
  islandOpen.value = false;
  labTide.value = false;
  labTideSnooze.value = false;
  labGlance.value = false;
  glanceManual.value = "you";
  pendingRequests.value = [];
  toasts.value = [];
  vi.useRealTimers();
});

describe("the island's request row under Tide", () => {
  it("shows the four cells and offers Deny and Approve in place of Review", () => {
    draw();
    const r = row();
    expect(r.hasAttribute("data-tide-answer")).toBe(true);
    expect(r.querySelector("[data-tide-cells]")?.textContent).toContain("Edit 3 lines in Q3 plan");
    expect(r.querySelector("[data-tide-cells]")?.textContent).toContain("Notes · Finance notebook");
    expect(r.querySelector("[data-tide-cells]")?.textContent).toContain("Rewind restores it");
    expect(labels(r)).toEqual(["Not now", "Don't allow", "Allow once"]);
  });

  it("keeps Approve disabled for the click-through guard, then allows once on a press", async () => {
    draw();
    const approve = button(row(), "Allow once");
    expect(approve?.disabled).toBe(true);
    await press(approve);
    expect(decide).not.toHaveBeenCalled();
    wait(CLICK_GUARD_MS);
    expect(button(row(), "Allow once")?.disabled).toBe(false);
    await press(button(row(), "Allow once"));
    expect(decide).toHaveBeenCalledTimes(1);
    expect((decide.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["a", "allow_once"]);
    expect(toasts.value.some((t) => t.text === "Allowed once: Edit the note a")).toBe(true);
  });

  it("denies on a press, with no guard", async () => {
    draw();
    await press(button(row(), "Don't allow"));
    expect((decide.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["a", "deny"]);
    expect(toasts.value.some((t) => t.text === "Declined: Edit the note a")).toBe(true);
  });

  it("starts the guard again when a row moves to another place", () => {
    pendingRequests.value = [ask("a"), ask("b")];
    draw();
    wait(CLICK_GUARD_MS);
    expect(button(row(1), "Allow once")?.disabled).toBe(false);
    act(() => { pendingRequests.value = [ask("b")]; });
    expect(button(row(0), "Allow once")?.disabled).toBe(true);
    wait(CLICK_GUARD_MS);
    expect(button(row(0), "Allow once")?.disabled).toBe(false);
  });

  it("keeps Review for a card that can't be answered in place", () => {
    pendingRequests.value = [ask("hi", card({ risk: "high" })), ask("unk", card({ cost: { text: "Not stated", source: "mini", unknown: true } })), ask("none", null), ask("q", card(), { kind: "question" })];
    draw();
    for (const r of rows()) {
      expect(r.hasAttribute("data-tide-answer")).toBe(false);
      expect(r.querySelector("[data-tide-cells]")).toBeNull();
      expect(labels(r)).toEqual(["Not now", "Review"]);
    }
  });

  it("is as before with Tide off", () => {
    labTide.value = false;
    draw();
    expect(row().querySelector("[data-tide-cells]")).toBeNull();
    expect(labels(row())).toEqual(["Not now", "Review"]);
  });

  it("shows no cells and no answer while someone else may be looking", () => {
    labGlance.value = true;
    glanceManual.value = "beside";
    draw();
    expect(row().querySelector("[data-tide-cells]")).toBeNull();
    expect(labels(row())).not.toContain("Allow once");
    expect(row().textContent).not.toContain("Edit the note a");
  });

  it("keeps Snooze beside the answer when requests wait for an answer", () => {
    labTideSnooze.value = true;
    draw();
    const l = labels(row());
    expect(l[0]).toMatch(/^Snooze/);
    expect(l.slice(1)).toEqual(["Don't allow", "Allow once"]);
  });

  it("says a snoozed request is snoozed, and does not offer it again until the snooze ends", async () => {
    labTideSnooze.value = true;
    draw();
    await press([...row().querySelectorAll("button")].find((b) => /^Snooze/.test(b.textContent ?? "")));
    expect(islandOpen.value).toBe(false);
    draw();
    expect(row().textContent).toContain("Snoozed");
    expect(labels(row())).toEqual(["Don't allow", "Allow once"]);
    act(() => clearSnoozes());
    expect(row().textContent).not.toContain("Snoozed");
    expect(labels(row())[0]).toMatch(/^Snooze/);
  });
});

describe("reading the request again at the press", () => {
  it("sends nothing once the cells changed, Tide went off or the request is gone", async () => {
    const key = cardKey(card());
    expect(stillAnswerable("a", key)?.id).toBe("a");
    pendingRequests.value = [ask("a", card({ what: { text: "Delete Q3 plan", source: "mini" } }))];
    expect(await islandDecide("a", key, "allow_once")).toBe(false);
    pendingRequests.value = [ask("a")];
    labTide.value = false;
    expect(await islandDecide("a", key, "allow_once")).toBe(false);
    labTide.value = true;
    pendingRequests.value = [];
    expect(await islandDecide("a", key, "deny")).toBe(false);
    expect(decide).not.toHaveBeenCalled();
  });

  it("never answers an install, an update or a request that is no longer pending in place", () => {
    expect(islandAnswerOf(ask("i", card(), { kind: "install" }), true, true)).toBeUndefined();
    expect(islandAnswerOf(ask("u", card(), { kind: "update" }), true, true)).toBeUndefined();
    expect(islandAnswerOf(ask("d", card(), { status: "allowed" }), true, true)).toBeUndefined();
    expect(islandAnswerOf(ask("ok"), true, false)).toBeUndefined();
    expect(islandAnswerOf(ask("ok"), true, true)?.line.what).toBe("Edit 3 lines in Q3 plan");
  });
});
