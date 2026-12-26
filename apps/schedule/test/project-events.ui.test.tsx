// @vitest-environment happy-dom
// Events in projects (Labs, core switch `labs.projectEvents`) in the whole app: "Add to project…" in an event's More menu, and an event opened
// from a project, by its id alone.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCanAddToProject, setProjectHere } from "@mini/kit";
import { button, buttons, click, field, handOver, lab, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
let posted: { type: string }[] = [];
const asks = () => posted.filter((m) => m.type === "project.pick");
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const pressEvent = (title: string) => click(root.querySelector<HTMLElement>(`.ev-body[aria-label^="${title},"]`), title);
const rows = () => buttons().filter((b) => b.getAttribute("role") === "menuitem").map((b) => b.textContent);
const more = () => press("More", need(dialog(), "the dialog"));
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); };

beforeEach(() => {
  setUp(on(7, 9));
  posted = [];
  // In a frame of Mini's: the kit posts nothing in a page of its own.
  vi.spyOn(window, "parent", "get").mockReturnValue({ postMessage: (m: { type: string }) => { posted.push(m); } } as never);
  lab.shared.rows = [
    row("standup", { title: "Standup", start: on(5, 10), end: on(5, 10, 15), repeat: "weekly" }),
    row("review", { title: "Budget review", start: on(8, 14), end: on(8, 15) }),
  ];
  lab.mine.rows = [row("dentist", { title: "Dentist", start: on(27, 9), end: on(27, 10) })];
});
afterEach(async () => { await tearDown(); setCanAddToProject(false); setProjectHere(null); vi.restoreAllMocks(); });

describe("Add to project…", () => {
  it("is not there until Mini offers it, and asks for nothing", async () => {
    await start();
    await pressEvent("Budget review");
    await more();
    expect(rows()).not.toContain("Add to project…");
    expect(asks()).toEqual([]);
  });
  it("names the event by its own id and title, and nothing else of it", async () => {
    setCanAddToProject(true);
    await start();
    await pressEvent("Budget review");
    await more();
    await click(buttons().find((b) => b.textContent === "Add to project…"), "the row");
    expect(asks()).toEqual([expect.objectContaining({ mini: 1, type: "project.pick", items: [{ id: "review", title: "Budget review" }] })]);
    expect(JSON.stringify(asks())).not.toMatch(/2024|start|Rico/);
    // The event stays open: nothing here was changed.
    expect(dialog()).not.toBeNull();
    expect(lab.shared.update).not.toHaveBeenCalled();
  });
  it("marks an Only me event", async () => {
    setCanAddToProject(true);
    await start();
    await handOver({ eventId: "me:dentist", next: true });
    await more();
    await click(buttons().find((b) => b.textContent === "Add to project…"), "the row");
    expect(asks()).toEqual([expect.objectContaining({ items: [{ id: "me:dentist", title: "Dentist" }] })]);
  });
});

describe("opened from a project", () => {
  it("opens a series at its next time, and an Only me event on its day", async () => {
    await start();
    await handOver({ eventId: "standup", next: true });
    expect(field("Title").value).toBe("Standup");
    expect(root.querySelector("h1.range")?.textContent).toMatch(/Feb 11/);
    await press("Cancel");
    await handOver({ eventId: "me:dentist", next: true });
    expect(field("Title").value).toBe("Dentist");
    expect(root.querySelector("h1.range")?.textContent).toMatch(/Feb 25/);
  });
  it("says in words that it is not there", async () => {
    await start();
    await handOver({ eventId: "gone", next: true });
    expect(dialog()).toBeNull();
    expect(root.textContent).toContain("That event is no longer on this schedule.");
  });
});

describe("while the sidebar is a project", () => {
  const trip = (...ids: string[]) => act(async () => setProjectHere({ name: "Trip", color: "#34a853", ids: new Set(ids), pages: [] }));
  const chip = () => root.querySelector<HTMLElement>(".place-chip");
  const drawn = () => [...root.querySelectorAll<HTMLElement>(".ev-body[data-event]")].map((e) => e.dataset.event).sort();
  const toggle = () => click(chip()?.matches("button") ? chip() : chip()?.querySelector("button"), "the chip");
  const said = () => (chip()?.matches("button") ? chip() : chip()?.querySelector("button"))?.getAttribute("aria-label");

  it("shows no chip without one, and one with its name and count when it has events here", async () => {
    await start();
    expect(chip()).toBeNull();
    const before = root.innerHTML;
    await trip("review", "me:dentist");
    expect(said()).toBe("Only Trip, 1 event in these days");
    expect(chip()?.querySelector<HTMLElement>(".place-dot")?.style.getPropertyValue("--place")).toBe("#34a853");
    expect(drawn()).toEqual(["review", "standup"]);
    await act(async () => setProjectHere(null));
    expect(root.innerHTML).toBe(before);
  });
  it("pressed, draws only the project's events, says when there are none, and lets go when the person leaves", async () => {
    await start();
    await trip("review");
    await toggle();
    expect(drawn()).toEqual(["review"]);
    expect(root.textContent).toContain("Only these are shown.");
    await press("Next week");
    expect(drawn()).toEqual([]);
    expect(root.textContent).toContain("None of its events are in these days.");
    await press("Previous week");
    await act(async () => setProjectHere(null));
    expect(drawn()).toEqual(["review", "standup"]);
    // Back in it, or in another, it starts with everything.
    await trip("review");
    expect(drawn()).toEqual(["review", "standup"]);
  });
  it("an event made then goes in the project, and one made while everything is drawn does not", async () => {
    setCanAddToProject(true);
    await start();
    await trip("review");
    await press("New event");
    await type("Title", "Not in it");
    await press("Create event");
    expect(asks()).toEqual([]);
    await toggle();
    await press("New event");
    await type("Title", "Pack bags");
    await press("Only me");
    await press("Create event");
    const id = lab.mine.update.mock.calls[0]?.[0];
    expect(asks()).toEqual([expect.objectContaining({ type: "project.pick", here: true, items: [{ id: `me:${id}`, title: "Pack bags" }] })]);
  });
});
