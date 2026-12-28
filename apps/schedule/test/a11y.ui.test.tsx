// @vitest-environment happy-dom
// What a screen reader is told in Schedule: the days of the grids in words, what a change did, and what a search found.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ScheduleEvent } from "../src/model";

// Monday 5 February 2024, 9:30 in the morning.
const at = (hour: number, minute = 0, day = 5) => new Date(2024, 1, day, hour, minute).getTime();

const mock = vi.hoisted(() => ({ shared: [] as { id: string; value: unknown; seq: number }[], update: vi.fn(), batch: vi.fn() }));
vi.mock("@mini/sdk", async (load) => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    get context() { return { account: "fixture", workspace: "local", project: null }; },
    app: { id: "dev.mini.schedule", version: "1", dev: false },
    get visible() { return true; },
    onActive: (fn: (active: boolean) => void) => { fn(true); return () => {}; },
    settings: {},
    on: () => () => {},
    collab: {
      room: async (name: string) => ({
        name, scope: { key: "mine", kind: "personal", label: { workspace: "Me" }, self: { id: "me", name: "Rico" } }, status: "connected", readOnly: false, close: vi.fn(),
        capabilities: { canRead: true }, subscribe: () => () => {},
        get: (id: string) => mock.shared.find((e) => e.id === id), update: mock.update, batch: mock.batch,
      }),
      onScope: () => () => {},
    },
    ui: { setTitle: () => {}, openView: vi.fn() },
    activeInterval: () => () => {},
    cap: async () => ({}), call: async () => ({}), request: async () => [],
  },
}));
vi.mock("@mini/kit", async (load) => ({
  ...await load<typeof import("@mini/kit")>(),
  useCollabRoom: (room: unknown) => ({ entries: room ? mock.shared : [], peers: [], readOnly: false, status: "connected" }),
  CollabStatusPill: () => null,
}));
import { App } from "../src/App";
import { EventDialog } from "../src/EventDialog";
import { newDraft } from "../src/form";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const host = { id: "me", name: "Rico" };
const ev = (o: Partial<ScheduleEvent>): ScheduleEvent => ({ title: "Event", kind: "meeting", start: at(10), end: at(11), host, attendees: [], ...o });

let root: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(9, 30));
  root = document.createElement("div");
  document.body.append(root);
  mock.shared = [
    { id: "a", seq: 1, value: ev({ title: "Planning" }) },
    { id: "b", seq: 1, value: ev({ title: "Retro", start: at(15), end: at(16) }) },
    { id: "c", seq: 1, value: ev({ title: "Standup", kind: "build", start: at(9, 0, 7), end: at(9, 15, 7), repeat: "weekly" }) },
  ];
  mock.update.mockImplementation(async (id: string, value: unknown) => ({ id, value, seq: 2 }));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.useRealTimers(); mock.update.mockReset(); });

const tab = (text: string) => must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text));
const start = async (view: string) => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(tab(view)).toBeTruthy());
  await act(() => tab(view).click());
  await vi.waitFor(() => expect(root.textContent).toContain("Planning"));
};
const said = () => [...root.querySelectorAll('.sr-only[role="status"]')].map((n) => n.textContent).join("");
const long = (ts: number) => new Date(ts).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

it("names each day of the week with its date, today and how many events are on it", async () => {
  await start("Week");
  const columns = [...root.querySelectorAll(".col")];
  expect(columns.map((c) => c.getAttribute("aria-label"))).toContain(`${long(at(0))}, today, 2 events`);
  expect(columns.map((c) => c.getAttribute("aria-label"))).toContain(`${long(at(0, 0, 7))}, 1 event`);
  expect(columns.filter((c) => c.getAttribute("aria-current") === "date")).toHaveLength(1);
  // The drawn header row ("MON 5 2") would say the same again, with a count that has no noun.
  const heads = [...root.querySelectorAll(".day-head")];
  expect(heads).toHaveLength(columns.length);
  expect(heads.every((h) => h.getAttribute("aria-hidden") === "true")).toBe(true);
});

it("says today in the month and names each day's list of events", async () => {
  await start("Month");
  const today = must(root.querySelector('[data-day="2024-02-05"]'));
  const open = must(today.querySelector(".month-open"));
  expect(open.getAttribute("aria-current")).toBe("date");
  expect(open.getAttribute("aria-label")).toBe(`Open ${long(at(0))}, today, 2 events`);
  expect(today.querySelector('ul[role="list"]')?.getAttribute("aria-label")).toBe(long(at(0)));
  expect(root.querySelectorAll('.month-open[aria-current="date"]')).toHaveLength(1);
  expect(root.querySelector('[data-day="2024-02-07"] .month-ev')?.textContent).toMatch(/Standup, repeats every week$/);
});

it("says what kind of event each Agenda row is", async () => {
  await start("Agenda");
  const row = must([...root.querySelectorAll(".row-open")].find((r) => r.textContent?.includes("Standup")));
  expect(row.querySelector(".row-title")?.textContent).toMatch(/^Build session, Standup/);
});

it("says where an event moved with the keyboard ended up", async () => {
  await start("Week");
  expect(said()).toBe("");
  const planning = must(root.querySelector<HTMLButtonElement>('button[aria-label^="Planning"]'));
  await act(async () => { planning.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true })); });
  expect(mock.update).toHaveBeenCalled();
  await vi.waitFor(() => expect(said()).toMatch(/^“Planning” is now Monday, February 5, 10:15/));
});

it("says how many events a search found once the typing rests", async () => {
  await start("Week");
  const box = must(root.querySelector<HTMLInputElement>('input[aria-label="Search events"]'));
  const type = (v: string) => act(() => { box.value = v; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await type("plan");
  expect(said()).toBe("");
  await vi.waitFor(() => expect(said()).toBe("1 event matches “plan”."), { timeout: 2000 });
  await type("zzz");
  await vi.waitFor(() => expect(said()).toBe("No events match “zzz”."), { timeout: 2000 });
});

it("ties a refused time to the fields it is about", async () => {
  const draft = { ...newDraft(at(9)), title: "Too short", start: "10:00", end: "10:01" };
  await act(() => render(<EventDialog mode="new" initial={draft} host={host} known={[]} audienceOf={() => "Everyone"} chooseVisibility={false} readOnly={false}
    hour12={false} onSave={async () => {}} onClose={() => {}} />, root));
  const ends = must([...document.querySelectorAll("label")].find((l) => l.textContent === "Ends"));
  const field = () => must(document.getElementById(must(ends.getAttribute("for"))));
  expect(field().getAttribute("aria-invalid")).toBeNull();
  await act(() => must([...document.querySelectorAll("button")].find((b) => b.textContent === "Create event")).click());
  expect(field().getAttribute("aria-invalid")).toBe("true");
  const ids = must(field().getAttribute("aria-describedby")).split(" ");
  expect(ids.map((id) => document.getElementById(id)?.textContent).join(" ")).toMatch(/An event lasts at/);
});

it("offers the kind of an event, who sees it and which dates change as radio buttons, not as tabs", async () => {
  const chosen = () => Object.fromEntries([...document.querySelectorAll('[role="radiogroup"]')].map((g) => [g.getAttribute("aria-label"), g.querySelector('[aria-checked="true"]')?.textContent]));
  await act(() => render(<EventDialog mode="new" initial={{ ...newDraft(at(9)), title: "Talk" }} host={host} known={[]} audienceOf={() => "Everyone"} chooseVisibility readOnly={false}
    hour12={false} onSave={async () => {}} onClose={() => {}} />, root));
  expect(Object.keys(chosen())).toEqual(["Kind", "Who can see it"]);
  await act(() => tab("Only me").click());
  expect(chosen()["Who can see it"]).toBe("Only me");
  await start("Week");
  await act(async () => must(root.querySelector<HTMLButtonElement>('button[aria-label^="Standup"]')).click());
  await vi.waitFor(() => expect(chosen().Change).toBe("Every time"));
  expect(document.querySelectorAll('[role="dialog"] [role="tab"]')).toHaveLength(0);
});
