// @vitest-environment happy-dom
// Tide (command.html#tide: a request "can only be answered or snoozed, with its wait shown"): when the Island app presents the
// island, the Needs you entry it gets says how long the request has waited and, once it is near, when it expires; the pill
// says how long is left. Several requests: the oldest's wait and the soonest expiry. While someone else may be looking only the
// wait shows. It only shows: the entry's actions, Approve's guard and the cells are as round sixty left them, nothing is
// answered or hidden, and with the lab off the list is as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effect } from "@preact/signals";
import type { ApprovalRequest } from "@mini/types";
import type { PresentedActivity } from "@mini/sdk/island";

vi.mock("../../state/store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../state/store")>();
  return { ...mod, refreshRequests: async () => undefined, requestAnswered: async () => undefined };
});
const decide = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../api/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../api/client")>();
  (mod.api as { decide: unknown }).decide = decide;
  return mod;
});

import { labGlance, labTide } from "../../state/labSignals";
import { glanceManual } from "../../state/glanceSafeStore";
import { dismissedRequests, islandEntries, pendingRequests, toasts } from "../../state/store";
import { activityNow, activityState, buildPresented } from "../../state/islandActivities";
import { CLICK_GUARD_MS, type ApprovalCard } from "../../state/trustModel";
import { REQUESTS_KEY, TIDE_APPROVE, noteTidePushed, routeTideAnswer, stopTideGuard, tideAnswerItems, tideCardOpen } from "./tideIslandApp";
import { WAIT_LABEL, WAIT_TICK_MS, leftText, stopTideWait, tideWaitItems, waitedFor } from "./tideIslandWait";

const MIN = 60_000;
const card = (): ApprovalCard => ({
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
  flags: [], routedTo: "user", expiresAt: Date.now() + 600_000,
});
const ask = (id: string, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, appId: "dev.mini.notes", summary: `Edit the note ${id}`,
  detail: { card: card() }, risk: "low", status: "pending", limits: null, createdAt: Date.now(), expiresAt: Date.now() + 10 * MIN, routedTo: "user", ...over,
} as ApprovalRequest);

const answered = (): PresentedActivity[] => tideAnswerItems(buildPresented(activityState.value, islandEntries.value, () => "Mini", activityNow.value));
/** What IslandHost sends: the presented list, with the Tide answer and the wait added. */
const list = (): PresentedActivity[] => tideWaitItems(answered());
const entry = (items: PresentedActivity[]) => items.find((a) => a.key === REQUESTS_KEY);
const waitRow = (items: PresentedActivity[]) => entry(items)?.expanded?.rows?.find((r) => r.label === WAIT_LABEL)?.value;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
  stopTideGuard();
  stopTideWait();
  labTide.value = true;
  toasts.value = [];
  dismissedRequests.value = new Set();
  pendingRequests.value = [ask("a")];
  decide.mockClear();
});
afterEach(() => {
  stopTideGuard();
  stopTideWait();
  labTide.value = false;
  labGlance.value = false;
  glanceManual.value = "you";
  pendingRequests.value = [];
  toasts.value = [];
  vi.useRealTimers();
});

describe("words", () => {
  it("says how long something waited and how long is left", () => {
    expect(waitedFor(20_000)).toBe("under a minute");
    expect(waitedFor(6 * MIN + 59_000)).toBe("6 min");
    expect(waitedFor(130 * MIN)).toBe("2 h");
    const now = Date.now();
    expect(leftText(now, now + 8 * MIN)).toBeUndefined();
    expect(leftText(now, now + 3 * MIN + 10_000)).toBe("3 min left");
    expect(leftText(now, now + 30_000)).toBe("under 1 min left");
    expect(leftText(now, now - 1)).toBeUndefined();
    expect(leftText(now, null)).toBeUndefined();
  });
});

describe("the Island app's Needs you entry shows the wait under Tide", () => {
  it("adds a Waiting row after the cells, and changes nothing else", () => {
    const before = entry(answered());
    const e = entry(list());
    expect(e?.expanded?.rows).toEqual([{ label: "Cost", value: "Free" }, { label: "Undo", value: "↺ Rewind restores it" }, { label: WAIT_LABEL, value: "under a minute" }]);
    expect(e?.actions).toEqual(before?.actions);
    expect(e?.title).toBe(before?.title);
    expect(e?.subtitle).toBe(before?.subtitle);
    expect(e?.compact?.text).toBeUndefined();
  });

  it("says how long it has waited, and when it expires once that is near, on the row and the pill", () => {
    vi.setSystemTime(Date.now() + 6 * MIN);
    expect(waitRow(list())).toBe("6 min · expires in 4 min");
    expect(entry(list())?.compact?.text).toBe("4 min left");
    vi.setSystemTime(Date.now() + 3 * MIN + 30_000);
    expect(waitRow(list())).toBe("9 min · expires in under a minute");
    expect(entry(list())?.compact?.text).toBe("under 1 min left");
  });

  it("says nothing of the expiry while it is further off", () => {
    pendingRequests.value = [ask("a", { expiresAt: Date.now() + 60 * MIN })];
    vi.setSystemTime(Date.now() + 2 * MIN);
    expect(waitRow(list())).toBe("2 min");
    expect(entry(list())?.compact?.text).toBeUndefined();
  });

  it("for several, says the oldest's wait and the soonest expiry", () => {
    const t = Date.now();
    pendingRequests.value = [
      ask("new", { createdAt: t, expiresAt: t + 2 * MIN }),
      ask("old", { createdAt: t - 6 * MIN, expiresAt: t + 4 * MIN }),
      ask("mid", { createdAt: t - 3 * MIN, expiresAt: t + 7 * MIN }),
    ];
    const e = entry(list());
    expect(waitRow(list())).toBe("6 min for the oldest · one expires in 2 min");
    expect(e?.compact?.text).toBe("2 min left");
    expect(e?.expanded?.rows?.length).toBeLessThanOrEqual(4);
    expect(e?.expanded?.rows?.some((r) => r.label === "Also waiting")).toBe(true);
  });

  it("counts only what the entry counts: a request set aside with Not now is left out", () => {
    const t = Date.now();
    pendingRequests.value = [ask("old", { createdAt: t - 8 * MIN, expiresAt: t + MIN }), ask("new", { createdAt: t - MIN })];
    dismissedRequests.value = new Set(["old"]);
    expect(waitRow(list())).toBe("1 min");
    expect(entry(list())?.compact?.text).toBeUndefined();
  });

  it("shows only the wait while someone else may be looking", () => {
    vi.setSystemTime(Date.now() + 6 * MIN);
    labGlance.value = true;
    glanceManual.value = "beside";
    expect(waitRow(list())).toBe("6 min");
    expect(entry(list())?.compact?.text).toBeUndefined();
  });

  it("leaves the list as it is with the lab off, or with nothing waiting", () => {
    labTide.value = false;
    const off = buildPresented(activityState.value, islandEntries.value, () => "Mini", activityNow.value);
    expect(tideWaitItems(off)).toBe(off);
    labTide.value = true;
    pendingRequests.value = [];
    const none = answered();
    expect(tideWaitItems(none)).toBe(none);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never takes the place of a row: an entry already holding four is left as it is", () => {
    const items = answered();
    const e = entry(items);
    const full = items.map((a) => (a === e ? { ...a, expanded: { rows: [1, 2, 3, 4].map((n) => ({ label: `Row ${n}`, value: "x" })) } } : a));
    expect(tideWaitItems(full)).toBe(full);
  });

  it("reads the clock again while the row shows, and stops once nothing waits", () => {
    const seen: (string | undefined)[] = [];
    const stop = effect(() => { seen.push(waitRow(list())); });
    expect(seen).toEqual(["under a minute"]);
    vi.advanceTimersByTime(WAIT_TICK_MS * 2);
    expect(seen.at(-1)).toBe("1 min");
    pendingRequests.value = [];
    const runs = seen.length;
    vi.advanceTimersByTime(WAIT_TICK_MS * 4);
    expect(seen.length).toBe(runs);
    stop();
  });

  it("leaves Approve's guard and answer as they were: still one press, allow once", async () => {
    list();
    noteTidePushed();
    tideCardOpen(true);
    vi.advanceTimersByTime(CLICK_GUARD_MS + 10);
    // A tick of the wait's words does not restart the guard.
    vi.advanceTimersByTime(WAIT_TICK_MS);
    list();
    noteTidePushed();
    expect(entry(list())?.actions?.find((x) => x.id === TIDE_APPROVE)?.disabled).toBeUndefined();
    expect(decide).not.toHaveBeenCalled();
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ok");
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(decide).toHaveBeenCalledTimes(1);
    expect((decide.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["a", "allow_once"]);
  });
});
