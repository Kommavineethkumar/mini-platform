// @vitest-environment happy-dom
// "Make an app from this…" on an event, in the whole app: in its More menu, only while the shell says so, for a viewer
// too, with a way back that opens the event again, and refused for an event only the person can see as a recipe is.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeAppSwitch } from "@mini/kit";
import { mini } from "@mini/sdk";
import { asha, ben, button, click, handOver, lab, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { NOT_SENT, WHY_NOT_BUILDER } from "../src/useMakeAppThis";

const MAKE = "Make an app from this…", RUN = "Run a recipe on this…";
// Monday 5 February 2024.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const dialog = () => document.querySelector('[role="dialog"]');
const openEvent = async (title: string, nth = 0) => {
  await click([...root.querySelectorAll<HTMLElement>("button[data-event]")].filter((b) => b.textContent?.includes(title))[nth], title);
  await settle();
};
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await settle();
};
/** The rows of the event's own More menu, opened; pressing one closes it. */
const more = async () => {
  if (!document.querySelector('[role="menu"]')) { await click(dialog()?.querySelector('[aria-label="More"]') ?? undefined, "More"); await settle(); }
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((b) => ({ b, name: b.querySelector(".t")?.firstChild?.textContent }));
};
const make = async () => { await click((await more()).find((x) => x.name === MAKE)?.b, MAKE); await settle(); };
const sent = () => lab.sendIntent.mock.calls.map(([r]) => r as { intent: string; data: { back: { view: string; params: Record<string, unknown> } } });
const toastError = vi.fn();

beforeEach(() => {
  setUp(on(5, 7));
  makeAppSwitch.set(true);
  toastError.mockClear();
  lab.actions = [{ id: "notes.meeting.find.v1" }, { id: "notes.meeting.start.v1" }, { id: "recipes.run.v1" }];
  const ui = Object.getOwnPropertyDescriptor(mini, "ui")?.get;
  vi.spyOn(mini, "ui", "get").mockImplementation(() => ({ ...ui?.call(mini), toastError }) as never);
  lab.shared.rows = [row("a", { title: "Workshop", start: on(6, 9), end: on(6, 11), attendees: [asha, ben], notes: "- Welcome\n- Budget", link: "https://meet.example/x" }), row("w", { title: "Standup", start: on(5, 10), end: on(5, 11), repeat: "daily" })];
  lab.mine.rows = [row("m", { title: "Dentist", start: on(7, 9), end: on(7, 10) })];
});
afterEach(async () => { await tearDown(); makeAppSwitch.set(false); vi.restoreAllMocks(); });

it("is not there while the switch is off, and the recipe row is as it was", async () => {
  makeAppSwitch.set(false);
  await start();
  await openEvent("Workshop");
  const names = (await more()).map((x) => x.name);
  expect(names).toContain(RUN);
  expect(names).not.toContain(MAKE);
});

it("hands Builder the event, once", async () => {
  await start();
  await openEvent("Workshop");
  await make();
  expect(sent()).toHaveLength(1);
  expect(sent()[0]).toMatchObject({ intent: "make.app", data: { v: 1, kind: "event", title: "Workshop", list: [{ text: "Welcome" }, { text: "Budget" }], back: { view: "main", params: { eventId: "a", day: "2024-02-06" } } } });
  expect(JSON.stringify(sent())).not.toMatch(/Asha|Ben|meet\.example/);
  expect(toastError).not.toHaveBeenCalled();
});

it("leads back to the time of the series it was made from", async () => {
  lab.shared.readOnly = true;
  await start();
  await openEvent("Standup", 2);
  await make();
  const back = sent()[0]?.data.back;
  expect(back).toEqual({ view: "main", params: { eventId: "w", day: "2024-02-07" } });
  await press("Close");
  expect(dialog()).toBeNull();
  await handOver(back?.params ?? {});
  expect(dialog()?.textContent).toContain("Standup");
  await make();
  expect(sent()[1]?.data.back).toEqual(back);
});

it("keeps an event only the person can see here until recipes may read those, and says so", async () => {
  await start();
  await openEvent("Dentist");
  await make();
  expect(sent()).toEqual([]);
  expect(dialog()?.textContent).toContain(WHY_NOT_BUILDER);
  lab.settings = { recipesReadPrivate: true };
  await make();
  expect(sent()[0]?.data).toMatchObject({ title: "Dentist", back: { view: "main", params: { eventId: "m", day: "2024-02-07" } } });
  expect(dialog()?.textContent).not.toContain(WHY_NOT_BUILDER);
});

it("says so when it could not be sent", async () => {
  lab.sendIntent.mockRejectedValue(new Error("no"));
  await start();
  await openEvent("Workshop");
  await make();
  expect(toastError).toHaveBeenCalledExactlyOnceWith(NOT_SENT);
});

it("is there without Notes and Recipes, and not on a new event", async () => {
  lab.actions = [];
  await start();
  await press("New event");
  expect(button(MAKE)).toBeUndefined();
  await press("Cancel");
  await openEvent("Workshop");
  expect((await more()).map((x) => x.name)).toContain(MAKE);
});
