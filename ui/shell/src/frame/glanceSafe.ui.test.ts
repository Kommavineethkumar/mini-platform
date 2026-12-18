// @vitest-environment happy-dom
// Glance-safe (Labs), in the shell: with the switch off nothing changes. On, the band's chip says who may be looking and one tap
// switches; someone beside you, sharing or away shortens notices and requests, takes details off sidebar rows and hands the shield to
// the shared privacy step (widgets, menu bar, island) without touching the Presenting switch. Sharing is the Presenting switch.
// No input for the chosen time reads as away until the next input; stepping away covers the window with counts only.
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

import { api } from "../api/client";
import { must } from "../testSupport";
import { audienceContext, presenting, shieldFromGlance } from "../state/audience";
import { labGlance } from "../state/labSignals";
import { GLANCE_PREFS_KEY } from "../state/glanceSafe";
import {
  followGlanceLab, glanceAudience, glanceState, glanceTick, noteGlanceInput, receiveScreenShared, resetGlanceForTest, setAwayAfter, setGlanceAudience, tapGlance,
  wireGlance,
} from "../state/glanceSafeStore";
import { protection } from "../state/lock";
import { presenter } from "../state/islandWire";
import { entries, sidebarEntries } from "../state/sidebar";
import { apps, dismissedRequests, islandOpen, islands, layout, pendingRequests, toast, toasts } from "../state/store";
import { Toasts } from "./Overlays";
import { IslandCard } from "./Island";
import { GlanceAwayMount, GlanceChip } from "./GlanceSafe";
import { GLANCE_PALETTE_COMMANDS, glanceCommandName } from "./glanceCommands";
import { runCommand } from "./commands";

const MIN = 60_000;
const request: ApprovalRequest = {
  id: "req_a", kind: "action", action: "mail.send.v1", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Send 'Q3 numbers' to marco@example.com",
  risk: "low", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user", detail: { input: {} },
} as ApprovalRequest;

let root: HTMLElement;
let save: ReturnType<typeof spySave>;
const spySave = () => vi.spyOn(api, "saveCoreSettings");
const items = () => stack.props.at(-1)!.items as { text: string; sub?: string; actions?: { label: string }[] }[];
const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const draw = (c: () => unknown) => act(() => { render(h(c as never, {}), root); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  localStorage.clear();
  resetGlanceForTest();
  save = spySave();
  save.mockResolvedValue(undefined as never);
  labGlance.value = false;
  presenting.value = false;
  stack.props = [];
  toasts.value = [];
  pendingRequests.value = [];
  dismissedRequests.value = new Set();
  layout.value = { ...layout.value, items: [] };
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  resetGlanceForTest();
  labGlance.value = false;
  presenting.value = false;
  toasts.value = [];
  pendingRequests.value = [];
  sidebarEntries.value = [];
  save.mockRestore();
  vi.useRealTimers();
});

describe("with the switch off", () => {
  it("is just you whatever you pick, and draws no chip and no away card", () => {
    wireGlance();
    setGlanceAudience("beside");
    expect(glanceAudience.value).toBe("you");
    expect(shieldFromGlance.value).toBe(false);
    expect(audienceContext.value.presenting).toBe(false);
    draw(GlanceChip);
    expect(root.innerHTML).toBe("");
    setGlanceAudience("away");
    draw(GlanceAwayMount);
    expect(root.innerHTML).toBe("");
    expect(GLANCE_PALETTE_COMMANDS.filter((c) => c.available())).toEqual([]);
  });

  it("leaves notices exactly as they were", () => {
    toast("Priya: lunch at 1?", { from: "Chat" });
    draw(Toasts);
    expect(items()[0].text).toBe("Priya: lunch at 1?");
  });
});

describe("with the switch on", () => {
  beforeEach(() => { labGlance.value = true; wireGlance(); });

  it("someone beside you shields the window for the shared privacy step, without turning Presenting on", () => {
    setGlanceAudience("beside");
    expect(glanceAudience.value).toBe("beside");
    expect(shieldFromGlance.value).toBe(true);
    expect(audienceContext.value.presenting).toBe(true);
    expect(presenting.value).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.glance).toBe("beside");
    setGlanceAudience("you");
    expect(audienceContext.value.presenting).toBe(false);
    expect(document.documentElement.dataset.glance).toBeUndefined();
  });

  it("sharing is the Presenting switch, and picking anyone else turns it off again", () => {
    setGlanceAudience("sharing");
    expect(presenting.value).toBe(true);
    expect(save).toHaveBeenLastCalledWith({ "privacy.presenting": true });
    expect(glanceAudience.value).toBe("sharing");
    setGlanceAudience("you");
    expect(presenting.value).toBe(false);
    expect(save).toHaveBeenLastCalledWith({ "privacy.presenting": false });
  });

  it("Presenting turned on elsewhere reads as sharing, and says why", () => {
    presenting.value = true;
    expect(glanceAudience.value).toBe("sharing");
    expect(glanceState.value.reasons.map((r) => r.text)).toEqual(["Presenting is on."]);
  });

  it("one tap on the chip goes to the last quieter audience and back, remembering it on this device only", () => {
    draw(GlanceChip);
    const main = () => root.querySelector<HTMLButtonElement>(".gl-chip-main")!;
    expect(main().textContent).toBe("Just you");
    act(() => { main().click(); });
    expect(glanceAudience.value).toBe("beside");
    expect(main().textContent).toBe("Beside");
    expect(root.querySelector(".gl-chip")!.getAttribute("data-audience")).toBe("beside");
    act(() => { main().click(); });
    expect(glanceAudience.value).toBe("you");
    setGlanceAudience("away");
    setGlanceAudience("you");
    tapGlance();
    expect(glanceAudience.value).toBe("away");
    expect(JSON.parse(localStorage.getItem(GLANCE_PREFS_KEY)!)).toMatchObject({ lastRaised: "away" });
  });

  it("the chip's menu lists the four audiences and what made Mini pick this one", () => {
    presenting.value = true;
    draw(GlanceChip);
    act(() => { root.querySelector<HTMLButtonElement>(".gl-chip-more")!.click(); });
    const menu = document.body.textContent ?? "";
    for (const n of ["Just you", "Someone beside me", "Sharing or presenting", "Away"]) expect(menu).toContain(n);
    expect(menu).toContain("Presenting is on.");
    expect(menu).toContain("You set");
  });

  it("keyboard Escape returns from the audience menu to its opener without changing the audience", () => {
    draw(GlanceChip);
    const more = must(root.querySelector<HTMLButtonElement>(".gl-chip-more"), "audience menu button");
    more.focus();
    act(() => { more.click(); });
    const menu = document.querySelector('[role="menu"][aria-label="Who\'s looking"]');
    expect(menu?.contains(document.activeElement)).toBe(true);
    const dismiss = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => { document.activeElement?.dispatchEvent(dismiss); });
    expect(dismiss.defaultPrevented).toBe(true);
    expect(document.querySelector('[role="menu"][aria-label="Who\'s looking"]')).toBeNull();
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(more);
    expect(glanceAudience.value).toBe("you");
  });

  it("returning by Escape from a manually chosen Away card restores the audience opener", () => {
    draw(() => [h(GlanceChip, {}), h(GlanceAwayMount, {})]);
    const more = must(root.querySelector<HTMLButtonElement>(".gl-chip-more"), "audience menu button");
    more.focus();
    act(() => { more.click(); });
    const menu = document.querySelector('[role="menu"][aria-label="Who\'s looking"]');
    const away = [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])].find((b) => b.textContent?.startsWith("Away"));
    if (!away) throw new Error("Missing Away menu item");
    away.focus();
    act(() => { away.click(); });
    expect(glanceAudience.value).toBe("away");
    const back = button("I'm back");
    expect(document.activeElement).toBe(back);

    const backKey = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => { back?.dispatchEvent(backKey); });
    expect(glanceAudience.value).toBe("you");
    expect(root.querySelector("[data-testid=glance-away]")).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it("does not steal newer focus when another audience removes the Away card", () => {
    draw(() => [h(GlanceChip, {}), h(GlanceAwayMount, {}), h("button", {}, "Next")]);
    const opener = must(root.querySelector<HTMLButtonElement>(".gl-chip-main"), "audience chip");
    opener.focus();
    act(() => { setGlanceAudience("away"); });
    expect(document.activeElement).toBe(button("I'm back"));
    const next = button("Next");
    next?.focus();
    act(() => { setGlanceAudience("beside"); });
    expect(glanceAudience.value).toBe("beside");
    expect(root.querySelector("[data-testid=glance-away]")).toBeNull();
    expect(document.activeElement).toBe(next);
  });

  it.each(["parked", "closed"] as const)("returns focus to the audience chip when the previous tab was %s during Away", (state) => {
    let surface: "active" | "parked" | "closed" = "active";
    const Frame = () => [
      h(GlanceChip, {}),
      h(GlanceAwayMount, {}),
      surface === "closed" ? null : h("div", { hidden: surface === "parked" }, h("button", {}, "Tab control")),
      h("button", {}, "Other tab"),
    ];
    draw(Frame);
    const origin = must(button("Tab control"), "active tab control");
    origin.focus();
    expect(document.activeElement).toBe(origin);
    act(() => { setGlanceAudience("away"); });
    expect(document.activeElement).toBe(button("I'm back"));

    surface = state;
    draw(Frame);
    expect(origin.isConnected).toBe(state === "parked");
    expect(!!origin.closest("[hidden]")).toBe(state === "parked");
    const back = must(button("I'm back"), "Away return control");
    expect(document.activeElement).toBe(back);
    act(() => { back.click(); });
    expect(glanceAudience.value).toBe("you");
    expect(root.querySelector("[data-testid=glance-away]")).toBeNull();
    expect(document.activeElement).toBe(root.querySelector(".gl-chip-main"));
  });

  it("does not reopen the audience menu or move focus when Glance is turned back on", () => {
    draw(GlanceChip);
    const more = () => root.querySelector<HTMLButtonElement>(".gl-chip-more");
    const menu = () => document.querySelector(`[role="menu"][aria-label="Who's looking"]`);
    act(() => { more()?.click(); });
    expect(menu()?.contains(document.activeElement)).toBe(true);

    act(() => { labGlance.value = false; });
    expect(more()).toBeNull();
    expect(menu()).toBeNull();
    const next = document.createElement("button");
    root.appendChild(next);
    next.focus();
    act(() => { labGlance.value = true; });
    expect(document.activeElement).toBe(next);
    expect(more()?.getAttribute("aria-expanded")).toBe("false");
    expect(menu()).toBeNull();

    act(() => { more()?.click(); });
    expect(menu()?.contains(document.activeElement)).toBe(true);
  });

  it("shortens app notices and requests, and offers only Review for a request", () => {
    toast("Saved.");
    toast("Priya: lunch at 1?", { from: "Chat" });
    pendingRequests.value = [request];
    draw(Toasts);
    expect(items().map((t) => t.text)).toEqual(["Saved.", "Priya: lunch at 1?", request.summary]);
    act(() => { setGlanceAudience("beside"); });
    draw(Toasts);
    const [saved, chat, req] = items();
    expect(saved.text).toBe("Saved.");
    expect(chat.text).toBe("Chat sent a notice");
    expect(req.text).toMatch(/^Agent.* is asking you something$/);
    expect(JSON.stringify(items())).not.toContain("marco");
    expect(req.actions?.map((a) => a.label)).toEqual(["Review"]);
  });

  it("takes details off sidebar rows: thumbnails beside, titles while sharing except the one on screen", () => {
    apps.value = [{ id: "dev.mini.browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [] } } as never];
    sidebarEntries.value = [
      { appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Inbox – personal mail", subtitle: "From Priya", url: "https://mail.example.com/u/0", thumbnail: "data:," },
      { appId: "dev.mini.browser", id: "t2", kind: "tab", title: "Q3 numbers.xlsx", url: "https://docs.example.org/d/1" },
    ];
    expect(entries.value.map((e) => e.title)).toEqual(["Inbox – personal mail", "Q3 numbers.xlsx"]);
    setGlanceAudience("beside");
    expect(entries.value[0]).toMatchObject({ title: "Inbox – personal mail" });
    expect(entries.value[0].thumbnail).toBeUndefined();
    expect(entries.value[0].subtitle).toBeUndefined();
    setGlanceAudience("sharing");
    expect(entries.value.map((e) => e.title)).toEqual(["mail.example.com", "docs.example.org"]);
  });

  it("no input for the chosen time reads as away until the next input, and Never turns that off", () => {
    noteGlanceInput(Date.now());
    vi.advanceTimersByTime(4 * MIN);
    glanceTick();
    expect(glanceAudience.value).toBe("you");
    vi.advanceTimersByTime(1 * MIN);
    glanceTick();
    expect(glanceAudience.value).toBe("away");
    expect(glanceState.value.reasons[0]).toMatchObject({ kind: "idle", detected: true });
    window.dispatchEvent(new Event("keydown"));
    expect(glanceAudience.value).toBe("you");
    setAwayAfter(0);
    vi.advanceTimersByTime(60 * MIN);
    glanceTick();
    expect(glanceAudience.value).toBe("you");
  });

  it("stepping away covers the window with the time and counts only, until I'm back", () => {
    pendingRequests.value = [request];
    toast("Priya: lunch at 1?", { from: "Chat" });
    setGlanceAudience("away");
    draw(GlanceAwayMount);
    const card = document.querySelector("[data-testid=glance-away]")!;
    expect(card.textContent).toContain("1 request waiting · 1 notice");
    expect(card.textContent).not.toContain("marco");
    expect(card.textContent).not.toContain("Priya");
    // Moving the pointer does not lift it: only a press does.
    window.dispatchEvent(new Event("pointermove"));
    draw(GlanceAwayMount);
    expect(document.querySelector("[data-testid=glance-away]")).toBeTruthy();
    act(() => { button("I'm back")!.click(); });
    draw(GlanceAwayMount);
    expect(document.querySelector("[data-testid=glance-away]")).toBeNull();
    expect(glanceAudience.value).toBe("you");
  });

  it("lists a palette row for every audience but the current one, and each row switches", () => {
    expect(GLANCE_PALETTE_COMMANDS.filter((c) => c.available()).map((c) => c.name)).toEqual(["glance.beside", "glance.sharing", "glance.away"]);
    expect(runCommand(glanceCommandName("beside"))).toBe(true);
    expect(glanceAudience.value).toBe("beside");
    expect(GLANCE_PALETTE_COMMANDS.find((c) => c.name === "glance.beside")!.available()).toBe(false);
  });

  it("takes the desktop's screen-shared word only as a real boolean", () => {
    expect(receiveScreenShared("yes")).toBe(false);
    expect(glanceAudience.value).toBe("you");
    expect(receiveScreenShared(true)).toBe(true);
    expect(glanceAudience.value).toBe("sharing");
    expect(glanceState.value.reasons[0]).toMatchObject({ kind: "screen", detected: true });
  });
});

describe("triggers, the lab switch and the surfaces that were left out", () => {
  let stop: () => void;
  afterEach(() => {
    stop?.();
    protection.value = null;
    islands.value = {};
    islandOpen.value = false;
  });

  it("Mini being locked reads as away, and says why", () => {
    labGlance.value = true;
    stop = followGlanceLab();
    expect(glanceAudience.value).toBe("you");
    protection.value = { state: "locked" } as never;
    expect(glanceAudience.value).toBe("away");
    expect(glanceState.value.reasons[0]).toMatchObject({ kind: "locked", detected: true });
  });

  it("with the lab off a pick of Beside shields nothing: no shield, no root mark, rows and notices as they were", () => {
    apps.value = [{ id: "dev.mini.browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [] } } as never];
    sidebarEntries.value = [{ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Inbox – personal mail", subtitle: "From Priya", url: "https://mail.example.com/u/0", thumbnail: "data:," }];
    stop = followGlanceLab();
    setGlanceAudience("beside");
    expect(shieldFromGlance.value).toBe(false);
    expect(document.documentElement.dataset.glance).toBeUndefined();
    expect(entries.value[0]).toMatchObject({ title: "Inbox – personal mail", subtitle: "From Priya", thumbnail: "data:," });
    toast("Priya: lunch at 1?", { from: "Chat" });
    draw(Toasts);
    expect(items()[0].text).toBe("Priya: lunch at 1?");
  });

  it("with the lab off it listens to nothing and keeps no timer; turning it on starts both", () => {
    const add = vi.spyOn(window, "addEventListener");
    const base = vi.getTimerCount();
    stop = followGlanceLab();
    expect(add).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(base);
    labGlance.value = true;
    expect(add.mock.calls.map((c) => c[0])).toContain("keydown");
    expect(vi.getTimerCount()).toBe(base + 1);
    labGlance.value = false;
    expect(vi.getTimerCount()).toBe(base);
    add.mockRestore();
  });

  it("an app's message is not input, but the window losing focus (a click into an app frame) is", () => {
    labGlance.value = true;
    stop = followGlanceLab();
    vi.advanceTimersByTime(4 * MIN);
    window.dispatchEvent(new Event("message"));
    vi.advanceTimersByTime(1 * MIN);
    glanceTick();
    expect(glanceAudience.value).toBe("away");
    window.dispatchEvent(new Event("blur"));
    expect(glanceAudience.value).toBe("you");
    vi.advanceTimersByTime(4 * MIN);
    window.dispatchEvent(new Event("blur"));
    vi.advanceTimersByTime(4 * MIN);
    glanceTick();
    expect(glanceAudience.value).toBe("you");
  });

  it("turning the lab back on after a long time off starts as just you, not away", () => {
    labGlance.value = true;
    stop = followGlanceLab();
    labGlance.value = false;
    vi.advanceTimersByTime(20 * MIN);
    labGlance.value = true;
    glanceTick();
    expect(glanceAudience.value).toBe("you");
  });

  it("Beside and Away leave a Presenting you turned on yourself, and end the one that picking Sharing turned on", () => {
    labGlance.value = true;
    stop = followGlanceLab();
    presenting.value = true;
    setGlanceAudience("beside");
    expect(presenting.value).toBe(true);
    setGlanceAudience("away");
    expect(presenting.value).toBe(true);
    expect(save).not.toHaveBeenCalledWith({ "privacy.presenting": false });
    setGlanceAudience("you");
    expect(presenting.value).toBe(false);
    setGlanceAudience("sharing");
    expect(presenting.value).toBe(true);
    setGlanceAudience("beside");
    expect(presenting.value).toBe(false);
  });

  it("while sharing a real toast shows only the short line", () => {
    labGlance.value = true;
    stop = followGlanceLab();
    setGlanceAudience("sharing");
    toast("Priya: lunch at 1?", { from: "Chat" });
    toast("Gave Q3 numbers.xlsx to Priya.", { private: true });
    draw(Toasts);
    expect(items().map((t) => t.text)).toEqual(["Chat sent a notice", "A notice from Mini"]);
  });

  it("the island says only who asks and the app's name while sharing, and everything when it is just you", () => {
    apps.value = [{ id: "dev.mini.notes", enabled: true, scope: { kind: "local" }, manifest: { name: "Notes", category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [] } } as never];
    islands.value = { "dev.mini.notes": { appId: "dev.mini.notes", kind: "working", text: "Reading Q3 numbers.xlsx", at: Date.now() } };
    pendingRequests.value = [request];
    presenter.value = "builtin";
    islandOpen.value = true;
    labGlance.value = true;
    stop = followGlanceLab();
    draw(IslandCard);
    expect(document.body.textContent).toContain("Q3 numbers.xlsx");
    expect(document.body.textContent).toContain("marco@example.com");
    act(() => { render(null, root); });
    setGlanceAudience("sharing");
    draw(IslandCard);
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("Q3 numbers");
    expect(text).not.toContain("marco");
    expect(text).toMatch(/is asking you something/);
    expect(text).toContain("Notes");
  });
});
