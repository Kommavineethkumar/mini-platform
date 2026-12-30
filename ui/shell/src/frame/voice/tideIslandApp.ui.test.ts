// @vitest-environment happy-dom
// Tide (command.html#tide; LABS-BUILT rounds fifty-six and fifty-eight, "Not built: Approve in the Island app's own
// presenter"): when the Island app presents the island, one waiting request that may be answered in place reaches the app
// with its cells and Deny and Approve. The shell keeps Approve's click-through guard: sent disabled until the entry has been
// shown unchanged and the card open for CLICK_GUARD_MS, and checked again at the press. Every press reads the request again
// and sends nothing once anything changed. With the lab off, while someone else may be looking, for several requests or for a
// card that can't be answered in place, the entry is as before and a press of an action on it is not routed here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { quietHeldRequests } from "../../state/quietSignals";
import { glanceManual } from "../../state/glanceSafeStore";
import { dismissedRequests, islandEntries, pendingRequests, toasts } from "../../state/store";
import { activityNow, activityState, buildPresented } from "../../state/islandActivities";
import { CLICK_GUARD_MS, type ApprovalCard } from "../../state/trustModel";
import { REQUESTS_KEY, TIDE_APPROVE, TIDE_DENY, moreLine, noteTidePushed, resetTideGuard, routeTideAnswer, stopTideGuard, tideAnswerItems, tideCardOpen } from "./tideIslandApp";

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
  detail: c ? { card: c } : null, risk: "low", status: "pending", limits: null, createdAt: Date.now(), expiresAt: Date.now() + 3_600_000, routedTo: "user", ...over,
} as ApprovalRequest);

/** What IslandHost sends: the presented list, with the Tide answer added. */
const list = (): PresentedActivity[] => tideAnswerItems(buildPresented(activityState.value, islandEntries.value, () => "Mini", activityNow.value));
const entry = (items: PresentedActivity[]) => items.find((a) => a.key === REQUESTS_KEY);
const approveOf = (items: PresentedActivity[]) => entry(items)?.actions?.find((x) => x.id === TIDE_APPROVE);
/** Send the list, as IslandHost does after each post. */
const push = () => { const items = list(); noteTidePushed(); return items; };
const wait = (ms: number) => { vi.advanceTimersByTime(ms); };
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
  stopTideGuard();
  labTide.value = true;
  toasts.value = [];
  dismissedRequests.value = new Set();
  pendingRequests.value = [ask("a")];
  decide.mockClear();
});
afterEach(() => {
  stopTideGuard();
  labTide.value = false;
  labGlance.value = false;
  glanceManual.value = "you";
  quietHeldRequests.value = new Set();
  pendingRequests.value = [];
  toasts.value = [];
  vi.useRealTimers();
});

describe("the Island app's request entry under Tide", () => {
  it("carries the cells and Deny and Approve, Approve disabled at first", () => {
    const e = entry(push());
    expect(e?.subtitle).toBe("Edit 3 lines in Q3 plan → Notes · Finance notebook");
    expect(e?.expanded?.rows).toEqual([{ label: "Cost", value: "Free" }, { label: "Undo", value: "↺ Rewind restores it" }]);
    expect(e?.actions?.map((x) => x.label)).toEqual(["Deny", "Approve"]);
    expect(approveOf(list())?.disabled).toBe(true);
  });

  it("enables Approve only once the entry was sent and the card open for the guard, then allows once on a press", async () => {
    push();
    tideCardOpen(true);
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
    wait(CLICK_GUARD_MS - 50);
    expect(approveOf(list())?.disabled).toBe(true);
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
    wait(100);
    expect(approveOf(push())?.disabled).toBeUndefined();
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ok");
    await flush();
    expect(decide).toHaveBeenCalledTimes(1);
    expect((decide.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["a", "allow_once"]);
    expect(toasts.value.some((t) => t.text === "Allowed once: Edit the note a")).toBe(true);
  });

  it("starts the guard again when the card opens again", () => {
    push();
    tideCardOpen(true);
    wait(CLICK_GUARD_MS + 10);
    expect(approveOf(push())?.disabled).toBeUndefined();
    tideCardOpen(false);
    tideCardOpen(true);
    expect(approveOf(push())?.disabled).toBe(true);
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
  });

  it("starts the guard again when the request's cells change, and sends nothing for the old cells", () => {
    push();
    tideCardOpen(true);
    wait(CLICK_GUARD_MS + 10);
    pendingRequests.value = [ask("a", card({ where: { text: "Notes · Personal", source: "mini" } }))];
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
    expect(approveOf(push())?.disabled).toBe(true);
    expect(decide).not.toHaveBeenCalled();
  });

  it("starts the guard again after the app reloads", () => {
    push();
    tideCardOpen(true);
    wait(CLICK_GUARD_MS + 10);
    resetTideGuard();
    expect(approveOf(push())?.disabled).toBe(true);
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
  });

  it("denies on a press with no guard, once", async () => {
    push();
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_DENY)).toBe("ok");
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_DENY)).toBe("ignored");
    await flush();
    expect(decide).toHaveBeenCalledTimes(1);
    expect((decide.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["a", "deny"]);
  });

  it("sends nothing when the request the app was shown is no longer the one waiting", () => {
    push();
    tideCardOpen(true);
    wait(CLICK_GUARD_MS + 10);
    pendingRequests.value = [ask("b")];
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_DENY)).toBe("ignored");
    expect(decide).not.toHaveBeenCalled();
  });

  it("sends nothing once Tide is off", () => {
    push();
    tideCardOpen(true);
    wait(CLICK_GUARD_MS + 10);
    labTide.value = false;
    expect(entry(list())?.actions).toBeUndefined();
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
    expect(decide).not.toHaveBeenCalled();
  });

  it("offers nothing while someone else may be looking", () => {
    labGlance.value = true;
    glanceManual.value = "beside";
    expect(entry(push())?.actions).toBeUndefined();
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_DENY)).toBe("ignored");
  });

  it("keeps several requests as one count, with no answer, while the one that waited longest can't be answered in place", () => {
    const t = Date.now();
    pendingRequests.value = [ask("b", card(), { createdAt: t }), ask("a", card({ risk: "high" }), { createdAt: t - 60_000 })];
    const e = entry(push());
    expect(e?.title).toBe("2 requests need you");
    expect(e?.actions).toBeUndefined();
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_DENY)).toBe("ignored");
  });

  it("keeps Review only for a card that can't be answered in place", () => {
    pendingRequests.value = [ask("a", card({ risk: "high" }))];
    expect(entry(push())?.actions).toBeUndefined();
    pendingRequests.value = [ask("a", card(), { kind: "install" })];
    expect(entry(push())?.actions).toBeUndefined();
    pendingRequests.value = [ask("a", null)];
    expect(entry(push())?.actions).toBeUndefined();
  });

  it("leaves other presses to the usual routing", () => {
    push();
    expect(routeTideAnswer("open", REQUESTS_KEY, undefined)).toBeNull();
    expect(routeTideAnswer("dismiss", REQUESTS_KEY, undefined)).toBeNull();
    expect(routeTideAnswer("action", "dev.mini.notes/run", TIDE_APPROVE)).toBeNull();
    expect(routeTideAnswer("action", REQUESTS_KEY, "other")).toBeNull();
  });
});

// Round sixty-two: several waiting requests (round sixty's "Not built: answering when several wait"). The entry answers the one
// that has waited longest, named by its own summary, with how many more wait under it; the guard runs again for each new offer.
describe("the Island app's request entry when several wait", () => {
  const several = () => {
    const t = Date.now();
    pendingRequests.value = [ask("new", card(), { createdAt: t }), ask("old", card({ what: { text: "Edit 9 lines in Q4 plan", source: "mini" } }), { createdAt: t - 120_000 }), ask("mid", card(), { createdAt: t - 60_000 })];
  };
  const armed = () => { push(); tideCardOpen(true); wait(CLICK_GUARD_MS + 10); push(); };

  it("offers the one that waited longest, says how many more wait, and allows it once on a guarded press", async () => {
    several();
    const e = entry(push());
    expect(e?.title).toBe("Edit the note old");
    expect(e?.subtitle).toBe("Edit 9 lines in Q4 plan → Notes · Finance notebook");
    expect(e?.expanded?.rows).toEqual([{ label: "Cost", value: "Free" }, { label: "Undo", value: "↺ Rewind restores it" }, { label: "Also waiting", value: "2 more, in Requests" }]);
    expect(moreLine(1)).toBe("1 more, in Requests");
    expect(approveOf(list())?.disabled).toBe(true);
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
    tideCardOpen(true);
    wait(CLICK_GUARD_MS + 10);
    expect(approveOf(push())?.disabled).toBeUndefined();
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ok");
    await flush();
    expect(decide).toHaveBeenCalledTimes(1);
    expect((decide.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["old", "allow_once"]);
  });

  it("brings the next one up as a new offer whose Approve waits out the guard again", () => {
    several();
    armed();
    pendingRequests.value = pendingRequests.value.filter((r) => r.id !== "old");
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
    const e = entry(push());
    expect(e?.title).toBe("Edit the note mid");
    expect(e?.expanded?.rows?.at(-1)).toEqual({ label: "Also waiting", value: "1 more, in Requests" });
    expect(approveOf(list())?.disabled).toBe(true);
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
    wait(CLICK_GUARD_MS + 10);
    expect(approveOf(push())?.disabled).toBeUndefined();
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ok");
    expect((decide.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["mid", "allow_once"]);
  });

  it("starts the guard again and sends nothing when another request arrives under it", () => {
    several();
    armed();
    pendingRequests.value = [...pendingRequests.value, ask("newer")];
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_DENY)).toBe("ignored");
    expect(entry(push())?.expanded?.rows?.at(-1)?.value).toBe("3 more, in Requests");
    expect(approveOf(list())?.disabled).toBe(true);
    expect(decide).not.toHaveBeenCalled();
  });

  it("skips requests set aside with Not now or held by Quiet hour, as the count does", () => {
    several();
    dismissedRequests.value = new Set(["old"]);
    expect(entry(push())?.title).toBe("Edit the note mid");
    quietHeldRequests.value = new Set(["mid"]);
    const e = entry(push());
    expect(e?.title).toBe("Edit the note new");
    expect(e?.legacy?.requestId).toBe("new");
    expect(e?.expanded?.rows?.some((r) => r.label === "Also waiting")).toBe(false);
  });

  it("denies the one on top, once, and offers nothing while someone else may be looking", async () => {
    several();
    push();
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_DENY)).toBe("ok");
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_DENY)).toBe("ignored");
    await flush();
    expect((decide.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["old", "deny"]);
    stopTideGuard();
    labGlance.value = true;
    glanceManual.value = "beside";
    const e = entry(push());
    expect(e?.actions).toBeUndefined();
    expect(e?.title).toBe("3 requests need you");
  });
});
