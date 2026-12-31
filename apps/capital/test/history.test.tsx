// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { categoryCounts, dayLabel, filterHours, groupByDay, highlight, hourLines, weekSummary } from "../src/history";
import { HistoryList } from "../src/HistoryList";
import type { Row } from "../src/core";

const hours: Row[] = [
  { id: "a", date: "2026-12-17", startTime: "09:00", intention: "Draft the pricing page", category: "Artifact Creation", status: "completed" },
  { id: "b", date: "2026-12-17", startTime: "14:00", intention: "Read the paper", category: "Learning", status: "completed", output: "Notes" },
  { id: "c", date: "2026-12-16", startTime: "10:00", intention: "Read chapter two", category: "Learning", status: "completed" },
  { id: "d", date: "2026-12-14", startTime: "10:00", intention: "Plan week", category: "Reflection & Optimization", status: "planned" },
];
const today = "2026-12-17";
const host = document.body.appendChild(document.createElement("div"));
afterEach(() => render(null, host));

describe("history helpers", () => {
  it("labels days plainly", () => {
    expect(dayLabel("2026-12-17", today)).toBe("Today");
    expect(dayLabel("2026-12-16", today)).toBe("Yesterday");
    expect(dayLabel("2026-12-14", today)).toBe("Mon, Dec 14");
    expect(dayLabel("2025-12-14", today)).toBe("Sun, Dec 14, 2025");
  });
  it("searches every word and filters by category", () => {
    expect(filterHours(hours, "read", null).map(h => h.id)).toEqual(["b", "c"]);
    expect(filterHours(hours, "read notes", null).map(h => h.id)).toEqual(["b"]);
    expect(filterHours(hours, "", "Learning").map(h => h.id)).toEqual(["b", "c"]);
  });
  it("finds an hour by its day: a date, a weekday, a month, yesterday", () => {
    const ids = (q: string) => filterHours(hours, q, null, today).map(h => h.id);
    expect(ids("dec 14")).toEqual(["d"]);
    expect(ids("14 December")).toEqual(["d"]);
    expect(ids("Dec 16, 2026")).toEqual(["c"]);
    expect(ids("2026-12-16")).toEqual(["c"]);
    expect(ids("monday")).toEqual(["d"]);
    expect(ids("yesterday")).toEqual(["c"]);
    expect(ids("thu read")).toEqual(["b"]);
    expect(ids("nov 14")).toEqual([]);
    // A number alone is a word like any other, and two letters name no day.
    expect(ids("14")).toEqual([]);
    expect(ids("mo")).toEqual([]);
  });
  it("means the day by a month and a number, not a note with that number in it", () => {
    const rows: Row[] = [{ id: "x", date: "2026-12-03", intention: "Pay 14 bills" }, { id: "y", date: "2026-12-14", intention: "Rest" }];
    expect(filterHours(rows, "dec 14", null, today).map(h => h.id)).toEqual(["y"]);
    expect(filterHours(rows, "dec 14 bills", null, today).map(h => h.id)).toEqual(["x"]);
  });
  it("finds what happened, notes and the follow-up, and says where the word is", () => {
    const h: Row = { id: "x", date: "2026-12-03", intention: "Deep work", actualActivity: "Fixed the printer", output: "", notes: "Toner is low", followUp: "Order toner" };
    for (const q of ["printer", "toner", "order"]) expect(filterHours([h], q, null, today)).toHaveLength(1);
    expect(hourLines(h, "")).toEqual([{ name: "What happened", text: "Fixed the printer" }]);
    expect(hourLines(h, "toner").map(l => l.name)).toEqual(["What happened", "Notes", "Follow-up"]);
    expect(hourLines({ ...h, actualActivity: "Deep work" }, "")).toEqual([]);
  });
  it("marks every matched word, any case", () => {
    expect(highlight("Read the Paper", "paper read")).toEqual([{ text: "Read", hit: true }, { text: " the ", hit: false }, { text: "Paper", hit: true }]);
    expect(highlight("a+b", "+")).toEqual([{ text: "a", hit: false }, { text: "+", hit: true }, { text: "b", hit: false }]);
    expect(highlight("Plan", "")).toEqual([{ text: "Plan", hit: false }]);
  });
  it("counts categories, groups newest first and sums the week", () => {
    expect(categoryCounts(hours)[0]).toEqual({ category: "Learning", count: 2 });
    expect(groupByDay(hours, today).map(g => [g.label, g.hours.map(h => h.id)])).toEqual([["Today", ["b", "a"]], ["Yesterday", ["c"]], ["Mon, Dec 14", ["d"]]]);
    expect(weekSummary(hours, today)).toEqual({ logged: 3, topCategory: "Learning" });
    // A Sunday is in the week where weeks begin on one.
    expect(weekSummary([{ id: "s", date: "2026-12-13", category: "Learning", status: "completed" }], "2026-12-17", 7).logged).toBe(1);
    expect(weekSummary([{ id: "s", date: "2026-12-13", category: "Learning", status: "completed" }], "2026-12-17").logged).toBe(0);
  });
  it("reads what was written about an hour once, however many keys are typed, and asks for no way of writing a day per day", () => {
    let read = 0;
    const years: Row[] = Array.from({ length: 900 }, (_, i) => ({ id: `y${i}`, date: new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10), startTime: "09:00", intention: `Hour ${i}`, get notes() { read++; return "Café"; } }));
    const asked = vi.spyOn(Date.prototype, "toLocaleDateString"), made = vi.spyOn(Intl, "DateTimeFormat");
    try {
      for (const q of ["c", "ca", "caf", "cafe"]) expect(filterHours(years, q, null, today)).toHaveLength(900);
      expect(filterHours(years, "website cafe", null, today, () => "Website")).toHaveLength(900);
      expect(filterHours(years, "website", null, today)).toEqual([]);
      expect(groupByDay(years, today)[0]).toMatchObject({ day: "2026-06-18", label: "Thu, Jun 18" });
      expect(read).toBe(900);
      expect(asked).not.toHaveBeenCalled();
      expect(made.mock.calls.length).toBeLessThan(10);
    } finally { asked.mockRestore(); made.mockRestore(); }
  });
});

describe("HistoryList", () => {
  it("focuses search with /, clears with Escape, and filters with chips", async () => {
    await act(() => render(<HistoryList hours={hours} today={today} />, host));
    expect([...host.querySelectorAll("h3")].map(h => h.firstChild?.textContent)).toEqual(["Today", "Yesterday", "Mon, Dec 14"]);
    expect(host.textContent).toContain("3 hours closed this week");
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Search hours"]');
    if (!input) throw new Error("no search");
    await act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true })); });
    expect(document.activeElement).toBe(input);
    const said = host.querySelector('[role="status"]');
    expect(said?.textContent).toBe("");
    await act(() => { input.value = "chapter"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(host.querySelectorAll("article")).toHaveLength(1);
    expect(host.querySelector("mark")?.textContent).toBe("chapter");
    expect(said?.textContent).toBe("1 of 4 hours");
    await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(input.value).toBe("");
    expect(host.querySelectorAll("article")).toHaveLength(4);
    const learning = [...host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find(b => b.textContent?.includes("Learning"));
    await act(() => { learning?.click(); });
    expect(learning?.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelectorAll("article")).toHaveLength(2);
  });

  it("keeps the hours after today behind one press, and a search finds them", async () => {
    const ahead: Row[] = [...hours, { id: "n1", date: "2026-12-18", startTime: "09:00", intention: "Swim", category: "Learning", status: "planned" }, { id: "n2", date: "2027-01-08", startTime: "09:00", intention: "Swim", category: "Learning", status: "planned" }];
    const days = () => [...host.querySelectorAll("h3")].map(h => h.firstChild?.textContent), link = (words: string) => [...host.querySelectorAll<HTMLElement>(".ch-hist-all button")].find(b => b.textContent === words);
    await act(() => render(<HistoryList hours={ahead} today={today} />, host));
    expect(days()).toEqual(["Today", "Yesterday", "Mon, Dec 14"]);
    await act(() => { link("Show 2 planned after today")?.click(); });
    expect(days()).toEqual(["Fri, Jan 8, 2027", "Tomorrow", "Today", "Yesterday", "Mon, Dec 14"]);
    await act(() => { link("Hide the hours after today")?.click(); });
    expect(days()).toHaveLength(3);
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Search hours"]');
    if (!input) throw new Error("no search");
    await act(() => { input.value = "swim"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(days()).toEqual(["Fri, Jan 8, 2027", "Tomorrow"]);
    // With nothing but plans there is nothing to keep them behind.
    await act(() => render(<HistoryList key="new" hours={ahead.slice(-2)} today={today} />, host));
    expect(days()).toEqual(["Fri, Jan 8, 2027", "Tomorrow"]);
  });

  it("offers all hours again when nothing matches", async () => {
    await act(() => render(<HistoryList hours={hours} today={today} />, host));
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Search hours"]');
    if (!input) throw new Error("no search");
    await act(() => { input.value = "zebra"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(host.querySelector("[role=status]")?.textContent).toContain("No hours match.");
    await act(() => { [...host.querySelectorAll("button")].find(b => b.textContent === "Show all hours")?.click(); });
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    expect(host.querySelectorAll("article")).toHaveLength(4);
  });

  it("exports only the hours a filter shows", async () => {
    const onExport = vi.fn();
    await act(() => render(<HistoryList hours={hours} today={today} onExport={onExport} />, host));
    expect(host.textContent).not.toContain("Export these as CSV");
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Search hours"]');
    if (!input) throw new Error("no search");
    await act(() => { input.value = "read"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const button = [...host.querySelectorAll("button")].find(b => b.textContent === "Export these as CSV");
    expect(button?.getAttribute("type")).toBe("button");
    await act(() => { button?.click(); });
    expect(onExport.mock.calls[0]?.[0].map((h: { id: string }) => h.id)).toEqual(["b", "c"]);
  });

  it("collapses older days when there are more than three, and toggles a day", async () => {
    const more = [...hours, { id: "e", date: "2026-12-10", startTime: "08:00", intention: "Old hour", category: "Learning", status: "completed" }];
    await act(() => render(<HistoryList hours={more} today={today} />, host));
    const toggles = [...host.querySelectorAll<HTMLButtonElement>(".ch-hist-toggle")];
    expect(toggles.map(b => b.getAttribute("aria-expanded"))).toEqual(["true", "false", "false", "false"]);
    expect(toggles[1]?.getAttribute("type")).toBe("button");
    expect(host.querySelectorAll("h3 .ch-hist-day-count")).toHaveLength(4);
    await act(() => { toggles[1]?.click(); });
    expect(toggles[1]?.getAttribute("aria-expanded")).toBe("true");
    expect(toggles[1]?.textContent).toBe("Collapse");
    await act(() => { toggles[0]?.click(); });
    expect(toggles[0]?.getAttribute("aria-expanded")).toBe("false");
  });

  it("draws the first days of a year, and only the hours of a day that is open", async () => {
    const year: Row[] = Array.from({ length: 365 * 4 }, (_, i) => ({ id: `y${i}`, date: new Date(Date.UTC(2026, 11, 17) - Math.floor(i / 4) * 864e5).toISOString().slice(0, 10), startTime: `1${i % 4}:00`, intention: `Hour ${i}`, category: "Learning", status: "completed" }));
    await act(() => render(<HistoryList hours={year} today={today} />, host));
    expect(host.querySelectorAll("h3").length).toBeLessThanOrEqual(40);
    expect(host.querySelectorAll("article")).toHaveLength(4);
    const second = host.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")[1];
    await act(() => { second?.click(); });
    expect(second?.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelectorAll("article")).toHaveLength(8);
  });
});

describe("the days of the history", () => {
  const more: Row[] = [...hours, { id: "e", date: "2026-12-11", startTime: "10:00", intention: "Sort the notes", category: "Learning", status: "completed" }];
  const folds = () => [...host.querySelectorAll(".ch-hist-toggle")].map((b) => b.getAttribute("aria-expanded"));
  const all = () => host.querySelector<HTMLElement>(".ch-hist-all button");
  const search = async (value: string) => { const i = host.querySelector("input") as HTMLInputElement; await act(async () => { i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); }); return i; };

  it("opens and closes every day in one press, and a search still shows what it found", async () => {
    await act(async () => render(<HistoryList hours={more} today={today} />, host));
    expect(folds()).toEqual(["true", "false", "false", "false"]);
    expect(all()?.textContent).toBe("Expand all days");
    await act(async () => all()?.click());
    expect(folds()).toEqual(["true", "true", "true", "true"]);
    expect(all()?.textContent).toBe("Collapse all days");
    await act(async () => all()?.click());
    expect(folds()).toEqual(["false", "false", "false", "false"]);
    await search("read");
    expect(folds()).toEqual(["true", "true"]);
    await search("");
    expect(folds()).toEqual(["false", "false", "false", "false"]);
  });

  it("goes from the search to the first day with Down, and offers no such button for one day", async () => {
    await act(async () => render(<HistoryList hours={more} today={today} />, host));
    const input = await search("plan week");
    input.focus();
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Collapse Mon, Dec 14");
    expect(all()).toBeNull();
  });
});
