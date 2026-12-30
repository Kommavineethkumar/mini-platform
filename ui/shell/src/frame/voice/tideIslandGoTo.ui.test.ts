// @vitest-environment happy-dom
// Tide (command.html#tide; LABS-BUILT round seventy-two, "Not built: Go to on the Island app's own entry"): when the Island
// app presents the island, its Needs you entry offers Go to the pane the request came from, by round seventy's rule: the
// pane is on screen and not in front, the request's words may show, never for Mini's own pages. Only the press moves focus,
// after reading everything again; nothing is answered and the request keeps waiting. Approve's guard starts again when the
// button comes or goes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import type { PresentedActivity } from "@mini/sdk/island";

vi.mock("../sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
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
import { apps, dismissedRequests, focusedId, islandEntries, layout, pendingRequests, toasts } from "../../state/store";
import { toolbarStates } from "../../state/toolbar";
import { emptyLayout, type ShellLayout } from "../../state/layout";
import { activityNow, activityState, buildPresented } from "../../state/islandActivities";
import { CLICK_GUARD_MS, type ApprovalCard } from "../../state/trustModel";
import { REQUESTS_KEY, TIDE_APPROVE, TIDE_DENY, noteTidePushed, routeTideAnswer, stopTideGuard, tideAnswerItems, tideCardOpen } from "./tideIslandApp";
import { stopTideWait, tideWaitItems } from "./tideIslandWait";
import { TIDE_GOTO, routeTideGoTo, stopTideGoTo, tideGoToItems } from "./tideIslandGoTo";

const AGENT = "dev.mini.agent";
const BROWSER = "dev.mini.browser";
const NOTES = "dev.mini.notes";
const app = (id: string, name: string) => ({
  id, enabled: true, scope: { kind: "user" },
  manifest: { name, capabilities: [], views: [{ id: "main", slots: ["pane"] }], entry: { ui: "ui/index.html" } },
}) as never;
const pane = (id: string, appId: string) => ({ id, appId, viewId: "main", slot: "pane" as const });
const three = (): ShellLayout => ({ ...emptyLayout(3), items: [pane("b1", BROWSER), pane("a1", AGENT), pane("n1", NOTES)] });

/** A low-risk card with every cell known, so the entry answers in place. */
const card = (over: Partial<ApprovalCard> = {}): ApprovalCard => ({
  v: 1, kind: "edit", risk: "low", riskClass: "write_local", title: "Fill the form",
  who: { kind: "agent", name: "Agent" },
  what: { text: "Type 2 fields", source: "mini" },
  where: { text: "Browser · example.com", source: "mini" },
  cost: { text: "Free", source: "mini" },
  undo: { text: "You can clear them", state: "undoable", source: "mini" },
  offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once" }],
  flags: [], routedTo: "user", expiresAt: Date.now() + 600_000, ...over,
});
/** The Agent asking to act in the Browser. */
const ask = (id: string, over: Partial<ApprovalRequest> = {}, c: ApprovalCard = card()): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "run_1", appId: AGENT }, appId: BROWSER, summary: `Fill the form ${id}`,
  detail: { card: c }, risk: "low", status: "pending", limits: null, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  ...over,
} as ApprovalRequest);

/** What IslandHost sends: the presented list with Tide's answer, Go to and wait added, in that order. */
const list = (): PresentedActivity[] => tideWaitItems(tideGoToItems(tideAnswerItems(buildPresented(activityState.value, islandEntries.value, () => "Mini", activityNow.value))));
const entry = (items: PresentedActivity[]) => items.find((a) => a.key === REQUESTS_KEY);
const labels = (items: PresentedActivity[]) => entry(items)?.actions?.map((x) => x.label) ?? [];
const approveOf = (items: PresentedActivity[]) => entry(items)?.actions?.find((x) => x.id === TIDE_APPROVE);
/** Send the list, as IslandHost does after each post. */
const push = () => { const items = list(); noteTidePushed(); return items; };
const goTo = () => routeTideGoTo("action", REQUESTS_KEY, TIDE_GOTO);
const wait = (ms: number) => { vi.advanceTimersByTime(ms); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => setTimeout(() => f(Date.now()), 16));
  stopTideGuard();
  stopTideGoTo();
  toasts.value = [];
  dismissedRequests.value = new Set();
  toolbarStates.value = {};
  decide.mockClear();
  apps.value = [app(BROWSER, "Browser"), app(AGENT, "Agent"), app(NOTES, "Notes")];
  layout.value = three();
  focusedId.value = "n1";
  labTide.value = true;
  pendingRequests.value = [ask("a")];
});
afterEach(() => {
  stopTideGuard();
  stopTideGoTo();
  stopTideWait();
  labTide.value = false;
  labGlance.value = false;
  glanceManual.value = "you";
  pendingRequests.value = [];
  toasts.value = [];
  toolbarStates.value = {};
  apps.value = [];
  layout.value = emptyLayout();
  focusedId.value = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Go to on the Island app's Needs you entry", () => {
  it("comes first, before Deny and Approve, and keeps the cells and the wait", () => {
    const items = push();
    expect(labels(items)).toEqual(["Go to Browser", "Deny", "Approve"]);
    expect(entry(items)?.expanded?.rows?.map((r) => r.label)).toEqual(["Cost", "Undo", "Waiting"]);
  });

  it("only the press moves focus to the pane; nothing is answered and the request keeps waiting", () => {
    push();
    expect(goTo()).toBe("moved");
    expect(focusedId.value).toBe("b1");
    expect(decide).not.toHaveBeenCalled();
    expect(pendingRequests.value.map((r) => r.id)).toEqual(["a"]);
    // The pane is now in front: the button goes, and a second press does nothing.
    expect(labels(push())).toEqual(["Deny", "Approve"]);
    expect(goTo()).toBe("ignored");
  });

  it("starts Approve's guard again when the button comes or goes, and sends nothing for the old row", () => {
    push();
    tideCardOpen(true);
    wait(CLICK_GUARD_MS + 10);
    expect(approveOf(push())?.disabled).toBeUndefined();
    focusedId.value = "b1";
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
    expect(approveOf(push())?.disabled).toBe(true);
    wait(CLICK_GUARD_MS + 10);
    expect(approveOf(push())?.disabled).toBeUndefined();
    focusedId.value = "n1";
    expect(labels(list())[0]).toBe("Go to Browser");
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_APPROVE)).toBe("ignored");
    expect(approveOf(push())?.disabled).toBe(true);
    expect(decide).not.toHaveBeenCalled();
  });

  it("is offered alone for a request that is not answered in place, and goes to the Agent for its question", () => {
    pendingRequests.value = [ask("h", { risk: "high" }, card({ risk: "high" }))];
    expect(labels(push())).toEqual(["Go to Browser"]);
    pendingRequests.value = [ask("q", { kind: "question", appId: undefined, detail: { prompt: "Which one?", choices: [{ id: "x", label: "X" }] } })];
    expect(labels(push())).toEqual(["Go to Agent"]);
  });

  it("goes to the longest-waiting of several when the entry offers it, and not when the entry is only a count", () => {
    pendingRequests.value = [ask("old", { appId: NOTES, createdAt: Date.now() - 60_000 }), ask("new")];
    focusedId.value = "b1";
    expect(labels(push())).toEqual(["Go to Notes", "Deny", "Approve"]);
    expect(goTo()).toBe("moved");
    expect(focusedId.value).toBe("n1");
    // The oldest can't be answered in place: the entry stays the count and names no request, so it has no Go to.
    pendingRequests.value = [ask("old", { createdAt: Date.now() - 60_000, risk: "high" }, card({ risk: "high" })), ask("new")];
    focusedId.value = "a1";
    expect(labels(push())).toEqual([]);
    expect(goTo()).toBe("ignored");
  });

  it("has no button with Tide off, while someone else may be looking, for a pane not on screen, or for Mini's own page", () => {
    labTide.value = false;
    expect(labels(push())).toEqual([]);
    labTide.value = true;
    labGlance.value = true;
    glanceManual.value = "beside";
    expect(labels(push()).some((l) => l.startsWith("Go to"))).toBe(false);
    glanceManual.value = "you";
    layout.value = { ...emptyLayout(1), items: [pane("n1", NOTES)] };
    expect(labels(push()).some((l) => l.startsWith("Go to"))).toBe(false);
    layout.value = { ...emptyLayout(2), items: [pane("c1", "core"), pane("n1", NOTES)] };
    pendingRequests.value = [ask("m", { appId: "core", actor: { kind: "app", appId: "core" } } as Partial<ApprovalRequest>)];
    expect(labels(push()).some((l) => l.startsWith("Go to"))).toBe(false);
  });

  it("reads everything again at the press and moves nothing once it changed", () => {
    push();
    // The pane closed under the button.
    layout.value = { ...emptyLayout(1), items: [pane("n1", NOTES)] };
    expect(goTo()).toBe("ignored");
    expect(focusedId.value).toBe("n1");
    // Tide went off.
    layout.value = three();
    push();
    labTide.value = false;
    expect(goTo()).toBe("ignored");
    // Another request is now the one waiting.
    labTide.value = true;
    push();
    pendingRequests.value = [ask("b")];
    expect(goTo()).toBe("ignored");
    // The request was answered elsewhere.
    pendingRequests.value = [ask("b")];
    push();
    pendingRequests.value = [];
    expect(goTo()).toBe("ignored");
    expect(focusedId.value).toBe("n1");
  });

  it("routes only its own action on the Needs you entry", () => {
    push();
    expect(routeTideGoTo("action", REQUESTS_KEY, TIDE_DENY)).toBeNull();
    expect(routeTideGoTo("open", REQUESTS_KEY, undefined)).toBeNull();
    expect(routeTideGoTo("action", "dev.mini.notes/sync", TIDE_GOTO)).toBeNull();
    expect(routeTideAnswer("action", REQUESTS_KEY, TIDE_GOTO)).toBeNull();
  });
});
