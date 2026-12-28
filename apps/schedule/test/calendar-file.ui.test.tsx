// @vitest-environment happy-dom
// Calendar files from the header's More menu: export hands over a file, import shows what it would add and asks first.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dayToShow } from "../src/CalendarImport";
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
  kv: new Map<string, string>(),
  toast: undefined as undefined | ((text: string, action?: string) => void),
  command: undefined as undefined | ((c: { name: string; args?: unknown }) => void),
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
    on: (name: string, fn: (c: { name: string; args?: unknown }) => void) => { if (name === "command") mock.command = fn; return () => {}; },
    handle: (name: string, fn: (input: unknown) => unknown) => { mock.handled[name] = fn; return () => {}; },
    kv: {
      get: async (key: string) => { const v = mock.kv.get(key); return v === undefined ? undefined : JSON.parse(v) as unknown; },
      set: async (key: string, value: unknown) => { mock.kv.set(key, JSON.stringify(value)); },
      delete: async (key: string) => { mock.kv.delete(key); },
    },
    collab: { room: mock.room, onScope: () => () => {} },
    ui: { setTitle: () => {}, openView: vi.fn(), get toast() { return mock.toast; } },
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
import { zipFile } from "@mini/bring/zip";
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
  mock.kv.clear();
  mock.toast = undefined;
  mock.kind = "workspace";
  mock.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM
    ? { scope: { key: "private", kind: "personal", label: { workspace: "Me" } }, status: "connected", close: vi.fn(), subscribe: () => () => {}, get: () => undefined, update: vi.fn() }
    : { scope: { key: "first", kind: mock.kind, label: { workspace: "team:first", project: "first" }, self: host }, status: "connected", close: vi.fn(), subscribe: () => () => {}, get: () => undefined, update: vi.fn() });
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
  let head = 10;
  const batch = vi.fn(async (ops: { op: string; id: string; value?: ScheduleEvent; ifSeq?: number }[]) => {
    for (const op of ops) if (op.ifSeq !== undefined && op.ifSeq !== (held.get(op.id)?.seq ?? 0)) throw new Error("conflict");
    for (const op of ops) { if (op.op === "del") held.delete(op.id); else if (op.value) held.set(op.id, { id: op.id, value: op.value, seq: ++head }); }
  });
  return { scope: { key, kind, label: { workspace: "team:first", project: "first" }, self: host }, status: "connected", close: vi.fn(), subscribe: () => () => {}, update: vi.fn(), get: (id: string) => held.get(id), batch, held };
};
const useRooms = (shared: ReturnType<typeof fakeRoom>, mine: ReturnType<typeof fakeRoom>) =>
  mock.room.mockImplementation(async (name: string) => (name === PRIVATE_ROOM ? mine : shared));
const file = (name: string, text: string) => new File([text], name, { type: "text/calendar" });
const picker = () => need(document.querySelector<HTMLInputElement>('[role="dialog"] input[type="file"]'), "file input");
const openImport = async () => {
  if (document.querySelector('[role="dialog"]')) return;
  await openMore();
  await act(async () => need(menuRow("Import a calendar file"), "Import").click());
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeTruthy());
};
const choose = async (...files: File[]) => {
  await openImport();
  const input = picker();
  Object.defineProperty(input, "files", { value: files, configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("Reading…"));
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
  expect([...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((b) => b.textContent?.trim())).toEqual(["Remind me 5 minutes before", "View options", "Import a calendar file", "Paste a plan…", "Ask the Agent to plan my day"]);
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
  expect(said()).toContain("2 events can be added to your schedule on this device.");
  expect(shared.batch).not.toHaveBeenCalled();
  await act(async () => { need(anyButton("Add 2 events"), "Import").click(); });
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(shared.batch).toHaveBeenCalledTimes(1);
  expect(shared.batch.mock.calls[0]?.[0]).toEqual([
    { op: "set", id: "one", ifSeq: 0, value: expect.objectContaining({ title: "Dentist", start: at(14), end: at(15) }) },
    { op: "set", id: "two", ifSeq: 0, value: expect.objectContaining({ title: "Rent", repeat: "monthly" }) },
  ]);
  await vi.waitFor(() => expect(root.querySelector(".notice")?.textContent).toContain("Added 2 events."));
});

it("keeps imported events as Only me events in a shared schedule, and writes nothing if the person cancels", async () => {
  const shared = fakeRoom("first", "workspace");
  const mine = fakeRoom("private", "personal");
  useRooms(shared, mine);
  await start();
  await choose(file("family.ics", sample()));
  await vi.waitFor(() => expect(dialog()).toBeTruthy());
  expect(said()).toContain("2 events can be added as Only me events. They stay on this device.");
  await act(() => need(anyButton("Cancel"), "Cancel").click());
  expect(dialog()).toBeNull();
  expect(mine.batch).not.toHaveBeenCalled();
  await choose(file("family.ics", sample()));
  await vi.waitFor(() => expect(anyButton("Add 2 events")).toBeTruthy());
  await act(async () => { need(anyButton("Add 2 events"), "Import").click(); });
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(mine.batch).toHaveBeenCalledTimes(1);
  expect(shared.batch).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(root.querySelector(".notice")?.textContent).toContain("Added 2 events as Only me events."));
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
  expect(said()).toContain("There is nothing new to add.");
  expect(said()).toContain("1 is already in your schedule and will be left as it is.");
  expect(said()).toContain("1 is already in your schedule and differs from the file. Nothing is overwritten");
  expect(anyButton("Add 2 events")).toBeUndefined();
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
  await act(async () => { need(anyButton("Add 1 event"), "Import").click(); });
  await vi.waitFor(() => expect(dialog()).toBeNull());
  // The words come a moment after the dialog is gone.
  await vi.waitFor(() => expect(root.querySelector(".notice")?.textContent).toContain("Added 1 event. 1 was left out."));
});

it("lets the keyboard scroll a long list of what was skipped", async () => {
  mock.kind = "personal";
  useRooms(fakeRoom("first", "personal"), fakeRoom("private", "personal"));
  await start();
  const odd = Array.from({ length: 6 }, (_, n) => ["BEGIN:VEVENT", `UID:${n}`, "DTSTART:20240213T090000Z", "DTEND:20240213T100000Z", "RRULE:FREQ=MONTHLY;BYDAY=2TU", `SUMMARY:Second Tuesday ${n}`, "END:VEVENT"]).flat();
  await choose(file("work.ics", ["BEGIN:VCALENDAR", ...odd, "END:VCALENDAR"].join("\r\n")));
  await vi.waitFor(() => expect(dialog()).toBeTruthy());
  await vi.waitFor(() => expect(anyButton("What was skipped")).toBeTruthy());
  await act(async () => { need(anyButton("What was skipped"), "What was skipped").click(); });
  expect(document.querySelector<HTMLElement>(".import-skipped")?.tabIndex).toBe(0);
});

it("refuses a file that is not a calendar or is too large, and writes nothing", async () => {
  mock.kind = "personal";
  const shared = fakeRoom("first", "personal");
  useRooms(shared, fakeRoom("private", "personal"));
  await start();
  await choose(file("logins.csv", "name,url\r\nBank,https://bank.example"));
  expect(said()).toContain("This is not a calendar file. Choose a file that ends in .ics.");
  const read = vi.fn(async () => new ArrayBuffer(8));
  await choose({ name: "huge.ics", size: 50 * 1024 * 1024, arrayBuffer: read } as unknown as File);
  await vi.waitFor(() => expect(said()).toContain(`This file is larger than ${ICS_LIMITS.bytes / (1024 * 1024)} MB.`));
  // A 50 MB file is turned away by its size: it is never read.
  expect(read).not.toHaveBeenCalled();
  expect([...document.querySelectorAll("button")].some((b) => /^Add /.test(b.textContent ?? ""))).toBe(false);
  expect(shared.batch).not.toHaveBeenCalled();
});

it("says how many were imported when only some could be saved", async () => {
  mock.kind = "personal";
  const shared = fakeRoom("first", "personal");
  shared.batch.mockImplementation(async (ops) => {
    const first = need(ops[0], "first op");
    if (first.value) shared.held.set(first.id, { id: first.id, value: first.value, seq: 1 });
    throw new Error("The schedule is full.");
  });
  useRooms(shared, fakeRoom("private", "personal"));
  await start();
  await choose(file("family.ics", sample()));
  await vi.waitFor(() => expect(anyButton("Add 2 events")).toBeTruthy());
  await act(async () => { need(anyButton("Add 2 events"), "Import").click(); });
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await vi.waitFor(() => expect(root.querySelector(".notice")?.textContent).toContain("1 of 2 events was added. The rest could not be saved: The schedule is full."));
});

it("takes an import back from the message right after it, and leaves an event that changed since", async () => {
  mock.kind = "personal";
  const toasts: [string, string | undefined][] = [];
  mock.toast = (text, action) => { toasts.push([text, action]); };
  const shared = fakeRoom("first", "personal");
  useRooms(shared, fakeRoom("private", "personal"));
  await start();
  await choose(file("family.ics", sample()));
  await act(async () => { need(anyButton("Add 2 events"), "Add").click(); });
  await vi.waitFor(() => expect(toasts).toEqual([["Added 2 events.", "Take them back"]]));
  const one = need(shared.held.get("one"), "one");
  shared.held.set("one", { ...one, seq: one.seq + 100 });
  await act(async () => { mock.command?.({ name: "toast.action", args: { action: "Take them back" } }); });
  await vi.waitFor(() => expect(toasts[1]?.[0]).toBe("Took back 1 event. 1 event stays, because it changed since the import."));
  expect([...shared.held.keys()]).toEqual(["one"]);
  expect(mock.kv.size).toBe(0);
});

it("takes the last import back later, from the import window", async () => {
  const shared = fakeRoom("first", "workspace"), mine = fakeRoom("private", "personal", [{ id: "own", seq: 2, value: ev({ title: "Mine" }) }]);
  useRooms(shared, mine);
  await start();
  await choose(file("family.ics", sample()));
  await act(async () => { need(anyButton("Add 2 events"), "Add").click(); });
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await openImport();
  await vi.waitFor(() => expect(said()).toContain("Last import: 2 events from family, "));
  await act(async () => { need(anyButton("Take them back"), "Take back").click(); });
  await vi.waitFor(() => expect(root.querySelector(".notice")?.textContent).toContain("Took back 2 events."));
  expect([...mine.held.keys()]).toEqual(["own"]);
  expect(shared.batch).not.toHaveBeenCalled();
  await openImport();
  await act(async () => { await Promise.resolve(); });
  expect(said()).not.toContain("Last import");
});

it("shows the day of the first event still to come, else of the latest one", () => {
  const day = 86_400_000, e = (id: string, start: number) => ({ id, value: ev({ start, end: start + 3_600_000 }) });
  expect(dayToShow([e("c", at(9) + 9 * day), e("a", at(9) - 30 * day), e("b", at(9) + 3 * day)], at(9, 30))).toBe(at(9) + 3 * day);
  expect(dayToShow([e("a", at(9) - 30 * day), e("b", at(9) - 2 * day)], at(9, 30))).toBe(at(9) - 2 * day);
  expect(dayToShow([], at(9, 30))).toBeNull();
});

it("keeps the way back when it is asked for before the schedule has opened", async () => {
  mock.kind = "personal";
  const toasts: string[] = [];
  mock.toast = (text) => { toasts.push(text); };
  const shared = fakeRoom("first", "personal");
  useRooms(shared, fakeRoom("private", "personal"));
  await start();
  await choose(file("family.ics", sample()));
  await act(async () => { need(anyButton("Add 2 events"), "Add").click(); });
  await vi.waitFor(() => expect(toasts).toEqual(["Added 2 events."]));
  const held = new Map(shared.held);
  shared.status = "loading";
  shared.held.clear();
  await act(async () => { mock.command?.({ name: "toast.action", args: { action: "Take them back" } }); });
  await vi.waitFor(() => expect(root.querySelector(".notice")?.textContent).toContain("Your schedule is still opening."));
  shared.status = "live";
  for (const [id, e] of held) shared.held.set(id, e);
  await act(async () => { mock.command?.({ name: "toast.action", args: { action: "Take them back" } }); });
  await vi.waitFor(() => expect(toasts[1]).toBe("Took back 2 events."));
});

it("lets the person choose calendars of a ZIP, and leaves out what is over unless they ask for everything", async () => {
  mock.kind = "personal";
  const shared = fakeRoom("first", "personal");
  useRooms(shared, fakeRoom("private", "personal"));
  const old = Array.from({ length: 30 }, (_, i) => ({ id: `old-${i}`, value: ev({ title: `Old ${i}`, start: at(9) - (i + 1) * 86_400_000, end: at(10) - (i + 1) * 86_400_000 }) }));
  const zip = zipFile([
    ["Takeout/Calendar/Work_abc123@group.calendar.google.com.ics", toIcs([...old, { id: "w", value: ev({ title: "Work" }) }], { now: at(9) })],
    ["Takeout/Calendar/Family.ics", toIcs([{ id: "f", value: ev({ title: "Dinner", start: at(19), end: at(20) }) }], { now: at(9) })],
    ["Takeout/archive_browser.html", "<script>alert(1)</script>"],
  ]);
  await start();
  await choose(new File([zip], "takeout.zip", { type: "application/zip" }));
  const box = (name: string) => need([...document.querySelectorAll<HTMLLabelElement>(".import-cals label")].find((l) => l.textContent?.startsWith(name)), name);
  await vi.waitFor(() => expect(box("Work").textContent).toBe("Work31 events"));
  expect(said()).toContain("30 events from before today stay out.");
  expect(anyButton("Add 2 events")).toBeTruthy();
  await act(async () => { need(anyButton("Everything"), "Everything").click(); });
  expect(anyButton("Add 32 events")).toBeTruthy();
  await act(async () => { need(box("Work").querySelector("input"), "box").click(); });
  await act(async () => { need(anyButton("Add 1 event"), "Add").click(); });
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect([...shared.held.keys()]).toEqual(["f"]);
});

it("shows how far a long import is, and does not count its own events against the room there is", async () => {
  mock.kind = "personal";
  const shared = fakeRoom("first", "personal");
  const { batch } = shared;
  let go: () => void = () => {};
  shared.batch = vi.fn(async (ops) => { await batch(ops); await new Promise<void>((r) => { go = r; }); }) as typeof batch;
  useRooms(shared, fakeRoom("private", "personal"));
  await start();
  const many = Array.from({ length: 1990 }, (_, i) => ({ id: `n${i}`, value: ev({ title: `N ${i}` }) }));
  await choose(file("big.ics", toIcs(many, { now: at(9) })));
  await act(async () => { need(anyButton("Add 1,990 events"), "Add").click(); });
  mock.shared = many.slice(0, 50).map((e) => ({ ...e, seq: 1 }));
  await act(async () => { go(); });
  // The kit says it in words once the work has run for three seconds.
  await vi.waitFor(() => expect(said()).toContain("Adding 50 of 1,990…"), 5000);
  expect(said()).not.toContain("A schedule holds");
});

it("asks which way round the dates of a table are, only when the file does not say", async () => {
  mock.kind = "personal";
  const shared = fakeRoom("first", "personal");
  useRooms(shared, fakeRoom("private", "personal"));
  await start();
  await choose(file("outlook.csv", "Subject,Start Date,Start Time,End Date,End Time,All day event\r\nTrip,03/04/2024,9:00 AM,03/04/2024,10:00 AM,False\r\n"));
  expect(said()).toContain("03/04/2024 is read as");
  await act(async () => { need(anyButton("Day first"), "Day first").click(); });
  await act(async () => { need(anyButton("Add 1 event"), "Add").click(); });
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect([...shared.held.values()][0]?.value.start).toBe(new Date(2024, 3, 3, 9).getTime());
});

it("asks which events to export only when some are over", async () => {
  mock.kind = "personal";
  mock.shared = [{ id: "a", seq: 1, value: ev({ title: "Coming" }) }, { id: "b", seq: 1, value: ev({ title: "Over", start: at(9) - 86_400_000, end: at(10) - 86_400_000 }) }];
  const blobs: Blob[] = [];
  const create = vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:fixture"; });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    await start();
    await openMore();
    await act(async () => need(menuRow("Export to a calendar file"), "Export").click());
    expect(anyButton("Export 2 events")).toBeTruthy();
    await act(async () => { need(anyButton("From today on"), "From today on").click(); });
    await act(async () => { need(anyButton("Export 1 event"), "Export").click(); });
    const text = await need(blobs[0], "file").text();
    expect(text).toContain("SUMMARY:Coming");
    expect(text).not.toContain("SUMMARY:Over");
    expect(dialog()).toBeNull();
  } finally { create.mockRestore(); click.mockRestore(); }
});
