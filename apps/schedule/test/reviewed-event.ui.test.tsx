// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { CollabEntry } from "@mini/types";
import type { CollabRoom } from "@mini/sdk";
import type { ScheduleEvent } from "../src/model";
import { standInRoom } from "./standInRoom";

const fixture = vi.hoisted(() => ({ room: vi.fn(), entries: [] as CollabEntry<ScheduleEvent>[] }));
vi.mock("@mini/sdk", async load => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    context: { account: "fixture", workspace: "team:fixture" },
    collab: { room: (...asked: unknown[]) => standInRoom(fixture.room(...asked)), onScope: () => () => {} },
    ui: { setTitle() {} }, activeInterval: () => () => {}, cap: async () => ({}),
  },
}));
vi.mock("@mini/kit", async load => ({
  ...await load<typeof import("@mini/kit")>(),
  useCollabRoom: (room: { name?: string } | null) => ({
    entries: room?.name === "schedule" ? fixture.entries : [], peers: [], readOnly: false, status: "connected",
  }),
  CollabStatusPill: () => null,
}));
import { App } from "../src/App";
import { addDays, atMinute, dayKey, startOfDay } from "../src/model";

const need = <T,>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`Missing ${what}`);
  return v;
};

const root = document.createElement("div");
const selected = () => root.querySelector<HTMLInputElement>('[placeholder="What is it?"]');
const titleField = () => need(selected(), "title field");
const button = (name: string) => need([...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === name), `${name} button`);
const choose = (name: string) => act(() => { button(name).click(); });
const openEvent = (title: string) => act(() => { need(root.querySelector<HTMLButtonElement>(`button.ev-body[aria-label^="${title},"]`), `${title} event`).click(); });
const fill = (value: string) => act(() => {
  const input = titleField(); input.value = value; input.dispatchEvent(new Event("input", { bubbles: true }));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); fixture.entries = []; fixture.room.mockReset(); });

it("does not duplicate a Schedule event after its create was recorded but the reply was lost", async () => {
  const update = vi.fn(async (id: string, value: ScheduleEvent) => {
    fixture.entries = [...fixture.entries, { id, value, seq: 1, by: "fixture", at: Date.now() }];
    if (fixture.entries.length === 1) throw new Error("Fixture reply lost.");
  });
  const privateUpdate = vi.fn(async () => {});
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: "connected",
    close() {}, update: name === "schedule" ? update : privateUpdate,
    get: (id: string) => name === "schedule" ? fixture.entries.find(e => e.id === id) : undefined,
  }));
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(button("New event")?.disabled).toBe(false));
  await choose("New event");
  await fill("One reviewed team event");
  await choose("Create event");
  await vi.waitFor(() => expect(root.textContent).toContain("Fixture reply lost."));
  await choose("Only me");
  await choose("Create event");
  expect(privateUpdate).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(root.textContent).toContain("original audience"));
  await choose("Everyone here");
  await choose("Create event");
  await vi.waitFor(() => expect(selected()).toBeNull());
  expect(update).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ title: "One reviewed team event" }), { ifSeq: 0 });
  expect(fixture.entries).toHaveLength(1);
});

it.each([
  ["Day", "Next day", 1],
  ["Week", "Next week", 7],
  ["Agenda", "Previous week", -7],
] as const)("starts a new %s event in the period shown", async (view, navigation, shift) => {
  const now = +new Date(2030, 0, 9, 10, 17);
  const today = startOfDay(now);
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const update = vi.fn(async (_id: string, _value: ScheduleEvent) => {});
  const privateUpdate = vi.fn();
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: "live",
    close() {}, update: name === "schedule" ? update : privateUpdate, get: () => undefined,
  }));
  const dateField = () => titleField().form?.querySelector<HTMLInputElement>('input[type="date"]');
  document.body.append(root);
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(button("New event")?.disabled).toBe(false));
    await choose(view);
    await act(() => need(root.querySelector<HTMLButtonElement>(`button[aria-label="${navigation}"]`), `${navigation} button`).click());
    await choose("New event");
    const intendedDay = addDays(today, shift);
    const shown = dateField()?.value;
    expect(update).not.toHaveBeenCalled();
    expect(privateUpdate).not.toHaveBeenCalled();
    await fill("Reviewed calendar date");
    await choose("Create event");
    await vi.waitFor(() => expect(selected()).toBeNull());
    expect({
      date: shown,
      payload: update.mock.calls.map(([, event]) => [event.title, event.start, event.end]),
    }).toEqual({
      date: dayKey(intendedDay),
      payload: [["Reviewed calendar date", atMinute(intendedDay, 9 * 60), atMinute(intendedDay, 10 * 60)]],
    });
    expect(privateUpdate).not.toHaveBeenCalled();

    await choose("Today");
    await choose("New event");
    expect(dateField()?.value).toBe(dayKey(today));
    expect(update).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }
});

it("keeps a queued team event unconfirmed until the original revision syncs", async () => {
  const update = vi.fn(async (id: string, value: ScheduleEvent) => {
    const pending: CollabEntry<ScheduleEvent> = { id, value, seq: 0.5, by: "fixture", at: Date.now(), pending: true };
    fixture.entries = [pending];
    return pending;
  });
  const privateUpdate = vi.fn();
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: "offline",
    close() {}, update: name === "schedule" ? update : privateUpdate,
    get: (id: string) => name === "schedule" ? fixture.entries.find(e => e.id === id) : undefined,
  }));
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(button("New event")?.disabled).toBe(false));
  await choose("New event");
  await fill("A team review waiting to sync");
  await choose("Create event");

  await vi.waitFor(() => expect(root.textContent).toContain("The event is queued for syncing and has not been confirmed."));
  expect(titleField().value).toBe("A team review waiting to sync");
  expect(update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ title: "A team review waiting to sync" }), { ifSeq: 0 });
  await choose("Create event");
  expect(update).toHaveBeenCalledTimes(1);
  expect(titleField().value).toBe("A team review waiting to sync");
  await choose("Only me");
  await choose("Create event");
  expect(privateUpdate).not.toHaveBeenCalled();

  const { pending: _pending, ...original } = need(fixture.entries[0], "first entry");
  fixture.entries = [{ ...original, seq: 1 }];
  await choose("Everyone here");
  await choose("Create event");
  await vi.waitFor(() => expect(selected()).toBeNull());
  expect(update).toHaveBeenCalledTimes(1);
  expect(privateUpdate).not.toHaveBeenCalled();
});

it.each([true, false])("only closes the existing team event editor for a confirmed update (pending: %s)", async pending => {
  const start = new Date(); start.setHours(11, 0, 0, 0);
  const original: CollabEntry<ScheduleEvent> = {
    id: "scheduled-review", seq: 12, at: +start, by: "fixture",
    value: { title: "Team review", kind: "meeting", start: +start, end: +start + 3600000,
      host: { id: "fixture", name: "Fixture" }, attendees: [] },
  };
  fixture.entries = [original];
  const title = "Team review with the revised agenda";
  const update = vi.fn(async (id: string, value: ScheduleEvent) => {
    const next: CollabEntry<ScheduleEvent> = { ...original, id, value, seq: pending ? 12.5 : 13,
      ...(pending ? { pending: true as const } : {}) };
    fixture.entries = [next];
    return next;
  });
  const privateUpdate = vi.fn();
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: pending ? "offline" : "live",
    close() {}, update: name === "schedule" ? update : privateUpdate,
    get: (id: string) => name === "schedule" ? fixture.entries.find(e => e.id === id) : undefined,
  }));
  document.body.append(root);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector(".ev-body")).not.toBeNull());
  await openEvent(original.value.title);
  await fill(title);
  await choose("Save");
  expect(update).toHaveBeenCalledExactlyOnceWith(original.id, expect.objectContaining({ title }), { ifSeq: 12 });

  if (pending) {
    await vi.waitFor(() => expect(root.textContent).not.toContain("Saving…"));
    expect(selected(), "Queueing an edit is not confirmation, so keep the editor open").not.toBeNull();
    expect(titleField().value).toBe(title);
    expect(root.textContent).toContain("The event change is queued for syncing and has not been confirmed.");
    await choose("Save");
    await vi.waitFor(() => expect(root.textContent).toContain("Look at it again"));
    expect(update).toHaveBeenCalledTimes(1);
    expect(titleField().value).toBe(title);
    await choose("Cancel");
    const { pending: _pending, ...recorded } = need(fixture.entries[0], "first entry");
    fixture.entries = [{ ...recorded, seq: 13 }];
    await act(() => render(<App />, root));
    await openEvent(title);
    expect(titleField().value).toBe(title);
    expect(update).toHaveBeenCalledTimes(1);
  } else {
    await vi.waitFor(() => expect(selected()).toBeNull());
  }
  expect(privateUpdate).not.toHaveBeenCalled();
});

it.each([true, false])("only closes the recurring deletion editor for a confirmed occurrence skip (pending: %s)", async pending => {
  const start = new Date(); start.setHours(11, 0, 0, 0);
  const day = dayKey(+start);
  const original: CollabEntry<ScheduleEvent> = {
    id: "team-review-series", seq: 12, at: +start, by: "fixture",
    value: { title: "Recurring team review", kind: "meeting", start: +start, end: +start + 3600000,
      host: { id: "fixture", name: "Fixture" }, attendees: [], repeat: "daily" },
  };
  fixture.entries = [original];
  const update = vi.fn(async (id: string, value: ScheduleEvent) => {
    const next: CollabEntry<ScheduleEvent> = { ...original, id, value, seq: pending ? 12.5 : 13,
      ...(pending ? { pending: true as const } : {}) };
    fixture.entries = [next];
    return next;
  });
  const remove = vi.fn();
  const privateUpdate = vi.fn();
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: pending ? "offline" : "live",
    close() {}, update: name === "schedule" ? update : privateUpdate, remove,
    get: (id: string) => name === "schedule" ? fixture.entries.find(e => e.id === id) : undefined,
  }));
  document.body.append(root);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector(".ev-body")).not.toBeNull());
  await choose("Day");
  await openEvent(original.value.title);
  await choose("Delete");
  const skip = button("This one");
  await act(() => { skip.click(); skip.click(); });
  expect(update).toHaveBeenCalledExactlyOnceWith(original.id, { ...original.value, skipped: [day] }, { ifSeq: 12 });

  if (pending) {
    await vi.waitFor(() => expect(root.textContent).not.toContain("Deleting…"));
    expect(selected(), "A queued occurrence deletion is not confirmation").not.toBeNull();
    expect(titleField().value).toBe(original.value.title);
    expect(root.textContent).toContain("This date’s deletion is queued for syncing and has not been confirmed.");
    expect(root.textContent).toContain("Closing the editor does not cancel it.");
    await choose("Delete");
    await choose("This one");
    await vi.waitFor(() => expect(root.textContent).toContain("Look at it again"));
    await choose("Cancel");
    const { pending: _pending, ...recorded } = need(fixture.entries[0], "first entry");
    fixture.entries = [{ ...recorded, seq: 13 }];
    await act(() => render(<App />, root));
  }
  await vi.waitFor(() => expect(selected()).toBeNull());
  expect(root.querySelector(".ev-body")).toBeNull();
  await act(() => need(root.querySelector<HTMLButtonElement>('button[aria-label="Next day"]'), "Next day button").click());
  await vi.waitFor(() => expect(root.querySelector(".ev-body")?.getAttribute("aria-label")).toContain(original.value.title));
  expect(update).toHaveBeenCalledTimes(1);
  expect(remove).not.toHaveBeenCalled();
  expect(privateUpdate).not.toHaveBeenCalled();
});

it.each([
  ["event", true], ["event", false], ["series", true], ["series", false],
] as const)("waits for the exact whole %s deletion (queued: %s)", async (kind, queued) => {
  const start = new Date(); start.setHours(11, 0, 0, 0);
  const recurring = kind === "series";
  const original: CollabEntry<ScheduleEvent> = {
    id: "delete-review", seq: 12, at: +start, by: "fixture",
    value: { title: "Design review to remove", kind: "meeting", start: +start, end: +start + 3600000,
      host: { id: "fixture", name: "Fixture" }, attendees: [], ...(recurring ? { repeat: "daily" as const } : {}) },
  };
  const other = { ...original, id: "unrelated", seq: 13, value: { ...original.value, title: "Keep this event" } };
  fixture.entries = [original, other];
  const update = vi.fn();
  const remove = vi.fn(async (_id: string, _expected: { ifSeq?: number }) => {
    // The SDK hides even an optimistic tombstone; lookup absence is not a Portal receipt.
    fixture.entries = [other];
  });
  const batch: CollabRoom<ScheduleEvent, never>["batch"] = async ([op], receipt) => {
    if (op?.op !== "del") throw new Error("Expected exactly the reviewed deletion.");
    await remove(op.id, { ifSeq: op.ifSeq });
    if (!queued) receipt?.onApplied?.(0, 14);
  };
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: queued ? "offline" : "live",
    close() {}, update, remove, batch,
    get: (id: string) => name === "schedule" ? fixture.entries.find(e => e.id === id) : undefined,
  }));
  document.body.append(root);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector(".ev-body")).not.toBeNull());
  await openEvent(original.value.title);
  const confirmLabel = recurring ? "All of them" : "Delete";
  await choose("Delete");
  const confirm = button(confirmLabel);
  await act(() => { confirm.click(); confirm.click(); });
  expect(remove).toHaveBeenCalledExactlyOnceWith(original.id, { ifSeq: original.seq });
  await vi.waitFor(() => expect(root.textContent).not.toContain("Deleting…"));
  if (queued) {
    expect(selected(), "An optimistic disappearance is not a confirmed whole deletion").not.toBeNull();
    expect(titleField().value).toBe(original.value.title);
    expect(root.textContent).toContain("The deletion has not been confirmed. It may still sync.");
    expect(root.textContent).toContain("Closing the editor does not cancel it.");
    await choose("Delete");
    await choose(confirmLabel);
    await vi.waitFor(() => expect(root.textContent).toContain("Look at it again"));
    expect(remove).toHaveBeenCalledTimes(1);
    await choose("Cancel");
  }
  expect(selected()).toBeNull();
  expect(root.textContent).not.toContain(original.value.title);
  expect(root.textContent).toContain(other.value.title);
  expect(fixture.entries).toEqual([other]);
  expect(update).not.toHaveBeenCalled();
});

it.each(["append", "replace"] as const)("uses the exact attendee identities on a Schedule People %s", async action => {
  const start = new Date(); start.setHours(11, 0, 0, 0);
  const attendees = [
    { id: "sam-a", name: "Sam" }, { id: "sam-b", name: "Sam" }, { id: "jane", name: "Doe, Jane" },
  ];
  const original: CollabEntry<ScheduleEvent> = {
    id: "people-review", seq: 12, at: +start, by: "fixture",
    value: { title: "Team review attendees", kind: "meeting", start: +start, end: +start + 3600000,
      host: { id: "fixture", name: "Fixture" }, attendees },
  };
  fixture.entries = [original];
  const update = vi.fn(async () => {});
  const privateUpdate = vi.fn();
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: "live",
    close() {}, update: name === "schedule" ? update : privateUpdate,
    get: (id: string) => name === "schedule" && id === original.id ? original : undefined,
  }));
  document.body.append(root);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector(".ev-body")).not.toBeNull());
  await openEvent(original.value.title);
  const field = need(root.querySelector<HTMLInputElement>('input[name="schedule-people"]'), "people field");
  expect(field.value).toBe("Sam, Sam, Doe, Jane");
  await act(() => {
    field.value = action === "append" ? `${field.value}, Lila Mark, Sam` : "Lila Mark";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await choose("Save");
  const added = { id: "name:lila mark", name: "Lila Mark" };
  const expected = action === "append" ? [...attendees, added] : [added];
  expect(update).toHaveBeenCalledExactlyOnceWith(original.id, expect.objectContaining({ attendees: expected }), { ifSeq: 12 });
  expect(privateUpdate).not.toHaveBeenCalled();
});

it("leaves both copies alone when the new Schedule audience already has that event", async () => {
  const start = new Date(); start.setHours(11, 0, 0, 0);
  const original: CollabEntry<ScheduleEvent> = {
    id: "move-event", seq: 12, at: +start, by: "fixture",
    value: { title: "Reviewed team event", kind: "meeting", start: +start, end: +start + 3600000,
      host: { id: "fixture", name: "Fixture" }, attendees: [] },
  };
  const destination = { ...original, seq: 22, value: { ...original.value, notes: "Private copy, keep my changes" } };
  fixture.entries = [original];
  const update = vi.fn(async () => {});
  const remove = vi.fn(async () => {});
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: "connected",
    close() {}, update, remove,
    get: (id: string) => id === original.id ? (name === "schedule" ? original : destination) : undefined,
  }));
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector(".ev-body")).not.toBeNull());
  await openEvent("Reviewed team event");
  await choose("Only me");
  await choose("Save");
  expect(update).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(root.textContent).toContain("already has a copy"));
  expect(titleField().value).toBe("Reviewed team event");
});

it.each(["missing", "confirmed", "queued"] as const)("checks the exact source removal when moving a Schedule event (%s)", async outcome => {
  const start = new Date(); start.setHours(11, 0, 0, 0);
  const original: CollabEntry<ScheduleEvent> = {
    id: "move-review", seq: 12, at: +start, by: "fixture",
    value: { title: "Move this event", kind: "meeting", start: +start, end: +start + 3600000,
      host: { id: "fixture", name: "Fixture" }, attendees: [] },
  };
  fixture.entries = [original];
  let copy: CollabEntry<ScheduleEvent> | undefined;
  const update = vi.fn(async (id: string, value: ScheduleEvent) => {
    const committed = { ...original, id, value, seq: 23 };
    if (outcome !== "missing") copy = committed;
    return committed;
  });
  let source: CollabEntry<ScheduleEvent> | undefined = original;
  const remove = vi.fn(async (_id: string, _expected: { ifSeq?: number }) => {
    source = undefined; // SDK hides a deletion optimistically whether or not it is numbered.
    fixture.entries = [];
  });
  const batch: CollabRoom<ScheduleEvent, never>["batch"] = async ([op], receipt) => {
    if (op?.op !== "del") throw new Error("Expected just the original event removal.");
    await remove(op.id, { ifSeq: op.ifSeq });
    if (outcome === "confirmed") receipt?.onApplied?.(0, 13);
  };
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: "connected",
    close() {}, update, remove, batch,
    get: (id: string) => id === original.id ? (name === "schedule" ? source : copy) : undefined,
  }));
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector(".ev-body")).not.toBeNull());
  await openEvent("Move this event");
  await choose("Only me");
  await choose("Save");
  expect(update).toHaveBeenCalledExactlyOnceWith(original.id, expect.objectContaining({ title: original.value.title }), { ifSeq: 0 });
  if (outcome === "confirmed") {
    await vi.waitFor(() => expect(selected()).toBeNull());
    expect(remove).toHaveBeenCalledExactlyOnceWith(original.id, { ifSeq: 12 });
  } else if (outcome === "queued") {
    await vi.waitFor(() => expect(root.textContent).not.toContain("Saving…"));
    expect(selected(), "An unconfirmed original removal is not a completed move").not.toBeNull();
    expect(titleField().value).toBe("Move this event");
    expect(root.textContent).toContain("The new copy was saved, but removal from the original calendar is not confirmed.");
    expect(root.textContent).toContain("Closing the editor does not cancel it.");
    const savedCopy = copy;
    expect(savedCopy?.seq).toBe(23);
    await choose("Save");
    await vi.waitFor(() => expect(root.textContent).toContain("Look at it again"));
    expect(remove).toHaveBeenCalledExactlyOnceWith(original.id, { ifSeq: 12 });
    expect(update).toHaveBeenCalledTimes(1);
    expect(copy).toBe(savedCopy);
  } else {
    expect(remove).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(root.textContent).toContain("original event was kept"));
    expect(titleField().value).toBe(original.value.title);
  }
});

it.each(["save", "skip", "remove"] as const)("requires a fresh review after a teammate changes the event before %s", async action => {
  const start = new Date(); start.setHours(11, 0, 0, 0);
  const original: CollabEntry<ScheduleEvent> = {
    id: "fixture-event", seq: 10, by: "a", at: +start,
    value: { title: "First version", kind: "meeting", start: +start, end: +start + 3600000,
      host: { id: "a", name: "Author" }, attendees: [], repeat: "daily" },
  };
  const next = { ...original, seq: 11, by: "b", value: { ...original.value, title: "Teammate changed it", notes: "Keep this note" } };
  fixture.entries = [original];
  const update = vi.fn(async () => {});
  const remove = vi.fn(async (_id: string, _expected: { ifSeq?: number }) => {});
  const batch: CollabRoom<ScheduleEvent, never>["batch"] = async ([op], receipt) => {
    if (op?.op !== "del") throw new Error("Expected the reviewed event removal.");
    await remove(op.id, { ifSeq: op.ifSeq });
    receipt?.onApplied?.(0, 12);
  };
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: "connected",
    close() {}, update, remove, batch, get: (id: string) => fixture.entries.find(e => e.id === id),
  }));
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector(".ev-body")).not.toBeNull());
  await openEvent("First version");
  const day = titleField().closest("form")?.querySelector<HTMLInputElement>('input[type="date"]')?.value;
  expect(titleField().value).toBe("First version");
  if (action === "save") await fill("Original reviewed draft");
  else await choose("Delete");
  fixture.entries = [next];
  await act(async () => { render(<App />, root); });
  await choose(action === "save" ? "Save" : action === "skip" ? "This one" : "All of them");
  expect(update).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(root.textContent).toContain("Look at it again"));
  if (action === "save") expect(titleField().value).toBe("Original reviewed draft");
  await choose("Cancel");
  await openEvent("Teammate changed it");
  if (action === "save") { await fill("New reviewed draft"); await choose("Save"); }
  else { await choose("Delete"); await choose(action === "skip" ? "This one" : "All of them"); }
  if (action === "remove") expect(remove).toHaveBeenCalledExactlyOnceWith("fixture-event", { ifSeq: 11 });
  else expect(update).toHaveBeenCalledExactlyOnceWith("fixture-event", expect.objectContaining(action === "save"
    ? { title: "New reviewed draft", notes: "Keep this note" } : { title: "Teammate changed it", skipped: [day ?? dayKey(+start)] }), { ifSeq: 11 });
});

it.each(["keyboard", "drag", "resize"] as const)("does not overwrite a teammate's event edit on a stale %s", async gesture => {
  const start = new Date(); start.setHours(11, 0, 0, 0);
  const original: CollabEntry<ScheduleEvent> = {
    id: "fixture-grid-event", seq: 10, by: "a", at: +start,
    value: { title: "Reviewed grid event", kind: "meeting", start: +start, end: +start + 3600000,
      host: { id: "a", name: "Author" }, attendees: [] },
  };
  const edited = { ...original, seq: 11, by: "b", value: { ...original.value, title: "Updated grid event", notes: "Keep teammate notes" } };
  fixture.entries = [original];
  let live = original;
  const update = vi.fn(async () => {});
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: "connected",
    close() {}, update, get: (id: string) => id === live.id ? live : undefined,
  }));
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector(".ev-body")).not.toBeNull());
  const eventButton = () => need(root.querySelector<HTMLButtonElement>(".ev-body"), "event button");
  const nudge = () => eventButton().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
  if (gesture !== "keyboard") {
    need(root.querySelector<HTMLElement>(".cols"), "day columns").getBoundingClientRect = () => new DOMRect(0, 0, 700, 1344);
    const day = Math.round((+start - +new Date(start.getFullYear(), start.getMonth(), start.getDate())) / 3600000);
    const x = 350, y = (gesture === "drag" ? day : day + 1) * 56;
    const handle = gesture === "drag" ? eventButton() : need(root.querySelector<HTMLElement>(".ev-grip"), "event grip");
    await act(() => {
      handle.dispatchEvent(new PointerEvent("pointerdown", { clientX: x, clientY: y, button: 0, bubbles: true }));
    });
    await act(() => { window.dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y + 28 })); });
    expect(root.querySelector(".ev.dragging")).not.toBeNull();
  }
  live = edited;
  if (gesture === "keyboard") await act(() => { nudge(); });
  else {
    fixture.entries = [edited];
    await act(() => { render(<App />, root); });
    await act(() => { window.dispatchEvent(new PointerEvent("pointerup")); });
  }
  expect(update).not.toHaveBeenCalled();
  expect(root.textContent).toContain("Look at it again");
  fixture.entries = [edited];
  await act(() => { render(<App />, root); });
  await act(() => { nudge(); });
  expect(update).toHaveBeenCalledExactlyOnceWith(original.id, expect.objectContaining({
    title: edited.value.title, notes: edited.value.notes, start: +start + 15 * 60000,
  }), { ifSeq: edited.seq });
});

it("leaves composed and already-handled shortcuts alone before a deliberate keyboard move", async () => {
  const start = new Date(); start.setHours(11, 0, 0, 0);
  const entry: CollabEntry<ScheduleEvent> = {
    id: "keyboard-event", seq: 6, by: "a", at: +start,
    value: { title: "Keyboard event", kind: "meeting", start: +start, end: +start + 3600000,
      host: { id: "a", name: "Author" }, attendees: [] },
  };
  fixture.entries = [entry];
  const update = vi.fn(async () => {});
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: "connected",
    close() {}, update, get: (id: string) => id === entry.id ? entry : undefined,
  }));
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector(".ev-body")).not.toBeNull());
  const control = root.querySelector(".ev-body") as HTMLButtonElement;
  control.focus();
  const shortcut = (init: KeyboardEventInit = {}) =>
    new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true, ...init });
  const composing = shortcut({ isComposing: true, shiftKey: true });
  const legacyComposition = shortcut();
  Object.defineProperty(legacyComposition, "keyCode", { value: 229 });
  const handled = shortcut();
  handled.preventDefault();
  await act(() => { for (const key of [composing, legacyComposition, handled]) control.dispatchEvent(key); });
  expect(update).not.toHaveBeenCalled();
  expect(composing.defaultPrevented).toBe(false);
  expect(legacyComposition.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(control);

  const fresh = shortcut();
  await act(() => { control.dispatchEvent(fresh); });
  expect(fresh.defaultPrevented).toBe(true);
  expect(update).toHaveBeenCalledExactlyOnceWith(entry.id, { ...entry.value, start: +start + 15 * 60000,
    end: entry.value.end + 15 * 60000 }, { ifSeq: entry.seq });
});

it.each(["title", "date", "end time", "start time", "length", "all day"] as const)("uses the intended times when changing a multi-day event's %s", async field => {
  const start = new Date(); start.setHours(11, 0, 23, 0);
  const end = new Date(start); end.setDate(end.getDate() + 2); end.setHours(15, 30, 42, 0);
  const original: CollabEntry<ScheduleEvent> = {
    id: "multi-day-event", seq: 10, by: "a", at: +start,
    value: { title: "Three-day gathering", kind: "meeting", start: +start, end: +end,
      host: { id: "a", name: "Author" }, attendees: [] },
  };
  fixture.entries = [original];
  const update = vi.fn(async (_id: string, _value: ScheduleEvent) => {});
  fixture.room.mockImplementation(async (name: string) => ({
    name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: "connected",
    close() {}, update, get: (id: string) => fixture.entries.find(e => e.id === id),
  }));
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector(".ev-body")).not.toBeNull());
  await openEvent(original.value.title);
  if (field === "title") {
    await fill("Corrected gathering title");
  } else if (field === "length") {
    await act(() => { root.querySelector<HTMLButtonElement>('.lengths [aria-label="1 hr"]')?.click(); });
  } else if (field === "all day") {
    await act(() => { root.querySelector<HTMLInputElement>('.when-lines input[type="checkbox"]')?.click(); });
  } else {
    const input = field === "date"
      ? root.querySelector<HTMLInputElement>('.when-row input[type="date"]')
      : [...root.querySelectorAll<HTMLInputElement>('.when-row input[type="time"]')].at(field === "start time" ? 0 : -1);
    if (!input) throw new Error("Missing event timing field");
    await act(() => {
      input.value = field === "date" ? "2027-03-13" : field === "start time" ? "10:00" : "16:00";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  const endHint = root.querySelector(".when-row")?.textContent;
  await choose("Save");
  if (field === "date") {
    expect(update).toHaveBeenCalledExactlyOnceWith(original.id, {
      ...original.value,
      start: +new Date(2027, 2, 13, 11, 0, 23),
      end: +new Date(2027, 2, 15, 15, 30, 42),
    }, { ifSeq: 10 });
    expect(endHint).toContain(`Ends on ${new Date(2027, 2, 15).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}`);
  } else if (field === "end time") {
    expect(update).toHaveBeenCalledExactlyOnceWith(original.id, expect.objectContaining({ end: expect.any(Number) }), { ifSeq: 10 });
    const saved = new Date(update.mock.calls[0]?.[1]?.end ?? NaN);
    expect([saved.getHours(), saved.getMinutes()]).toEqual([16, 0]);
    // It still ends two days on, as it did.
    expect(saved.toDateString()).toBe(end.toDateString());
  } else if (field === "start time") {
    const saved = update.mock.calls[0]?.[1];
    expect(new Date(saved?.start ?? NaN).getHours()).toBe(10);
    expect(saved?.end).toBe(+end);
  } else if (field === "length") {
    const saved = update.mock.calls[0]?.[1], day = new Date(+start);
    expect([saved?.start, saved?.end]).toEqual([day.setHours(11, 0, 0, 0), day.setHours(12, 0, 0, 0)]);
  } else if (field === "all day") {
    const saved = update.mock.calls[0]?.[1], day = (n: number) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + n).getTime();
    expect([saved?.start, saved?.end]).toEqual([day(0), day(3)]);
  } else {
    expect(update).toHaveBeenCalledExactlyOnceWith(original.id,
      { ...original.value, title: "Corrected gathering title" }, { ifSeq: 10 });
  }
});


it.each([
  ["spring forward", 2, 14, 23],
  ["fall back", 10, 7, 25],
  ["ordinary day", 2, 21, 24],
] as const)("keeps Agenda's exact calendar date on %s", async (_label, month, date, hours) => {
  const prior = process.env.TZ;
  process.env.TZ = "America/New_York";
  const language = vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
  const clock = vi.spyOn(Date, "now").mockReturnValue(+new Date(2027, month, date, 12));
  try {
    const dates = [0, 1, 2].map(offset => new Date(2027, month, date + offset));
    expect((+need(dates[1], "second date") - +need(dates[0], "first date")) / 3_600_000, "fixture crosses the expected local day length").toBe(hours);
    fixture.entries = dates.map((_, index) => {
      const start = +new Date(2027, month, date + index, 13);
      return { id: `agenda-${index}`, seq: 10 + index, at: start, by: "fixture",
        value: { title: `Team review ${index + 1}`, kind: "meeting", start, end: start + 3_600_000,
          host: { id: "fixture", name: "Fixture" }, attendees: [] } };
    });
    const write = vi.fn();
    fixture.room.mockImplementation(async (name: string) => ({
      name, scope: { key: name, kind: "workspace", label: { workspace: "Fixture" } }, status: "live",
      close() {}, update: write, remove: write, batch: write, get: (id: string) => fixture.entries.find(e => e.id === id),
    }));
    document.body.append(root);
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(button("Agenda")).toBeTruthy());
    await choose("Agenda");
    const heading = (i: number) => {
      const row = [...root.querySelectorAll(".agenda-day")].find(day => day.textContent?.includes(`Team review ${i + 1}`));
      return row?.querySelector("h2")?.textContent;
    };
    const formatted = dates.map(day => day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }));
    expect(heading(0)).toBe(`Today · ${formatted[0]}`);
    expect(heading(1)).toBe(`Tomorrow · ${formatted[1]}`);
    expect(heading(2)).toBe(formatted[2]);
    expect(write).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
    language.mockRestore();
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});
