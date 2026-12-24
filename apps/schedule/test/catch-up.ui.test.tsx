// @vitest-environment happy-dom
// "Catch up on meetings" (Labs, labsCatchUp): the list in the menu of the schedule.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, click, field, lab, me, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { stepId } from "../src/cameOfIt";
import { caughtKey } from "../src/catchUp";

const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const item = () => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((m) => m.textContent?.includes("Catch up on meetings"));
const openList = async () => { await press("More"); await click(item(), "Catch up on meetings"); await settle(); };
const titles = () => [...document.querySelectorAll(".cu-meeting")].map((m) => m.querySelector(".cu-title bdi")?.textContent);
const step = (n: number, event: string, d: number, at: number) => ({ id: stepId(key(n), asha.id), seq: n, by: asha.id, value: { text: `Step of ${event}`, event, start: on(d, 10), of: on(d, 10), at, name: "Asha", who: me } });
const seenKey = () => caughtKey(String((lab.shared.scope as { key?: string }).key));

beforeEach(() => {
  setUp(on(7, 15));
  lab.settings = { labsCatchUp: true };
  lab.shared.rows = [row("a", { title: "Review", host: me, attendees: [asha, ben], start: on(5, 10), end: on(5, 11) }), row("b", { title: "Planning", host: asha, attendees: [me], start: on(6, 10), end: on(6, 11) }), row("c", { title: "Without me", host: asha, attendees: [ben], start: on(6, 12), end: on(6, 13) })];
  lab.talk.rows = [step(1, "a", 5, on(5, 11)), step(2, "b", 6, on(6, 11)), step(3, "c", 6, on(6, 13))];
});
afterEach(tearDown);

it("lists what came of the person's meetings, and calls new what came since the list was last closed", async () => {
  lab.kv.set(seenKey(), { at: on(6, 9) });
  await start();
  await press("More");
  expect(item()?.textContent).toContain("1 with something new");
  await click(item(), "Catch up on meetings");
  await settle();
  expect(titles()).toEqual(["Planning", "Review"]);
  await press("New to you");
  expect(titles()).toEqual(["Planning"]);
  await press("Close", document.querySelector("[role=dialog]") as HTMLElement);
  await settle();
  expect((lab.kv.get(seenKey()) as { at: number }).at).toBeGreaterThanOrEqual(on(7, 15));
  await press("More");
  expect(item()?.textContent).toContain("2 meetings");
});

it("opens a meeting from the list, says so when there is nothing, and goes with the switch", async () => {
  await start();
  await openList();
  expect(document.querySelector(".catch-up")?.textContent).not.toContain("New to you");
  await click([...document.querySelectorAll<HTMLElement>(".cu-meeting button")][1], "Open Review");
  await settle();
  expect(field("Title").value).toBe("Review");
  await press("Cancel");
  await act(async () => { lab.talk.write([1, 2, 3].map((n) => ({ op: "del" as const, id: stepId(key(n), asha.id) }))); });
  await openList();
  expect(document.querySelector(".catch-up")?.textContent).toContain("Nothing was written down lately.");
  await setLabs({});
  await settle();
  expect(document.querySelector(".catch-up")).toBeNull();
});
