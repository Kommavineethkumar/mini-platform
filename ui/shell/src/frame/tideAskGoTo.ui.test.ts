// @vitest-environment happy-dom
// Tide (command.html#tide): "an item opens in the pane that owns it", for a request too. With the lab on, a request's toast
// offers Go to <app> when the pane it belongs to (the app it is about, else the app or Agent that asked, as the Ambient rim
// picks it) is on screen and not the pane the person is in. Only the press moves focus; nothing is answered, the toast
// stays with its answer, and Approve's click guard starts again when the button comes or goes.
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
const decide = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../api/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../api/client")>();
  (mod.api as { decide: unknown }).decide = decide;
  return mod;
});

import { labGlance, labTide, labTideSnooze } from "../state/labSignals";
import { clearLabUse, quietDays } from "../state/labUse";
import { setGlanceAudience } from "../state/glanceSafeStore";
import { apps, dismissedRequests, focusedId, layout, pendingRequests, toasts } from "../state/store";
import { toolbarStates } from "../state/toolbar";
import { clearSnoozes } from "../state/requestSnooze";
import { emptyLayout, type ShellLayout } from "../state/layout";
import { CLICK_GUARD_MS, type ApprovalCard } from "../state/trustModel";
import { Toasts } from "./Overlays";
import { agentHolds, askGoToPress, askPane, panesOnScreen } from "./tideAskGoTo";
import { clearShown, guardArmed } from "./tideCells";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const AGENT = "dev.mini.agent";
const BROWSER = "dev.mini.browser";
const NOTES = "dev.mini.notes";
const app = (id: string, name: string) => ({
  id, enabled: true, scope: { kind: "user" },
  manifest: { name, capabilities: [], views: [{ id: "main", slots: ["pane"] }], entry: { ui: "ui/index.html" } },
}) as never;
const pane = (id: string, appId: string) => ({ id, appId, viewId: "main", slot: "pane" as const });
const three = (): ShellLayout => ({ ...emptyLayout(3), items: [pane("b1", BROWSER), pane("a1", AGENT), pane("n1", NOTES)] });

/** A low-risk card with every cell known, so the toast answers in place. */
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

interface Action { label: string; kind?: string; disabled?: boolean; run: () => unknown }
interface Item { id: string | number; actions?: Action[] }
let root: HTMLElement;
const items = () => must(stack.props.at(-1), "toast stack props").items as Item[];
const req = (id: string) => must(items().find((t) => t.id === `req:${id}`), `toast ${id}`);
const labels = (id: string) => (req(id).actions ?? []).map((a) => a.label);
const draw = () => act(() => { render(h(Toasts, {}), root); });
const press = (id: string, label: string) => act(() => { void must(req(id).actions?.find((a) => a.label === label), label).run(); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  stack.props = [];
  toasts.value = [];
  pendingRequests.value = [];
  dismissedRequests.value = new Set();
  toolbarStates.value = {};
  clearSnoozes();
  clearShown();
  decide.mockClear();
  apps.value = [app(BROWSER, "Browser"), app(AGENT, "Agent"), app(NOTES, "Notes")];
  layout.value = three();
  focusedId.value = "n1";
  labTide.value = true;
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labTide.value = false; labTideSnooze.value = false;
  setGlanceAudience("you");
  labGlance.value = false;
  pendingRequests.value = [];
  toolbarStates.value = {};
  apps.value = [];
  layout.value = emptyLayout();
  focusedId.value = null;
  clearSnoozes();
  clearShown();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("which pane a request belongs to", () => {
  const panes = panesOnScreen(three());
  it("is the app it is about, else the app or Agent that asked, never the pane in focus", () => {
    expect(askPane(ask("a"), panes, new Set(), "n1")).toEqual({ item: "b1", app: BROWSER });
    expect(askPane(ask("a", { appId: undefined }), panes, new Set(), "n1")).toEqual({ item: "a1", app: AGENT });
    expect(askPane(ask("a"), panes, new Set(), "b1")).toBeNull();
    expect(askPane(ask("a", { appId: "dev.mini.mail", actor: { kind: "app", appId: "dev.mini.mail" } }), panes, new Set(), "n1")).toBeNull();
    expect(askPane(ask("a", { status: "allowed" }), panes, new Set(), "n1")).toBeNull();
  });
  it("of two Browser panes, is the one whose tab the Agent's hands are in", () => {
    const two = panesOnScreen({ ...emptyLayout(3), items: [pane("b1", BROWSER), pane("b2", BROWSER), pane("n1", NOTES)] });
    expect(askPane(ask("a"), two, new Set(), "n1")).toEqual({ item: "b1", app: BROWSER });
    expect(askPane(ask("a"), two, agentHolds({ b2: { agent: { label: "Agent" } }, b1: {} }), "n1")).toEqual({ item: "b2", app: BROWSER });
  });
  it("is none for Mini's own pages or a pane not on screen", () => {
    const core = panesOnScreen({ ...emptyLayout(2), items: [{ id: "c1", appId: "core", viewId: "settings", slot: "pane" }, pane("n1", NOTES)] });
    expect(askPane(ask("a", { appId: "core", actor: { kind: "system" } }), core, new Set(), "n1")).toBeNull();
    // A one-column layout shows only one pane: the Browser is not on screen.
    const one = panesOnScreen({ ...emptyLayout(1), items: [pane("n1", NOTES)] });
    expect(askPane(ask("a"), one, new Set(), "n1")).toBeNull();
  });
});

describe("the request's toast", () => {
  it("offers Go to Browser before its answer; only the press moves focus, nothing is answered and the toast stays", () => {
    pendingRequests.value = [ask("a")];
    draw();
    expect(labels("a")).toEqual(["Go to Browser", "Don't allow", "Allow once"]);
    expect(req("a").actions?.[0]?.kind).toBe("ghost");
    press("a", "Go to Browser");
    expect(focusedId.value).toBe("b1");
    expect(decide).not.toHaveBeenCalled();
    expect(pendingRequests.value.map((r) => r.id)).toEqual(["a"]);
    // In that pane now: the button goes, the answer stays.
    expect(labels("a")).toEqual(["Don't allow", "Allow once"]);
  });

  it("starts Approve's guard again when the button comes or goes, so a second click never lands on it", async () => {
    pendingRequests.value = [ask("a")];
    draw();
    await act(async () => { vi.advanceTimersByTime(CLICK_GUARD_MS + 10); });
    expect(guardArmed("a")).toBe(true);
    press("a", "Go to Browser");
    expect(guardArmed("a")).toBe(false);
    expect(must(req("a").actions?.find((a) => a.label === "Allow once")).disabled).toBe(true);
    press("a", "Allow once");
    expect(decide).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(CLICK_GUARD_MS + 10); });
    expect(guardArmed("a")).toBe(true);
    // Moving away brings the button back, and the guard starts again.
    act(() => { focusedId.value = "n1"; });
    expect(labels("a")).toEqual(["Go to Browser", "Don't allow", "Allow once"]);
    expect(guardArmed("a")).toBe(false);
  });

  it("sits before Snooze under Requests wait for an answer", () => {
    labTideSnooze.value = true;
    pendingRequests.value = [ask("a")];
    draw();
    expect(labels("a")[0]).toBe("Go to Browser");
    expect(labels("a").at(-1)).toBe("Allow once");
    expect(labels("a").some((l) => l.startsWith("Snooze"))).toBe(true);
  });

  it("has no button with Tide off, while someone else may be looking, or with nothing on screen to go to", () => {
    labTide.value = false;
    pendingRequests.value = [ask("a")];
    draw();
    expect(labels("a")).not.toContain("Go to Browser");
    act(() => { labTide.value = true; });
    expect(labels("a")).toContain("Go to Browser");
    labGlance.value = true;
    act(() => { setGlanceAudience("beside"); });
    expect(labels("a").some((l) => l.startsWith("Go to"))).toBe(false);
    act(() => { setGlanceAudience("you"); });
    expect(labels("a")).toContain("Go to Browser");
    act(() => { layout.value = { ...emptyLayout(1), items: [pane("n1", NOTES)] }; });
    expect(labels("a").some((l) => l.startsWith("Go to"))).toBe(false);
  });

  it("goes to the Agent's pane for a question it asked", () => {
    pendingRequests.value = [ask("q", { kind: "question", appId: undefined, detail: { prompt: "Which one?", choices: [{ id: "x", label: "X" }] } })];
    draw();
    expect(labels("q")).toEqual(["Go to Agent", "Answer"]);
  });
});

describe("the press", () => {
  it("does nothing with Tide off, once the request is answered, or when the pane is gone; a move counts as use", () => {
    clearLabUse();
    const used = () => quietDays("tide", true, Date.now() + 60 * 86_400_000) === 60;
    pendingRequests.value = [ask("a")];
    labTide.value = false;
    expect(askGoToPress("a")).toBe(false);
    labTide.value = true;
    pendingRequests.value = [];
    expect(askGoToPress("a")).toBe(false);
    pendingRequests.value = [ask("a")];
    layout.value = { ...emptyLayout(2), items: [pane("a1", AGENT), pane("n1", NOTES)] };
    // The Browser closed: the Agent that asked is the pane now.
    expect(askGoToPress("a")).toBe(true);
    expect(focusedId.value).toBe("a1");
    expect(used()).toBe(true);
    layout.value = { ...emptyLayout(1), items: [pane("n1", NOTES)] };
    focusedId.value = "n1";
    expect(askGoToPress("a")).toBe(false);
    expect(focusedId.value).toBe("n1");
    clearLabUse();
  });
});
