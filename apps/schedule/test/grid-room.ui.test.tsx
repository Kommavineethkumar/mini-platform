// @vitest-environment happy-dom
// The hours at a larger text size, and by the keyboard with nothing in them.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { WeekGrid } from "../src/WeekGrid";
import { atMinute, dayKey, type Occurrence } from "../src/model";

const DAY = +new Date(2026, 11, 9);
const root = document.body.appendChild(document.createElement("div"));
const event = (id: string, from: number, to: number): Occurrence => ({ id, eventId: id, day: dayKey(DAY), readOnly: false, private: false, repeating: false,
  value: { title: "Lunch with Priya", kind: "meeting", start: atMinute(DAY, from), end: atMinute(DAY, to), host: { id: "me", name: "Me" }, attendees: [] } });
const show = (entries: Occurrence[]) => act(() => render(<WeekGrid days={[DAY]} entries={entries} overlays={[]} now={DAY}
  hour12={false} readOnly={false} onOpen={() => {}} onOpenItem={() => {}} onCreate={() => {}} onChange={() => {}} />, root));
const block = () => { const el = root.querySelector<HTMLElement>(".ev"); if (!el) throw new Error("no event"); return el; };
const lines = () => block().style.getPropertyValue("--lines");
afterEach(() => { act(() => render(null, root)); document.documentElement.style.removeProperty("--text-scale"); });

describe("larger text", () => {
  it("gives a title only the lines that leave its time whole", async () => {
    await show([event("a", 13 * 60, 14 * 60)]);
    expect([lines(), block().classList.contains("sm")]).toEqual(["2", true]);
    await act(async () => { document.documentElement.style.setProperty("--text-scale", "1.3"); await new Promise((r) => setTimeout(r, 0)); });
    expect([lines(), block().classList.contains("sm")]).toEqual(["1", true]);
  });
  it("draws an event as the shorter kind when its words no longer fit", async () => {
    document.documentElement.style.setProperty("--text-scale", "1.3");
    await show([event("a", 13 * 60, 13 * 60 + 45)]);
    expect(block().classList.contains("xs")).toBe(true);
  });
});

describe("the hours by keyboard", () => {
  const hours = () => root.querySelector<HTMLElement>(".grid-scroll");
  it("are a Tab stop with a name only while no event is there to be one", async () => {
    await show([]);
    expect([hours()?.tabIndex, hours()?.getAttribute("aria-label")]).toEqual([0, "Hours, nothing planned"]);
    await show([event("a", 540, 600)]);
    expect([hours()?.hasAttribute("tabindex"), hours()?.hasAttribute("aria-label")]).toEqual([false, false]);
    expect(root.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
  });
});
