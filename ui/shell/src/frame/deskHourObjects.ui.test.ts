// @vitest-environment happy-dom
// The desk at this hour (Labs), the day's list on the home page: the rest of today (only from the Schedule read Mise en place or
// The next thing already makes, so only with one of their switches on) and the break when one is due (after a long stretch at
// the desk, or a focus block that just ended). Each is a button that opens its thing with one press; nothing happens on its own.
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
import { labDeskHour, labFocusDim, labGlance, labMise, labNextThing } from "../state/labs";
import { NOTES_APP, SCHEDULE_APP } from "../state/mise";
import { __resetMiseForTests, miseEvents } from "../state/miseStore";
import { __resetNextForTests, nextClock, nextEvents } from "../state/nextThingStore";
import { apps, layout, pendingRequests, toasts } from "../state/store";
import type { ShellLayout } from "../state/layout";
import { DeskToday } from "./DeskHour";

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

let root: HTMLElement;
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const renderDesk = () => act(() => render(h(DeskToday, { column: 1 }), root));
const tick = (t: number) => act(() => { vi.setSystemTime(t); nextClock.value = t; });
const rest = () => root.querySelector<HTMLButtonElement>("[data-kind=break]");
const events = () => [...root.querySelectorAll<HTMLButtonElement>("[data-kind=event]")];
const titles = () => events().map((b) => b.querySelector(".home-row-title")?.textContent);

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

describe("the rest of the day", () => {
  it("is not drawn while Mise en place and The next thing are both off, though Schedule's next event is", () => {
    nextEvents.value = today;
    renderDesk();
    expect(titles()).toEqual(["Standup"]);
  });

  it("with Mise en place on, lists today from its own read, a private one unnamed, and opens Schedule here on a press", async () => {
    labMise.value = true;
    miseEvents.value = today;
    nextEvents.value = today; // the page's own read of the next event (the same Schedule widget)
    renderDesk();
    expect(titles()).toEqual(["Standup", "Write the release notes", "A private event"]);
    expect(root.textContent).not.toContain("Doctor");
    expect(root.textContent).not.toContain("Planning"); // tomorrow's
    expect(events()[1]?.getAttribute("aria-label")).toMatch(/^Write the release notes, at .+\. Opens Schedule\.$/);
    expect(layout.value).toBe(oneEditor); // nothing before the press
    await act(async () => { events()[1]?.click(); await flush(); });
    expect(layout.value.items.some((i) => i.appId === SCHEDULE_APP)).toBe(true);
    expect(layout.value.items.some((i) => i.appId === EDITOR)).toBe(true);
  });

  it("with The next thing on, comes from its read, and leaves out the meeting its card already is", () => {
    labNextThing.value = true;
    nextEvents.value = [{ id: "soon", title: "Design review", start: NOW + 10 * MIN }, ...today];
    renderDesk();
    expect(titles()).not.toContain("Design review");
    expect(titles()).toContain("Standup");
  });

  it("shows nothing while presenting", () => {
    labMise.value = true;
    miseEvents.value = today;
    renderDesk();
    act(() => { presenting.value = true; });
    expect(root.textContent).toBe("");
  });
});

describe("the break", () => {
  it("comes after a long stretch at the desk, minute by minute, and taking the break counts again from now, with Undo", () => {
    wireDeskHour();
    renderDesk();
    for (let m = 1; m < BREAK_AFTER_MIN; m++) tick(NOW + m * MIN);
    expect(rest()).toBeNull();
    tick(NOW + BREAK_AFTER_MIN * MIN);
    expect(rest()?.getAttribute("aria-label")).toBe("Take a break, after 1 h 30 min without one. Mini counts again from now.");
    expect(rest()?.textContent).toContain("Take a break");
    act(() => { rest()?.click(); });
    expect(rest()).toBeNull();
    expect(breakTakenAt.value).toBe(NOW + BREAK_AFTER_MIN * MIN);
    expect(toasts.value.at(-1)?.text).toBe("Break time. Mini offers the next one after another long stretch.");
    expect(layout.value).toBe(oneEditor); // it opens nothing
    act(() => { toasts.value.at(-1)?.onAction?.(); });
    expect(rest()).not.toBeNull();
  });

  it("does not come when the stretch was broken: the window out of sight (no ticks), or away", () => {
    wireDeskHour();
    renderDesk();
    for (let m = 1; m <= 60; m++) tick(NOW + m * MIN);
    tick(NOW + 70 * MIN); // ten minutes without a tick: the window was hidden
    for (let m = 71; m <= 100; m++) tick(NOW + m * MIN);
    expect(deskStretch.value?.start).toBe(NOW + 70 * MIN);
    expect(rest()).toBeNull();
    labGlance.value = true;
    act(() => { idleAway.value = true; });
    expect(deskStretch.value).toBeNull();
  });

  it("comes when a focus block of 25 minutes or more has just ended, and not during one", () => {
    labFocusDim.value = true;
    focusDigest.value = { startedAt: NOW - 52 * MIN, endedAt: NOW - 2 * MIN, plannedEnd: NOW - 2 * MIN, endedBy: "time", litName: "Editor", entries: [], dropped: 0, requestState: {} } as never;
    renderDesk();
    expect(rest()?.textContent).toContain("After 50 min of focus");
    act(() => { focusDimActive.value = true; });
    expect(rest()).toBeNull();
    act(() => { focusDimActive.value = false; labFocusDim.value = false; });
    expect(rest()).toBeNull(); // the block is read only with Focus dims the world on
  });
});

describe("the style", () => {
  const css = readFileSync(join(HERE, "deskHour.css"), "utf8");
  it("keeps the light still under reduced motion, from the system or from Mini's own setting", () => {
    const media = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(media.slice(0, media.indexOf("\n}\n"))).toContain("translate(calc(var(--dh-sx) * 1px), calc(var(--dh-sy) * 1px)); transition: none");
    expect(css).toContain(':root[data-motion="reduced"] .dh-body { transform: translate(calc(var(--dh-sx) * 1px), calc(var(--dh-sy) * 1px)); transition: none');
  });
  it("is drawn with the kit's tokens, no pictures and no colours of its own", () => {
    expect(css).not.toMatch(/url\(|#[0-9a-f]{3,8}\b|rgb\(/i);
  });
});
