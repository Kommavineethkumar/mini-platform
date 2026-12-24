// @vitest-environment happy-dom
// "Send to…" across the whole app: what another app sends opens the New event form filled in, an event made from it leads back
// there, and an event can be sent on or written about.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, click, field, handOver, lab, me, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";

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

beforeEach(() => { setUp(on(24, 9, 5)); lab.apps = [NOTES]; });
afterEach(tearDown);

it("opens the form filled in, says what was read, and saves only on Create event", async () => {
  await start();
  await handOver(shared);
  expect(field("Title").value).toBe("Launch plan");
  expect([field("Date").value, field("Starts").value, field("Ends").value]).toEqual(["2026-12-28", "10:00", "11:00"]);
  expect(field("Notes").value).toBe("Mon 28 Dec, 10:00-11:00\nBook the room");
  expect(dialog()?.textContent).toMatch(/Read from the text: Mon, Dec 28, /);
  expect(origin()?.textContent).toBe("From Notes: Launch plan");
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
  expect(origin()?.textContent).toBe("From Notes: Launch plan");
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
  await handOver(shared, true);
  await press("Cancel");
  expect(dialog()).toBeNull();
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.mine.update).not.toHaveBeenCalled();
  await act(() => render(null, root));
  await start();
  await handOver(shared, true);
  expect(dialog()).toBeNull();
  // Sent again on purpose, or into another pane, it opens.
  await handOver(shared);
  expect(dialog()).not.toBeNull();
  await press("Cancel");
  lab.instance = "pane-2";
  await handOver(shared, true);
  expect(dialog()).not.toBeNull();
});

it("a reload while the form is still open brings it back", async () => {
  await start();
  await handOver(shared, true);
  await act(() => render(null, root));
  await start();
  await handOver(shared, true);
  expect(field("Title").value).toBe("Launch plan");
});

it("what was read is no longer said once the time is changed", async () => {
  await start();
  await handOver(shared);
  await type("Starts", "12:00");
  expect(dialog()?.textContent).not.toContain("Read from the text");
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
  expect(lab.toast.mock.calls).toEqual([["“Launch plan” opens here once you close this."]]);
  await press("Cancel");
  // Changed words in a shared form are asked about first.
  if (button("Discard draft")) await press("Discard draft");
  expect(field("Title").value).toBe("Launch plan");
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
  lab.shared.rows = [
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
  expect(lab.send).toHaveBeenCalledExactlyOnceWith({ intent: "open.url", data: { url: "https://example.com/launch" } });
});

it("sends an event on, with the way back to it and nobody's name", async () => {
  lab.shared.rows = [row("e1", { title: "Launch review", start: on(28, 10), end: on(28, 11), attendees: [asha], notes: "Bring the list", repeat: "weekly" })];
  await start();
  await press("Next week");
  await pressEvent("Launch review");
  await menuRow("Send to…");
  expect(lab.send).toHaveBeenCalledOnce();
  const req = lab.send.mock.calls[0]?.[0] as { data: { text: string } };
  expect(req).toMatchObject({ intent: "share.text", choose: true, data: { title: "Launch review", back: { view: "main", params: { event: "e1", day: "2026-12-28" } } } });
  expect(req.data.text).toMatch(/^Monday, December 28, 2026, .*\nRepeats every week\n\nBring the list$/);
  expect(req.data.text).not.toContain("Asha");
  // The dialog is still there: sending changed nothing.
  expect(dialog()).not.toBeNull();
});

it("opens one event from the view's own params, on its day, and says when it is not here", async () => {
  lab.shared.rows = [row("e1", { title: "Launch review", start: on(14, 10), end: on(14, 11), repeat: "weekly" })];
  lab.mine.rows = [row("p1", { title: "Dentist", start: new Date(2027, 1, 2, 9).getTime(), end: new Date(2027, 1, 2, 10).getTime() })];
  await start();
  await handOver({ event: "e1", day: "2027-01-04" });
  expect(field("Title").value).toBe("Launch review");
  expect(root.querySelector("h1.range")?.textContent).toMatch(/Jan 3/);
  await press("Cancel");
  await handOver({ event: "p1" });
  expect(field("Title").value).toBe("Dentist");
  await press("Cancel");
  await handOver({ event: "gone" });
  expect(dialog()).toBeNull();
  expect(root.textContent).toContain("That event is not on this schedule.");
});

it("writes notes about an event once, then opens the same ones", async () => {
  lab.shared.rows = [row("e1", { title: "Launch review", start: on(24, 8), end: on(24, 9), host: me }), row("e2", { title: "Later", start: on(26, 8), end: on(26, 9) })];
  const notes = new Map<string, string>();
  lab.call.mockImplementation(async (action, input) => {
    const i = input as { id: string; text: string };
    if (action === "notes.create.v1") { notes.set("n_9", i.text); return { id: "n_9" }; }
    if (action === "notes.get.v1") { if (!notes.has(i.id)) throw new Error("gone"); return { note: { id: i.id } }; }
    return {};
  });
  await start();
  await pressEvent("Launch review");
  // It is over: the button is in sight, and not twice.
  await click(buttons(need(dialog(), "the dialog")).find((b) => b.textContent?.trim() === "Write notes about it"), "Write notes");
  await vi.waitFor(() => expect(lab.openView).toHaveBeenCalledTimes(1));
  expect(lab.openView).toHaveBeenLastCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_9", mode: "write" } });
  expect(notes.get("n_9")).toMatch(/^Launch review\nThursday, December 24, 2026, .*\n\n$/);
  await click(buttons(need(dialog(), "the dialog")).find((b) => b.textContent?.trim() === "Write notes about it"), "Write notes again");
  await vi.waitFor(() => expect(lab.openView).toHaveBeenCalledTimes(2));
  expect(lab.call.mock.calls.filter(([a]) => a === "notes.create.v1")).toHaveLength(1);
  await press("Cancel");
  // Days ahead it is in the menu.
  await pressEvent("Later");
  expect(buttons(need(dialog(), "the dialog")).some((b) => b.textContent?.trim() === "Write notes about it")).toBe(false);
  await menuRow("Write notes about it");
  await vi.waitFor(() => expect(lab.openView).toHaveBeenCalledTimes(3));
});

it("offers no notes where Notes is not here", async () => {
  lab.apps = [];
  lab.shared.rows = [row("e1", { title: "Launch review", start: on(24, 8), end: on(24, 9) })];
  await start();
  await pressEvent("Launch review");
  expect(document.body.textContent).not.toContain("Write notes about it");
});
