// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { GlanceModel } from "../../state/glanceModel";
import * as presenter from "../../state/glancePresenter";
import * as bridge from "../../state/desktopBridge";
import { FOLD_RATE, LENGTH, PARTS } from "./unfoldShape";
import { picturePending } from "../../state/screenPicture";
import { CLICK_GUARD_MS } from "../../state/trustModel";
import { platformKind } from "@mini/kit";
import { formatChord, osOf } from "../../state/shortcutsModel";
import { CHAT_FRESH_MS, GLOBAL_PALETTE_CHORD, headLine, MenuBarPopover, PAUSE_LABEL, PAUSE_MINUTES, RESUME_LABEL } from "./MenuBarPopover";
import { tileColumns } from "./ControlPanel";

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
  await act(() => { presenter.glance.value = m; bridge.menubarSession.value = { ...bridge.menubarSession.peek(), shown: true, snapshot: snap as never }; });
};
const text = () => root.textContent ?? "";
/** What the eye sees: the text without the words only a screen reader hears. */
const seen = (el: Element) => { const c = el.cloneNode(true) as Element; c.querySelectorAll(".sr-only").forEach((x) => x.remove()); return c.textContent?.replace(/\s+/g, " ").trim() ?? ""; };
/** The element, or a failed test when it is not there. */
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("not found"); return x; };
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
/** A button named only for a screen reader (an icon button). */
const named = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const tap = (el: HTMLElement | null | undefined) => act(() => { must(el).click(); });
const frame = () => act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
const key = (k: string, over: KeyboardEventInit = {}) => act(() => { (document.activeElement ?? window).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...over })); });
const type = (t: string) => act(() => { const el = must(root.querySelector("textarea")); el.value = t; el.dispatchEvent(new Event("input", { bubbles: true })); });
const box = () => must(root.querySelector("textarea"));
const view = () => root.querySelector(".mb-pop")?.getAttribute("data-view");
const ASK = { ask: ["agent", "builder", "notes"] as GlanceModel["ask"], voice: true as const };
const turns = (busy = false): GlanceModel["chat"] => ({
  at: Date.now(), ...(busy ? { busy: true } : { canOpen: true as const }),
  turns: [{ id: "q", who: "you", text: "What is on today?" }, busy ? { id: "a", who: "mini", text: "", state: "working", line: "Reading your calendar", done: 1, total: 3 } : { id: "a", who: "mini", text: "**Two** things.\n\n- Lunch", state: "done" }],
});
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
  it("shows the desktop's own counts until a model has arrived, and never says all is quiet", () => {
    expect(text()).toContain("Approvals");
    expect(text()).toContain("Services");
    expect(text()).toContain("Find anything in Mini");
    expect(root.querySelector(".mb-line")?.textContent).toBe("3 waiting for you");
    expect(root.querySelector("textarea")).toBeNull();
    expect(named("Control panel")).toBeNull();
  });

  it("keeps the keyboard when what had it goes away", async () => {
    await show(model({ ...ASK, requests: [req("a"), req("b")], counts: { requests: 2, urgent: 0, activities: 0 } }));
    must(button("Don't allow")).focus();
    await show(model({ ...ASK, requests: [req("b")], counts: { requests: 1, urgent: 0, activities: 0 } }));
    expect(document.activeElement).toBe(box());
    const grid = must(named("Control panel"));
    grid.focus();
    await tap(grid);
    expect(view()).toBe("panel");
    expect(document.activeElement).toBe(named("Back"));
    expect(root.querySelector("[role=dialog]")?.getAttribute("aria-label")).toBe("Mini, control panel");
  });

  it("says how a chat ended, and says it again the next time", async () => {
    const said = () => root.querySelector("[aria-live=polite]")?.textContent;
    const ended = (state: "error" | "stopped" | "done") => { const c = must(turns()); return { ...c, turns: c.turns.map((t) => (t.who === "mini" ? { ...t, state } : t)) }; };
    for (const [state, words] of [["error", "Mini could not answer"], ["stopped", "Mini stopped"], ["done", "Mini answered"]] as const) {
      await show(model({ ...ASK, chat: turns(true) }));
      expect(said()).toBe("");
      await show(model({ ...ASK, chat: ended(state) }));
      expect(said()).toBe(words);
    }
  });

  it("reads on with Page Down from the box", async () => {
    await show(model({ ...ASK, chat: turns() }));
    const body = must(root.querySelector<HTMLElement>(".mb-body"));
    Object.defineProperties(body, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } });
    body.scrollTop = 0;
    box().focus();
    await key("PageDown");
    expect(body.scrollTop).toBe(260);
    await key("PageUp");
    expect(body.scrollTop).toBe(0);
  });

  it("without a model, shows a count only above 0", async () => {
    await show(null, snapshot({ pendingApprovals: 0, services: 2, routines: 0 }));
    expect([...root.querySelectorAll(".mb-stat")].map((b) => b.getAttribute("aria-label"))).toEqual(["Running services: 2"]);
    await show(null, snapshot({ pendingApprovals: 0, services: 0, routines: 0 }));
    expect(root.querySelector(".mb-metrics")).toBeNull();
    expect(button("Open Mini")).toBeDefined();
  });

  it("keeps the rest under More: pause, background tasks, customising, Settings and Quit", async () => {
    const menubar = vi.spyOn(bridge, "sendMenubarAction").mockReturnValue(true as never);
    const items = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
    const words = () => items().map((i) => i.textContent?.trim());
    await tap(named("More"));
    expect(words()).toEqual([PAUSE_LABEL, "Background tasks", "Keep this window open", "Settings", "Quit Mini"]);
    await tap(items()[1]);
    expect(menubar).toHaveBeenLastCalledWith("running");
    expect(items()).toEqual([]);
    await show(model());
    await tap(named("More"));
    expect(words()).toEqual([PAUSE_LABEL, "Background tasks", "Keep this window open", "Customise this window…", "Settings", "Quit Mini"]);
    await tap(items()[3]);
    expect(send).toHaveBeenLastCalledWith({ kind: "open", target: "customize" });
  });

  it("names Pause by what it does, in the tray menu's words, and offers Resume while paused", async () => {
    // crates/mini-desktop/src/background.rs: PAUSE_MINUTES = 60, tray item "Pause background work for 1 hour".
    expect(PAUSE_MINUTES).toBe(60);
    expect(PAUSE_LABEL).toBe("Pause background work for 1 hour");
    expect(RESUME_LABEL).toBe("Resume background work");
    const menubar = vi.spyOn(bridge, "sendMenubarAction").mockReturnValue(true as never);
    await show(model(), snapshot({ pausedUntil: Date.now() + 30 * 60_000 }));
    expect(root.querySelector(".mb-line")?.textContent).toBe("Paused · 30 min left");
    await tap(named(RESUME_LABEL));
    expect(menubar).toHaveBeenLastCalledWith("resume");
  });

  it("writes the global palette key for this computer", () => {
    // The desktop registers Super+Shift+K on a Mac and Control+Shift+K elsewhere (crates/mini-desktop/src/app.rs).
    expect(formatChord(GLOBAL_PALETTE_CHORD, "mac")).toBe("⇧⌘K");
    expect(formatChord(GLOBAL_PALETTE_CHORD, "windows")).toBe("Ctrl+Shift+K");
    const keys = [...root.querySelectorAll(".mb-find .kbd")].map((k) => k.textContent);
    expect(keys).toEqual([formatChord(GLOBAL_PALETTE_CHORD, osOf(platformKind()))]);
  });

  it("says all is quiet when nothing waits or works, whatever is pinned", async () => {
    await show(model({ actions: [{ appId: "dev.mini.remote", id: "follow", label: "Follow active app" }] }));
    expect(root.querySelector(".mb-line")?.textContent).toBe("All quiet");
    expect(button("Follow active app")).toBeDefined();
    expect(text()).not.toContain("Approvals");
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
    expect(named("More")).toBeNull();
    expect(named("Control panel")).toBeNull();
    expect(root.querySelector("textarea")).toBeNull();
    expect(button("Unlock Mini")).toBeDefined();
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

  it("offers a widget's one button on its row, works while it is answered, and says why it did not", async () => {
    const row = { appId: "dev.mini.focus", widget: "active", title: "Focus", text: "12 min left", button: { id: "focus.pause.v1", label: "Pause" } };
    await show(model({ widgets: [row] }));
    await tap(named("Pause: Focus"));
    expect(send).toHaveBeenCalledExactlyOnceWith({ kind: "widget", appId: "dev.mini.focus", widget: "active", id: "focus.pause.v1", label: "Pause" });
    expect(must(named("Pause: Focus")).disabled).toBe(true);
    await act(async () => { answer({ ok: false, message: "No session is running." }); });
    expect(root.querySelector("[aria-label='Status'] [role=alert]")?.textContent).toBe("No session is running.");
    expect(must(named("Pause: Focus")).disabled).toBe(false);
    // The row itself still opens the app.
    await tap(root.querySelector<HTMLElement>("[aria-label='Status'] .mini-lr-main"));
    expect(send).toHaveBeenLastCalledWith({ kind: "open", target: { appId: "dev.mini.focus" } });
  });

  it("lets go of the second click of a double click once the button has become another one", async () => {
    const row = { appId: "dev.mini.focus", widget: "active", title: "Focus", text: "12 min left", button: { id: "focus.pause.v1", label: "Pause" } };
    await show(model({ widgets: [row] }));
    await tap(named("Pause: Focus"));
    await show(model({ widgets: [{ ...row, text: "Paused", button: { id: "focus.resume.v1", label: "Resume" } }] }));
    await act(async () => { answer({ ok: true }); });
    await tap(named("Resume: Focus"));
    expect(send).toHaveBeenCalledTimes(1);
    await armed();
    await tap(named("Resume: Focus"));
    expect(send).toHaveBeenLastCalledWith({ kind: "widget", appId: "dev.mini.focus", widget: "active", id: "focus.resume.v1", label: "Resume" });
  });

  it("says a running focus session once: its row on home, its line where there is no row", async () => {
    const entry = { key: "dev.mini.focus/@island", appId: "dev.mini.focus", appName: "Focus", title: "Focus · 25m left", actions: [] };
    const row = { appId: "dev.mini.focus", widget: "active", title: "Focus", text: "12 min left" };
    const counts = { requests: 0, urgent: 0, activities: 1 };
    await show(model({ ...ASK, activities: [entry], widgets: [row], counts }));
    expect(root.querySelector("[aria-label='Working now']")).toBeNull();
    expect(root.querySelector("[aria-label='Status']")?.textContent).toBe("Focus12 min left");
    expect(root.querySelector(".mb-line")?.textContent).toBe("1 running");
    expect(root.querySelector("[aria-label='Try one of these']")).toBeNull();
    await tap(named("Control panel"));
    expect(text()).toContain("Focus · 25m left");
    await tap(named("Back"));
    // Without the row, or once the session has ended, its own line is what there is.
    await show(model({ ...ASK, activities: [entry], counts }));
    expect(text()).toContain("Focus · 25m left");
    await show(model({ ...ASK, activities: [{ ...entry, title: "Focus block complete", ended: true }], widgets: [row], counts }));
    expect(text()).toContain("Focus block complete");
  });

  it("says a newer Focus's live entry once too, and how long is left of what counts down", async () => {
    const now = Date.now();
    const entry = (key: string, o: object) => ({ key, appId: "dev.mini.schedule", appName: "Schedule", title: "Your meeting is on", subtitle: "Counting down to the end", actions: [{ id: "join.t", label: "Join" }], ...o });
    const focus = { ...entry("dev.mini.focus/block", { endsAt: now + 600_000 }), appId: "dev.mini.focus", appName: "Focus", title: "Focus" };
    const row = { appId: "dev.mini.focus", widget: "active", title: "Focus", text: "10 min left" };
    const counts = { requests: 0, urgent: 0, activities: 2 };
    await show(model({ ...ASK, activities: [focus, entry("dev.mini.schedule/meeting-reminder", { endsAt: now + 11.5 * 60_000 })], widgets: [row], counts }));
    const rows = () => [...root.querySelectorAll("[aria-label='Working now'] .mb-act")].map((x) => x.textContent);
    expect(rows()).toEqual(["Your meeting is on12 min leftJoin"]);
    await show(model({ ...ASK, activities: [focus, entry("dev.mini.schedule/meeting-reminder", { endsAt: now + 30_000 })], counts }));
    expect(rows()).toEqual(["Focus10 min leftJoin", "Your meeting is onUnder a minute leftJoin"]);
    await show(model({ ...ASK, activities: [entry("dev.mini.schedule/meeting-reminder", { title: "The planned time is up", subtitle: "Your event was planned to end now", ended: true, actions: [] })], counts }));
    expect(rows()).toEqual(["The planned time is upYour event was planned to end now"]);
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
    await frame();
    expect(document.activeElement).toBe(button("Don't allow"));
  });

  it("says in one line under the name what Mini is doing", async () => {
    const at = { locked: false, pausedUntil: null, now: 1000, waiting: 0, running: 0 };
    expect(headLine(at)).toBe("All quiet");
    expect(headLine({ ...at, waiting: 2, running: 1 })).toBe("2 waiting · 1 running");
    expect(headLine({ ...at, pausedUntil: 1000 + 40 * 60_000 })).toBe("Paused · 40 min left");
    expect(headLine({ ...at, locked: true, waiting: 2 })).toBe("Locked");
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 2 } }));
    expect(root.querySelector(".mb-line")?.textContent).toBe("1 waiting · 2 running");
    expect(root.querySelector(".mb-face")?.getAttribute("data-mood")).toBe("needs-you");
  });

  it("sends a chat message, clears the box and turns into the conversation", async () => {
    await show(model(ASK));
    expect([...root.querySelectorAll(".mb-mode")].map((b) => b.textContent)).toEqual(["Chat", "Build", "Note"]);
    expect(named("Send to Mini")?.disabled).toBe(true);
    await type("  What is on today?  ");
    box().focus();
    await key("Enter", { shiftKey: true });
    expect(send).not.toHaveBeenCalled();
    await key("Enter");
    expect(send).toHaveBeenCalledWith({ kind: "ask", to: "agent", text: "What is on today?" });
    await key("Enter");
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => { answer({ ok: true }); await Promise.resolve(); });
    await show(model({ ...ASK, chat: turns(true) }));
    expect(view()).toBe("chat");
    expect(box().value).toBe("");
    expect(root.querySelector(".mb-head.is-chat .mb-face")?.getAttribute("data-mood")).toBe("thinking");
    expect(text()).toContain("Reading your calendar");
    expect(text()).toContain("1 of 3");
    await press("Stop");
    expect(send).toHaveBeenLastCalledWith({ kind: "chat", op: "stop" });
    await show(model({ ...ASK, chat: turns() }));
    expect(root.querySelector(".mb-answer strong")?.textContent).toBe("Two");
    expect(root.querySelector("[aria-live=polite]")?.textContent).toBe("Mini answered");
    expect(root.querySelector(".mb-line")?.textContent).toBe("Your conversation");
    await tap(named("Open Mini"));
    expect(send).toHaveBeenLastCalledWith({ kind: "open", target: "chat" });
  });

  it("copies the last answer, sends a failed message again, and brings it back with Up", async () => {
    const write = vi.fn(async () => {});
    const own = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
    const open = async (chat: GlanceModel["chat"]) => {
      await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; presenter.glance.value = model({ ...ASK, chat }); });
      await act(() => { bridge.menubarSession.value = { shown: true, snapshot: snapshot() as never }; });
    };
    await open(turns());
    expect(button("Try again")).toBeUndefined();
    await tap(named("Copy the answer"));
    expect(write).toHaveBeenCalledWith("**Two** things.\n\n- Lunch");
    await act(() => Promise.resolve());
    expect(named("Copied")).not.toBeNull();
    await act(() => { box().focus(); });
    await key("ArrowUp");
    expect(box().value).toBe("What is on today?");
    await open({ at: Date.now(), turns: [{ id: "q", who: "you", text: "Hi" }, { id: "a", who: "mini", text: "No model is set up", state: "error" }] });
    expect(named("Copy the answer")).toBeNull();
    await press("Try again");
    expect(send).toHaveBeenLastCalledWith({ kind: "ask", to: "agent", text: "Hi" });
    // The picture that went with it is not kept here: the words alone would ask something else.
    await open({ at: Date.now(), turns: [{ id: "q", who: "you", text: "What is this?", files: [{ name: "Copied picture", kind: "image" }] }, { id: "a", who: "mini", text: "No model is set up", state: "error" }] });
    expect(root.querySelector(".mb-you-files")?.textContent).toBe("Copied picture");
    expect(button("Try again")).toBeUndefined();
    if (own) Object.defineProperty(navigator, "clipboard", own); else Reflect.deleteProperty(navigator, "clipboard");
  });

  it("keeps the words when they could not be sent, and says why", async () => {
    await show(model(ASK));
    await type("Hello");
    await tap(named("Send to Mini"));
    await act(async () => { answer({ ok: false, message: "Mini is not open" }); await Promise.resolve(); });
    expect(box().value).toBe("Hello");
    expect(root.querySelector(".mb-ask .mb-err")?.textContent).toBe("Mini is not open");
    expect(view()).toBe("home");
  });

  it("Build and Note stay where they are and show what they made", async () => {
    await show(model(ASK));
    await tap(root.querySelectorAll<HTMLElement>(".mb-mode")[1]);
    expect(box().placeholder).toBe("Describe an app to make");
    await type("A habit tracker");
    await tap(named("Start the app"));
    expect(send).toHaveBeenCalledWith({ kind: "ask", to: "builder", text: "A habit tracker" });
    await act(async () => { answer({ ok: true }); await Promise.resolve(); });
    await show(model({ ...ASK, made: { to: "builder", title: "Habit tracker", line: "Draft ready in Builder", canOpen: true } }));
    expect(view()).toBe("home");
    await press("Open");
    expect(send).toHaveBeenLastCalledWith({ kind: "open", target: "made" });
  });

  it("offers only the places that can take words now, and no choice when there is one", async () => {
    await show(model({ ask: ["notes"] }));
    expect(root.querySelector(".mb-modes")).toBeNull();
    expect(box().placeholder).toBe("Write a note");
  });

  it("lists runs at work with Stop, and chats to go back to", async () => {
    await show(model({ ...ASK,
      work: [{ key: "a", appId: "dev.mini.agent", appName: "Agent", title: "Tidy the handbook", line: "Rewriting chapter 3", canStop: true }],
      recent: [{ key: "b", appId: "dev.mini.agent", appName: "Agent", title: "Plan the open day", at: Date.now() - 60_000 }] }));
    expect(root.querySelector(".mb-line")?.textContent).toBe("1 running");
    await press("Stop");
    expect(send).toHaveBeenLastCalledWith({ kind: "stop", key: "a" });
    await tap([...root.querySelectorAll<HTMLElement>(".mb-row")].find((r) => r.textContent?.includes("Plan the open day")));
    expect(send).toHaveBeenLastCalledWith({ kind: "open", target: { recent: "b" } });
  });

  it("says that a session is on and how long is left, then how long ago it ended, and opens it in Mini", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    try {
      const t = Date.now(), MIN = 60_000;
      await show(model({ recent: [{ key: "s", appId: "dev.mini.creative", appName: "Creative", title: "Retro", time: { start: t - 5 * MIN, end: t + 12 * MIN } }] }));
      const row = () => must(root.querySelector<HTMLElement>(".mb-row[aria-label^=Retro]"));
      expect(row().getAttribute("aria-label")).toBe("Retro, Creative, On now · 12 min left");
      await act(() => { vi.advanceTimersByTime(2 * MIN); });
      expect(row().querySelector(".when")?.textContent).toBe("On now · 10 min left");
      await act(() => { vi.advanceTimersByTime(13 * MIN); });
      expect(row().querySelector(".when")?.textContent).toBe("3 min ago");
      await tap(row());
      expect(send).toHaveBeenLastCalledWith({ kind: "open", target: { recent: "s" } });
    } finally { vi.useRealTimers(); }
  });

  it("goes on in one of the Agent's chats right here, and opens it in Mini when it has to stay there", async () => {
    const recent = [{ key: "b", appId: "dev.mini.agent", appName: "Agent", title: "Plan the open day", here: true as const }];
    const row = () => [...root.querySelectorAll<HTMLElement>(".mb-row")].find((r) => r.textContent?.includes("Plan the open day"));
    await show(model({ ...ASK, recent }));
    await tap(row());
    expect(send).toHaveBeenLastCalledWith({ kind: "resume", key: "b" });
    await tap(row());
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => { answer({ ok: false, message: "A bot's chat stays with the bot" }); await Promise.resolve(); });
    expect(send).toHaveBeenLastCalledWith({ kind: "open", target: { recent: "b" } });
    expect(view()).toBe("home");
    await tap(row());
    await act(async () => { presenter.glance.value = model({ ...ASK, chat: turns() }); answer({ ok: true }); await Promise.resolve(); });
    expect(view()).toBe("chat");
  });

  it("a first starter fills the box and sends nothing", async () => {
    await show(model(ASK));
    await tap([...root.querySelectorAll<HTMLElement>(".mb-row")].find((r) => r.textContent?.includes("A habit tracker")));
    expect(box().value).toBe("A habit tracker with a weekly chart");
    expect(box().placeholder).toBe("Describe an app to make");
    expect(send).not.toHaveBeenCalled();
  });

  it("opens the control panel, sets its switches in place and starts things from it", async () => {
    const menubar = vi.spyOn(bridge, "sendMenubarAction").mockReturnValue(true as never);
    const tile = (label: string) => [...root.querySelectorAll<HTMLButtonElement>(".mb-tile")].find((t) => t.querySelector(".t")?.textContent === label);
    const on = model({ ...ASK, switches: { dnd: false, presenting: true }, actions: [{ appId: "dev.mini.remote", id: "follow", label: "Follow active app" }] });
    await show(on);
    await tap(named("Control panel"));
    expect(view()).toBe("panel");
    expect(tile("Do Not Disturb")?.getAttribute("aria-pressed")).toBe("false");
    expect(tile("Presenting")?.getAttribute("aria-pressed")).toBe("true");
    await tap(tile("Do Not Disturb"));
    expect(send).toHaveBeenLastCalledWith({ kind: "switch", name: "dnd", on: true });
    expect(tile("Do Not Disturb")?.getAttribute("aria-disabled")).toBe("true");
    await act(async () => { answer({ ok: true }); await Promise.resolve(); });
    await show({ ...on, audience: "dnd", switches: { dnd: true, presenting: false, dndEnds: "until 6:00 PM" } });
    expect(tile("Do Not Disturb")?.querySelector(".s")?.textContent).toBe("until 6:00 PM");
    await tap(tile("Pause work"));
    expect(menubar).toHaveBeenLastCalledWith("pause");
    expect(view()).toBe("panel");
    await tap(tile("Follow active app"));
    expect(send).toHaveBeenLastCalledWith({ kind: "action", appId: "dev.mini.remote", id: "follow" });
    await tap(tile("New app"));
    expect(view()).toBe("home");
    expect(box().placeholder).toBe("Describe an app to make");
  });

  it("opens a pinned app and All apps from the control panel", async () => {
    await show(model({ ...ASK, apps: [{ appId: "dev.mini.browser", name: "Browser" }, { appId: "com.example.later", name: "later" }] }));
    await tap(root.querySelector<HTMLElement>('[aria-label="Control panel"]')!);
    const app = (name: string) => root.querySelector<HTMLElement>(`.mb-app[aria-label="${name}"]`)!;
    expect(app("Open Browser").querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg/);
    expect(app("Open later").querySelector(".mb-app-letter")?.textContent).toBe("L");
    await tap(app("Open Browser"));
    expect(send).toHaveBeenLastCalledWith({ kind: "open", target: { appId: "dev.mini.browser" } });
    await tap(app("All apps"));
    expect(send).toHaveBeenLastCalledWith({ kind: "open", target: "apps" });
  });

  it("leaves no tile alone on a row", () => {
    for (let n = 5; n <= 12; n++) expect(n % tileColumns(n), `${n} tiles`).not.toBe(1);
    expect([1, 3, 4, 5, 7, 8].map(tileColumns)).toEqual([1, 3, 4, 3, 4, 4]);
  });

  it("holds a message written while Mini works and sends it when the answer is in, not after a stop", async () => {
    const asks = () => send.mock.calls.map((c) => c[0] as { kind: string }).filter((x) => x.kind === "ask");
    const begin = async () => {
      await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; presenter.glance.value = model({ ...ASK, chat: turns(true) }); });
      await show(model({ ...ASK, chat: turns(true) }));
      await type("And tomorrow?");
      await act(() => { box().focus(); });
      await key("Enter");
      expect(asks()).toEqual([]);
      expect(text()).toContain("Sends when Mini is done");
    };
    await begin();
    await key("Enter");
    expect(text()).not.toContain("Sends when Mini is done");
    await key("Enter");
    await show(model({ ...ASK, chat: { at: Date.now(), turns: [{ id: "q", who: "you", text: "Hi" }, { id: "a", who: "mini", text: "Stopped.", state: "stopped" }] } }));
    expect(asks()).toEqual([]);
    expect(box().value).toBe("And tomorrow?");
    await begin();
    await show(model({ ...ASK, chat: turns() }));
    expect(asks()).toEqual([{ kind: "ask", to: "agent", text: "And tomorrow?" }]);
    await act(async () => { answer({ ok: true }); await Promise.resolve(); });
    expect(box().value).toBe("");
  });

  it("holds a message sent from home while Mini works, in the conversation it is about", async () => {
    await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; presenter.glance.value = model({ ...ASK, chat: turns(true) }); });
    await show(model({ ...ASK, chat: turns(true) }));
    await tap(named("Back"));
    expect(view()).toBe("home");
    await type("And tomorrow?");
    await act(() => { box().focus(); });
    await key("Enter");
    expect(view()).toBe("chat");
    expect(box().value).toBe("And tomorrow?");
    expect(text()).toContain("Sends when Mini is done");
    await show(model({ ...ASK, chat: turns() }));
    expect(send).toHaveBeenLastCalledWith({ kind: "ask", to: "agent", text: "And tomorrow?" });
  });

  it("sends held words into the run at once when asked, and keeps them held when it is too late", async () => {
    await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; presenter.glance.value = model({ ...ASK, chat: turns(true) }); });
    await show(model({ ...ASK, chat: turns(true) }));
    await type("Shorter, please");
    await act(() => { box().focus(); });
    await key("Enter");
    const now = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Send now")!;
    await tap(now());
    expect(send).toHaveBeenLastCalledWith({ kind: "steer", text: "Shorter, please" });
    await act(async () => { answer({ ok: false, message: "Mini is just finishing. This goes next." }); await Promise.resolve(); });
    expect(text()).toContain("This goes next");
    expect(text()).toContain("Sends when Mini is done");
    await tap(now());
    await act(async () => { answer({ ok: true }); await Promise.resolve(); });
    expect(box().value).toBe("");
    expect(text()).not.toContain("Sends when Mini is done");
  });

  it("says a run once in the conversation; the head adds only other work", async () => {
    await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; presenter.glance.value = model({ ...ASK, chat: turns(true) }); });
    await show(model({ ...ASK, chat: turns(true), work: [{ key: "a", appId: "x", appName: "X", title: "This one", line: "" }] }));
    expect(root.querySelector(".mb-line")?.textContent).toBe("Your conversation");
    expect(box().placeholder).toBe("Write your next message");
    await show(model({ ...ASK, chat: turns(true), work: [{ key: "a", appId: "x", appName: "X", title: "This one", line: "" }, { key: "b", appId: "x", appName: "X", title: "Another", line: "" }] }));
    expect(root.querySelector(".mb-line")?.textContent).toBe("1 more running");
  });

  it("opens again on the control panel when that was used last; typing there goes to the box", async () => {
    const m = model({ ...ASK, switches: { dnd: false, presenting: false } });
    await show(m);
    await tap(named("Control panel"));
    await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; });
    await show(m);
    expect(view()).toBe("panel");
    await key("h");
    expect(view()).toBe("home");
    expect(box().value).toBe("h");
  });

  it("asks how long Do Not Disturb should last once it is on, without holding it up", async () => {
    const at = (switches: GlanceModel["switches"]) => model({ ...ASK, switches });
    await show(at({ dnd: false, presenting: false }));
    await tap(named("Control panel"));
    expect(button("For 1 hour")).toBeUndefined();
    await tap([...root.querySelectorAll<HTMLElement>(".mb-tile")].find((t) => t.textContent?.includes("Do Not Disturb")));
    expect(send).toHaveBeenLastCalledWith({ kind: "switch", name: "dnd", on: true });
    await act(async () => { answer({ ok: true }); await Promise.resolve(); });
    await show(at({ dnd: true, presenting: false }));
    await press("For 1 hour");
    const sent = send.mock.calls.at(-1)?.[0] as { until: number };
    expect(sent).toMatchObject({ kind: "switch", name: "dnd", on: true });
    expect(sent.until - Date.now()).toBeGreaterThan(3_500_000);
    expect(button("For 1 hour")).toBeUndefined();
  });

  it("hands over what it is left with, and a new window starts from it", async () => {
    await show(model(ASK));
    await tap(root.querySelectorAll<HTMLElement>(".mb-mode")[2]);
    await type("Buy oat milk");
    const hide = () => act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; });
    await hide();
    expect(send).toHaveBeenLastCalledWith({ kind: "keep", keep: { text: "Buy oat milk", to: "notes" } });
    await show(model(ASK));
    await hide();
    expect(send).toHaveBeenCalledTimes(1);
    await act(() => { render(null, root); presenter.glance.value = null; });
    await act(() => { render(h(MenuBarPopover, {}), root); });
    await show(model({ ...ASK, switches: { dnd: false, presenting: false }, keep: { text: "Buy oat milk", to: "notes", view: "panel" } }));
    expect(view()).toBe("panel");
    await key("Escape");
    expect(box().value).toBe("Buy oat milk");
  });

  it("asks for the closed window to be held while a picture waits in it, and says so when it is gone all the same", async () => {
    const posted: { type?: string; on?: boolean }[] = [];
    vi.stubGlobal("__MINI__", { desktop: true });
    vi.stubGlobal("ipc", { postMessage: (raw: string) => { posted.push(JSON.parse(raw)); } });
    const holds = () => posted.filter((m) => m.type === "menubar.hold").map((m) => m.on);
    const add = () => act(async () => {
      const e = new Event("paste", { bubbles: true, cancelable: true });
      Object.assign(e, { clipboardData: { files: [new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" })], getData: () => "" } });
      box().dispatchEvent(e);
      await new Promise((r) => setTimeout(r, 20));
    });
    await show(model(ASK));
    expect(holds()).toEqual([]);
    await add();
    expect(holds()).toEqual([true]);
    await tap(named("Remove Copied picture"));
    expect(holds()).toEqual([true, false]);
    await add();
    await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; });
    expect(send).toHaveBeenLastCalledWith({ kind: "keep", keep: { files: true } });
    await show(model({ ...ASK, keep: { files: true } }));
    expect(root.querySelector(".mb-file")).not.toBeNull();
    expect(root.querySelector(".mb-ask .mb-err")).toBeNull();
    await act(() => { render(null, root); presenter.glance.value = null; });
    await act(() => { render(h(MenuBarPopover, {}), root); });
    await show(model({ ...ASK, keep: { text: "What is this?", to: "agent", files: true } }));
    expect(box().value).toBe("What is this?");
    expect(root.querySelector(".mb-ask .mb-err")?.textContent).toBe("What you added to this message is gone. Add it again.");
    vi.unstubAllGlobals();
  });

  it("talks to one of your bots, picked from the name on top", async () => {
    const bot = { id: "b1", title: "Invoices", line: "Watches what is overdue", look: { seed: "b1" } };
    const who = () => root.querySelector<HTMLElement>(".mb-who");
    const item = (name: string) => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((i) => i.textContent?.includes(name));
    await show(model(ASK));
    expect(who()).toBeNull();
    await show(model({ ...ASK, bots: [bot] }));
    await tap(who());
    await tap(item("Invoices"));
    expect(view()).toBe("chat");
    expect(who()?.textContent).toBe("Invoices");
    expect(root.querySelector(".mb-line")?.textContent).toBe("Watches what is overdue");
    expect(box().placeholder).toBe("Message Invoices");
    await type("Any overdue?");
    await tap(named("Send"));
    expect(send).toHaveBeenLastCalledWith({ kind: "ask", to: "agent", text: "Any overdue?", bot: "b1" });
    await act(async () => { answer({ ok: true }); await Promise.resolve(); });
    await show(model({ ...ASK, bots: [bot], chat: { ...must(turns()), with: bot } }));
    expect(root.querySelector(".mb-answer strong")?.textContent).toBe("Two");
    expect(named("New chat")).toBeNull();
    await tap(who());
    await tap(item("Mini"));
    expect(view()).toBe("home");
    expect(text()).toContain("Back to Invoices");
    await tap(root.querySelector<HTMLElement>(".mb-row.is-held"));
    expect(who()?.textContent).toBe("Invoices");
    await key("Escape");
    expect(view()).toBe("home");
  });

  it("comes back from taking a picture to the view and the words the person left", async () => {
    const m = model({ ...ASK, chat: turns() });
    await show(m);
    await type("About this");
    expect(view()).toBe("home");
    // A plain close and open would go back to the conversation, which just moved.
    picturePending.value = true;
    await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; });
    picturePending.value = false;
    await show(m);
    expect(view()).toBe("home");
    expect(box().value).toBe("About this");
    await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; });
    await show(m);
    expect(view()).toBe("chat");
  });

  it("Escape goes one step back, then closes", async () => {
    const close = vi.spyOn(bridge, "closeMenubarPopover").mockReturnValue(true as never);
    await show(model(ASK));
    await tap(named("Control panel"));
    await key("Escape");
    expect(view()).toBe("home");
    expect(close).not.toHaveBeenCalled();
    await key("Escape");
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("opens on a conversation that just moved, and on home when it is old", async () => {
    const open = async (at: number) => {
      await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; presenter.glance.value = model({ ...ASK, chat: { ...must(turns()), at } }); });
      await act(() => { bridge.menubarSession.value = { shown: true, snapshot: snapshot() as never }; });
    };
    await open(Date.now() - 60_000);
    expect(view()).toBe("chat");
    await open(Date.now() - CHAT_FRESH_MS - 1000);
    expect(view()).toBe("home");
    await tap(root.querySelector<HTMLElement>(".mb-row.is-held"));
    expect(view()).toBe("chat");
  });

  it("Up, Down, Home and End walk the controls", async () => {
    await show(model());
    const all = [...root.querySelectorAll<HTMLElement>("button:not(:disabled)")];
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

describe("dragged off the menu bar", () => {
  let posted: Record<string, unknown>[];
  const kept = async (on: boolean) => { await act(() => { bridge.receiveMenubarShown({ shown: true, kept: on, snapshot: snapshot() }); }); };
  const down = (el: Element | null, button = 0) => act(() => { must(el).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button })); });
  beforeEach(async () => {
    posted = [];
    vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
    vi.stubGlobal("ipc", { postMessage: (raw: string) => { posted.push(JSON.parse(raw)); } });
    await kept(false);
    await show(model(ASK));
    posted.length = 0;
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  const drags = () => posted.filter((m) => m.type === "menubar.drag" || m.op === "startDrag");

  it("the head moves the window, and its buttons and the other mouse buttons do not", async () => {
    await down(named("Control panel"));
    await down(root.querySelector(".mb-head"), 2);
    expect(drags()).toEqual([]);
    await down(root.querySelector(".mb-name"));
    // The desktop hears first that it is a drag of this window, then moves it.
    expect(drags()).toEqual([{ type: "menubar.drag" }, { type: "window", op: "startDrag" }]);
  });

  it("on Linux it waits for the pointer to move, so a plain click is never taken for a drag", async () => {
    vi.stubGlobal("__MINI__", { desktop: true, platform: "linux" });
    const at = (type: string, x: number, y: number) => act(() => { must(root.querySelector(".mb-name")).dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y })); });
    await at("mousedown", 50, 20);
    await at("mousemove", 51, 21);
    await at("mouseup", 51, 21);
    await at("mousemove", 90, 60);
    expect(drags()).toEqual([]);
    await at("mousedown", 50, 20);
    await at("mousemove", 57, 20);
    await at("mousemove", 70, 20);
    expect(drags()).toHaveLength(2);
  });

  it("More keeps it open without a drag, and is not offered twice", async () => {
    await tap(named("More"));
    await tap([...document.querySelectorAll<HTMLElement>("[role='menuitem']")].find((m) => m.textContent?.includes("Keep this window open")));
    expect(posted).toContainEqual({ type: "menubar.keep" });
    await kept(true);
    await tap(named("More"));
    expect(document.body.textContent).not.toContain("Keep this window open");
  });

  it("kept open, it has a Close button in every view, and Escape no longer closes it", async () => {
    expect(named("Close")).toBeNull();
    await kept(true);
    await key("Escape");
    expect(posted.filter((m) => m.type === "menubar.close")).toEqual([]);
    await tap(named("Control panel"));
    expect(named("Close")).not.toBeNull();
    await show(model({ ...ASK, chat: turns() }));
    await tap(named("Back"));
    await tap(root.querySelector<HTMLElement>(".mb-row.is-held"));
    expect(view()).toBe("chat");
    await tap(named("Close"));
    expect(posted.filter((m) => m.type === "menubar.close")).toHaveLength(1);
    await kept(false);
    expect(named("Close")).toBeNull();
  });
});

describe("the window comes out of Mini's icon (labs.unfold)", () => {
  const session = (over: Record<string, unknown>) => act(() => { bridge.receiveMenubarShown({ shown: true, snapshot: snapshot(), ...over }); });
  const phase = () => root.querySelector(".mb-pop")?.getAttribute("data-unfold");
  const layer = () => root.querySelector<HTMLElement>(".mb-unfold");
  const reopen = async (over: Record<string, unknown>) => { await session({ shown: false }); await session(over); };
  let covered: ReturnType<typeof vi.spyOn>, drawn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    covered = vi.spyOn(bridge, "menubarUnfolded").mockImplementation(() => {});
    drawn = vi.spyOn(bridge, "menubarUnfolding").mockImplementation(() => {});
  });
  afterEach(() => { document.documentElement.removeAttribute("data-motion"); localStorage.clear(); });

  it("plays from where the desktop says the icon is, over a window that can already be used", async () => {
    await show(model(ASK));
    await reopen({ unfold: { x: 180, below: false } });
    expect(phase()).toBe("play");
    expect([...(layer()?.querySelectorAll("[data-p]") ?? [])].map((p) => p.getAttribute("data-p"))).toEqual(["drop", ...PARTS, "light", "face"]);
    expect(layer()?.getAttribute("aria-hidden")).toBe("true");
    await type("hello");
    expect(box().value).toBe("hello");
  });

  it("tells the desktop when its first frames are drawn, once each time, and not when nothing plays", async () => {
    const frames = () => act(() => new Promise<void>((r) => setTimeout(r, 80)));
    await reopen({});
    await frames();
    expect(drawn).not.toHaveBeenCalled();
    await reopen({ unfold: { x: 180, below: false } });
    await frames();
    expect(drawn).toHaveBeenCalledTimes(1);
  });

  it("moves every part of its shape on one clock, and starts it once", async () => {
    const calls: { part: string | null; timing: KeyframeAnimationOptions }[] = [];
    const proto = HTMLElement.prototype as { animate?: unknown }, was = proto.animate;
    proto.animate = function (this: HTMLElement, _: Keyframe[], timing: KeyframeAnimationOptions) { calls.push({ part: this.getAttribute("data-p"), timing }); return { cancel() {}, currentTime: 0 }; };
    try {
      await reopen({ unfold: { x: 180, below: false } });
      expect(calls.map((c) => c.part).sort()).toEqual(["drop", "face", "light", ...PARTS].sort());
      expect(new Set(calls.map((c) => JSON.stringify(c.timing))).size).toBe(1);
      // Anchored flush to the icon's edge (`0px` at top) so the drop emerges directly from the menu bar with no gap.
      expect(layer()?.querySelector<HTMLElement>('[data-p="drop"]')?.style.transformOrigin).toBe("180px 0px");
      await session({ kept: true, unfold: { x: 180, below: false } });
      expect(calls).toHaveLength(PARTS.length + 3);
    } finally { proto.animate = was; }
  });

  it("holds fresh openings paused at t=0 until unveiled, then plays from 0", async () => {
    const anims: { currentTime: number; paused: number; played: number }[] = [];
    const proto = HTMLElement.prototype as { animate?: unknown }, was = proto.animate;
    proto.animate = () => {
      const a = { currentTime: 0, playbackRate: 1, paused: 0, played: 0, cancel() {}, pause() { a.paused += 1; }, play() { a.played += 1; } };
      anims.push(a);
      return a;
    };
    const real = window.getComputedStyle.bind(window);
    const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => (el.matches(".mu-glass") ? { animationDuration: "0.64s", animationDelay: "0s" } as CSSStyleDeclaration : real(el, pseudo)));
    try {
      await reopen({ unfold: { x: 180, below: false } });
      expect(layer()?.hasAttribute("data-hold")).toBe(true);
      expect(root.querySelector(".mb-pop")?.hasAttribute("data-hold")).toBe(true);
      expect(anims.every((a) => a.paused === 1 && a.played === 0)).toBe(true);
      await act(() => new Promise<void>((r) => setTimeout(r, 90)));
      expect(drawn).toHaveBeenCalledTimes(1);
      expect(layer()?.hasAttribute("data-hold")).toBe(false);
      expect(root.querySelector(".mb-pop")?.hasAttribute("data-hold")).toBe(false);
      expect(anims.every((a) => a.currentTime === 0 && a.played === 1)).toBe(true);
    } finally { proto.animate = was; styles.mockRestore(); }
  });

  it("keeps its height while it is seen to open, and takes the new one after", async () => {
    const sized = vi.spyOn(bridge, "sizeMenubarPopover").mockImplementation(() => {});
    let tall = 300;
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => tall);
    // The length of the motion comes from the styles, which are not there in a test.
    const real = window.getComputedStyle.bind(window);
    const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => (el.matches(".mu-glass") ? { animationDuration: "0.64s", animationDelay: "0s" } as CSSStyleDeclaration : real(el, pseudo)));
    try {
      await reopen({ unfold: { x: 180, below: false } });
      await act(() => new Promise<void>((r) => setTimeout(r, 120)));
      expect(drawn).toHaveBeenCalled();
      sized.mockClear();
      tall = 420;
      await show(model(ASK));
      expect(sized).not.toHaveBeenCalled();
      await key("a");
      expect(sized).toHaveBeenCalled();
    } finally { height.mockRestore(); sized.mockRestore(); styles.mockRestore(); }
  });

  it("opens as before when the desktop names no icon, and when it is only told more about an open window", async () => {
    await reopen({});
    expect([phase(), layer()]).toEqual([null, null]);
    await session({ unfold: { x: 180, below: false } });
    expect([phase(), layer()]).toEqual([null, null]);
  });

  it("news about the open window does not start it again or cut it short, and closing ends it", async () => {
    await reopen({ unfold: { x: 180, below: false } });
    const el = layer();
    await session({ kept: true });
    expect(layer()).toBe(el);
    await session({ shown: false });
    expect([phase(), layer()]).toEqual([null, null]);
  });

  describe("and goes back into it when it closes", () => {
    const ICON = { unfold: { x: 180, below: false } };
    type Fake = { part: string | null; currentTime: number; playbackRate: number; plays: number; cancelled: boolean };
    let moving: Fake[], folding: ReturnType<typeof vi.spyOn>, folded: ReturnType<typeof vi.spyOn>, undo: () => void;
    const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
    beforeEach(() => {
      folding = vi.spyOn(bridge, "menubarFolding").mockImplementation(() => {});
      folded = vi.spyOn(bridge, "menubarFolded").mockImplementation(() => {});
      moving = [];
      const proto = HTMLElement.prototype as { animate?: unknown }, was = proto.animate;
      proto.animate = function (this: HTMLElement) {
        const a = { part: this.getAttribute("data-p"), currentTime: 0, playbackRate: 1, plays: 0, cancelled: false, cancel() { a.cancelled = true; }, play() { a.plays += 1; } };
        moving.push(a);
        return a;
      };
      // The length of the motion comes from the styles, which are not there in a test.
      const real = window.getComputedStyle.bind(window);
      const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => (el.matches(".mu-glass") ? { animationDuration: "0.64s", animationDelay: "0s" } as CSSStyleDeclaration : real(el, pseudo)));
      undo = () => { proto.animate = was; styles.mockRestore(); };
    });
    afterEach(() => { undo(); vi.restoreAllMocks(); });

    it("runs the opening backwards and faster, says when the glass covers it, and then that it is gone", async () => {
      await reopen({});
      expect(layer()).toBeNull();
      const t0 = performance.now();
      await session({ shown: false, ...ICON });
      expect([phase(), root.querySelector(".mb-pop.is-open") !== null]).toEqual(["play", true]); // still up, with everything on it
      expect(moving).toHaveLength(PARTS.length + 3);
      for (const a of moving) expect([a.currentTime, a.playbackRate, a.plays]).toEqual([LENGTH, -FOLD_RATE, 1]);
      expect(folded).not.toHaveBeenCalled();
      while (!folded.mock.calls.length && performance.now() - t0 < 2000) await wait(5);
      // Fast enough not to hold anyone up, yet slow enough to read smoothly without flickering.
      expect(LENGTH / FOLD_RATE).toBeGreaterThanOrEqual(220);
      expect(LENGTH / FOLD_RATE).toBeLessThan(320);
      expect(folding).toHaveBeenCalledTimes(1);
      expect(folded).toHaveBeenCalledTimes(1);
      expect(must(folding.mock.invocationCallOrder[0])).toBeLessThan(must(folded.mock.invocationCallOrder[0]));
      // Nothing of it shows until it opens again (the overlay itself is hidden via data-folded too).
      expect(phase()).toBe("folded");
      expect(layer()?.hasAttribute("data-folded")).toBe(true);
      expect(root.querySelector(".mb-pop.is-open")).toBeNull();
      await session(ICON);
      expect(phase()).toBe("play");
      expect(covered).not.toHaveBeenCalled();
    });

    it("opened again half way, it turns round where it is, and is never taken away", async () => {
      await reopen({});
      await session({ shown: false, ...ICON });
      const el = layer();
      await wait(40);
      for (const a of moving) a.currentTime = 400;
      await session(ICON);
      expect(layer()).toBe(el);
      for (const a of moving) expect([a.currentTime, a.playbackRate, a.plays, a.cancelled]).toEqual([400, 1, 2, false]);
      await wait(400);
      expect(folded).not.toHaveBeenCalled();
      expect(covered).toHaveBeenCalled();
      expect(phase()).toBe("done");
    });

    it("closed while it still comes out, it goes back from there", async () => {
      await reopen(ICON);
      for (const a of moving) a.currentTime = 200;
      await session({ shown: false, ...ICON });
      for (const a of moving) expect([a.currentTime, a.playbackRate]).toEqual([200, -FOLD_RATE]);
      await wait(120);
      expect(folded).toHaveBeenCalledTimes(1);
    });

    it("does not keep the desktop waiting where nothing moves", async () => {
      await reopen({});
      document.documentElement.setAttribute("data-motion", "reduced");
      await session({ shown: false, ...ICON });
      expect(folded).toHaveBeenCalledTimes(1);
      expect([phase(), layer()]).toEqual([null, null]);
      folded.mockClear();
      await session(ICON); await session({ shown: false }); // the desktop just closes it
      expect(folded).not.toHaveBeenCalled();
      expect(layer()).toBeNull();
    });
  });

  it("a key ends it at once and tells the desktop that the window is there", async () => {
    await reopen({ unfold: { x: 180, below: false } });
    await key("a");
    expect(phase()).toBe("skip");
    expect(covered).toHaveBeenCalled();
    await act(() => new Promise<void>((r) => setTimeout(r, 200)));
    expect([phase(), layer()]).toEqual(["done", null]);
  });

  it("does not play with reduced motion, whatever the desktop says", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    await reopen({ unfold: { x: 180, below: false } });
    expect([phase(), layer()]).toEqual([null, null]);
  });

  it("refuses a place that is not a number", async () => {
    await reopen({ unfold: { x: "left" } });
    expect(bridge.menubarSession.peek().unfold).toBeUndefined();
    expect(phase()).toBeNull();
  });
});

describe("talking in the window", () => {
  const talk = (over: Record<string, unknown>) => model({ ...ASK, chat: turns(), talk: { phase: "listening", ...over } as never });
  const can = (on: boolean) => { vi.stubGlobal("MediaRecorder", on ? class {} : undefined); Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: on ? { getUserMedia: () => Promise.reject(new Error("no")) } : undefined }); };
  afterEach(() => { can(false); vi.unstubAllGlobals(); });

  it("begins here, and opens Mini's own voice where this window cannot listen", async () => {
    can(false);
    const op = vi.spyOn(bridge, "sendMenubarAction").mockImplementation(() => {});
    await show(model(ASK));
    await tap(named("Talk"));
    expect(op).toHaveBeenCalledWith("voice");
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "talk" }));
    can(true);
    await show(model({ ...ASK, status: [] }));
    await tap(named("Talk"));
    expect(send).toHaveBeenCalledWith({ kind: "talk", op: "start" });
    await act(async () => { answer({ ok: false, message: "Voice is not ready yet." }); });
    await frame();
    expect(text()).toContain("Voice is not ready yet.");
    await tap(named("Talk"));
    await act(async () => { answer({ ok: true }); });
    await show(model({ ...ASK, talk: { phase: "starting" } as never }));
    expect(view()).toBe("chat");
    expect(root.querySelector(".mb-talk")).not.toBeNull();
    expect(root.querySelector("textarea")).toBeNull();
  });
  it("has one button that does what comes next, and one that ends it", async () => {
    await show(talk({}));
    for (const [phase, label] of [["listening", "Send now"], ["thinking", "Stop"], ["speaking", "Talk over it"], ["ready", "Talk"]] as const) {
      await show(talk({ phase }));
      send.mockClear();
      await tap(root.querySelector<HTMLElement>(".mb-talk-main"));
      expect(root.querySelector(".mb-talk-main")?.getAttribute("aria-label")).toBe(label);
      expect(send).toHaveBeenCalledWith({ kind: "talk", op: "tap" });
    }
    await show(talk({ phase: "starting" }));
    send.mockClear();
    await tap(root.querySelector<HTMLElement>(".mb-talk-main"));
    expect(send).not.toHaveBeenCalled();
    await tap(named("End and type instead"));
    expect(send).toHaveBeenCalledWith({ kind: "talk", op: "end" });
  });
  it("Escape and typing end it, and the letter is kept", async () => {
    await show(talk({}));
    await frame();
    const close = vi.spyOn(bridge, "closeMenubarPopover").mockImplementation(() => {});
    await key("Escape");
    expect(send).toHaveBeenLastCalledWith({ kind: "talk", op: "end" });
    expect(close).not.toHaveBeenCalled();
    await key("h");
    await show(model({ ...ASK, chat: turns() }));
    await frame();
    expect(box().value).toBe("h");
    expect(document.activeElement).toBe(box());
  });
  it("shows what to do about a problem", async () => {
    await show(talk({ phase: "error", error: { title: "Set up your voice first", text: "Pick one in Voice.", fix: "voice" } }));
    expect(root.querySelector("[role=alert]")?.textContent).toContain("Set up your voice first");
    await press("Open Voice");
    expect(send).toHaveBeenCalledWith({ kind: "open", target: "fix" });
    await tap(named("Try again"));
    expect(send).toHaveBeenLastCalledWith({ kind: "talk", op: "retry" });
    await show(talk({ phase: "error", error: { title: "Mini can't use the microphone", text: "Allow it.", steps: ["Look in your system's sound settings"], fix: "microphone" } }));
    // Linux keeps no such list, so there it is the steps.
    expect(text()).toContain("Look in your system's sound settings");
  });
  it("puts what was being said when it closed in the box, once", async () => {
    await show(model({ ...ASK, said: { id: "s1", text: "Remind me to call" } }));
    expect(box().value).toBe("Remind me to call");
    expect(send).toHaveBeenCalledWith({ kind: "talk", op: "took", id: "s1" });
    await show(model({ ...ASK, said: { id: "s1", text: "Remind me to call" } }));
    expect(box().value).toBe("Remind me to call");
  });
});
