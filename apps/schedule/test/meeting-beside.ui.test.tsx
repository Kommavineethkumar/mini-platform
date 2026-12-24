// @vitest-environment happy-dom
// The meeting beside another app (view `meeting`, Labs, labsDuring).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, lab, me, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { mini } from "@mini/sdk";
import { App } from "../src/App";
import { bringKey } from "../src/bring";
import { stepId } from "../src/cameOfIt";
import { BESIDE_VIEW } from "../src/MeetingBeside";
import { pointId } from "../src/talk";

const on = (h: number, m = 0) => new Date(2024, 1, 7, h, m).getTime();
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const settle = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const place = { event: "a", start: on(10), of: on(10), name: "Asha" };
const panel = () => document.querySelector<HTMLElement>(".beside");
const start = async () => { await act(async () => render(<App />, root)); await settle(30); };
const beside = (is: boolean) => { (mini as unknown as { view?: { id: string; instance: string } }).view = { id: is ? BESIDE_VIEW : "main", instance: "pane-1" }; };

beforeEach(() => {
  setUp(on(10, 15));
  lab.settings = { labsDuring: true, labsBring: true };
  lab.shared.rows = [row("a", { title: "Review", host: me, attendees: [asha, ben], start: on(10), end: on(11) }), row("b", { title: "Planning", host: asha, attendees: [me], start: on(15), end: on(16) })];
  lab.talk.rows = [{ id: pointId(key(1), asha.id), seq: 1, by: asha.id, value: { text: "Date", ...place, at: 1 } }, { id: stepId(key(2), asha.id), seq: 2, by: asha.id, value: { text: "Book the room", ...place, at: 2, who: me } }];
  lab.kv.set(bringKey(String((lab.shared.scope as { key?: string }).key), "a"), { v: 1, items: [{ id: "x", title: "Launch plan", what: { kind: "view", app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }, at: 1 }] });
});
afterEach(() => { beside(false); tearDown(); });

it("is offered on the card, and opens as a view of its own", async () => {
  beside(false);
  await start();
  await vi.waitFor(() => expect(button("Keep it beside")).toBeTruthy());
  await press("Keep it beside");
  expect(lab.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.schedule", view: "meeting", params: {} });
});

it("shows the meeting that is on with its point, what was written down and what is ready, and nothing of the calendar", async () => {
  beside(true);
  await start();
  await vi.waitFor(() => expect(panel()?.textContent).toContain("Launch plan"));
  expect(panel()?.querySelector("h1")?.textContent).toBe("Review");
  expect(panel()?.textContent).toContain("Live now · 45 min left");
  expect(panel()?.querySelector(".du-point")?.textContent).toBe("Date");
  expect(panel()?.textContent).toContain("Written down so farNext step: Book the roomYou");
  expect(panel()?.textContent).toContain("Then Planning, ");
  expect(button("Keep it beside")).toBeFalsy();
  expect(button("Week")).toBeFalsy();
  await press("Open the event");
  expect(lab.openView).toHaveBeenLastCalledWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "a", day: "2024-02-07" } });
});

it("shows the next one of today when none is on, says so when there is none, and what to turn on with the switch off", async () => {
  vi.setSystemTime(on(12));
  beside(true);
  await start();
  await vi.waitFor(() => expect(panel()?.querySelector("h1")?.textContent).toBe("Planning"));
  expect(panel()?.textContent).toContain("Next, ");
  await act(async () => { lab.shared.rows = lab.shared.rows.slice(0, 1); lab.shared.tell(); });
  expect(panel()?.textContent).toContain("No more meetings today.");
  await press("Open Schedule");
  expect(lab.openView).toHaveBeenLastCalledWith({ app: "dev.mini.schedule", view: "main", params: {} });
  await setLabs({});
  expect(panel()?.textContent).toContain("Turn on “While a meeting is on” in Settings › Advanced › Labs.");
});
