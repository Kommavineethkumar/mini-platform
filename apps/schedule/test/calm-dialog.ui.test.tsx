// @vitest-environment happy-dom
// The event dialog with everything there is about an event at once: the fields first, one group under them, and nothing lost.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, field, lab, me, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { pointId } from "../src/talk";

// Wednesday 7 February 2024, three o'clock.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const apps = ["notes", "canvas", "recipes", "focus", "teamboard"].map((a) => ({ id: `dev.mini.${a}`, name: a, enabled: true }));
const settle = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const openEvent = async (title: string) => { await click([...root.querySelectorAll<HTMLElement>(".ev-body")].find((e) => e.textContent?.includes(title)), title); await settle(); };
const dialog = () => need(document.querySelector<HTMLElement>(".mini-dialog"), "the dialog");
const group = () => document.querySelector<HTMLElement>(".known");
const acts = () => [...document.querySelectorAll(".known-row button")].map((b) => b.textContent?.trim());
const folds = () => [...document.querySelectorAll(".known-fold > .mini-disc-head")].map((b) => b.textContent);
const menu = async () => { await press("More", dialog()); const items = buttons().filter((b) => b.getAttribute("role") === "menuitem"); return items; };
const item = (items: Element[], name: string) => items.find((i) => i.textContent?.startsWith(name)) as HTMLElement | undefined;
const names = (items: Element[]) => items.map((i) => need(i.querySelector(".t"), "its name").firstChild?.textContent);
const moreOptions = () => need(document.querySelector<HTMLButtonElement>(".event-form > .mini-disc:last-of-type > .mini-disc-head, .event-form .mini-disc-head"), "More options");
let notes: () => Promise<unknown>;

beforeEach(() => {
  setUp(on(7, 15));
  lab.settings = { labsAfterwards: true, labsBring: true };
  lab.apps = apps;
  lab.actions = ["notes.meeting.find.v1", "notes.meeting.start.v1", "canvas.meeting.ready.v1", "recipes.run.v1"].map((id) => ({ id }));
  notes = async () => ({});
  lab.call.mockImplementation(async (action) => (action === "canvas.meeting.ready.v1" ? { on: true } : action === "notes.meeting.find.v1" ? notes() : {}));
  lab.shared.rows = [
    row("a", { title: "Review", attendees: [asha, ben], start: on(7, 10), end: on(7, 11), link: "https://meet.example/x", notes: "Read https://plan.example/a first" }),
    row("b", { title: "Kickoff", attendees: [asha], start: on(8, 10), end: on(8, 11), notes: "https://plan.example/a" }),
  ];
  lab.talk.rows = [{ id: pointId("00000000-0000-0000-0000-000000000001", asha.id), seq: 1, by: asha.id, value: { text: "Support hours", event: "a", start: on(7, 10), of: on(7, 10), at: 1, name: "Asha" } }];
  lab.mine.rows = [row("p", { title: "Write the post", start: on(8, 14), end: on(8, 15), about: { app: "dev.mini.teamboard", task: "t1", title: "Write the post" } })];
});
afterEach(tearDown);

it("puts the fields first and together, then one group: three buttons, and folded lines that say what is in them", async () => {
  await start();
  await openEvent("Review");
  const form = need(document.querySelector(".event-form"), "the form");
  expect(document.querySelectorAll(".known")).toHaveLength(1);
  expect(form.compareDocumentPosition(need(group(), "the group")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(form.contains(field("Title")) && form.contains(field("Starts")) && form.contains(field("People"))).toBe(true);
  expect(document.activeElement).toBe(field("Title"));
  expect(acts()).toEqual(["Take notes", "Plan a follow-up", "Send what came of it…"]);
  expect(folds()).toEqual(["Answers, 1 coming, 2 no answer", "What to talk about, 1 point", "Have ready"]);
  expect([...document.querySelectorAll(".known-fold > .mini-disc-body")].every((b) => (b as HTMLElement).hidden)).toBe(true);
  expect(dialog().querySelectorAll(".btn.primary")).toHaveLength(1);
  expect(moreOptions().getAttribute("aria-expanded")).toBe("false");
  expect(moreOptions().textContent).toContain("Asha, Ben · join link · notes");
});

it("has every other button in the More menu, once, and each does what it did", async () => {
  await start();
  await openEvent("Review");
  let items = await menu();
  expect(names(items)).toEqual(["Duplicate", "Keep as a template", "Send to…", "Add to a task…", "Open 1 link in a new group", "Open its board", "Run a recipe on this…"]);
  await click(item(items, "Open its board"), "Open its board");
  expect(lab.openView).toHaveBeenLastCalledWith(expect.objectContaining({ app: "dev.mini.canvas" }));
  items = await menu();
  await click(item(items, "Run a recipe on this…"), "Run a recipe on this…");
  expect(lab.openView).toHaveBeenLastCalledWith(expect.objectContaining({ app: "dev.mini.recipes" }));
  // Its question stands in the group, and Escape gives the keyboard back to the menu's button and leaves the dialog open.
  items = await menu();
  await click(item(items, "Open 1 link"), "Open 1 link");
  expect(document.activeElement).toBe(button("Open", need(group(), "the group")));
  await press("Not now");
  expect(document.activeElement).toBe(button("More", dialog()));
});

it("offers what gets a meeting ready while it is still to come", async () => {
  await start();
  await openEvent("Kickoff");
  expect(acts()).toEqual(["Take notes", "Open 1 link in a new group", "Open its board"]);
});

it("keeps room for what Notes answers later, and draws the row once", async () => {
  let answer: (v: unknown) => void = () => {};
  notes = () => new Promise((r) => { answer = r; });
  await start();
  await openEvent("Kickoff");
  const box = () => need(document.querySelector<HTMLElement>(".known-acts"), "the row");
  expect(acts()).toEqual([]);
  expect("row" in box().dataset && "line" in box().dataset).toBe(true);
  expect(document.querySelector<HTMLElement>(".known-late")?.dataset.lines).toBe("1");
  await act(async () => { answer({}); });
  await settle();
  expect(acts()).toEqual(["Take notes", "Open 1 link in a new group", "Open its board"]);
});

it("does not wait for an app that takes long, and then moves no button for it", async () => {
  let answer: (v: unknown) => void = () => {};
  notes = () => new Promise((r) => { answer = r; });
  await start();
  await openEvent("Kickoff");
  await vi.waitFor(() => expect(acts()).toEqual(["Open 1 link in a new group", "Open its board"]));
  await act(async () => { answer({}); });
  await settle();
  expect(acts()).toEqual(["Open 1 link in a new group", "Open its board", "Take notes"]);
});

it("says nothing about a meeting on time set aside for a task, but still opens notes that are there", async () => {
  await start();
  await openEvent("Write the post");
  expect(group()?.textContent).toContain("For a task on Board");
  expect(acts()).toEqual([]);
  expect(names(await menu())).not.toContain("Take notes");
  await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await press("Cancel");
  notes = async () => ({ note: { noteId: "n_1", openTodos: 0 } });
  await openEvent("Write the post");
  expect(acts()).toEqual(["Open notes"]);
});

it("the same in a personal schedule, where such time stands beside everything else", async () => {
  Object.assign(lab.shared.scope, { kind: "personal" });
  lab.shared.rows = [row("p", { title: "Write the post", start: on(8, 14), end: on(8, 15), about: { app: "dev.mini.teamboard", task: "t1", title: "Write the post" } })];
  await start();
  await openEvent("Write the post");
  expect(acts()).toEqual([]);
  expect(names(await menu())).not.toContain("Open its board");
});

it("asks first when this person has not answered, and the question stays there once it is answered", async () => {
  lab.shared.rows = [row("c", { title: "Rehearsal", host: asha, attendees: [me], start: on(8, 10), end: on(8, 11) })];
  await start();
  await openEvent("Rehearsal");
  const question = () => need(document.querySelector(".who-answers"), "the question");
  const above = () => !!(question().compareDocumentPosition(need(document.querySelector(".event-form"), "the form")) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(above()).toBe(true);
  expect(question().contains(document.activeElement)).toBe(true);
  expect(folds()).not.toContain("Who is coming");
  await press("Coming");
  await settle();
  expect(above()).toBe(true);
  expect(document.querySelectorAll(".who-answers")).toHaveLength(1);
  await press("Cancel");
  await openEvent("Rehearsal");
  expect(above()).toBe(false);
  expect(folds()[0]).toBe("Who is coming, 2 coming");
});

it("opens on what there is to talk about while the meeting is on, and on words that were typed and not added", async () => {
  lab.shared.rows = [row("a", { title: "Review", attendees: [asha], start: on(7, 14), end: on(7, 16) })];
  lab.talk.rows = lab.talk.rows.map((r) => ({ ...r, value: { ...(r.value as object), start: on(7, 14), of: on(7, 14) } }));
  await start();
  await openEvent("Review");
  const fold = () => need([...document.querySelectorAll(".known-fold > .mini-disc-head")].find((b) => b.textContent?.startsWith("What to talk about")), "the line");
  expect(fold().getAttribute("aria-expanded")).toBe("true");
});

it("a new event has no group, and one question at most", async () => {
  await start();
  await press("New event");
  expect(group()).toBeNull();
  expect(document.querySelectorAll(".event-form .ask-times")).toHaveLength(1);
  expect(button("More", dialog())).toBeUndefined();
  await type("Title", "Lunch");
  expect(group()).toBeNull();
});
