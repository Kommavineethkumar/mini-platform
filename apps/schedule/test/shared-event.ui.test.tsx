// @vitest-environment happy-dom
// Text another app sends to Schedule opens the New event form filled in, and nothing is added until Save.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { button, field, handOver, lab, press, root, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import manifest from "../manifest.json";
import { App } from "../src/App";
import { newDraft } from "../src/form";
import { readShared, sharedDraft } from "../src/sharedEvent";

// Wednesday 7 February 2024, 9:05.
const NOW = new Date(2024, 1, 7, 9, 5).getTime();
const send = (data: Record<string, unknown>, handoff?: { initial?: boolean; resume?: boolean }) => handOver({ intent: "share.text", data, from: "dev.mini.notes" }, handoff);
const draftOf = (data: Record<string, unknown>) => {
  const s = readShared({ intent: "share.text", data });
  if (!s) throw new Error("nothing read");
  return sharedDraft(s, newDraft(NOW), { now: NOW, weekStart: 1 }).draft;
};

describe("what shared text says about an event", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });

  it("takes the day and time out of a line and calls the event what is left", () => {
    expect(draftOf({ text: "Dinner with Sam Friday 7pm" })).toMatchObject({ title: "Dinner with Sam", date: "2024-02-09", start: "19:00", end: "20:00" });
  });
  it("finds when further down, and keeps the sender's title and every word", () => {
    expect(draftOf({ title: "Team dinner", text: "# Team dinner\nLuigi's\n- Fri 7-9pm" })).toMatchObject({ title: "Team dinner", date: "2024-02-09", start: "19:00", end: "21:00", notes: "# Team dinner\nLuigi's\n- Fri 7-9pm" });
  });
  it("prefers a line with a time to one that only names a day", () => {
    expect(draftOf({ text: "Notes from Monday\nReview Thursday 14:30" })).toMatchObject({ date: "2024-02-08", start: "14:30" });
  });
  it("leaves the day and time as an empty form has them when the words name none, and names the page", () => {
    const plain = newDraft(NOW), d = draftOf({ text: "Ask about the roof", url: "https://a.example/roof" });
    expect(d).toMatchObject({ title: "Ask about the roof", date: plain.date, start: plain.start, end: plain.end, notes: "From https://a.example/roof" });
  });
  it("cuts what an event cannot hold", () => {
    const d = draftOf({ title: "t".repeat(300), text: "x ".repeat(3000) });
    expect(d.title.length).toBeLessThanOrEqual(120);
    expect(d.notes.length).toBeLessThanOrEqual(2000);
  });
  it("reads nothing from another hand-off or from no words", () => {
    for (const p of [null, {}, { plan: {} }, { eventId: "a", day: "2024-02-09" }, { intent: "share.url", data: { text: "x" } }, { intent: "share.text", data: { text: " \n# " } }, { intent: "share.text" }]) expect(readShared(p)).toBeNull();
  });
});

describe("sent to Schedule", () => {
  beforeEach(async () => {
    setUp(NOW);
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  });
  afterEach(tearDown);

  it("is offered for text, in its main view", () => { expect(manifest.intents).toEqual([{ intent: "share.text", title: "Add to your calendar", view: "main" }]); });

  it("opens the form filled in, for this person alone, and adds the event only on Save", async () => {
    await send({ text: "Dentist Friday 15:00" });
    expect(field("Title").value).toBe("Dentist");
    expect(lab.mine.rows).toEqual([]);
    await press("Create event");
    expect(lab.shared.rows).toEqual([]);
    expect(lab.mine.rows.map((r) => r.value)).toMatchObject([{ title: "Dentist", start: new Date(2024, 1, 9, 15).getTime() }]);
  });
  it("waits for a form that is being filled in", async () => {
    await press("New event");
    await type("Title", "Mine");
    await send({ text: "Dentist Friday 15:00" });
    expect(field("Title").value).toBe("Mine");
  });
  it("does not open the form again when the view is reloaded", async () => {
    await send({ text: "Dentist Friday 15:00" }, { initial: true, resume: true });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
