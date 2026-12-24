// @vitest-environment happy-dom
// Your events from other workspaces (Labs, core switch `labs.otherSchedules`) in the whole app: drawn, hidden by a chip, clashes in words,
// opened where they live, and in nothing that leaves this view.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, click, field, lab, need, press, root, row, setLabs, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { HIDDEN_KEY } from "../src/otherPlaces";
import { OTHERS_LAB, OTHERS_TOLD, othersLab, watchOthers } from "../src/useOtherPlaces";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const P = "p00000000000000aa", A = "p00000000000000bb";
const ev = (id: string, title: string, d: number, h: number, hours = 1) => ({ id, title, start: on(d, h), end: on(d, h + hours), day: `2024-02-0${d}` });
const WORD = { places: [
  { key: P, name: "Personal", color: "#34a853", kind: "personal", state: "ok", events: [ev("dent", "Dentist", 7, 15), ev("run", "Long run", 8, 7)] },
  { key: A, name: "Atlas", color: "#5e6ad2", kind: "team", state: "ok", events: [ev("kick", "Kickoff", 9, 11)] },
] };

let shell: ((c: { name: string; args?: unknown }) => void)[] = [];
let posted: { type: string }[] = [];
let stop: () => void;
const command = (name: string, args: unknown) => act(async () => { for (const fn of shell) fn({ name, args }); });
const tell = (word: unknown = WORD) => command(OTHERS_TOLD, word);
const asks = () => posted.filter((m) => m.type.startsWith("schedule.others"));
const away = (id: string) => root.querySelector<HTMLElement>(`[data-away*="/${id}@"]`);
const line = () => root.querySelector<HTMLElement>(".places-line");
const tab = (name: string) => click([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === name), name);
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); };

beforeEach(async () => {
  setUp(on(7, 9));
  shell = []; posted = [];
  stop = watchOthers({ on: (_ev, fn) => { shell.push(fn); return () => {}; } });
  vi.spyOn(window.parent, "postMessage").mockImplementation(((m: { type: string }) => { posted.push(m); }) as never);
  lab.shared.rows = [
    row("a", { title: "Review", attendees: [asha], start: on(7, 15, 30), end: on(7, 16, 30) }),
    row("b", { title: "Asha alone", host: asha, start: on(8, 7), end: on(8, 8) }),
  ];
  await command(OTHERS_LAB, { on: true });
});
afterEach(async () => { await tearDown(); stop(); othersLab.set(false); vi.restoreAllMocks(); });

it("asks and shows nothing while the switch is off, and lets go of it all when it goes off", async () => {
  await command(OTHERS_LAB, { on: false });
  await start();
  await tell();
  expect(asks()).toEqual([]);
  expect(line()).toBeNull();
  expect(away("dent")).toBeNull();
  await command(OTHERS_LAB, { on: true });
  expect(asks()).toEqual([expect.objectContaining({ mini: 1, type: "schedule.others", from: expect.stringMatching(/^2024-02-0[45]$/) })]);
  await tell();
  expect(away("dent")).toBeTruthy();
  await command(OTHERS_LAB, { on: false });
  expect(away("dent")).toBeNull();
  expect(line()).toBeNull();
});

it("draws them in the week with the place by name, and says the clash on both", async () => {
  await start();
  await tell();
  const dent = need(away("dent"), "the dentist");
  expect(dent.style.getPropertyValue("--place")).toBe("#34a853");
  expect(dent.querySelector(".ev-title .t")?.textContent).toBe("Dentist");
  expect(dent.closest(".ev")?.querySelector(".ev-grip")).toBeNull();
  expect(dent.closest(".ev")?.classList.contains("ov")).toBe(false);
  expect(dent.getAttribute("aria-label")).toMatch(/^Dentist, in Personal, Wednesday, February 7, .*, not on this schedule and only seen by you\. Clashes with Review here, /);
  const review = need(root.querySelector<HTMLElement>('[data-event="a"]'), "the review");
  expect(review.getAttribute("aria-label")).toMatch(/, clashes with Dentist in Personal, /);
  expect(review.title).toMatch(/^Clashes with Dentist in Personal, /);
  expect(review.querySelector(".clash-mark")).toBeTruthy();
  // Someone else's event is not in this person's way.
  expect(root.querySelector('[data-event="b"]')?.getAttribute("title")).not.toMatch(/clash|at the same time/i);
  expect(root.querySelector('[data-day="2024-02-07"]')?.getAttribute("aria-label")).toMatch(/, 1 event$/);
});

it("goes at once when the shell takes it back, with the card that was open", async () => {
  await start();
  await tell();
  await click(away("dent"), "Dentist");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Dentist");
  await tell({});
  expect(document.body.textContent).not.toMatch(/Dentist|Personal|Atlas/);
});

it("has a chip for each place that hides it, and remembers that here by a key alone", async () => {
  await start();
  await tell();
  const chips = () => [...need(line(), "the line").querySelectorAll<HTMLElement>(".place-chip")];
  expect(chips().map((c) => [c.getAttribute("aria-label"), c.getAttribute("aria-pressed")])).toEqual([["Personal, 2 events", "true"], ["Atlas, 1 event", "true"]]);
  expect(button("1 clash this week", need(line(), "the line"))).toBeTruthy();
  await click(chips()[0], "Personal");
  expect(away("dent")).toBeNull();
  expect(away("kick")).toBeTruthy();
  expect(chips()[0]?.getAttribute("aria-pressed")).toBe("false");
  expect(button("1 clash this week")).toBeUndefined();
  expect(root.querySelector(".clash-mark")).toBeNull();
  expect(lab.kv.get(HIDDEN_KEY)).toEqual([P]);
  await click(chips()[0], "Personal");
  expect(away("dent")).toBeTruthy();
  expect(lab.kv.get(HIDDEN_KEY)).toEqual([]);
});

it("has no line when no place has anything in the days shown, and keeps the line still while other days are asked", async () => {
  await start();
  await tell({ places: WORD.places.map((p) => ({ ...p, events: [] })) });
  expect(line()).toBeNull();
  await tell();
  const before = line()?.textContent;
  await press("Next week");
  expect(asks().at(-1)).toMatchObject({ from: expect.stringMatching(/^2024-02-1[12]$/) });
  expect(line()?.textContent).toBe(before);
  await tell({ places: [] });
  expect(line()).toBeNull();
});

it("shows five places at most, then how many more", async () => {
  await start();
  await tell({ places: Array.from({ length: 8 }, (_, i) => ({ key: `p${String(i).padStart(16, "0")}`, name: `Team ${i}`, color: "#5e6ad2", kind: "team", state: i ? "ok" : "unopened", events: [ev(`x${i}`, `T${i}`, 9, 11)] })) });
  const l = need(line(), "the line");
  expect(l.querySelectorAll(".place-chip")).toHaveLength(5);
  expect(l.textContent).toContain("Open Schedule in Team 0 once to see all your events there.");
  await press("3 more", l);
  expect(l.querySelectorAll(".place-chip")).toHaveLength(8);
  expect(document.activeElement).toBe(l.querySelectorAll(".place-chip")[5]);
});

it("goes from the clash button to the event that clashes", async () => {
  await start();
  await tell();
  await press("1 clash this week");
  expect(document.activeElement).toBe(root.querySelector('[data-event="a"]'));
});

it("is in the arrow order of the grid, and a press opens a card that opens it where it lives", async () => {
  await start();
  await tell();
  const review = need(root.querySelector<HTMLElement>('[data-event="a"]'), "the review");
  await act(async () => { review.focus(); review.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); });
  expect(document.activeElement).toBe(away("dent"));
  await click(away("dent"), "Dentist");
  const card = need(document.querySelector<HTMLElement>('[role="dialog"]'), "the card");
  expect(card.textContent).toContain("In Personal. Only you see this here.");
  await press("Open in Personal", card);
  expect(posted.at(-1)).toEqual({ mini: 1, type: "schedule.others.open", place: P, id: "dent", day: "2024-02-07" });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("is in the month and the agenda too, and not in the river", async () => {
  lab.settings = { labsRiver: true };
  await start();
  await tell();
  await tab("Month");
  await tell();
  expect(away("dent")?.classList.contains("month-ev")).toBe(true);
  expect(root.querySelector('[data-day="2024-02-07"] .month-open')?.getAttribute("aria-label")).toContain("1 event and 1 in your other workspaces");
  await tab("Agenda");
  await tell();
  expect(away("dent")?.querySelector(".row-who")?.textContent).toBe("Personal");
  expect(root.querySelector('.row [data-event="a"]')?.textContent).toContain("Clashes with Dentist in Personal");
  await tab("At a glance");
  await tell();
  expect(root.innerHTML).not.toMatch(/Dentist|Kickoff/);
  expect(line()).toBeNull();
});

it("is filtered by the search like the rest", async () => {
  await start();
  await tell();
  const search = need(root.querySelector<HTMLInputElement>('[aria-label="Search events"]'), "search");
  await act(async () => { search.value = "kick"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect([away("dent"), !!away("kick")]).toEqual([null, true]);
});

it("says under the time of an event what the person has then, as the time is chosen, and saves nothing of it", async () => {
  await start();
  await tell();
  await click(root.querySelector<HTMLElement>('[data-event="a"]'), "Review");
  expect(document.querySelector(".also-then")?.textContent).toMatch(/^You have Dentist in Personal then, /);
  await type("Starts", "16:00");
  expect(document.querySelector(".also-then")).toBeNull();
  await type("Starts", "15:15");
  expect(document.querySelector(".also-then")?.textContent).toMatch(/^You have Dentist/);
  await press("Save");
  expect(lab.shared.update).toHaveBeenCalled();
  expect(JSON.stringify([lab.shared.rows, lab.mine.rows, lab.replies.rows, lab.busy.rows, lab.talk.rows, lab.which.rows, [...lab.kv]])).not.toMatch(/Dentist|Personal|Kickoff|Atlas/);
});

it("says nothing in an event that does not take this person's time", async () => {
  await start();
  await tell();
  await click(root.querySelector<HTMLElement>('[data-event="b"]'), "Asha alone");
  expect(field("Title").value).toBe("Asha alone");
  expect(document.querySelector(".also-then")).toBeNull();
});

it("asks for the day a new event is moved to, beyond the ones on screen", async () => {
  await start();
  await tell();
  await press("New event");
  await type("Date", "2024-02-20");
  expect(asks().at(-1)).toMatchObject({ type: "schedule.others", to: "2024-02-20" });
  await press("Cancel");
});

it("is not in an exported calendar file, nor in any call to another app or action", async () => {
  const blobs: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:fixture"; });
  await start();
  await tell();
  await press("More");
  await click([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.includes("Export to a calendar file")), "Export");
  expect(blobs).toHaveLength(1);
  const text = await blobs[0]?.text();
  expect(text).toContain("Review");
  expect(text).not.toMatch(/Dentist|Kickoff|Personal/);
  expect(JSON.stringify(lab.call.mock.calls)).not.toMatch(/Dentist|Kickoff/);
});

it("does not offer a time one of them takes as free, and gives no reason in what is copied", async () => {
  await start();
  await setLabs({ labsShareFree: true });
  await tell({ places: [{ ...WORD.places[0], events: [ev("day", "Dentist", 7, 9, 9)] }] });
  await press("More");
  await click([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.includes("Copy my free times")), "Copy my free times");
  await tell({ places: [{ ...WORD.places[0], events: [ev("day", "Dentist", 7, 9, 9)] }] });
  const text = need(document.querySelector<HTMLTextAreaElement>(".share-text"), "the text").value;
  expect(text).not.toMatch(/Wed 7 Feb|Dentist|Personal/);
  expect(text).toContain("Thu 8 Feb");
  expect(buttons().some((b) => b.textContent === "Copy")).toBe(true);
});
