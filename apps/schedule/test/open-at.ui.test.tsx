// @vitest-environment happy-dom
// Mini's launcher opens Schedule at one event: `{ eventId, day }` brings that day into view and opens that occurrence.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { button, field, handOver, lab, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { readEventAt } from "../src/openAt";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
const notice = () => root.textContent ?? "";

beforeEach(async () => {
  setUp(on(7, 9, 5));
  lab.shared.readOnly = true;
  lab.shared.rows = [
    row("standup", { title: "Standup", start: on(7, 10), end: on(7, 10, 15), repeat: "weekly" }),
    row("review", { title: "Budget review", start: on(27, 14), end: on(27, 15) }),
  ];
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
});
afterEach(tearDown);

describe("opened at an event", () => {
  it("brings a later day into view and opens that event", async () => {
    await handOver({ eventId: "review", day: "2024-02-27" });
    expect(dialog()).toContain("Budget review");
    expect(root.querySelector('[data-event="review"]')).not.toBeNull();
  });
  it("opens the occurrence of a repeating event that was asked for, not the first", async () => {
    await handOver({ eventId: "standup", day: "2024-02-21" });
    expect(dialog()).toContain("Standup");
    // The week of the 21st, not the one the series starts in.
    expect(root.querySelector('[data-event="standup"]')).not.toBeNull();
    expect(root.textContent).toMatch(/Feb 18\s*–\s*24/);
  });
  it("tells Mini which event is open, by its id, its day and its title", async () => {
    await handOver({ eventId: "standup", day: "2024-02-21" });
    expect(lab.besideItems.at(-1)).toEqual({ kind: "event", id: "standup", day: "2024-02-21", title: "Standup" });
  });
  it("tells Mini nothing of an Only me event", async () => {
    await act(async () => { lab.mine.rows = [row("mine", { title: "Dentist", start: on(8, 10), end: on(8, 11) })]; lab.mine.tell(); });
    await handOver({ eventId: "mine", day: "2024-02-08" });
    expect(field("Title").value).toBe("Dentist");
    expect(lab.besideItems.filter(Boolean)).toEqual([]);
  });
  it("opens the one another app asks for by its id", async () => {
    await handOver({ intent: "show.event", data: { id: "review" }, from: "com.example.app" });
    expect(dialog()).toContain("Budget review");
  });
  it("says so when the event is no longer on that day, and opens nothing", async () => {
    await handOver({ eventId: "standup", day: "2024-02-27" });
    await handOver({ eventId: "gone", day: "2024-02-28" });
    expect(dialog()).toBe("");
    expect(notice()).toContain("That event is no longer on that day. It was moved or deleted.");
  });
  it("opens a single event on the day it was moved to", async () => {
    await handOver({ eventId: "review", day: "2024-02-20" });
    expect(field("Date").value).toBe("2024-02-27");
  });
  it("does nothing again for a reload, or for an old question of a restored view", async () => {
    await handOver({ eventId: "review", day: "2024-02-27" }, { initial: true, resume: true });
    await handOver({ eventId: "gone", day: "2024-02-06" }, { initial: true });
    expect(dialog()).toBe("");
    expect(notice()).not.toContain("no longer on that day");
  });
  it("leaves a form that is being filled in alone until it is closed", async () => {
    lab.shared.readOnly = false;
    await act(async () => lab.shared.tell());
    await press("New event");
    const form = dialog();
    expect(form).not.toBe("");
    await handOver({ eventId: "review", day: "2024-02-27" });
    expect(dialog()).toBe(form);
    await press("Cancel");
    expect(field("Title").value).toBe("Budget review");
  });
});

describe("readEventAt", () => {
  it("takes an id with a real day, and nothing else", () => {
    expect(readEventAt({ eventId: "a", day: "2024-02-27" })).toEqual({ eventId: "a", day: "2024-02-27" });
    for (const bad of [null, "a", {}, { eventId: "a" }, { eventId: "", day: "2024-02-27" }, { eventId: "a", day: "2024-02-31" }, { eventId: 4, day: "2024-02-27" }, { plan: {} }]) expect(readEventAt(bad)).toBeNull();
  });
  it("takes a short text to talk about, as one line of plain words", () => {
    const talk = (x: unknown) => readEventAt({ eventId: "a", day: "2024-02-27", talk: x })?.talk;
    expect(talk("  Ship\n\tthe\u0000 beta ")).toBe("Ship the beta");
    expect(talk("\u202eShip\u2066 it")).toBe("Ship it");
    expect(talk("x".repeat(300))).toBe(`${"x".repeat(199)}…`);
    // What is no such text is left out, and the event opens all the same.
    for (const bad of [undefined, null, 4, {}, ["a"], "", " \n ", "x".repeat(2001)]) expect(readEventAt({ eventId: "a", day: "2024-02-27", talk: bad })).toEqual({ eventId: "a", day: "2024-02-27" });
  });
});

describe("opened from something it is linked to in another app", () => {
  const send = (key: string) => act(async () => { lab.onShared?.(key); await new Promise((r) => setTimeout(r, 0)); });
  it("opens one of the person's own events, and tells Mini that it can be linked, but the team nothing", async () => {
    lab.mine.rows = [row("rent", { title: "Pay the rent", start: on(20, 8), end: on(20, 8, 30) })];
    await act(async () => lab.mine.tell());
    await send("mine:rent");
    expect(field("Title").value).toBe("Pay the rent");
    expect(lab.linkable.at(-1)).toEqual({ key: "mine:rent", title: "Pay the rent" });
    expect(lab.sharedItems.filter(Boolean)).toEqual([]);
  });
  it("tells Mini of a shared event by the key the team has for it", async () => {
    await send("review");
    expect(dialog()).toContain("Budget review");
    expect(lab.linkable.at(-1)).toEqual({ key: "review", title: "Budget review" });
  });
  it("opens an event that everyone sees now by the key it had while it was only the person's", async () => {
    await send("mine:review");
    expect(dialog()).toContain("Budget review");
    expect(lab.linkable.at(-1)).toEqual({ key: "review", title: "Budget review" });
  });
  it("says so when it is gone", async () => {
    await send("mine:gone");
    expect(dialog()).toBe("");
    expect(notice()).toContain("That event is no longer in your schedule.");
  });
});
