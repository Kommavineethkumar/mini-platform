// @vitest-environment happy-dom
// "Send to…" across the whole app: what another app sends opens the New event form filled in, an event made from it leads back
// there, and an event can be sent on.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeRoom, asha, button, buttons, click, field, handOver, lab, me, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";
import { eventBack } from "../src/sendOut";
import { readTaskLink } from "../../teamboard/src/taskLinks";

// Thursday 24 December 2026.
const on = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const NOTES = { id: "dev.mini.notes", name: "Notes", enabled: true };
const back = { view: "main", params: { noteId: "n_1" } };
const shared = { intent: "share.text", from: "dev.mini.notes", data: { title: "Launch plan", text: "Mon 28 Dec, 10:00-11:00\nBook the room", back } };
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const origin = () => dialog()?.querySelector<HTMLElement>(".origin-open");
const saved = () => lab.shared.update.mock.calls.map((c) => c[1] as ScheduleEvent);
const pressEvent = (title: string) => click(root.querySelector<HTMLElement>(`.ev-body[aria-label^="${title},"]`), title);
const menuRow = async (text: string) => { await press("More", need(dialog(), "the dialog")); await click(need(buttons().find((b) => b.getAttribute("role") === "menuitem" && b.textContent === text), text), text); };

const toast = vi.fn();
beforeEach(() => { setUp(on(24, 9, 5)); lab.apps = [NOTES]; toast.mockReset(); lab.toast = toast; });
afterEach(tearDown);

it("opens the form filled in, says what was read, and saves only on Create event", async () => {
  await start();
  await handOver(shared);
  expect(field("Title").value).toBe("Launch plan");
  expect([field("Date").value, field("Starts").value, field("Ends").value]).toEqual(["2026-12-28", "10:00", "11:00"]);
  expect(field("Notes").value).toBe("Mon 28 Dec, 10:00-11:00\nBook the room");
  expect(dialog()?.textContent).toMatch(/Mon, Dec 28, read from “Mon 28 Dec, 10:00-11:00”/);
  // The title above says the rest.
  expect(origin()?.textContent).toBe("From Notes");
  await type("Title", "Launch day");
  expect(origin()?.textContent).toBe("From Notes: Launch plan");
  await type("Title", "Launch plan");
  expect(dialog()?.textContent).toContain("Only you see this line.");
  expect(document.activeElement).toBe(field("Title"));
  expect(saved()).toEqual([]);
  await press("Create event");
  expect(saved()).toEqual([expect.objectContaining({ title: "Launch plan", start: on(28, 10), end: on(28, 11) })]);
  expect(dialog()).toBeNull();
});

it("a team's event never says where it came from: this device remembers it, through an edit, until it is taken off", async () => {
  await start();
  await handOver(shared);
  await press("Create event");
  expect(JSON.stringify(saved())).not.toMatch(/n_1|dev\.mini\.notes/);
  await act(() => render(null, root));
  await start();
  await press("Next week");
  await pressEvent("Launch plan");
  expect(origin()?.textContent).toBe("From Notes");
  await type("Title", "Launch day");
  await press("Save");
  expect(JSON.stringify(saved())).not.toMatch(/n_1|dev\.mini\.notes/);
  await pressEvent("Launch day");
  await click(origin(), "the origin");
  expect(lab.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", ...back });
  await press("Leave out where it came from");
  await press("Save");
  await pressEvent("Launch day");
  expect(origin()).toBeFalsy();
  expect(lab.kv.get("schedule.origins.v1")).toEqual([]);
});

it("an Only me event keeps it on itself", async () => {
  await start();
  await handOver(shared);
  await press("Only me");
  expect(dialog()?.textContent).not.toContain("Only you see this line.");
  await press("Create event");
  expect(lab.mine.update.mock.calls[0]?.[1]).toMatchObject({ title: "Launch plan", from: { app: "dev.mini.notes", title: "Launch plan", back } });
  expect(lab.kv.has("schedule.origins.v1")).toBe(false);
});

it("closing saves nothing, and the same params after a reload do not open it again", async () => {
  await start();
  await handOver(shared, { initial: true });
  await press("Cancel");
  expect(dialog()).toBeNull();
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.mine.update).not.toHaveBeenCalled();
  await act(() => render(null, root));
  await start();
  await handOver(shared, { initial: true });
  expect(dialog()).toBeNull();
  // Sent again on purpose, or into another pane, it opens.
  await handOver(shared);
  expect(dialog()).not.toBeNull();
  await press("Cancel");
  lab.instance = "pane-2";
  await handOver(shared, { initial: true });
  expect(dialog()).not.toBeNull();
});

it("a reload while the form is still open brings it back", async () => {
  await start();
  await handOver(shared, { initial: true });
  await act(() => render(null, root));
  await start();
  await handOver(shared, { initial: true });
  expect(field("Title").value).toBe("Launch plan");
});

it("what was read is no longer said once the time is changed", async () => {
  await start();
  await handOver(shared);
  await type("Starts", "12:00");
  expect(dialog()?.textContent).not.toContain("read from");
});

it("the line can be left out", async () => {
  await start();
  await handOver(shared);
  await press("Leave out where it came from");
  expect(origin()).toBeFalsy();
  expect(document.activeElement).toBe(field("Title"));
  await press("Create event");
  expect(saved()[0]).not.toHaveProperty("from");
});

it("waits for the form that is open, and says so once", async () => {
  await start();
  await press("New event");
  await type("Title", "Mine");
  await handOver(shared);
  expect(field("Title").value).toBe("Mine");
  expect(toast.mock.calls).toEqual([["“Launch plan” opens here once you close this."]]);
  await press("Cancel");
  // Changed words in a shared form are asked about first.
  if (button("Discard draft")) await press("Discard draft");
  expect(field("Title").value).toBe("Launch plan");
});

it("several things sent while a form is open each get their turn", async () => {
  await start();
  await handOver(shared);
  for (const title of ["Second", "Third"]) await handOver({ ...shared, data: { title, text: "Ship it" } });
  expect(field("Title").value).toBe("Launch plan");
  expect(toast.mock.calls.map(([text]) => text)).toEqual(["Second", "Third"].map((t) => `“${t}” opens here once you close this.`));
  await press("Create event");
  expect(field("Title").value).toBe("Second");
  await press("Create event");
  expect(field("Title").value).toBe("Third");
});

it("a viewer of the schedule gets it as an Only me event", async () => {
  lab.shared.readOnly = true;
  await start();
  await handOver(shared);
  expect(dialog()?.textContent).toContain("Only you, on this device");
  expect(dialog()?.textContent).not.toContain("Only you see this line.");
  await press("Create event");
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.mine.update).toHaveBeenCalledOnce();
});

it("says plainly when nothing can be added here", async () => {
  lab.shared.readOnly = lab.mine.readOnly = true;
  await start();
  await handOver(shared);
  expect(dialog()).toBeNull();
  expect(root.textContent).toContain("Your role cannot add events to this schedule, so nothing was added.");
});

it("an event leads back to what it was made from, and never to an app that is not here", async () => {
  lab.mine.rows = [
    row("e1", { title: "Launch review", start: on(24, 14), end: on(24, 15), from: { app: "dev.mini.notes", title: "Launch plan", back } }),
    row("e2", { title: "Old one", start: on(24, 16), end: on(24, 17), from: { app: "com.acme.planner", title: "Roadmap", back } }),
    row("e3", { title: "Page one", start: on(23, 16), end: on(23, 17), from: { app: "dev.mini.browser", title: "Launch week", url: "https://example.com/launch" } }),
  ];
  await start();
  await pressEvent("Launch review");
  await click(origin(), "the origin");
  expect(lab.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_1" } });
  await press("Cancel");
  await pressEvent("Old one");
  expect(origin()?.tagName).toBe("SPAN");
  expect(origin()?.textContent).toBe("From Planner: Roadmap");
  await press("Cancel");
  await pressEvent("Page one");
  await click(origin(), "the origin");
  expect(lab.sendIntent).toHaveBeenCalledExactlyOnceWith({ intent: "open.url", data: { url: "https://example.com/launch" } });
});

it("what a team's event itself says of where it came from is not shown: anyone here could have written it", async () => {
  lab.shared.rows = [row("e1", { title: "Launch review", start: on(24, 14), end: on(24, 15), host: me, from: { app: "dev.mini.notes", title: "Press me", back } })];
  await start();
  await pressEvent("Launch review");
  expect(origin()).toBeFalsy();
  expect(dialog()?.textContent).not.toContain("Press me");
});

it("sends an event on, with the way back to it and nobody's name", async () => {
  lab.shared.rows = [row("e1", { title: "Launch review", start: on(28, 10), end: on(28, 11), attendees: [asha], notes: "Bring the list", repeat: "weekly" })];
  await start();
  await press("Next week");
  await pressEvent("Launch review");
  await menuRow("Send to…");
  expect(lab.sendIntent).toHaveBeenCalledOnce();
  const req = lab.sendIntent.mock.calls[0]?.[0] as { data: { text: string } };
  expect(req).toMatchObject({ intent: "share.text", choose: true, data: { title: "Launch review", back: { view: "main", params: { eventId: "e1", day: "2026-12-28" } } } });
  expect(req.data.text).toMatch(/^Monday, December 28, 2026, .*\nRepeats every week\n\nBring the list$/);
  expect(req.data.text).not.toContain("Asha");
  // The dialog is still there: sending changed nothing.
  expect(dialog()).not.toBeNull();
});

it("adds an event to a task by its title and the way back alone, an Only me one too", async () => {
  lab.shared.rows = [row("e1", { title: "Launch review", start: on(28, 10), end: on(28, 11), attendees: [asha], notes: "Bring the list" })];
  lab.mine.rows = [row("p1", { title: "Dentist", start: on(29, 9), end: on(29, 10), notes: "Left side" })];
  await start();
  await press("Next week");
  await pressEvent("Launch review");
  await menuRow("Add to a task…");
  expect(lab.sendIntent).toHaveBeenLastCalledWith({ intent: "task.link", data: { title: "Launch review", back: { view: "main", params: { eventId: "e1", day: "2026-12-28" } } } });
  await press("Cancel");
  await pressEvent("Dentist");
  await menuRow("Add to a task…");
  const link = lab.sendIntent.mock.calls.at(-1)?.[0] as object;
  expect(JSON.stringify(link)).not.toMatch(/Left side|Asha/);
  expect(readTaskLink({ ...link, from: "dev.mini.schedule" })).toMatchObject({ ok: true, work: { title: "Dentist", back: { params: { eventId: "p1", day: "2026-12-29" } } } });
  // The dialog is still there: nothing of the event changed.
  expect(dialog()).not.toBeNull();
});

it("the way back opens the event again, a single one also on the day it was moved to", async () => {
  const feb = (h: number) => new Date(2027, 1, 2, h).getTime();
  lab.shared.rows = [row("e1", { title: "Launch review", start: on(14, 10), end: on(14, 11), repeat: "weekly" })];
  lab.mine.rows = [row("p1", { title: "Dentist", start: feb(9), end: feb(10) })];
  await start();
  await handOver(eventBack("e1", "2027-01-04").params);
  expect(field("Title").value).toBe("Launch review");
  expect(root.querySelector("h1.range")?.textContent).toMatch(/Jan 3/);
  await press("Cancel");
  await handOver(eventBack("p1", "2027-01-05").params);
  expect(field("Title").value).toBe("Dentist");
  expect(root.querySelector("h1.range")?.textContent).toMatch(/Jan 31/);
});

it("one date of a series, changed by itself, still leads back, and says nothing of it to the others", async () => {
  lab.shared.rows = [row("e1", { title: "Launch review", start: on(14, 10), end: on(14, 11), host: me, repeat: "weekly" })];
  lab.kv.set("schedule.origins.v1", [["e1", { app: "dev.mini.notes", title: "Launch plan", back }]]);
  await start();
  await press("Next week");
  await pressEvent("Launch review");
  await press("Only Mon, Dec 28");
  await type("Title", "Launch day");
  await press("Save");
  expect(JSON.stringify(saved())).not.toMatch(/n_1|dev\.mini\.notes/);
  await pressEvent("Launch day");
  expect(origin()?.textContent).toBe("From Notes: Launch plan");
});

it("a deleted event that is brought back still says where it came from", async () => {
  lab.shared.rows = [row("e1", { title: "Launch review", start: on(24, 14), end: on(24, 15), host: me })];
  lab.kv.set("schedule.origins.v1", [["e1", { app: "dev.mini.notes", title: "Launch plan", back }]]);
  await start();
  await pressEvent("Launch review");
  await press("Delete");
  await press("Delete", need(document.querySelector(".mini-dialog"), "the question"));
  expect(lab.kv.get("schedule.origins.v1")).toHaveLength(1);
});

// ---- an event for everyone, from a shape on the team's own board (Canvas)
const shape = (ws: string) => ({ view: "main", params: { go: "s:1", ws } });
const forAll = { intent: "create.event", from: "dev.mini.canvas", data: { title: "Workshop", notes: "- Warm-up\n- Vote", start: "2026-12-28T10:00", end: "2026-12-28T12:00", everyone: true, back: shape("acc_rico/ws1") } };
const teamOf = (account: string) => { lab.shared = new FakeRoom({ key: "team", kind: "workspace", workspaceId: `${account}/ws1`, label: { workspace: "Team" }, self: me }); lab.apps = [{ id: "dev.mini.canvas", name: "Canvas" }]; };

it("made from a shape on the team's board, the event says so to everyone and leads each of them to it", async () => {
  teamOf("acc_rico");
  await start();
  await handOver(forAll);
  expect([field("Title").value, field("Date").value, field("Starts").value, field("Ends").value, field("Notes").value]).toEqual(["Workshop", "2026-12-28", "10:00", "12:00", "- Warm-up\n- Vote"]);
  expect(origin()?.textContent).toBe("From Canvas");
  expect(dialog()?.textContent).not.toContain("Only you see this line.");
  expect(saved()).toEqual([]);
  await press("Create event");
  // A link with ids: not this computer's own account in it, and none of the shape's words.
  expect(saved()[0]?.from).toEqual({ app: "dev.mini.canvas", title: "Canvas", back: shape("ws1"), everyone: true });
  expect(lab.kv.has("schedule.origins.v1")).toBe(false);
  const { rows } = lab.shared;
  // A teammate's computer: another account in front of the same workspace.
  await act(() => render(null, root));
  teamOf("acc_asha");
  lab.shared.rows = rows;
  await start();
  await press("Next week");
  await pressEvent("Workshop");
  await click(origin(), "the origin");
  expect(lab.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.canvas", ...shape("acc_asha/ws1") });
  await type("Title", "Design workshop");
  expect(origin()?.textContent).toBe("From Canvas: Workshop");
  await press("Save");
  expect(lab.shared.update.mock.calls.at(-1)?.[1]).toMatchObject({ title: "Design workshop", from: { back: shape("ws1") } });
  await pressEvent("Design workshop");
  await press("Leave out where it came from");
  await press("Save");
  expect(lab.shared.update.mock.calls.at(-1)?.[1]).not.toHaveProperty("from");
});

it("a shape of another place, or a role that cannot add events, puts nothing of it on the schedule", async () => {
  teamOf("acc_rico");
  await start();
  await handOver({ ...forAll, data: { ...forAll.data, back: shape("acc_rico/ws2") } });
  expect(dialog()?.textContent).toContain("Only you see this line.");
  await press("Create event");
  expect(JSON.stringify(saved())).not.toMatch(/s:1|ws2/);
  await act(() => render(null, root));
  teamOf("acc_rico");
  lab.shared.readOnly = true;
  await start();
  await handOver(forAll);
  expect(dialog()).toBeNull();
  expect(root.textContent).toContain("Your role cannot add events for everyone here, so nothing was added.");
});
