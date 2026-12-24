// @vitest-environment happy-dom
// Calendar files from the header's More menu: export hands over a file, import shows what it would add and asks first.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ScheduleEvent } from "../src/model";

// Monday 5 February 2024, 9:30 in the morning.
const at = (hour: number, minute = 0) => new Date(2024, 1, 5, hour, minute).getTime();

const mock = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  org: undefined as string | undefined,
  kind: "workspace",
  room: vi.fn(),
  call: vi.fn(),
  cap: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({})),
  installed: [] as { id: string }[],
  shared: [] as { id: string; value: unknown; seq: number }[],
  handled: {} as Record<string, (input: unknown) => unknown>,
}));
vi.mock("@mini/sdk", async (load) => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    get context() { return { account: "fixture", org: mock.org, workspace: "team:first", project: "first" }; },
    get visible() { return true; },
    onActive: (fn: (active: boolean) => void) => { fn(true); return () => {}; },
    get settings() { return mock.settings; },
    on: () => () => {},
    handle: (name: string, fn: (input: unknown) => unknown) => { mock.handled[name] = fn; return () => {}; },
    collab: { room: mock.room, onScope: () => () => {} },
    ui: { setTitle: () => {}, openView: vi.fn() },
    activeInterval: (fn: () => void, _ms: number, o?: { immediate?: boolean }) => { if (o?.immediate) fn(); return () => {}; },
    cap: mock.cap,
    call: mock.call,
    request: async () => mock.installed,
  },
}));
vi.mock("@mini/kit", async (load) => ({
  ...await load<typeof import("@mini/kit")>(),
  useCollabRoom: (room: { scope?: { key: string } } | null) => ({
    entries: room?.scope?.key === "private" ? [] : room ? mock.shared : [],
    peers: [], readOnly: false, status: "connected",
  }),
  CollabStatusPill: () => null,
}));
import { App } from "../src/App";
import { PRIVATE_ROOM } from "../src/model";
import { ICS_LIMITS, parseIcs, toIcs } from "../src/ics";

const need = <T,>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`Missing ${what}`);
  return v;
};
const host = { id: "me", name: "Rico" };
const ev = (o: Partial<ScheduleEvent>): ScheduleEvent => ({ title: "Event", kind: "meeting", start: at(10), end: at(11), host, attendees: [], ...o });

let root: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(9, 30));
  root = document.createElement("div");
  document.body.append(root);
  mock.shared = [];
  mock.installed = [];
  mock.kind = "workspace";
  mock.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM
    ? { scope: { key: "private", kind: "personal", label: { workspace: "Me" } }, status: "connected", close: vi.fn(), update: vi.fn() }
    : { scope: { key: "first", kind: mock.kind, label: { workspace: "team:first", project: "first" }, self: host }, status: "connected", close: vi.fn(), update: vi.fn() });
  mock.call.mockImplementation(async () => ({}));
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.useRealTimers();
  mock.room.mockReset();
  mock.call.mockReset();
  mock.cap.mockReset();
  mock.cap.mockImplementation(async () => ({}));
  mock.settings = {};
  mock.org = undefined;
});

const buttons = () => [...root.querySelectorAll("button")];
const button = (text: string) => buttons().find((b) => b.textContent?.trim() === text);
const moreButton = () => root.querySelector<HTMLButtonElement>('header button[aria-label="More"]');
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const menuRow = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')]
  .find((b) => { const t = b.textContent?.trim() ?? ""; return t === text || t.startsWith(`${text},`); });
const openMore = async () => {
  if (!menu()) await act(() => need(moreButton(), "More").click());
  await vi.waitFor(() => expect(menu()).toBeTruthy());
};
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};


type Row = { id: string; value: ScheduleEvent; seq: number };
/** A room that keeps what is written to it, the way the import reads it back. */
const fakeRoom = (key: string, kind: string, rows: Row[] = []) => {
  const held = new Map(rows.map((r) => [r.id, r]));
  const batch = vi.fn(async (ops: { op: string; id: string; value: ScheduleEvent; ifSeq?: number }[]) => {
    for (const op of ops) held.set(op.id, { id: op.id, value: op.value, seq: 1 });
  });
  return { scope: { key, kind, label: { workspace: "team:first", project: "first" }, self: host }, status: "connected", close: vi.fn(), update: vi.fn(), get: (id: string) => held.get(id), batch, held };
};
const useRooms = (shared: ReturnType<typeof fakeRoom>, mine: ReturnType<typeof fakeRoom>) =>
  mock.room.mockImplementation(async (name: string) => (name === PRIVATE_ROOM ? mine : shared));
const file = (name: string, text: string) => new File([text], name, { type: "text/calendar" });
const picker = () => need(root.querySelector<HTMLInputElement>('input[type="file"]'), "file input");
const choose = async (f: File) => {
  const input = picker();
  Object.defineProperty(input, "files", { value: [f], configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
};
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
const said = () => dialog()?.textContent ?? "";
const anyButton = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const sample = () => toIcs([
  { id: "one", value: ev({ title: "Dentist", start: at(14), end: at(15) }) },
  { id: "two", value: ev({ title: "Rent", start: at(8), end: at(8, 30), repeat: "monthly" }) },
], { now: at(9) });

it("exports every event shown to a calendar file and says what was saved", async () => {
  mock.kind = "personal";
  mock.shared = [
    { id: "a", seq: 1, value: ev({ title: "Planning", start: at(11, 30), end: at(12) }) },
    { id: "b", seq: 1, value: ev({ title: "Rent", start: at(8), end: at(8, 30), repeat: "monthly", every: 2 }) },
  ];
  const blobs: Blob[] = [];
  const create = vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:fixture"; });
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const names: string[] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  try {
    await start();
    await vi.waitFor(() => expect(root.textContent).toContain("Planning"));
    await openMore();
    await act(() => need(menuRow("Export to a calendar file"), "Export").click());
    expect(names).toEqual(["schedule-2024-02-05.ics"]);
    const blob = need(blobs[0], "exported file");
    expect(blob.type).toContain("text/calendar");
    const text = await blob.text();
    const back = parseIcs(text, { host });
    expect("problem" in back ? back.problem : back.events).toEqual(mock.shared.map(({ id, value }) => ({ id, value })));
    expect(root.querySelector(".notice")?.textContent).toContain("Exported 2 events to schedule-2024-02-05.ics.");
    expect(document.activeElement).toBe(moreButton());
  } finally { create.mockRestore(); revoke.mockRestore(); click.mockRestore(); }
});

it("offers no export while there is nothing to export, and no import where this person cannot add events", async () => {
  mock.kind = "personal";
  await start();
  await openMore();
  expect([...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((b) => b.textContent?.trim())).toEqual(["Import a calendar file"]);
});

it("shows the same review for a calendar file the person brought into Mini, and adds nothing by itself", async () => {
  mock.kind = "personal";
  const shared = fakeRoom("first", "personal");
  useRooms(shared, fakeRoom("private", "personal"));
  await start();
  await vi.waitFor(async () => {
    let answer: unknown;
    await act(async () => { answer = mock.handled["file.bring"]?.({ id: "1", file: file("family.ics", sample()) }); });
    expect(answer).toEqual({ taken: true });
  });
  await vi.waitFor(() => expect(said()).toContain("2 events can be added to your schedule on this device."));
  expect(shared.batch).not.toHaveBeenCalled();
});

it("imports a calendar file into a personal schedule after showing what it would add", async () => {
  mock.kind = "personal";
  const shared = fakeRoom("first", "personal");
  useRooms(shared, fakeRoom("private", "personal"));
  await start();
  await choose(file("family.ics", sample()));
  await vi.waitFor(() => expect(dialog()).toBeTruthy());
  expect(said()).toContain("family.ics");
  expect(said()).toContain("2 events can be added to your schedule on this device.");
  expect(shared.batch).not.toHaveBeenCalled();
  await act(async () => { need(anyButton("Import 2 events"), "Import").click(); });
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(shared.batch).toHaveBeenCalledTimes(1);
  expect(shared.batch.mock.calls[0]?.[0]).toEqual([
    { op: "set", id: "one", ifSeq: 0, value: expect.objectContaining({ title: "Dentist", start: at(14), end: at(15) }) },
    { op: "set", id: "two", ifSeq: 0, value: expect.objectContaining({ title: "Rent", repeat: "monthly" }) },
  ]);
  expect(root.querySelector(".notice")?.textContent).toContain("Imported 2 events.");
});

it("keeps imported events as Only me events in a shared schedule, and writes nothing if the person cancels", async () => {
  const shared = fakeRoom("first", "workspace");
  const mine = fakeRoom("private", "personal");
  useRooms(shared, mine);
  await start();
  await vi.waitFor(() => expect(root.querySelector('input[type="file"]')).toBeTruthy());
  await choose(file("family.ics", sample()));
  await vi.waitFor(() => expect(dialog()).toBeTruthy());
  expect(said()).toContain("2 events can be added as Only me events. They stay on this device.");
  await act(() => need(anyButton("Cancel"), "Cancel").click());
  expect(dialog()).toBeNull();
  expect(mine.batch).not.toHaveBeenCalled();
  await choose(file("family.ics", sample()));
  await vi.waitFor(() => expect(anyButton("Import 2 events")).toBeTruthy());
  await act(async () => { need(anyButton("Import 2 events"), "Import").click(); });
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(mine.batch).toHaveBeenCalledTimes(1);
  expect(shared.batch).not.toHaveBeenCalled();
  expect(root.querySelector(".notice")?.textContent).toContain("Imported 2 events as Only me events.");
});

it("adds nothing the second time the same file is imported, and never overwrites an event that changed here", async () => {
  mock.kind = "personal";
  const parsed = parseIcs(sample(), { host });
  if ("problem" in parsed) throw new Error(parsed.problem);
  const shared = fakeRoom("first", "personal", [
    { id: "one", seq: 3, value: need(parsed.events[0], "first event").value },
    { id: "two", seq: 4, value: { ...need(parsed.events[1], "second event").value, title: "Rent (renamed here)" } },
  ]);
  useRooms(shared, fakeRoom("private", "personal"));
  await start();
  await choose(file("family.ics", sample()));
  await vi.waitFor(() => expect(dialog()).toBeTruthy());
  expect(said()).toContain("There is nothing new to add from this file.");
  expect(said()).toContain("1 is already in your schedule and will be left as it is.");
  expect(said()).toContain("1 is already in your schedule and differs from the file. Nothing is overwritten");
  expect(anyButton("Import 2 events")).toBeUndefined();
  await act(() => need(anyButton("Close"), "Close").click());
  expect(shared.batch).not.toHaveBeenCalled();
  expect(shared.held.get("two")?.value.title).toBe("Rent (renamed here)");
});

it("says what it skipped and why before importing the rest", async () => {
  mock.kind = "personal";
  const shared = fakeRoom("first", "personal");
  useRooms(shared, fakeRoom("private", "personal"));
  await start();
  const text = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:a", "DTSTART:20240205T090000Z", "DTEND:20240205T100000Z", "SUMMARY:Fine", "END:VEVENT",
    "BEGIN:VEVENT", "UID:b", "DTSTART:20240213T090000Z", "DTEND:20240213T100000Z", "RRULE:FREQ=MONTHLY;BYDAY=2TU", "SUMMARY:Second Tuesday", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  await choose(file("work.ics", text));
  await vi.waitFor(() => expect(dialog()).toBeTruthy());
  expect(said()).toContain("1 event can be added");
  expect(said()).toContain("1 was skipped: It repeats in a way Schedule cannot show.");
  await act(async () => { need(anyButton("Import 1 event"), "Import").click(); });
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(root.querySelector(".notice")?.textContent).toContain("Imported 1 event. 1 in the file was left out.");
});

it("refuses a file that is not a calendar or is too large, and writes nothing", async () => {
  mock.kind = "personal";
  const shared = fakeRoom("first", "personal");
  useRooms(shared, fakeRoom("private", "personal"));
  await start();
  await choose(file("logins.csv", "name,url\r\nBank,https://bank.example"));
  await vi.waitFor(() => expect(root.querySelector(".notice")?.textContent).toContain("This is not a calendar file. Choose a file that ends in .ics."));
  expect(dialog()).toBeNull();
  const read = vi.fn(async () => sample());
  await choose({ name: "huge.ics", size: 50 * 1024 * 1024, text: read } as unknown as File);
  await vi.waitFor(() => expect(root.querySelector(".notice")?.textContent).toContain(`This file is too large to import. The limit is ${ICS_LIMITS.bytes / (1024 * 1024)} MB.`));
  // A 50 MB file is turned away by its size: it is never read.
  expect(read).not.toHaveBeenCalled();
  expect(dialog()).toBeNull();
  expect(shared.batch).not.toHaveBeenCalled();
});

it("says how many were imported when only some could be saved", async () => {
  mock.kind = "personal";
  const shared = fakeRoom("first", "personal");
  shared.batch.mockImplementation(async (ops) => {
    const first = need(ops[0], "first op");
    shared.held.set(first.id, { id: first.id, value: first.value, seq: 1 });
    throw new Error("The schedule is full.");
  });
  useRooms(shared, fakeRoom("private", "personal"));
  await start();
  await choose(file("family.ics", sample()));
  await vi.waitFor(() => expect(anyButton("Import 2 events")).toBeTruthy());
  await act(async () => { need(anyButton("Import 2 events"), "Import").click(); });
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(root.querySelector(".notice")?.textContent).toContain("1 of 2 events was imported. The rest could not be saved: The schedule is full.");
});
