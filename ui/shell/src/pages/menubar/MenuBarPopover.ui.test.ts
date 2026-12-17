// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { GlanceModel } from "../../state/glanceModel";
import * as presenter from "../../state/glancePresenter";
import * as bridge from "../../state/desktopBridge";
import { CLICK_GUARD_MS } from "../../state/trustModel";
import { platformKind } from "@mini/kit";
import { formatChord, osOf } from "../../state/shortcutsModel";
import { GLOBAL_PALETTE_CHORD, headLine, MenuBarPopover, PAUSE_LABEL, PAUSE_MINUTES, RESUME_LABEL } from "./MenuBarPopover";

const model = (over: Partial<GlanceModel> = {}): GlanceModel => ({
  v: 1, audience: "open", requests: [], requestsMore: 0, activities: [], status: [], widgets: [], actions: [],
  counts: { requests: 0, urgent: 0, activities: 0 }, ...over,
});
const line = { what: "Send 1 email, 86 words", where: "Mail · accounts@northwind.example", cost: "Free", undo: "Can't be undone", undoState: "no" as const };
const req = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, appId: "dev.mini.notes", appName: "Notes", summary: `Do ${id}`, risk: "low" as const, inPlace: true, line, ...over });
const snapshot = (over: Record<string, unknown> = {}) =>
  ({ locked: false, services: 2, routines: 1, pendingApprovals: 3, pausedUntil: null, keepRunning: true, ...over });

let root: HTMLElement;
let send: ReturnType<typeof vi.fn>;
let answer: (r: presenter.GlanceActResult) => void;
const show = async (m: GlanceModel | null, snap = snapshot()) => {
  await act(() => { presenter.glance.value = m; bridge.menubarSession.value = { shown: true, snapshot: snap as never }; });
};
const text = () => root.textContent ?? "";
/** What the eye sees: the text without the words only a screen reader hears. */
const seen = (el: Element) => { const c = el.cloneNode(true) as Element; c.querySelectorAll(".sr-only").forEach((x) => x.remove()); return c.textContent?.replace(/\s+/g, " ").trim() ?? ""; };
/** The element, or a failed test when it is not there. */
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("not found"); return x; };
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => { await act(() => { must(button(name)).click(); }); };
/** Waits out the click-through guard on Allow once (spec 5.10). */
const armed = () => act(() => new Promise<void>((r) => setTimeout(r, CLICK_GUARD_MS + 20)));

beforeEach(async () => {
  root = document.createElement("div"); document.body.append(root);
  send = vi.fn(() => new Promise<presenter.GlanceActResult>((resolve) => { answer = resolve; }));
  vi.spyOn(presenter, "sendGlanceAct").mockImplementation(send as never);
  vi.spyOn(bridge, "requestMenubarReady").mockImplementation(() => {});
  await show(null);
  await act(() => { render(h(MenuBarPopover, {}), root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); presenter.glance.value = null; vi.restoreAllMocks(); });

describe("the menu bar popover", () => {
  it("draws today's rows when no model has arrived", () => {
    expect(text()).toContain("Approvals");
    expect(text()).toContain("Services");
    expect(text()).toContain("Command palette");
    expect(text()).toContain("Background tasks");
    expect(text()).not.toContain("All quiet");
    expect(button("Customize…")).toBeUndefined();
  });

  it("without a model, shows a count only above 0 and leaves Settings to the head's gear", async () => {
    await show(null, snapshot({ pendingApprovals: 0, services: 2, routines: 0 }));
    expect([...root.querySelectorAll(".mb-stat")].map((b) => b.getAttribute("aria-label"))).toEqual(["Running services: 2"]);
    await show(null, snapshot({ pendingApprovals: 0, services: 0, routines: 0 }));
    expect(root.querySelector(".mb-metrics")).toBeNull();
    // What the tiles opened is still one press away: Open Mini and Background tasks; Settings is the gear in the head.
    expect(button("Open Mini")).toBeDefined();
    expect(text()).toContain("Background tasks");
    expect(text()).not.toContain("Settings…");
    expect(root.querySelector('.mb-head button[aria-label="Settings"]')).not.toBeNull();
  });

  it("names Pause by what it does, in the tray menu's words", async () => {
    // crates/mini-desktop/src/background.rs: PAUSE_MINUTES = 60, tray item "Pause background work for 1 hour".
    expect(PAUSE_MINUTES).toBe(60);
    expect(PAUSE_LABEL).toBe("Pause background work for 1 hour");
    expect(button("Pause")?.getAttribute("aria-label")).toBe(PAUSE_LABEL);
    await show(null, snapshot({ pausedUntil: Date.now() + 30 * 60_000 }));
    expect(button("Resume")?.getAttribute("aria-label")).toBe(RESUME_LABEL);
    expect(RESUME_LABEL).toBe("Resume background work");
  });

  it("writes the global palette key for this computer, and no stale Settings key", () => {
    // The desktop registers Super+Shift+K on a Mac and Control+Shift+K elsewhere (crates/mini-desktop/src/app.rs).
    expect(formatChord(GLOBAL_PALETTE_CHORD, "mac")).toBe("⇧⌘K");
    expect(formatChord(GLOBAL_PALETTE_CHORD, "windows")).toBe("Ctrl+Shift+K");
    const keys = [...root.querySelectorAll(".mb-list .kbd")].map((k) => k.textContent);
    expect(keys).toEqual([formatChord(GLOBAL_PALETTE_CHORD, osOf(platformKind()))]);
  });

  it("all quiet when the model is empty", async () => {
    await show(model());
    expect(root.querySelector(".mb-quiet")?.textContent).toBe("All quiet");
    expect(root.querySelectorAll(".mb-sec").length).toBe(0);
    expect(text()).not.toContain("Approvals");
    expect(button("Open Mini")).toBeDefined();
    expect(button("Customize…")).toBeDefined();
    expect(button("Quit Mini")).toBeDefined();
  });

  it("shows each request in the Line form, and offers Allow once and Don't allow only", async () => {
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }));
    const row = must(root.querySelector(".mb-req"));
    expect(seen(must(row.querySelector(".mb-req-l1")))).toBe("Send 1 email, 86 words → Mail · accounts@northwind.example");
    expect(seen(must(row.querySelector(".mb-req-l2")))).toBe("Free · ⚠ Can't be undone");
    expect([...row.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Don't allow", "Allow once"]);
    expect(text()).not.toMatch(/for this task|Always/);
  });

  it("Allow once waits out the click-through guard; Don't allow never does", async () => {
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }));
    expect(must(button("Allow once")).disabled).toBe(true);
    expect(must(button("Don't allow")).disabled).toBe(false);
    await press("Allow once");
    expect(send).not.toHaveBeenCalled();
    await armed();
    expect(must(button("Allow once")).disabled).toBe(false);
  });

  it("allow sends a decide act and disables the buttons", async () => {
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }));
    await armed();
    await press("Allow once");
    expect(send).toHaveBeenCalledWith({ kind: "decide", id: "r1", decision: "allow" });
    expect(must(button("Allow once")).disabled).toBe(true);
    expect(must(button("Don't allow")).disabled).toBe(true);
    await press("Allow once");
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => { answer({ ok: true }); await Promise.resolve(); });
    expect(must(button("Allow once")).disabled).toBe(false);
    expect(root.querySelector(".mb-err")).toBeNull();
  });

  it("deny sends a decide act", async () => {
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }));
    await press("Don't allow");
    expect(send).toHaveBeenCalledWith({ kind: "decide", id: "r1", decision: "deny" });
  });

  it("a failed act shows the message", async () => {
    await show(model({ requests: [req("r1"), req("r2")], counts: { requests: 2, urgent: 0, activities: 0 } }));
    await armed();
    await act(() => { root.querySelectorAll<HTMLButtonElement>(".mb-req .btn.primary")[1].click(); });
    await act(async () => { answer({ ok: false, message: "No longer available" }); await Promise.resolve(); });
    const rows = root.querySelectorAll(".mb-req");
    expect(rows[1].querySelector(".mb-err")?.textContent).toBe("No longer available");
    expect(rows[0].querySelector(".mb-err")).toBeNull();
    expect(rows[1].querySelector<HTMLButtonElement>(".btn.primary")!.disabled).toBe(false);
  });

  it("high risk offers Review only, which opens that request's full card in Mini", async () => {
    await show(model({ requests: [req("r1", { risk: "high", inPlace: false })], counts: { requests: 1, urgent: 1, activities: 0 } }));
    expect(button("Allow once")).toBeUndefined();
    expect(button("Don't allow")).toBeUndefined();
    await press("Review");
    expect(send).toHaveBeenCalledWith({ kind: "open", target: { request: "r1" } });
  });

  it("a legacy request shows its summary and Review only", async () => {
    await show(model({ requests: [req("r1", { inPlace: false, line: undefined, summary: "Do the thing" })], counts: { requests: 1, urgent: 0, activities: 0 } }));
    const row = must(root.querySelector(".mb-req"));
    expect(must(row.querySelector(".sum")).textContent).toBe("Do the thing");
    expect([...row.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Review"]);
  });

  it("while presenting a row says only \"Needs you\"", async () => {
    await show(model({ audience: "presenting", requests: [{ id: "r1", appId: "", appName: "Mini", summary: "Needs you", risk: "low", inPlace: false, hidden: true }], counts: { requests: 1, urgent: 0, activities: 0 } }));
    const row = must(root.querySelector(".mb-req"));
    expect(row.textContent).toBe("Needs youReview");
    expect(row.querySelector(".app")).toBeNull();
  });

  it("ends line 2 with the Agent ID quietly, the whole sentence on hover, and offers the same buttons (Labs)", async () => {
    const SIGNS_IN = "Signs in to tickets with its own agent ID (agent/dev.mini.agent)";
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }));
    const plain = must(root.querySelector(".mb-req"));
    expect(plain.querySelector(".mb-req-agent")).toBeNull();
    const offers = [...plain.querySelectorAll("button")].map((b) => b.textContent?.trim());
    await show(model({ requests: [req("r1", { line: { ...line, agent: { short: "agent/dev.mini.agent", text: SIGNS_IN } } })], counts: { requests: 1, urgent: 0, activities: 0 } }));
    const row = must(root.querySelector(".mb-req"));
    const l2 = must(row.querySelector(".mb-req-l2"));
    expect(seen(l2)).toBe("Free · ⚠ Can't be undone · agent/dev.mini.agent");
    expect(l2.textContent).toContain(". Agent ID: agent/dev.mini.agent");
    const agent = must(l2.querySelector(".mb-req-agent"));
    expect(agent.getAttribute("title")).toBe(SIGNS_IN);
    expect(agent.hasAttribute("data-outside")).toBe(false);
    // Still two lines, not three.
    expect(row.querySelectorAll(".mb-req-text > span").length).toBe(3);
    expect([...row.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(offers);
  });

  it("marks an agent outside the fence, and starts the grant guard again when only the Agent ID changes (Labs)", async () => {
    const id = { short: "agent/dev.mini.agent", text: "Signs in to tickets with its own agent ID (agent/dev.mini.agent)" };
    await show(model({ requests: [req("r1", { line: { ...line, agent: id } })], counts: { requests: 1, urgent: 0, activities: 0 } }));
    await armed();
    expect(button("Allow once")?.disabled).toBe(false);
    const outside = { short: "No agent ID here", text: "Gets no agent ID for tickets in this workspace: it takes agents from workspace Work only", outside: true as const };
    await show(model({ requests: [req("r1", { line: { ...line, agent: outside } })], counts: { requests: 1, urgent: 0, activities: 0 } }));
    expect(button("Allow once")?.disabled).toBe(true);
    const agent = must(root.querySelector(".mb-req-agent"));
    expect(agent.textContent).toContain("No agent ID here");
    expect(agent.hasAttribute("data-outside")).toBe(true);
    await armed();
    expect(button("Allow once")?.disabled).toBe(false);
  });

  it("never shows an Agent ID on a presenting row (Labs)", async () => {
    const hidden = { id: "r1", appId: "", appName: "Mini", summary: "Needs you", risk: "low" as const, inPlace: false, hidden: true as const,
      line: { ...line, agent: { short: "agent/dev.mini.agent", text: "Signs in to tickets with its own agent ID (agent/dev.mini.agent)" } } };
    await show(model({ audience: "presenting", requests: [hidden], counts: { requests: 1, urgent: 0, activities: 0 } }));
    expect(root.querySelector(".mb-req")?.textContent).toBe("Needs youReview");
    expect(root.querySelector(".mb-req-agent")).toBeNull();
  });

  it("locked model shows counts and no actions", async () => {
    await show(model({ audience: "locked", counts: { requests: 2, urgent: 1, activities: 3 } }), snapshot({ locked: true }));
    expect(text()).toContain("Mini is locked");
    expect(text()).toContain("2 waiting for you · 3 running");
    expect(button("Allow once")).toBeUndefined();
    expect(button("Don't allow")).toBeUndefined();
    expect(button("Customize…")).toBeUndefined();
    expect(button("Pause")).toBeUndefined();
    expect(button("Open & Unlock Mini")).toBeDefined();
  });

  it("does not draw an unlocked model once the desktop says Mini is locked", async () => {
    await show(model({ requests: [req("r1", { summary: "Send the payroll file" })], counts: { requests: 1, urgent: 0, activities: 0 } }), snapshot({ locked: true }));
    expect(text()).toContain("Mini is locked");
    expect(text()).not.toContain("payroll");
    expect(button("Allow once")).toBeUndefined();
  });

  it("more row opens requests", async () => {
    await show(model({ requests: [req("r1")], requestsMore: 4, counts: { requests: 5, urgent: 0, activities: 0 } }));
    await press("4 more…");
    expect(send).toHaveBeenCalledWith({ kind: "open", target: "requests" });
  });

  it("draws activities, status, widgets and pinned actions, and sends their presses", async () => {
    await show(model({
      activities: [{ key: "dev.mini.notes/a", appId: "dev.mini.notes", appName: "Notes", title: "Exporting", progress: 0.5, actions: [{ id: "stop", label: "Stop" }] }],
      status: [{ appId: "dev.mini.ci", icon: "check", text: "Build #214" }],
      widgets: [{ appId: "dev.mini.capital", widget: "pnl", title: "Capital", text: "+2.1%" }],
      actions: [{ appId: "dev.mini.notes", id: "new", label: "New note" }],
      counts: { requests: 0, urgent: 0, activities: 1 },
    }));
    expect(root.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow")).toBe("50");
    expect(root.querySelector("[role=progressbar]")?.getAttribute("aria-label")).toBe("Progress: Exporting");
    expect(text()).toContain("Build #214");
    expect(text()).toContain("+2.1%");
    await press("Stop");
    expect(send).toHaveBeenLastCalledWith({ kind: "activity", key: "dev.mini.notes/a", action: "stop" });
    await press("New note");
    expect(send).toHaveBeenLastCalledWith({ kind: "action", appId: "dev.mini.notes", id: "new" });
    await act(() => { root.querySelector<HTMLButtonElement>(".mb-act-main")!.click(); });
    expect(send).toHaveBeenLastCalledWith({ kind: "open", target: { appId: "dev.mini.notes" } });
  });

  it("Customize asks the main window for the dialog", async () => {
    await show(model());
    await press("Customize…");
    expect(send).toHaveBeenCalledWith({ kind: "open", target: "customize" });
  });

  it("announces a request that arrives while it is open, once", async () => {
    const live = () => root.querySelector("[aria-live=polite]")?.textContent;
    await show(model());
    expect(live()).toBe("");
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }));
    expect(live()).toBe("New request from Notes");
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 }, status: [{ appId: "a", icon: "check" }] }));
    expect(live()).toBe("New request from Notes");
  });

  it("a request that arrives while it is open does not take focus", async () => {
    await show(model());
    const before = document.activeElement;
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }));
    expect(document.activeElement).toBe(before);
  });

  it("puts the keyboard on the first request when it opens", async () => {
    await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; presenter.glance.value = model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }); });
    await act(() => { bridge.menubarSession.value = { shown: true, snapshot: snapshot() as never }; });
    expect(document.activeElement).toBe(button("Don't allow"));
  });

  it("says in one line under the name what Mini is doing", async () => {
    const at = { locked: false, pausedUntil: null, now: 1000, waiting: 0, running: 0 };
    expect(headLine(at)).toBe("Up to date");
    expect(headLine({ ...at, waiting: 2, running: 1 })).toBe("2 waiting for you · 1 running");
    expect(headLine({ ...at, pausedUntil: 1000 + 40 * 60_000 })).toBe("Paused · 40 min left");
    expect(headLine({ ...at, locked: true, waiting: 2 })).toBe("Locked");
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 2 } }));
    expect(root.querySelector(".mb-line")?.textContent).toBe("1 waiting for you · 2 running");
    expect(root.querySelector(".mb-pop")?.getAttribute("data-mood")).toBe("attn");
  });

  it("keeps the three shortcuts in reach in every unlocked state, smaller when there is something to show", async () => {
    const tiles = () => [...root.querySelectorAll(".mb-list .mb-tile")].map((b) => b.textContent?.replace(/\s+/g, " ").trim().replace(/(palette).*/, "$1"));
    expect(tiles()).toEqual(["Command palette", "Start voice", "Background tasks"]);
    await show(model());
    expect(tiles().length).toBe(3);
    expect(root.querySelector(".mb-list.compact")).toBeNull();
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }));
    expect(tiles().length).toBe(3);
    expect(root.querySelector(".mb-list.compact")).not.toBeNull();
    await show(model({ audience: "locked" }), snapshot({ locked: true }));
    expect(root.querySelector(".mb-list")).toBeNull();
  });

  it("Up, Down, Home and End walk the controls", async () => {
    await show(model());
    const all = [...root.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const key = (k: string) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    await key("Home");
    expect(document.activeElement).toBe(all[0]);
    await key("ArrowDown");
    expect(document.activeElement).toBe(all[1]);
    await key("ArrowUp"); await key("ArrowUp");
    expect(document.activeElement).toBe(all[all.length - 1]);
    await key("End");
    expect(document.activeElement).toBe(all[all.length - 1]);
  });

  it("plays the open motion only while the popover is up", async () => {
    expect(root.querySelector(".mb-pop.is-open")).not.toBeNull();
    await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; });
    expect(root.querySelector(".mb-pop.is-open")).toBeNull();
  });
});
