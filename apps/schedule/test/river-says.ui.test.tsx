// @vitest-environment happy-dom
// The day at a glance (Labs) says what the week says: who is away, times to take, and what is kept free of meetings.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, lab, me, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024, nine in the morning.
const NOW = new Date(2024, 1, 7, 9).getTime();
const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await setLabs({ labsRiver: true });
  await settle(); await settle();
  await click([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) => b.textContent === "At a glance"), "At a glance");
};
const says = () => [...root.querySelectorAll(".river-view .day-says")].map((b) => b.textContent);
const dialog = () => document.querySelector<HTMLElement>('.mini-dialog[role="dialog"]');
const fill = () => {
  lab.shared.rows = [row("a", { title: "Planning", attendees: [asha], start: NOW + 6 * 3_600_000, end: NOW + 7 * 3_600_000 })];
  lab.away.rows = [{ id: "k~u2", by: asha.id, seq: 5, value: { from: "2024-02-07", to: "2024-02-07", name: "Asha" } }];
  lab.open.rows = [{ id: `${"a".repeat(32)}~u3`, by: ben.id, seq: 5, value: { day: "2024-02-07", from: 840, to: 960, each: 30, zone, name: "Ben" } }];
  lab.kept.rows = [{ id: "team", by: asha.id, seq: 5, value: { name: "Asha", times: [{ id: "t1", days: [3], from: 540, to: 720, zone, words: "Deep work" }] } }];
};
afterEach(tearDown);

it("says it once at the head of the day, with a band where meetings are not wanted, and a press opens the same as elsewhere", async () => {
  setUp(NOW); fill();
  await start();
  expect(says()).toEqual(["Asha away", "Ben: 4 open", "No meetings, 9 AM – 12 PM: Deep work"]);
  const band = root.querySelectorAll<HTMLElement>(".river-channel .kept-band");
  expect(band).toHaveLength(1);
  // Three hours at 1.2 pixels a minute, an hour under the top of a day drawn from eight.
  expect([band[0]?.style.top, band[0]?.style.height, band[0]?.getAttribute("aria-hidden")]).toEqual(["72px", "216px", "true"]);
  await click(buttons(root).find((b) => b.textContent === "Ben: 4 open"), "the open times");
  expect(dialog()?.textContent).toContain("Open times with Ben");
  await press("Close");
  await click(buttons(root).find((b) => b.textContent?.startsWith("No meetings, 9")), "the time kept free");
  expect(dialog()).not.toBeNull();
  await press("Close");
  await press("Next day");
  expect(says()).toEqual([]);
  expect(root.querySelector(".kept-band")).toBeNull();
});

it("in a narrow pane it stands under the next two islands, once", async () => {
  setUp(NOW, 400); fill();
  await start();
  expect(root.querySelector(".river-compact")?.contains(root.querySelector(".river-view .day-says"))).toBe(true);
  expect(says()).toHaveLength(3);
  await press("Show the whole day");
  expect(says()).toHaveLength(3);
});

it("is not there on a schedule nobody shares anything on", async () => {
  setUp(NOW);
  lab.shared.rows = [row("a", { title: "Planning", host: me, start: NOW, end: NOW + 3_600_000 })];
  await start();
  expect(root.querySelector(".river-view")).not.toBeNull();
  expect(root.querySelector(".river-view .agenda-says")).toBeNull();
});

it("a whole day stands at the head of the day and takes none of its hours", async () => {
  setUp(NOW);
  lab.shared.rows = [
    row("trip", { title: "Lisbon", host: me, start: new Date(2024, 1, 7).getTime(), end: new Date(2024, 1, 8).getTime() }),
    row("a", { title: "Planning", host: me, start: NOW + 2 * 3_600_000, end: NOW + 3 * 3_600_000 }),
  ];
  await start();
  expect(says()).toEqual(["All day: Lisbon"]);
  expect([...root.querySelectorAll(".river-stone-title")].map((b) => b.textContent)).toEqual(["Planning"]);
  expect([...root.querySelectorAll(".river-free-say")].map((b) => b.textContent)).toEqual(["2 hours free before Planning", "6 hours free after Planning"]);
  await click(buttons(root).find((b) => b.textContent === "All day: Lisbon"), "the whole day");
  expect([...(dialog()?.querySelectorAll("input") ?? [])].map((i) => i.value)).toContain("Lisbon");
});
