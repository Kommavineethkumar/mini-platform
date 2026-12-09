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
import { audienceContext, presenting, shieldFromGlance } from "../state/audience";
import { labGlance } from "../state/labSignals";
import { GLANCE_PREFS_KEY } from "../state/glanceSafe";
import {
  glanceAudience, glanceState, glanceTick, noteGlanceInput, receiveScreenShared, resetGlanceForTest, setAwayAfter, setGlanceAudience, tapGlance, wireGlance,
} from "../state/glanceSafeStore";
import { entries, sidebarEntries } from "../state/sidebar";
import { apps, dismissedRequests, layout, pendingRequests, toast, toasts } from "../state/store";
import { Toasts } from "./Overlays";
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
