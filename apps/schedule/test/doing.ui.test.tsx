// @vitest-environment happy-dom
// An event leads to doing: "Focus on this", what follows once it is over, and the notes of what another app sent in sight.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, click, field, handOver, lab, me, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";

// Thursday 24 December 2026, 13:05.
const on = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const FOCUS = { id: "dev.mini.focus", name: "Focus", enabled: true };
const event = (title: string, start: number, end: number, more: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title, kind: "meeting", start, end, host: me, attendees: [], ...more });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const dialog = () => need(document.querySelector<HTMLElement>(".mini-dialog"), "the dialog");
const line = () => dialog().querySelector(".ask-times[role=status]")?.textContent?.trim();
const pressEvent = (title: string) => click(root.querySelector<HTMLElement>(`.ev-body[aria-label^="${title},"]`), title);
const inMenu = async (text: string) => { await press("More", dialog()); return need(buttons().find((b) => b.getAttribute("role") === "menuitem" && b.textContent?.startsWith(text)), text); };

beforeEach(() => { setUp(on(24, 13, 5)); lab.apps = [FOCUS]; });
afterEach(tearDown);

it("starts a block for time of one's own that is on, up to the next event, with the way back", async () => {
  lab.shared.rows = [row("w", event("Write the report", on(24, 13), on(24, 15))), row("s", event("Standup", on(24, 14), on(24, 14, 15), { attendees: [asha] }))];
  await start();
  await pressEvent("Write the report");
  expect(line()).toMatch(/^On now, 1 hr 55 min left\. Focus on this/);
  await press("Focus on this", dialog());
  expect(lab.sendIntent).toHaveBeenCalledExactlyOnceWith({ intent: "focus.start", data: { title: "Write the report", minutes: expect.toBeOneOf([49, 50]), back: { view: "main", params: { eventId: "w", day: "2026-12-24" } }, expectedWorkspace: "team:first" } });
  expect(line()).toMatch(/^Focus started, until 1:5[45]\sPM\. “Standup” is at 2\sPM\./);
});

it("for a meeting still to come it is in the menu alone, and not offered when something starts too soon", async () => {
  lab.shared.rows = [row("r", event("Review", on(24, 16), on(24, 17), { attendees: [asha] })), row("s", event("Standup", on(24, 13, 16), on(24, 13, 30), { attendees: [asha] }))];
  await start();
  await pressEvent("Review");
  expect(line()).toBeUndefined();
  const item = await inMenu("Focus on this");
  expect(item.textContent).toContain("Standup starts in 11 min");
  expect(item.matches(":disabled")).toBe(true);
});

it("is not there without Focus, and says so when another block runs", async () => {
  lab.apps = [];
  lab.shared.rows = [row("w", event("Write", on(24, 13), on(24, 15)))];
  await start();
  await pressEvent("Write");
  expect(line()).toBe("On now, 1 hr 55 min left.");
  await act(() => render(null, root));
  lab.apps = [FOCUS];
  lab.sendIntent.mockResolvedValue({ ok: false, status: "error", error: { code: "conflict" } });
  await start();
  await pressEvent("Write");
  await press("Focus on this", dialog());
  expect(line()).toBe("A focus block is already running. End it first.");
});

it("once over, plans the one that follows and then leads to it, and back", async () => {
  lab.shared.rows = [row("r", event("Review", on(24, 11), on(24, 12, 25), { attendees: [asha], notes: "Old agenda" }))];
  await start();
  await pressEvent("Review");
  expect(line()).toBe("Ended 40 min ago. Plan a follow-up");
  await press("Plan a follow-up", dialog());
  expect(field("Title").value).toBe("Follow-up: Review");
  expect([field("Date").value, field("Starts").value, field("Ends").value]).toEqual(["2026-12-31", "11:00", "12:25"]);
  expect(field("Notes").value).toBe("Follows the meeting on Thu, Dec 24.");
  expect(field("Notes").compareDocumentPosition(need(buttons().find((b) => b.textContent?.startsWith("More options")), "More options")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const said = () => dialog().querySelector<HTMLElement>(".origin-open");
  expect(said()?.textContent).toBe("Follow-up to Review, Thu, Dec 24");
  expect(said()?.tagName).toBe("SPAN");
  await press("Create event");
  const [id, made] = lab.shared.update.mock.calls.at(-1) as [string, ScheduleEvent];
  expect(made).toMatchObject({ start: on(31, 11), attendees: [{ name: "Asha" }] });
  expect(JSON.stringify(made)).not.toContain('"from"');
  await pressEvent("Follow-up: Review");
  await click(said(), "the first event");
  await vi.waitFor(() => expect(line()).toBe("Ended 40 min ago. It goes on: Thu, Dec 31"));
  await press("Thu, Dec 31", dialog());
  await vi.waitFor(() => expect(field("Title").value).toBe("Follow-up: Review"));
  expect(lab.openView).not.toHaveBeenCalled();
  expect(id).toBeTruthy();
});

it("a series that ended for the day has its next time already", async () => {
  lab.shared.rows = [row("r", event("Daily", on(24, 11), on(24, 12), { repeat: "weekly" }))];
  await start();
  await pressEvent("Daily");
  expect(line()).toBeUndefined();
});

it("shows the notes of what was sent above the other options, and leaves them where they are when emptied", async () => {
  await start();
  await handOver({ intent: "share.text", from: "dev.mini.notes", data: { title: "Village hall", text: "Ask about the piano\nCall Tue 29 Dec 10am" } });
  const more = need(buttons().find((b) => b.textContent?.startsWith("More options")), "More options");
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(more.textContent).not.toContain("notes");
  expect(field("Notes").compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await type("Notes", "");
  expect(field("Notes")).toBeTruthy();
  expect(dialog().querySelectorAll("textarea")).toHaveLength(1);
});

it("never guesses a day from the notes of an event another app named", async () => {
  await start();
  await handOver({ intent: "create.event", from: "dev.mini.creative", data: { title: "Follow up on the workshop", notes: "Decided on Mon 28 Dec at 10:00 to go ahead" } });
  expect(field("Date").value).toBe("2026-12-24");
  expect(dialog().textContent).not.toContain("read from");
  expect(field("Notes").value).toContain("28 Dec");
});

it("sets the open stretch before a meeting aside to get ready, as an Only me block that leads back to it", async () => {
  lab.apps = [FOCUS, { id: "dev.mini.dashboard", name: "Dashboard", enabled: true }];
  lab.toast = vi.fn();
  lab.shared.rows = [row("r", event("Review", on(24, 16), on(24, 17), { attendees: [asha] })), row("s", event("Standup", on(24, 15), on(24, 15, 30), { attendees: [asha] }))];
  await start();
  await pressEvent("Review");
  const item = await inMenu("Focus before it");
  expect(item.textContent).toMatch(/3:30.–.4\sPM/);
  await click(item, "Focus before it");
  await vi.waitFor(() => expect(lab.mine.rows).toHaveLength(1));
  expect(lab.mine.rows[0]?.value).toMatchObject({ title: "Get ready for Review", kind: "build", start: on(24, 15, 30), end: on(24, 16), about: { app: "dev.mini.schedule", task: "r@2026-12-24", title: "Review" } });
  expect(lab.shared.rows).toHaveLength(2);
  expect(line()).toMatch(/^Set aside 3:30.–.4\sPM to get ready\. Only you see it\./);
  expect(lab.toast).toHaveBeenCalledWith(expect.stringMatching(/^Set aside 3:30.–.4\sPM to get ready/), "Undo");
  // Said in the menu from then on, and the block opens the meeting again.
  const again = await inMenu("Focus before it");
  expect(again.textContent).toContain("Set aside, 3:30");
  expect(again.matches(":disabled")).toBe(true);
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await press("Cancel", dialog());
  await pressEvent("Get ready for Review");
  expect(dialog().textContent).toContain("To get ready for:");
  await click(dialog().querySelector<HTMLElement>(".about-open"), "the meeting");
  await vi.waitFor(() => expect(field("Title").value).toBe("Review"));
});

it("counts down to an event on the Dashboard, while the Dashboard is here and the event is to come", async () => {
  lab.apps = [{ id: "dev.mini.dashboard", name: "Dashboard", enabled: true }];
  lab.shared.rows = [row("r", event("Review", on(24, 16), on(24, 17), { attendees: [asha] })), row("w", event("Write", on(24, 13), on(24, 15)))];
  await start();
  await pressEvent("Review");
  await click(await inMenu("Count down to this"), "Count down to this");
  expect(lab.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.dashboard", view: "main", params: { intent: "share.text", data: { title: "Review", text: expect.stringContaining("December 24, 2026"), back: { view: "main", params: { eventId: "r", day: "2026-12-24" } } } } });
  await press("Cancel", dialog());
  await pressEvent("Write");
  await press("More", dialog());
  expect(buttons().some((b) => b.textContent?.startsWith("Count down"))).toBe(false);
});
