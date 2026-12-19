// @vitest-environment happy-dom
// The desk at this hour (Labs), the hub mock's other objects: the sticky notes for what is due today (only from the Schedule read
// Mise en place or The next thing already makes, so only with one of their switches on), the mug when a break is due (after a
// long stretch at the desk, or a focus block that just ended), and the plant for the Agent (idle, working, waiting on you).
// Each is a button that opens its thing with one press and nothing happens on its own; reduced motion stills the steam and leaves.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SbEntry } from "../state/sidebarModel";
import { presenting } from "../state/audience";
import { __resetDeskHourForTests, breakTakenAt, deskStretch, wireDeskHour } from "../state/deskHourStore";
import { focusDigest } from "../state/focusDim";
import { focusDimActive } from "../state/focusDimSignals";
import { idleAway } from "../state/glanceSafeStore";
import { BREAK_AFTER_MIN } from "../state/deskHour";
import { AGENT_APP, labDeskHour, labFocusDim, labGlance, labMise, labNextThing } from "../state/labs";
import { NOTES_APP, SCHEDULE_APP } from "../state/mise";
import { __resetMiseForTests, miseEvents } from "../state/miseStore";
import { __resetNextForTests, nextClock, nextEvents } from "../state/nextThingStore";
import { apps, layout, pendingRequests, toasts } from "../state/store";
import type { ShellLayout } from "../state/layout";
import { DeskHour } from "./DeskHour";

const sb = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] }, command: vi.fn(async () => undefined) }));
vi.mock("../state/sidebar", async (orig) => {
  const { signal } = await import("@preact/signals");
  sb.entries = signal<SbEntry[]>([]);
  return { ...(await orig<Record<string, unknown>>()), entries: sb.entries };
});
vi.mock("./sidebar/commands", async (orig) => ({ ...(await orig<Record<string, unknown>>()), sidebarCommand: sb.command }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const HERE = dirname(fileURLToPath(import.meta.url));
const EDITOR = "dev.mini.editor";
const app = (id: string, name: string, views = [{ id: "main", title: name, slots: ["pane", "dock"] }]) =>
  ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views } }) as never;
const agentApp = () => app(AGENT_APP, "Agent", [{ id: "main", title: "Agent", slots: ["pane", "full-page"] }, { id: "panel", title: "Agent", slots: ["pane", "sidebar-panel"] }]);
const MIN = 60_000;
// Wednesday 9 December 2026, local time.
const day = (hh: number, mm = 0) => new Date(2026, 11, 9, hh, mm).getTime();
const NOW = day(9, 40);
const oneEditor: ShellLayout = { mode: 2, items: [{ id: "e1", appId: EDITOR, viewId: "main", slot: "pane", col: 0 } as never] };
const today = [
  { id: "ev1", title: "Standup", start: day(11) },
  { id: "ev2", title: "Write the release notes", start: day(14) },
  { id: "ev3", title: "Doctor", start: day(15), private: true },
  { id: "ev4", title: "Planning", start: new Date(2026, 11, 10, 9).getTime() },
];
const run = (runId: string, loading: boolean): SbEntry => ({
  appId: AGENT_APP, id: `run:${runId}`, kind: "run", title: "Working…", subtitle: "Fix the rail contrast",
  state: { agent: true, loading }, actions: [{ id: "stop", label: "Stop run", destructive: true }],
});

let root: HTMLElement;
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const renderDesk = () => act(() => render(h(DeskHour, { column: 1, children: h("div", { class: "start" }, "Open something here") }), root));
const tick = (t: number) => act(() => { vi.setSystemTime(t); nextClock.value = t; });
const mug = () => root.querySelector<HTMLButtonElement>(".dh-mug");
const plant = () => root.querySelector<HTMLButtonElement>(".dh-plant");
const stickies = () => [...root.querySelectorAll<HTMLButtonElement>(".dh-sticky")];

function reset() {
  __resetNextForTests();
  __resetMiseForTests();
  __resetDeskHourForTests();
  labDeskHour.value = false; labNextThing.value = false; labMise.value = false; labFocusDim.value = false; labGlance.value = false;
  presenting.value = false;
  focusDigest.value = null; focusDimActive.value = false; idleAway.value = false;
  pendingRequests.value = [];
  sb.entries.value = [];
  toasts.value = [];
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  reset();
  sb.command.mockClear();
  nextClock.value = NOW;
  apps.value = [app(SCHEDULE_APP, "Schedule"), app(NOTES_APP, "Notes"), app(EDITOR, "Editor")];
  layout.value = oneEditor;
  labDeskHour.value = true;
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  reset();
  apps.value = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the sticky notes", () => {
  it("are not drawn while Mise en place and The next thing are both off, though the desk reads Schedule for its card", () => {
    nextEvents.value = today;
    renderDesk();
    expect(root.querySelector(".dh-card")?.textContent).toContain("Standup");
    expect(root.querySelector(".dh-stickies")).toBeNull();
  });

  it("with Mise en place on, show the rest of today from its own read, a private one unnamed, and open Schedule here on a press", async () => {
    labMise.value = true;
    miseEvents.value = today;
    nextEvents.value = today; // the desk's own read, for its card (the same Schedule widget)
    renderDesk();
    expect(root.querySelector(".dh-card .dh-title")?.textContent).toBe("Standup");
    const notes = stickies();
    expect(notes.map((b) => b.querySelector(".dh-title")?.textContent)).toEqual(["Write the release notes", "A private event"]);
    expect(root.textContent).not.toContain("Doctor");
    expect(root.textContent).not.toContain("Planning"); // tomorrow's is not due today
    expect(root.querySelector(".dh-stickies")?.getAttribute("aria-label")).toBe("Due today: 2 sticky notes.");
    expect(notes[0]?.getAttribute("aria-label")).toMatch(/^Due today: Write the release notes, at .+\. Opens Schedule\.$/);
    expect(layout.value).toBe(oneEditor); // nothing before the press
    await act(async () => { notes[0]?.click(); await flush(); });
    expect(layout.value.items.some((i) => i.appId === SCHEDULE_APP)).toBe(true);
    expect(layout.value.items.some((i) => i.appId === EDITOR)).toBe(true);
  });

  it("with The next thing on, come from its read, and its meeting note is never a sticky as well", () => {
    labNextThing.value = true;
    nextEvents.value = [{ id: "soon", title: "Design review", start: NOW + 10 * MIN }, ...today];
    renderDesk();
    expect(root.querySelector(".dh-note .dh-title")?.textContent).toBe("Open the notes for Design review");
    const titles = stickies().map((b) => b.querySelector(".dh-title")?.textContent);
    expect(titles).not.toContain("Design review");
    expect(titles).not.toContain(root.querySelector(".dh-card .dh-title")?.textContent);
    expect(titles.length).toBeGreaterThan(0);
  });

  it.each(["same pane", "newer outside control", "presentation reversed", "desk unmounted"] as const)("keeps keyboard focus usable when Presenting hides a desk object: %s", async (choice) => {
    const outside = document.createElement("button");
    outside.textContent = "Another synthetic pane";
    document.body.append(outside);
    const launch = vi.fn();
    labMise.value = true;
    const fixtureEvent = { id: "fixture-due", title: "Synthetic meeting title", start: day(14) };
    miseEvents.value = [fixtureEvent];
    nextEvents.value = [{ id: "fixture-first", title: "Other synthetic event", start: day(11) }, fixtureEvent];
    try {
      act(() => render(h(DeskHour, { column: 1, children: h("div", { class: "apps" },
        h("button", { type: "button", class: "btn", onClick: launch }, "Open fixture Notes here")) }), root));
      const object = stickies().find(b => b.textContent?.includes(fixtureEvent.title));
      const fallback = root.querySelector<HTMLButtonElement>(".apps .btn");
      if (!object || !fallback) throw new Error("Expected a focusable synthetic desk object and a start-page launcher");
      object.focus();
      expect(document.activeElement === object).toBe(true);

      act(() => { presenting.value = true; });
      expect(object.isConnected).toBe(false);
      expect(root.textContent).not.toContain(fixtureEvent.title);
      expect(fallback.isConnected).toBe(true);
      if (choice === "newer outside control") outside.focus();
      else if (choice === "presentation reversed") {
        act(() => { presenting.value = false; });
        expect(stickies().length).toBeGreaterThan(0);
      } else if (choice === "desk unmounted") {
        act(() => render(null, root));
        expect(fallback.isConnected).toBe(false);
      }

      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      const expected = choice === "same pane" ? fallback : choice === "newer outside control" ? outside : document.body;
      expect(document.activeElement === expected).toBe(true);
      expect(layout.value).toBe(oneEditor);
      expect(launch).not.toHaveBeenCalled();
      expect(vi.mocked(globalThis.fetch)).not.toHaveBeenCalled();
    } finally {
      outside.remove();
    }
  });

  it("show nothing while presenting", () => {
    labMise.value = true;
    miseEvents.value = today;
    renderDesk();
    act(() => { presenting.value = true; });
    expect(root.querySelector(".dh-stickies")).toBeNull();
    expect(root.textContent).not.toContain("release notes");
  });
});

describe("the mug", () => {
  it("comes after a long stretch at the desk, minute by minute, and taking the break counts again from now, with Undo", () => {
    wireDeskHour();
    renderDesk();
    for (let m = 1; m < BREAK_AFTER_MIN; m++) tick(NOW + m * MIN);
    expect(mug()).toBeNull();
    tick(NOW + BREAK_AFTER_MIN * MIN);
    expect(mug()?.getAttribute("aria-label")).toBe("A mug: a break is due, after 1 h 30 min at the desk. Take it; the desk counts again from now.");
    expect(mug()?.textContent).toContain("Break");
    act(() => { mug()?.click(); });
    expect(mug()).toBeNull();
    expect(breakTakenAt.value).toBe(NOW + BREAK_AFTER_MIN * MIN);
    expect(toasts.value.at(-1)?.text).toBe("Break time. The mug is back after your next long stretch.");
    expect(layout.value).toBe(oneEditor); // it opens nothing
    act(() => { toasts.value.at(-1)?.onAction?.(); });
    expect(mug()).not.toBeNull();
  });

  it.each([false, true])("keeps keyboard focus in the right pane when the mug disappears (later focus elsewhere: %s)", async (laterFocus) => {
    labFocusDim.value = true;
    focusDigest.value = { startedAt: NOW - 52 * MIN, endedAt: NOW - 2 * MIN, plannedEnd: NOW - 2 * MIN, endedBy: "time", litName: "Editor", entries: [], dropped: 0, requestState: {} } as never;
    const other = document.createElement("div");
    other.className = "slot-empty";
    const decoy = document.createElement("button");
    decoy.className = "btn";
    const choices = document.createElement("div");
    choices.className = "apps";
    choices.append(decoy);
    other.append(choices);
    document.body.insertBefore(other, root);
    try {
      act(() => render(h(DeskHour, { column: 1, children: h("div", { class: "apps" }, h("button", { class: "btn" }, "Open Notes here")) }), root));
      const opener = mug();
      if (!opener) throw new Error("Missing break mug");
      opener.focus();
      await act(async () => { opener.click(); await flush(); });
      expect(mug()).toBeNull();
      if (laterFocus) decoy.focus();
      act(() => { vi.advanceTimersByTime(1); });
      expect(document.activeElement === (laterFocus ? decoy : root.querySelector(".apps .btn"))).toBe(true);
    } finally { other.remove(); }
  });

  it("does not come when the stretch was broken: the window out of sight (no ticks), or away", () => {
    wireDeskHour();
    renderDesk();
    for (let m = 1; m <= 60; m++) tick(NOW + m * MIN);
    tick(NOW + 70 * MIN); // ten minutes without a tick: the window was hidden
    for (let m = 71; m <= 100; m++) tick(NOW + m * MIN);
    expect(deskStretch.value?.start).toBe(NOW + 70 * MIN);
    expect(mug()).toBeNull();
    labGlance.value = true;
    act(() => { idleAway.value = true; });
    expect(deskStretch.value).toBeNull();
  });

  it("comes when a focus block of 25 minutes or more has just ended, and not during one", () => {
    labFocusDim.value = true;
    focusDigest.value = { startedAt: NOW - 52 * MIN, endedAt: NOW - 2 * MIN, plannedEnd: NOW - 2 * MIN, endedBy: "time", litName: "Editor", entries: [], dropped: 0, requestState: {} } as never;
    renderDesk();
    expect(mug()?.dataset.why).toBe("focus");
    expect(mug()?.textContent).toContain("after 50 min of focus");
    act(() => { focusDimActive.value = true; });
    expect(mug()).toBeNull();
    act(() => { focusDimActive.value = false; labFocusDim.value = false; });
    expect(mug()).toBeNull(); // the block is read only with Focus dims the world on
  });
});

describe("the plant", () => {
  beforeEach(() => { apps.value = [...apps.value, agentApp()]; });

  it("is not on the desk without an Agent", () => {
    apps.value = apps.value.filter((a) => (a as { id: string }).id !== AGENT_APP);
    renderDesk();
    expect(plant()).toBeNull();
  });

  it("rests while the Agent is idle, and opens the Agent in this pane on a press", async () => {
    renderDesk();
    expect(plant()?.dataset.mood).toBe("idle");
    expect(plant()?.getAttribute("aria-label")).toBe("The Agent, as a plant: Idle. Opens the Agent.");
    expect(root.querySelectorAll(".dh-plant .dh-leaf")).toHaveLength(3); // drawn in CSS shapes, no pictures
    expect(root.querySelector(".dh-plant img, .dh-plant svg")).toBeNull();
    await act(async () => { plant()?.click(); await flush(); });
    expect(layout.value.items.find((i) => i.appId === AGENT_APP)?.viewId).toBe("main");
    expect(sb.command).not.toHaveBeenCalled();
  });

  it("works while a run goes, waits when a run waits on you, and opens that run as its sidebar row does", async () => {
    sb.entries.value = [run("r1", true)];
    renderDesk();
    expect(plant()?.dataset.mood).toBe("working");
    expect(plant()?.textContent).toContain("Working");
    act(() => { sb.entries.value = [run("r1", true), run("r2", false)]; });
    expect(plant()?.dataset.mood).toBe("waiting");
    expect(plant()?.textContent).toContain("Waiting on you");
    await act(async () => { plant()?.click(); await flush(); });
    expect(sb.command).toHaveBeenCalledTimes(1);
    expect(sb.command.mock.calls[0]).toEqual([expect.objectContaining({ id: "run:r2" }), "activate"]);
    expect(layout.value).toBe(oneEditor);
  });

  it.each(["r2", "gone"])("opens only the run named by a pending question while sidebar rows are still loading (%s)", async (runId) => {
    sb.entries.value = [run("r1", true), run("r2", true)];
    pendingRequests.value = [{ id: "q1", actor: { kind: "agent", appId: AGENT_APP, runId }, status: "pending" } as never];
    renderDesk();
    expect(plant()?.dataset.mood).toBe("waiting");
    await act(async () => { plant()?.click(); await flush(); });
    if (runId === "r2") {
      expect(sb.command.mock.calls).toEqual([[expect.objectContaining({ id: "run:r2" }), "activate"]]);
    } else {
      expect(sb.command).not.toHaveBeenCalled();
      expect(layout.value.items.find((i) => i.appId === AGENT_APP)?.viewId).toBe("main");
    }
    expect(pendingRequests.value[0]).toMatchObject({ status: "pending" });
  });

  it("waits on you when the Agent asked something, and answers nothing itself", () => {
    pendingRequests.value = [{ id: "q1", actor: { kind: "agent", appId: AGENT_APP }, status: "pending" } as never];
    renderDesk();
    expect(plant()?.dataset.mood).toBe("waiting");
    expect(pendingRequests.value[0]).toMatchObject({ status: "pending" });
  });
});

describe("reduced motion and the scene's style", () => {
  const css = readFileSync(join(HERE, "deskHour.css"), "utf8");
  it("stills the steam and the leaves, as it stills the light", () => {
    const media = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(media.slice(0, media.indexOf("\n}\n"))).toContain(":is(.dh-leaf, .dh-steam) { animation: none; }");
    expect(css).toContain(':root[data-motion="reduced"] :is(.dh-leaf, .dh-steam) { animation: none; }');
  });
  it("draws the new objects with the kit's tokens, no pictures", () => {
    const part = css.slice(css.indexOf("/* The plant:"), css.indexOf("/* Reduced motion:"));
    expect(part).not.toMatch(/url\(|#[0-9a-f]{3,8}\b|rgb\(/i);
  });
});
