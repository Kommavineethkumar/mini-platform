// @vitest-environment happy-dom
// To-dos of the notes a team shares for a meeting, offered as its next steps in the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, click, lab, me, openFolds, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { doneId, stepId } from "../src/cameOfIt";
import { TEAM_NOTES } from "../src/sharedNotes";

const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
let todos: { text: string; due?: string }[];
const steps = () => lab.talk.rows.filter((r) => r.id.startsWith("s~")).map((r) => r.value as { text: string; who: { id: string }; due?: string });
const shared = () => root.querySelector<HTMLButtonElement>(".talk-shared");
const asked = () => lab.call.mock.calls.filter(([a, i]) => a === TEAM_NOTES && (i as { todos?: boolean }).todos);
const openEvent = async (title: string) => {
  if (!button("Week")) { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); }
  await click([...root.querySelectorAll<HTMLElement>("button[data-event]")].find((b) => b.textContent?.includes(title)), title);
  await settle(); await openFolds(); await settle();
};

beforeEach(() => {
  setUp(on(5, 12));
  todos = [{ text: "Send the deck @Ben", due: "2024-02-09" }, { text: "Book the room" }];
  lab.actions = [{ id: TEAM_NOTES }];
  lab.call.mockImplementation(async (action) => (action === TEAM_NOTES ? { team: true, noteId: "n1", todos } : {}));
  lab.shared.rows = [
    row("a", { title: "Workshop", start: on(5, 9), end: on(5, 11), host: me, attendees: [asha, ben] }),
    row("b", { title: "Later", start: on(6, 9), end: on(6, 11), host: me, attendees: [asha] }),
  ];
});
afterEach(tearDown);

it("adds them for whoever each names, in one press, and takes them back in one", async () => {
  await openEvent("Workshop");
  expect(asked()[0]?.[1]).toEqual({ key: "a", todos: true });
  expect(shared()?.textContent).toBe("Add 2 to-dos from the shared notes");
  expect(shared()?.title).toBe("Send the deck (Ben); Book the room (you)");
  await click(shared(), "add"); await settle();
  expect(steps()).toEqual([expect.objectContaining({ text: "Send the deck", who: ben, due: "2024-02-09" }), expect.objectContaining({ text: "Book the room", who: me })]);
  expect(shared()).toBeNull();
  expect(root.textContent).toContain("Added 2 next steps from the shared notes.");
  await press("Undo"); await settle();
  expect(steps()).toEqual([]);
  expect(shared()).toBeTruthy();
});

it("offers only what is not listed yet, asks again when the person is back, and undoing leaves one that was ticked off", async () => {
  const id = stepId("00000000-0000-0000-0000-000000000001", asha.id);
  lab.talk.rows = [{ id, seq: 1, by: asha.id, value: { text: "book the room.", event: "a", start: on(5, 9), of: on(5, 9), at: 1, name: "Asha", who: asha } }];
  await openEvent("Workshop");
  expect(shared()?.textContent).toBe("Add “Send the deck” from the shared notes");
  todos = [...todos, { text: "Call the printer" }];
  await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle();
  expect(shared()?.textContent).toBe("Add 2 to-dos from the shared notes");
  await click(shared(), "add"); await settle();
  const deck = lab.talk.rows.find((r) => (r.value as { text?: string }).text === "Send the deck")?.id ?? "";
  await act(async () => { lab.talk.rows = [...lab.talk.rows, { id: doneId(deck), seq: 9, by: ben.id, value: { done: true, at: 2, name: "Ben" } }]; });
  await press("Undo"); await settle();
  expect(steps().map((s) => s.text)).toEqual(["book the room.", "Send the deck"]);
});

it("offers nothing before the meeting begins, or with a Notes that does not say", async () => {
  await openEvent("Later");
  expect(asked()).toEqual([]);
  expect(shared()).toBeNull();
  await press("Cancel"); await settle();
  lab.call.mockImplementation(async (action) => (action === TEAM_NOTES ? { team: true, noteId: "n1" } : {}));
  await openEvent("Workshop");
  expect(shared()).toBeNull();
});
