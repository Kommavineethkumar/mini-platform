// @vitest-environment happy-dom
// The first empty pane with Mise en place, The next thing and The desk at this hour all on (Labs): one suggestion at a time.
// A meeting Mise en place offers is nowhere else on the page or in the palette; turned away there, it does not come back as
// the next thing, and nothing else pops in at once. Schedule marks every event of a personal workspace private: those are
// named while only you are looking, and an "Only me" event beside a team's schedule never is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { presenting } from "../state/audience";
import { emptyCairn } from "../state/cairn";
import { cairnState, resetCairnForTest } from "../state/cairnStore";
import { labCairn, labDeskHour, labMise, labNextThing } from "../state/labs";
import { layoutMode } from "../state/layoutModeModel";
import { NOTES_APP, SCHEDULE_APP } from "../state/mise";
import { __resetMiseForTests, miseEvents } from "../state/miseStore";
import { QUIET_MS } from "../state/nextThing";
import { __resetNextForTests, nextClock, nextEvents } from "../state/nextThingStore";
import { __resetRoomsForTests } from "../state/roomsStore";
import { apps, contexts, layout, toasts, winW } from "../state/store";
import { misePaletteCommands } from "./miseCommands";
import { nextThingPaletteCommands } from "./nextThingCommands";
import { Panes } from "./Panes";

vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));

const MIN = 60_000;
// Wednesday 9 December 2026, 9:40 local time.
const NOW = new Date(2026, 11, 9, 9, 40).getTime();
const EDITOR = "dev.mini.editor";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const review = { id: "ev1", title: "Design review", start: NOW + 12 * MIN };
const retro = { id: "ev2", title: "Retro", start: NOW + 300 * MIN };

let root: HTMLElement;
const page = () => root.querySelector(".slot-empty")?.textContent ?? "";
const press = (t: string) => act(() => { [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t)?.click(); });
const palette = () => [...misePaletteCommands(), ...nextThingPaletteCommands()].map((r) => r.title);
/** The meeting's name as a heading or an object of its own: how many things on the page are about it. */
const about = (title: string) => [...root.querySelectorAll(".mise-title, .next-thing-title, .dh-title")].filter((e) => e.textContent?.includes(title)).length;
const show = (events = [review, retro] as { id: string; title: string; start: number; private?: boolean }[]) => act(() => { miseEvents.value = events; nextEvents.value = events; render(h(Panes, {}), root); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetNextForTests(); __resetMiseForTests(); __resetRoomsForTests("");
  labMise.value = true; labNextThing.value = true; labDeskHour.value = false;
  toasts.value = []; winW.value = 1600; layoutMode.value = "shell";
  apps.value = [app(SCHEDULE_APP, "Schedule"), app(NOTES_APP, "Notes"), app(EDITOR, "Editor")];
  layout.value = { mode: 1, items: [] };
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  __resetNextForTests(); __resetMiseForTests(); __resetRoomsForTests("");
  labMise.value = false; labNextThing.value = false; labDeskHour.value = false; labCairn.value = false; resetCairnForTest(emptyCairn());
  presenting.value = false; contexts.value = null; apps.value = []; toasts.value = [];
  vi.useRealTimers(); vi.unstubAllGlobals();
});

describe("one meeting, one suggestion", () => {
  for (const desk of [false, true]) {
    it(`is on the page and in the palette once${desk ? ", with the desk drawn too" : ""}`, () => {
      labDeskHour.value = desk;
      show();
      expect(root.querySelector(".mise-title")?.textContent).toBe("Set the desk for Design review");
      expect(about("Design review")).toBe(1);
      expect(root.querySelector(".next-thing, .dh-note")).toBeNull();
      if (desk) expect(page()).toContain("Retro"); // the rest of today is still there
      expect(palette()).toEqual(["Set the desk for Design review"]);
    });

    it(`turned away on one card, it does not come back on the other${desk ? ", with the desk drawn too" : ""}`, () => {
      labDeskHour.value = desk;
      show();
      press("Not now");
      expect(root.querySelector(".mise, .next-thing, .dh-note")).toBeNull();
      expect(palette()).toEqual([]);
      act(() => { toasts.value.at(-1)?.onAction?.(); }); // Undo
      expect(root.querySelector(".mise-title")?.textContent).toBe("Set the desk for Design review");
      press("Never for this");
      expect(root.querySelector(".mise, .next-thing, .dh-note")).toBeNull();
    });
  }

  it("the next suggestion waits a short quiet after a desk was turned away, instead of popping in at once", () => {
    labCairn.value = true;
    cairnState.value = { ...emptyCairn(), stones: [{ id: "st1", paneId: "gone", appId: NOTES_APP, viewId: "main", app: "Notes", title: "Launch plan", kind: "edit", where: {}, about: "", state: "draft", how: "closed", createdAt: NOW - 60 * MIN }] };
    show([review]);
    press("Not now");
    expect(root.querySelector(".mise, .next-thing")).toBeNull();
    act(() => { vi.setSystemTime(NOW + QUIET_MS + MIN); nextClock.value = NOW + QUIET_MS + MIN; });
    expect(root.querySelector(".next-thing-title")?.textContent).toBe("Continue Launch plan");
  });
});

describe("Schedule's private mark", () => {
  const own = { ...review, private: true };
  const personal = { local: [], accounts: [], active: { workspace: "local:home" } } as never;
  const team = { local: [], accounts: [], active: { account: "acc_1", org: "org_1", workspace: "ws_1" } } as never;

  it("in a personal workspace marks everything, so a meeting is still offered by name", () => {
    contexts.value = personal;
    show([own]);
    expect(root.querySelector(".mise-title")?.textContent).toBe("Set the desk for Design review");
    act(() => { labMise.value = false; });
    expect(root.querySelector(".next-thing-title")?.textContent).toBe("Open the notes for Design review");
    act(() => { labDeskHour.value = true; });
    expect(root.querySelector(".next-thing-title")?.textContent).toBe("Open the notes for Design review");
  });

  it("is never shown while presenting", () => {
    contexts.value = personal;
    labDeskHour.value = true;
    presenting.value = true;
    show([own]);
    expect(page()).not.toContain("Design review");
  });

  it("beside a team's schedule is an Only me event: no suggestion names it, and the desk says only that there is one", () => {
    contexts.value = team;
    show([own]);
    expect(root.querySelector(".mise, .next-thing")).toBeNull();
    act(() => { labDeskHour.value = true; });
    expect(page()).not.toContain("Design review");
    expect(page()).toContain("A private event");
    expect(palette().join()).not.toContain("Design review");
  });
});
