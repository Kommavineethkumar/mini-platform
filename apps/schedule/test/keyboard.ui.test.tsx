// @vitest-environment happy-dom
// Schedule from the keyboard alone: the week and the month are one Tab stop with arrow keys, and focus stays with the event
// (or the control) the person was on when it moves, goes, or was off while something was saved.
import { render } from "preact";
import { useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { EventDialog } from "../src/EventDialog";
import { newDraft } from "../src/form";
import { useKeepFocus } from "../src/keepFocus";
import { MonthGrid } from "../src/MonthGrid";
import { River, type RiverProps } from "../src/RiverView";
import { HOUR_PX, WeekGrid } from "../src/WeekGrid";
import { addDays, atMinute, dayKey, monthWeeks, weekDays, type Occurrence, type ScheduleEvent } from "../src/model";

const monday = +new Date(2026, 11, 7);
const days = weekDays(monday, 1);
const d = (i: number) => days[i] ?? 0;
const now = atMinute(addDays(monday, 2), 12 * 60); // Wednesday, noon
const occ = (id: string, day: number, hour: number, more: Partial<Occurrence> = {}): Occurrence => ({
  id, eventId: id, day: dayKey(day), readOnly: false, private: false, repeating: false,
  value: { title: id, kind: "meeting", start: atMinute(day, hour * 60), end: atMinute(day, (hour + 1) * 60), host: { id: "me", name: "Me" }, attendees: [] }, ...more,
});
const week = () => [occ("mon-9", d(0), 9), occ("mon-15", d(0), 15), occ("wed-8", d(2), 8), occ("wed-14", d(2), 14), occ("fri-10", d(4), 10)];

const root = document.createElement("div");
beforeEach(() => { document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const need = <T,>(v: T | null | undefined, what = "element"): T => { if (v == null) throw new Error(`Missing ${what}`); return v; };
const press = (key: string, o: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o });
  act(() => { need(document.activeElement).dispatchEvent(e); });
  return e;
};
const at = () => (document.activeElement as HTMLElement | null)?.dataset.event;
const none = () => {};
const stops = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)].filter((b) => b.tabIndex === 0);

function Page({ start = week() }: { start?: Occurrence[] }) {
  const page = useRef<HTMLElement>(null);
  const [entries, setEntries] = useState(start);
  const [open, setOpen] = useState<string | null>(null);
  useKeepFocus(page);
  const change = (id: string, value: ScheduleEvent) => setEntries((all) => all.map((o) => (o.id === id ? { ...o, value } : o)));
  return <main ref={page}>
    <div class="bar"><button type="button" role="tab" aria-selected="true">Week</button></div>
    <WeekGrid days={days} entries={entries} overlays={[]} now={now} hour12={false} readOnly={false} onOpen={setOpen} onOpenItem={none} onCreate={none} onChange={change} />
    {open && <div role="dialog"><button type="button" class="del" onClick={() => { setEntries((all) => all.filter((o) => o.id !== open)); setOpen(null); }}>Delete</button></div>}
  </main>;
}

it("is one Tab stop in the week, and the arrows go from event to event and from day to day", async () => {
  await act(() => render(<Page />, root));
  expect(stops("[data-event]").map((b) => b.dataset.event)).toEqual(["wed-14"]); // what is next today
  act(() => need(stops("[data-event]")[0]).focus());
  press("ArrowUp"); expect(at()).toBe("wed-8");
  press("ArrowUp"); expect(at()).toBe("wed-8");
  press("ArrowLeft"); expect(at()).toBe("mon-9"); // Tuesday has none; the one nearest in time
  press("End"); expect(at()).toBe("mon-15");
  press("ArrowRight"); expect(at()).toBe("wed-14");
  expect(press("ArrowRight").defaultPrevented).toBe(true); expect(at()).toBe("fri-10");
  expect(stops("[data-event]").map((b) => b.dataset.event)).toEqual(["fri-10"]);
});

it("keeps focus on an event moved to another day, or past its neighbour, with Alt and an arrow", async () => {
  await act(() => render(<Page start={[occ("a", d(0), 9), occ("b", d(0), 9.25)]} />, root));
  act(() => need(root.querySelector<HTMLElement>('[data-event="b"]')).focus());
  press("ArrowRight", { altKey: true });
  expect(at()).toBe("b");
  expect(document.activeElement?.closest<HTMLElement>("[data-day]")?.dataset.day).toBe(dayKey(d(1)));
  press("ArrowLeft", { altKey: true });
  for (let i = 0; i < 3; i++) press("ArrowUp", { altKey: true });
  expect(at()).toBe("b");
});

it("scrolls the hours after an event that Alt and an arrow move or stretch out of sight", async () => {
  await act(() => render(<Page start={[occ("a", d(0), 9)]} />, root));
  const box = need(root.querySelector<HTMLElement>(".grid-scroll"));
  Object.defineProperty(box, "clientHeight", { value: 4 * HOUR_PX, configurable: true });
  act(() => need(root.querySelector<HTMLElement>('[data-event="a"]')).focus());
  const inSight = (from: number, to: number) => box.scrollTop <= from * HOUR_PX && box.scrollTop + box.clientHeight >= to * HOUR_PX;
  act(() => { box.scrollTop = 6 * HOUR_PX; });
  for (let i = 0; i < 8; i++) press("ArrowDown", { altKey: true });
  expect(inSight(11, 12)).toBe(true);
  for (let i = 0; i < 4; i++) press("ArrowDown", { altKey: true, shiftKey: true });
  expect(inSight(12, 13)).toBe(true);
  for (let i = 0; i < 24; i++) press("ArrowUp", { altKey: true });
  expect(inSight(5, 7)).toBe(true);
  // One still in sight moves alone.
  const there = box.scrollTop;
  press("ArrowDown", { altKey: true });
  expect(box.scrollTop).toBe(there);
});

it("says the keys that move an event on the event, and in a line that shows only while the keyboard is on it", async () => {
  await act(() => render(<Page start={[occ("a", d(0), 9), occ("b", d(0), 11, { readOnly: true })]} />, root));
  const a = need(root.querySelector<HTMLElement>('[data-event="a"]')), b = need(root.querySelector<HTMLElement>('[data-event="b"]'));
  expect(a.title).toContain("Alt+");
  expect(a.getAttribute("aria-keyshortcuts")).toContain("Alt+Shift+ArrowDown");
  act(() => a.focus());
  const end = () => root.querySelector('[data-event="a"] .ev-time')?.textContent;
  const before = end();
  press("ArrowDown", { altKey: true, shiftKey: true });
  expect(end()).not.toBe(before);
  // One that cannot be moved promises nothing.
  expect(b.title).toBe("");
  expect(b.hasAttribute("aria-keyshortcuts")).toBe(false);
  expect(root.querySelector(".keys-line")?.textContent).toContain("Change its length with");
  const css = readFileSync("src/styles.css", "utf8");
  expect(css).toMatch(/\.keys-line \{ display: none;/);
  expect(css).toMatch(/\.grid:has\(\.ev-body\[aria-keyshortcuts\]:focus-visible\) \.keys-line \{ display: block; \}/);
});

function Slips() {
  const page = useRef<HTMLElement>(null);
  const [rows, setRows] = useState(["a", "b", "c"]);
  const [writing, setWriting] = useState(false);
  useKeepFocus(page);
  // As Fit my tasks does: every button is off while the block is taken away, and the row goes before they are on again.
  const drop = async (id: string) => { setWriting(true); await Promise.resolve(); setRows((all) => all.filter((x) => x !== id)); await new Promise((r) => setTimeout(r, 0)); setWriting(false); };
  return <main ref={page}>
    <div class="bar"><button type="button" role="tab" aria-selected="true">Week</button></div>
    <aside class="fit-panel" tabIndex={-1}><div class="fit-body">
      {rows.length > 0 && <ul>{rows.map((id) => <li key={id}><button type="button" disabled={writing}>Move {id}</button><button type="button" disabled={writing} onClick={() => void drop(id)}>Drop {id}</button></li>)}</ul>}
      <button type="button" disabled={writing}>Show all</button>
    </div></aside>
  </main>;
}

it("stays in Fit my tasks when a row there goes: on the same button of the next one, else in the panel", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  await act(() => render(<Slips />, root));
  const drop = async (id: string) => {
    const b = need([...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === `Drop ${id}`));
    act(() => b.focus());
    await act(async () => { b.click(); await new Promise((r) => setTimeout(r, 10)); });
  };
  await drop("b");
  expect(document.activeElement?.textContent).toBe("Drop c");
  await drop("c");
  expect(document.activeElement?.textContent).toBe("Drop a");
  await drop("a");
  expect(document.activeElement?.textContent).toBe("Show all");
  vi.restoreAllMocks();
});

it("goes to the next event of the day after the one in hand is deleted, else to the view switch", async () => {
  await act(() => render(<Page start={[occ("a", d(0), 9), occ("b", d(0), 11)]} />, root));
  const remove = (id: string) => {
    act(() => need(root.querySelector<HTMLElement>(`[data-event="${id}"]`)).focus());
    act(() => need(root.querySelector<HTMLElement>(`[data-event="${id}"]`)).click());
    act(() => need(root.querySelector<HTMLElement>(".del")).focus());
    act(() => need(root.querySelector<HTMLElement>(".del")).click());
  };
  remove("a");
  expect(at()).toBe("b");
  remove("b");
  expect(document.activeElement?.getAttribute("role")).toBe("tab");
});

it("is one Tab stop in the month: the arrows go from day to day and only the day in hand holds Tab stops", async () => {
  const weeks = monthWeeks(monday, 1);
  await act(() => render(<MonthGrid weeks={weeks} month={monday} entries={week()} overlays={[]} now={now} hour12={false} onOpen={none} onOpenItem={none} onOpenDay={none} />, root));
  const day = () => document.activeElement?.closest<HTMLElement>("[data-day]")?.dataset.day;
  const inDays = () => [...new Set(stops("button").map((b) => b.closest<HTMLElement>("[data-day]")?.dataset.day))];
  expect(inDays()).toEqual([dayKey(d(2))]);
  act(() => need(stops(".month-open")[0]).focus());
  press("ArrowRight"); expect(day()).toBe(dayKey(d(3)));
  press("ArrowDown"); expect(day()).toBe(dayKey(addDays(d(3), 7)));
  press("Home"); expect(day()).toBe(dayKey(addDays(d(0), 7)));
  press("ArrowUp"); expect(day()).toBe(dayKey(d(0)));
  expect(inDays()).toEqual([dayKey(d(0))]);
  expect(stops(".month-ev")).toHaveLength(2);
});

function Header() {
  const page = useRef<HTMLElement>(null);
  const [today, setToday] = useState(false);
  const [view, setView] = useState("Month");
  useKeepFocus(page);
  return <main ref={page}>
    <div class="bar"><div class="group"><button type="button">Next</button>{!today && <button type="button" onClick={() => setToday(true)}>Today</button>}</div>
      <button type="button" role="tab" aria-selected="true">{view}</button></div>
    {view === "Month" ? <div data-day="2026-12-09"><button type="button" class="open" onClick={() => setView("Day")}>9</button></div>
      : <div data-day="2026-12-09" />}
  </main>;
}

it("keeps focus in the header when Today goes, and on the view switch when an empty day is opened from the month", async () => {
  await act(() => render(<Header />, root));
  const go = (el: HTMLElement) => { act(() => el.focus()); act(() => el.click()); };
  go(need([...root.querySelectorAll("button")].find((b) => b.textContent === "Today")));
  expect(document.activeElement?.textContent).toBe("Next");
  go(need(root.querySelector<HTMLElement>(".open")));
  expect(document.activeElement?.textContent).toBe("Day");
  expect(readFileSync("src/App.tsx", "utf8")).toMatch(/useKeepFocus\(page\)[\s\S]*<main ref=\{page\}/);
});

it("gives focus back to what was pressed when a save is refused", async () => {
  let refuse = (_: Error) => {};
  await act(() => render(<EventDialog mode="new" initial={{ ...newDraft(monday), title: "Review" }} host={{ id: "me", name: "Me" }} known={[]} audienceOf={() => "Everyone"}
    chooseVisibility={false} readOnly={false} hour12={false} onSave={() => new Promise<void>((_, no) => { refuse = no; })} onClose={none} />, root));
  const save = need([...root.querySelectorAll("button")].find((b) => b.textContent === "Create event"));
  act(() => save.focus());
  await act(() => save.click());
  // A browser takes focus from a control that is turned off; happy-dom leaves it there.
  save.removeAttribute("disabled"); save.blur(); save.setAttribute("disabled", "");
  expect(document.activeElement).toBe(document.body);
  await act(async () => { refuse(new Error("offline")); });
  expect(document.activeElement).toBe(save);
});

it("goes on to the task in the list after Plan here, Undo and Done on the river", async () => {
  const task = { id: "t2", title: "Write notes", due: dayKey(d(2)), when: "due", open: { app: "dev.mini.teamboard", view: "main" } } as unknown as RiverProps["tasks"][number];
  const props: RiverProps = { day: d(2), entries: [], tasks: [{ ...task, id: "t1", title: "Other" }, task], tasksNote: null, now, hour12: false, cannotPlan: null, onlyMe: true, planned: null,
    onOpen: none, onOpenTask: none, onPlan: vi.fn(), onUndo: none, onDismissPlanned: none };
  await act(() => render(<River {...props} />, root));
  const pick = () => need(root.querySelector<HTMLElement>('[data-task="t2"]')), said = root.querySelector('.river-view > [role="status"]');
  expect(said?.textContent).toBe("");
  act(() => pick().click());
  const here = need(root.querySelector<HTMLElement>(".river-plan-here"));
  act(() => here.focus());
  act(() => here.click());
  expect(props.onPlan).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(pick());
  await act(() => render(<River {...props} planned={{ title: "Write notes", when: "13:00", taskId: "t2" }} />, root));
  // In the line that was there before, so it is heard.
  expect(said?.isConnected && said.textContent).toBe("Planned “Write notes” 13:00, only on this device.");
  for (const name of ["Undo", "Done"]) {
    const b = need([...root.querySelectorAll("button")].find((x) => x.textContent === name));
    act(() => b.focus());
    act(() => b.click());
    expect(document.activeElement).toBe(pick());
  }
});

it("does not take focus back from the shell round it", async () => {
  await act(() => render(<Page />, root));
  act(() => need(root.querySelector<HTMLElement>('[data-event="mon-9"]')).focus());
  const away = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  try {
    act(() => (document.activeElement as HTMLElement).blur()); // what going on to another frame does here
    act(() => need(root.querySelector<HTMLElement>('[data-event="fri-10"]')).click());
    expect(document.activeElement).toBe(document.body);
  } finally { away.mockRestore(); }
});
