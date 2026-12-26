// @vitest-environment happy-dom
// Tide (command.html#tide): "A request that needs your OK is different ... It shows the four-cell card". With the lab on,
// a request's toast shows its card's four cells in the Line form ("What → Where", then "Cost · Undo"), and allows once in
// place only beside them; Approve keeps the card's click-through guard. A card whose cells are unknown or do not fit is
// reviewed instead. With the lab off the toast is as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";

const stack = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: (p: Record<string, unknown>) => { stack.props.push(p); return null; } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const decide = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../api/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../api/client")>();
  // The toast decides through `decideShown`, which lives in the client module and calls its own `api`: replace `decide` there.
  (mod.api as { decide: unknown }).decide = decide;
  return mod;
});

import { labTide, labTideSnooze } from "../state/labSignals";
import { dismissedRequests, pendingRequests, toasts } from "../state/store";
import { clearSnoozes } from "../state/requestSnooze";
import { CLICK_GUARD_MS, type ApprovalCard } from "../state/trustModel";
import { Toasts } from "./Overlays";
import { clearShown, guardArmed, guardEnds, noteShown, toastLine } from "./tideCells";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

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
const ask = (id: string, c: ApprovalCard | null = card()): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, appId: "dev.mini.notes", summary: `Edit the note ${id}`,
  detail: c ? { card: c } : null, risk: "low", status: "pending", limits: null, createdAt: Date.now(), expiresAt: Date.now() + 3_600_000, routedTo: "user",
} as ApprovalRequest);

interface Item { id: string | number; text: string; detail?: VNode; dismissible?: boolean; actions?: { label: string; kind?: string; disabled?: boolean; run: () => unknown }[] }
let root: HTMLElement;
let cells: HTMLElement;
const items = () => must(stack.props.at(-1), "toast stack props").items as Item[];
const req = (id: string) => must(items().find((t) => t.id === `req:${id}`), `toast ${id}`);
const draw = () => act(() => { render(h(Toasts, {}), root); });
const press = (id: string, label: string) => act(() => { void must(req(id).actions?.find((a) => a.label === label), label).run(); });
/** The toast's detail as the person sees it. */
const shownCells = (id: string): HTMLElement => {
  act(() => { render(must(req(id).detail, "detail"), cells); });
  return cells;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-09T10:00:00Z"));
  stack.props = [];
  toasts.value = [];
  pendingRequests.value = [];
  dismissedRequests.value = new Set();
  clearSnoozes();
  clearShown();
  decide.mockClear();
  root = document.createElement("div");
  cells = document.createElement("div");
  document.body.append(root, cells);
});
afterEach(() => {
  act(() => { render(null, root); render(null, cells); });
  root.remove(); cells.remove();
  labTide.value = false; labTideSnooze.value = false;
  pendingRequests.value = [];
  clearSnoozes();
  clearShown();
  vi.useRealTimers();
});

describe("a request's four cells in its toast, under Tide", () => {
  it("shows What → Where, then Cost · Undo with its glyph and words, each cell named for a screen reader", () => {
    labTide.value = true;
    pendingRequests.value = [ask("a")];
    draw();
    const el = shownCells("a");
    const l1 = must(el.querySelector(".tide-cells-l1"), "line 1");
    const l2 = must(el.querySelector(".tide-cells-l2"), "line 2");
    expect(l1.textContent?.replace(/\s+/g, " ")).toBe("What: Edit 3 lines in Q3 plan →. Where: Notes · Finance notebook");
    expect(l2.textContent?.replace(/\s+/g, " ")).toBe("Cost: Free ·. Undo: ↺ Rewind restores it");
    expect(must(l2.querySelector(".tide-cells-glyph"), "glyph").getAttribute("data-undo")).toBe("undoable");
    expect(req("a").actions?.map((a) => a.label)).toEqual(["Don't allow", "Allow once"]);
  });

  it("puts one dot, not two, before a read that changes nothing", () => {
    labTide.value = true;
    pendingRequests.value = [ask("a", card({ undo: { text: "Read only", state: "readonly", source: "mini" } }))];
    draw();
    expect(must(shownCells("a").querySelector(".tide-cells-l2"), "line 2").textContent?.replace(/\s+/g, " ")).toBe("Cost: Free ·. Undo: Read only");
  });

  it("Approve does nothing in the first moment after the toast appears, then allows once", async () => {
    labTide.value = true;
    pendingRequests.value = [ask("a")];
    draw();
    press("a", "Allow once");
    expect(decide).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(CLICK_GUARD_MS); });
    press("a", "Allow once");
    expect(decide).toHaveBeenCalledWith("a", "allow_once", undefined);
  });

  // A press the guard drops looks like a press that worked: the request stays pending and whoever pressed waits on it.
  it("draws the guarded Approve disabled, and enables it by itself when the guard ends", () => {
    labTide.value = true;
    pendingRequests.value = [ask("a")];
    draw();
    const approve = () => must(req("a").actions?.find((a) => a.label === "Allow once"), "Allow once");
    expect(approve().disabled).toBe(true);
    expect(must(req("a").actions?.find((a) => a.label === "Don't allow"), "Don't allow").disabled).toBeFalsy();
    act(() => { vi.advanceTimersByTime(CLICK_GUARD_MS - 1); });
    expect(approve().disabled).toBe(true);
    act(() => { vi.advanceTimersByTime(1); }); // no draw() here: the stack draws itself again
    expect(approve().disabled).toBe(false);
  });

  it("disables Approve again when another request slides into its place", () => {
    labTide.value = true;
    // Under Tide the longest-waiting is in front (frame/tideToastOrder.ts): "b" came first, so it is the front, "a" behind.
    pendingRequests.value = [ask("b"), ask("a")];
    draw();
    act(() => { vi.advanceTimersByTime(CLICK_GUARD_MS); });
    const approve = () => must(req("a").actions?.find((a) => a.label === "Allow once"), "Allow once");
    expect(approve().disabled).toBe(false);
    pendingRequests.value = [ask("a")];
    draw();
    expect(approve().disabled).toBe(true);
    act(() => { vi.advanceTimersByTime(CLICK_GUARD_MS); });
    expect(approve().disabled).toBe(false);
  });

  it("Deny is never guarded", () => {
    labTide.value = true;
    pendingRequests.value = [ask("a")];
    draw();
    press("a", "Don't allow");
    expect(decide).toHaveBeenCalledWith("a", "deny", undefined);
  });

  it("guards again when another request slides into a place under the pointer", () => {
    labTide.value = true;
    pendingRequests.value = [ask("b"), ask("a")];
    draw();
    act(() => { vi.advanceTimersByTime(CLICK_GUARD_MS); });
    draw();
    expect(guardArmed("a")).toBe(true);
    // "b" (the front) is answered elsewhere: "a" moves to the front and is guarded afresh.
    pendingRequests.value = [ask("a")];
    draw();
    expect(guardArmed("a")).toBe(false);
    press("a", "Allow once");
    expect(decide).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(CLICK_GUARD_MS); });
    draw();
    press("a", "Allow once");
    expect(decide).toHaveBeenCalledWith("a", "allow_once", undefined);
  });

  it("a cell that does not fit or is unknown: no cells, and Review in place of a yes", () => {
    labTide.value = true;
    pendingRequests.value = [
      ask("long", card({ where: { text: "Notes · A notebook with a very long name that runs on and on", source: "mini" } })),
    ];
    draw();
    expect(req("long").detail).toBeUndefined();
    expect(req("long").actions?.map((a) => a.label)).toEqual(["Review"]);
    pendingRequests.value = [ask("unknown", card({ undo: { text: "Not stated", state: "no", source: "mini", unknown: true } }))];
    draw();
    expect(req("unknown").detail).toBeUndefined();
    expect(req("unknown").actions?.map((a) => a.label)).toEqual(["Review"]);
  });

  it("a Cost that is known but does not fit is never drawn as Not stated beside Approve", () => {
    labTide.value = true;
    pendingRequests.value = [ask("cost", card({ cost: { text: "Sends every note in this workspace to a paid service", source: "mini" } }))];
    draw();
    expect(req("cost").detail).toBeUndefined();
    expect(req("cost").actions?.map((a) => a.label)).toEqual(["Review"]);
  });

  it("a high-risk card shows its cells but is still only reviewed", () => {
    labTide.value = true;
    pendingRequests.value = [ask("hi", card({ risk: "high" }))];
    draw();
    expect(req("hi").detail).toBeDefined();
    expect(req("hi").actions?.map((a) => a.label)).toEqual(["Review"]);
  });

  it("with snoozing on too, the cells sit beside Snooze and the answer", () => {
    labTide.value = true; labTideSnooze.value = true;
    pendingRequests.value = [ask("a")];
    draw();
    expect(req("a").dismissible).toBe(false);
    expect(req("a").actions?.map((a) => a.label)).toEqual(["Snooze", "Don't allow", "Allow once"]);
    expect(shownCells("a").querySelector(".tide-cells")).not.toBeNull();
  });

  it("lab off: no cells, and Approve acts at once as before", () => {
    pendingRequests.value = [ask("a"), ask("long", card({ where: { text: "Notes · A notebook with a very long name that runs on and on", source: "mini" } }))];
    draw();
    expect(req("a").detail).toBeUndefined();
    expect(req("long").actions?.map((a) => a.label)).toEqual(["Don't allow", "Allow once"]);
    press("a", "Allow once");
    expect(decide).toHaveBeenCalledWith("a", "allow_once", undefined);
  });
});

describe("the guard and the line", () => {
  it("restarts when the card changes and forgets a request no longer shown", () => {
    const c = card();
    noteShown([["x", c, 0]], 1000);
    expect(guardArmed("x", 1000 + CLICK_GUARD_MS - 1)).toBe(false);
    expect(guardArmed("x", 1000 + CLICK_GUARD_MS)).toBe(true);
    noteShown([["x", c, 0]], 5000); // unchanged: keeps its start
    expect(guardArmed("x", 5000)).toBe(true);
    noteShown([["x", card({ what: { text: "Delete Q3 plan", source: "mini" } }), 0]], 6000);
    expect(guardArmed("x", 6000 + CLICK_GUARD_MS - 1)).toBe(false);
    noteShown([], 7000);
    expect(guardArmed("x", 99_000)).toBe(false);
  });

  it("says when the next running guard ends, and 0 once every toast may act", () => {
    const c = card();
    expect(guardEnds(1000)).toBe(0);
    noteShown([["x", c, 0]], 1000);
    noteShown([["x", c, 0], ["y", c, 1]], 1200);
    expect(guardEnds(1200)).toBe(1000 + CLICK_GUARD_MS);
    expect(guardEnds(1000 + CLICK_GUARD_MS)).toBe(1200 + CLICK_GUARD_MS);
    expect(guardEnds(1200 + CLICK_GUARD_MS - 1)).toBe(1200 + CLICK_GUARD_MS);
    expect(guardEnds(1200 + CLICK_GUARD_MS)).toBe(0);
  });

  it("has no line without a card", () => {
    expect(toastLine(undefined)).toBeUndefined();
    expect(toastLine(card())).toMatchObject({ what: "Edit 3 lines in Q3 plan", where: "Notes · Finance notebook", cost: "Free", undo: "Rewind restores it" });
  });
});
