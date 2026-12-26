// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Contact } from "../src/types";
import { invoke, listeners, move, openView, reset, show, state } from "./togetherHost";
import { ASHA, board, event, note, NOW, person, schedule, task } from "./togetherPeople";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./togetherHost")).mini }));
import { forgetTogether } from "../src/together-client";
import { TogetherSection } from "../src/ui/TogetherSection";

const EVENTS = "schedule.events.list.v1", SEARCH = "notes.search.v1", TASKS = "teamboard.tasks.list.v1", DAY = 86_400_000;
let root: HTMLDivElement;
const settle = () => act(async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); });
const mount = async (c: Contact = ASHA) => { await act(async () => { render(<TogetherSection contact={c} />, root); }); await settle(); };
const button = (text: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.includes(text)); if (!b) throw new Error(`No button ${text}`); return b; };
const press = async (text: string) => { const b = button(text); await act(async () => { b.focus(); b.click(); }); await settle(); };
const rows = () => [...root.querySelectorAll(".tog-row .tog-title")].map((e) => e.textContent);
const heads = () => [...root.querySelectorAll("h3")].map((e) => e.textContent);
const notes = (n: number) => () => ({ notes: Array.from({ length: n }, (_, i) => note(`n${i}`, `Note ${i}\nAsha Rao`, NOW - i * DAY)) });

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); reset(); forgetTogether(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("shows the coming meeting, what is open, and one thread of the rest, each with why, and opens it", async () => {
  const people = ["Asha Rao"];
  state.answers[EVENTS] = (i) => (i.from === "2026-06-10" ? schedule(event("next", "2026-06-11T10:30", { title: "Tile choice", people }), event("later", "2026-06-20T10:00", { title: "Fitting", people })) : i.to === "2026-06-09" ? schedule(event("past", "2026-06-05T10:00", { title: "First visit", people })) : schedule());
  state.answers[SEARCH] = () => ({ notes: [note("n1", "Kitchen\nAsk Asha Rao about tiles")] });
  state.answers[TASKS] = () => board(task("t1", "Pay the deposit", { assignee: "Asha Rao", due: "2026-06-12" }));
  await mount();
  expect(heads()).toEqual(["Next", "Open between you", "Before"]);
  expect(rows()).toEqual(["Tile choice", "Pay the deposit", "Kitchen", "First visit"]);
  expect(root.querySelector(".tog-next .tog-when")?.textContent).toMatch(/Tomorrow, 10:30/);
  expect(button("Kitchen").textContent).toContain("Asha Rao");
  expect(button("Kitchen").textContent).not.toContain("Names Asha Rao");
  expect(root.querySelector(".tog-quote b")?.textContent).toBe("Asha Rao");
  await press("Tile choice"); await press("Kitchen"); await press("Pay the deposit");
  expect(openView.mock.calls.map(([v]) => v)).toEqual([
    { app: "dev.mini.schedule", view: "main", params: { day: "2026-06-11", at: NOW } },
    { app: "dev.mini.notes", view: "main", params: { noteId: "n1" } },
    { app: "dev.mini.teamboard", view: "main", params: { task: "t1" } },
  ]);
  await press("Show 1 more coming up");
  expect(rows()).toContain("Fitting");
});

it("shows five of the thread, and the next ones take the focus", async () => {
  state.answers[SEARCH] = notes(8);
  await mount();
  expect(rows()).toHaveLength(5);
  expect(heads()).toEqual([]);
  await press("Show earlier");
  expect(rows()).toHaveLength(8);
  expect(document.activeElement?.querySelector(".tog-title")?.textContent).toBe("Note 5");
  expect(root.textContent).not.toContain("Show earlier");
});

it("says plainly that there is nothing, and what is read only when asked", async () => {
  await mount();
  expect(root.querySelector(".tog-none")?.textContent).toBe("Nothing with Asha Rao in Schedule, Notes or Board yet.");
  expect(root.querySelectorAll(".tog-note")).toHaveLength(0);
  expect(button("Where this comes from").getAttribute("aria-expanded")).toBe("false");
  await press("Where this comes from");
  expect(root.querySelector(".tog-note")?.textContent).toMatch(/read from Schedule, Notes and Board in this workspace .* nothing of it is stored\./);
});

it("mentions an app that is not installed only when the person asks where this comes from", async () => {
  delete state.answers[EVENTS]; delete state.answers[TASKS];
  await mount();
  expect(root.textContent).toContain("Nothing with Asha Rao in Notes yet.");
  expect(root.textContent).not.toContain("not installed");
  state.answers[SEARCH] = notes(1);
  await act(async () => { show(false); show(true); }); await settle();
  expect(rows()).toEqual(["Note 0"]);
  expect(root.textContent).not.toContain("not installed");
  await press("Where this comes from");
  expect(root.textContent).toContain("Schedule and Board are not installed.");
});

it("is not on the page while none of the three apps is installed", async () => {
  for (const k of [EVENTS, SEARCH, TASKS]) delete state.answers[k];
  await mount();
  expect(root.textContent).toBe("");
});

it("says why a row is here only when its own line does not show the name", async () => {
  state.answers[SEARCH] = () => ({ notes: [note("a", "Oak\nAsk Asha Rao about it"), note("b", "Asha Rao, shelves")] });
  await mount();
  const whys = [...root.querySelectorAll(".tog-row")].map((r) => [r.querySelector("b")?.textContent ?? "", r.querySelector(".tog-why")?.textContent ?? ""]);
  expect(whys).toContainEqual(["Asha Rao", ""]);
  expect(whys).toContainEqual(["", ". Named in the title"]);
});

it("offers to try again after a failure", async () => {
  state.answers[SEARCH] = () => { throw new Error("Busy"); };
  await mount();
  expect(root.textContent).toContain("Notes could not be read.");
  state.answers[SEARCH] = notes(1);
  await press("Try again");
  expect(rows()).toEqual(["Note 0"]);
});

it("reads again when it is shown again, keeps the rows meanwhile, and never reads while hidden", async () => {
  state.visible = false;
  await mount();
  expect(invoke).not.toHaveBeenCalled();
  state.answers[SEARCH] = notes(1);
  await act(async () => show(true)); await settle();
  expect(rows()).toHaveLength(1);
  await act(async () => show(false)); await settle();
  const n = invoke.mock.calls.length;
  state.answers[SEARCH] = notes(2);
  await act(async () => show(true));
  expect(rows()).not.toHaveLength(0);
  await settle();
  expect([rows().length, invoke.mock.calls.length > n]).toEqual([2, true]);
});

it("drops what another workspace or another person held", async () => {
  state.answers[SEARCH] = notes(1);
  await mount();
  state.answers[SEARCH] = () => ({ notes: [] });
  await act(async () => move("w2"));
  expect(rows()).toEqual([]);
  await settle();
  expect(root.textContent).toContain("Nothing with Asha Rao");
  let answer = (_: unknown): void => {};
  state.answers[SEARCH] = (i) => (i.query === "Tomas Lind" ? new Promise((r) => { answer = r; }) : { notes: [] });
  await mount(person("Tomas Lind", { id: "c_0000000000000002" }));
  await mount(person("Ida Berg", { id: "c_0000000000000003" }));
  answer({ notes: [note("x", "T\nTomas Lind")] });
  await settle();
  expect(rows()).toEqual([]);
  act(() => render(null, root));
  expect(listeners()).toBe(0);
});

it("says what is needed for someone with only a first name, and asks nothing", async () => {
  await mount(person("Ann"));
  expect(root.textContent).toContain("Add a last name or an email");
  expect(invoke).not.toHaveBeenCalled();
});

it("never shows a private event's stand-in, and says why it is not here", async () => {
  state.answers[EVENTS] = (i) => (i.from === "2026-06-10" ? schedule({ title: "A private event", start: "2026-06-11T10:00", end: "2026-06-11T11:00", day: "2026-06-11", busy: true }) : schedule());
  await mount();
  expect(rows()).toEqual([]);
  expect(root.querySelector(".tog-note")?.textContent).toBe("One private event came without a title or names, so it could not be matched.");
});

it("is one stop for Tab, also after Show earlier, with the arrows, Home and End between the rows", async () => {
  const boxes = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  state.answers[SEARCH] = notes(12);
  await mount();
  await press("Show earlier");
  const all = () => [...root.querySelectorAll<HTMLElement>(".tog-row")], key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  expect(all()).toHaveLength(12);
  expect(document.activeElement).toBe(all()[5]);
  expect(all().filter((b) => b.tabIndex === 0)).toEqual([all()[5]]);
  await key("ArrowDown");
  expect(document.activeElement).toBe(all()[6]);
  await key("Home");
  expect(document.activeElement).toBe(all()[0]);
  await key("End");
  expect(document.activeElement).toBe(all()[11]);
  expect(all().filter((b) => b.tabIndex === 0)).toEqual([all()[11]]);
  boxes.mockRestore();
});
