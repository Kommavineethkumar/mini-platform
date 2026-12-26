// @vitest-environment happy-dom
// "Find what was said" (Labs, labsFindSaid): the search of the schedule, over what was written down in its meetings.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, click, field, lab, me, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { stepId } from "../src/cameOfIt";
import { pointId } from "../src/talk";

const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const settle = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const search = async (text: string) => {
  const input = root.querySelector<HTMLInputElement>("input[type=search], [role=search] input, input[placeholder*=earch]") as HTMLInputElement;
  await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
};
const box = () => document.querySelector<HTMLElement>(".said-found");
const lines = () => [...document.querySelectorAll<HTMLElement>(".said-list li")];
const place = { event: "a", start: on(-20, 10), of: on(-20, 10), at: 1, name: "Asha" };
const point = (n: number, text: string) => ({ id: pointId(key(n), asha.id), seq: n, by: asha.id, value: { ...place, text, at: n } });

beforeEach(() => {
  setUp(on(7, 15));
  lab.settings = { labsFindSaid: true };
  lab.shared.rows = [row("a", { title: "Review", host: me, attendees: [asha, ben], start: on(-20, 10), end: on(-20, 11) })];
  lab.talk.rows = [point(1, "Launch date"), point(2, "Launch budget"), { id: stepId(key(3), asha.id), seq: 3, by: asha.id, value: { ...place, text: "Book the launch room", who: ben } }];
});
afterEach(tearDown);

it("finds a line of a meeting weeks ago and opens that meeting", async () => {
  await start();
  expect(box()).toBeNull();
  await search("launch");
  expect(box()?.querySelector(".said-head")?.textContent).toBe("3 lines written down in your meetings");
  expect(lines()[0]?.textContent).toContain("Next step for Ben, from Review");
  await click(lines()[1]?.querySelector<HTMLElement>("button, [role=button]"), "line");
  await settle();
  expect(field("Title").value).toBe("Review");
  expect(document.querySelector(".talk-steps")?.textContent).toContain("Book the launch room");
});

it("shows a few first, and is gone without a search or with the switch off", async () => {
  lab.talk.rows = Array.from({ length: 6 }, (_, i) => point(i + 1, `Launch ${i + 1}`));
  await start();
  await search("launch");
  expect(lines()).toHaveLength(3);
  await press("3 more");
  expect(lines()).toHaveLength(6);
  await search("");
  expect(box()).toBeNull();
  await search("launch");
  await setLabs({});
  expect(box()).toBeNull();
});
