// @vitest-environment happy-dom
// Closing the day from the wrap-up card on the real App: a task moved to the next working day and back, all of them at once, refusals, planning again, and Check-ins.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { DashError, type HostApi } from "../src/client";
import type { ActionDef } from "../src/core/types";
import type { Store } from "../src/store";
import { audience } from "../src/ui/Redacted";
import { cards } from "../src/ui/Suggested";
import { button, decl, labHost, mountLab, press, settle } from "./labKit";

vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return {}; }, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { surface: "dashboard" }) } };
});

const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;
/** 14 January 2026 is a Wednesday, 16 a Friday. */
const at = (h: number, day = 14) => new Date(2026, 0, day, h);
beforeAll(async () => { await import("../src/ui/WrapUpCard"); });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: at(17) }); });
afterEach(() => { render(null, root); store?.dispose(); store = undefined; audience.value = {}; cards.value = []; vi.useRealTimers(); });

const action = (id: string, appId: string): ActionDef => ({ id, appId, title: id, sideEffect: "none" });
const ALL = [action("teamboard.tasks.list.v1", "dev.mini.teamboard"), action("teamboard.task.update.v1", "dev.mini.teamboard"), action("schedule.about.today.v1", "dev.mini.schedule"), action("checkin.post.v1", "dev.mini.checkin")];
type Row = { id: string; title: string; columnId: string; due: string | null; updatedAt: number };
const row = (id: string, title: string, due: string | null = "2026-01-14"): Row => ({ id, title, columnId: "a", due, updatedAt: 1 });

/** A board that keeps what it is told, as Board does. */
function host(rows: Row[], o: { actions?: ActionDef[]; planned?: unknown; person?: HostApi["invokePerson"] } = {}) {
  const sent: { action: string; input: unknown }[] = [];
  const h = labHost([decl("dev.mini.teamboard", "due-soon"), decl("dev.mini.schedule", "next")], { async actions() { return o.actions ?? ALL; } });
  const apply = (input: unknown) => { const { id, due } = input as { id: string; due: string }; const t = rows.find((r) => r.id === id); if (t) t.due = due; };
  h.invokePerson = async (a, input, asked) => { sent.push({ action: a, input }); if (o.person) await o.person(a, input, asked); apply(input); return { task: {} }; };
  h.invokeRead = async (a, input) => {
    h.reads.push({ action: a, input });
    if (a === "teamboard.tasks.list.v1") return structuredClone({ board: { columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks: rows });
    if (a === "schedule.about.today.v1") return { tasks: o.planned ?? [] };
    if (a === "schedule.events.list.v1") return { events: [], now: "", truncated: false };
    return {};
  };
  return { h, sent, rows };
}
const mount = async (h: HostApi, more: { workspace?: () => string } = {}) => { store = (await mountLab(root, { host: h, settings: { labsWrapup: true }, ...more })).store; return store; };
const says = () => root.querySelector('[data-testid="wrapup"]')?.textContent ?? "";
const spoken = () => root.querySelector('.wu-card .sr[role="status"]:last-child')?.textContent;

it("Tomorrow moves only the date, says the day, keeps the keyboard, and Undo puts it back", async () => {
  const { h, sent } = host([row("t1", "Send the invoice", "2026-01-12"), row("t2", "Book the room")]);
  await mount(h);
  await press("Tomorrow: move “Send the invoice” on Board");
  expect(sent).toEqual([{ action: "teamboard.task.update.v1", input: { id: "t1", due: "2026-01-15" } }]);
  expect(says()).toMatch(/Send the invoiceMoved to Thu.*15/);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Undo, and move “Send the invoice” back");
  await press("Undo, and move “Send the invoice” back");
  expect(sent.at(-1)).toEqual({ action: "teamboard.task.update.v1", input: { id: "t1", due: "2026-01-12" } });
  expect(says()).toContain("Send the invoiceOverdueTomorrow");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Tomorrow: move “Send the invoice” on Board");
});

it("on a Friday the button says Monday", async () => {
  vi.setSystemTime(at(17, 16));
  const { h, sent } = host([row("t1", "Send the invoice", "2026-01-16")]);
  await mount(h);
  await press("Monday: move “Send the invoice” on Board");
  expect(sent[0]?.input).toEqual({ id: "t1", due: "2026-01-19" });
});

it("two presses move it once", async () => {
  const { h, sent } = host([row("t1", "Send the invoice"), row("t2", "Book the room")]);
  await mount(h);
  const b = button("Tomorrow: move “Send the invoice” on Board");
  await act(async () => { b?.click(); b?.click(); });
  await settle();
  expect(sent.length).toBe(1);
});

it("a task that changed on Board since is left alone, and that is said", async () => {
  const { h, sent, rows } = host([row("t1", "Send the invoice"), row("t2", "Book the room"), row("t3", "Order paper")]);
  await mount(h);
  rows[0] = row("t1", "Send the invoice", "2026-01-20");
  await press("Tomorrow: move “Send the invoice” on Board");
  expect(sent).toEqual([]);
  expect(says()).toContain("It changed on Board, so it was not moved.");
  // The same for the way back.
  await press("Tomorrow: move “Book the room” on Board");
  rows[1] = row("t2", "Book the room", "2026-01-22");
  await press("Undo, and move “Book the room” back");
  expect(sent.length).toBe(1);
  expect(says()).toContain("Its date changed on Board since, so it was left there.");
  expect(spoken()).toContain("Its date changed on Board since");
  // And for what the folded card moves back in one go.
  await press("Tomorrow: move “Order paper” on Board");
  expect(root.querySelector(".wu-closed")).not.toBeNull();
  rows[2] = row("t3", "Order paper", "2026-01-23");
  await press("Undo, and move it back");
  expect(sent.length).toBe(2);
  expect(root.querySelector('.wu-closed [role="alert"]')?.textContent).toBe("One had changed on Board, so it was left as it is.");
});

it("waits for the person's yes, and a no is said plainly with the button back", async () => {
  let answer = (_ok: boolean) => {};
  const { h } = host([row("t1", "Send the invoice")], { person: (_a, _i, asked) => { asked?.(); return new Promise((ok, no) => { answer = (yes) => (yes ? ok({}) : no(new DashError("request_denied", "You said no to that."))); }); } });
  await mount(h);
  await press("Tomorrow: move “Send the invoice” on Board");
  expect(says()).toContain("Waiting for your answer in Requests.");
  await act(async () => { answer(false); });
  await settle();
  expect(root.querySelector('.wu-row [role="alert"]')?.textContent).toBe("Not moved. You did not allow it.");
  expect(button("Tomorrow: move “Send the invoice” on Board")?.disabled).toBe(false);
});

it("an answer lost on the way is looked up on the board instead of called a failure", async () => {
  const { h, rows } = host([row("t1", "Send the invoice"), row("t2", "Book the room")], { person: async (_a, input) => { const t = rows.find((r) => r.id === (input as Row).id); if (t) t.due = (input as Row).due; throw new DashError("network_error", "gone"); } });
  await mount(h);
  await press("Tomorrow: move “Send the invoice” on Board");
  expect(says()).toMatch(/Send the invoiceMoved to Thu/);
});

it("Move all: every due task goes, the day is called done and folds, and one Undo brings them all back", async () => {
  const { h, sent, rows } = host([row("t1", "Send the invoice"), row("t2", "Book the room"), row("t3", "Order paper"), row("t4", "Call the bank")]);
  await mount(h);
  expect(says()).toContain("1 more task due");
  await press("Move all 4 to tomorrow");
  expect(sent.length).toBe(4);
  expect(says()).toContain("Everything due today is done or moved. Enjoy the rest of your day.");
  expect(says()).toMatch(/4 tasks moved to Thu.*15\. Undo/);
  expect(root.querySelector(".wu-parts")).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Undo, and move all 4 back");
  await press("Show the day");
  expect(root.querySelector(".wu-parts")?.textContent).toContain("4 tasks due tomorrow");
  await press("Undo, and move all 4 back");
  expect(rows.map((r) => r.due)).toEqual(Array(4).fill("2026-01-14"));
  expect(button("Move all 4 to tomorrow")).toBeDefined();
});

it("Move all stops at a refusal the next one would meet too, and says how far it came", async () => {
  let n = 0;
  const { h, sent } = host([row("t1", "Send the invoice"), row("t2", "Book the room"), row("t3", "Order paper")], { person: async () => { if (++n === 2) throw new DashError("denied_by_rule", "A rule blocks that."); return {}; } });
  await mount(h);
  await press("Move all 3 to tomorrow");
  expect(sent.length).toBe(2);
  expect(root.querySelector('.wu-card [role="alert"]')?.textContent).toBe("1 of 3 moved. A rule in Mini does not let the Dashboard change your board.");
  expect(says()).toContain("Book the roomDue today");
  expect(button(/Move all/)).toBeUndefined();
});

it("two due tasks get no Move all, and a day with nothing open keeps its parts", async () => {
  const { h } = host([row("t1", "Send the invoice"), row("t2", "Book the room")]);
  await mount(h);
  expect(button(/Move all/)).toBeUndefined();
  render(null, root); store?.dispose();
  await mount(host([]).h);
  expect(root.querySelector(".wu-parts")?.textContent).toContain("Nothing due or waiting for you.");
});

it("a task whose time passed today can be planned again in Schedule; moved, it still can", async () => {
  const times = [{ task: "t1", start: "2026-01-14T11:00", end: "2026-01-14T11:45" }, { task: "t2", start: "2026-01-14T13:00", end: "2026-01-14T14:00" }];
  const { h } = host([row("t1", "Draft the talk", null), row("t2", "Book the room")], { planned: times });
  await mount(h);
  expect(says()).toContain("Draft the talkPlanned todayPlan again");
  await press("Plan again: “Draft the talk”");
  expect(h.opened.at(-1)).toEqual({ app: "dev.mini.schedule", view: "main", params: { planFor: { app: "dev.mini.teamboard", task: "t1", title: "Draft the talk", minutes: 45, start: "2026-01-15T11:00" }, at: at(17).getTime() } });
  await press("Tomorrow: move “Book the room” on Board");
  await press("Plan again: “Book the room” in Schedule");
  expect(h.opened.at(-1)).toMatchObject({ params: { planFor: { task: "t2", minutes: 60 } } });
});

it("Write a check-in hands over the date and nothing else", async () => {
  const { h } = host([row("t1", "Send the invoice")]);
  await mount(h);
  await press("Write a check-in");
  expect(h.opened.at(-1)).toEqual({ app: "dev.mini.checkin", view: "main", params: { fromDay: "2026-01-14", at: at(17).getTime() } });
});

it("apps that cannot do it get no control and no request", async () => {
  const { h } = host([row("t1", "Send the invoice"), row("t2", "Book the room"), row("t3", "Order paper")], { actions: [action("teamboard.tasks.list.v1", "dev.mini.teamboard")] });
  await mount(h);
  expect(says()).toContain("Send the invoice");
  for (const name of [/^Tomorrow/, /Move all/, "Write a check-in", /Plan again/]) expect(button(name), String(name)).toBeUndefined();
  expect(h.reads.some((r) => r.action === "schedule.about.today.v1")).toBe(false);
});

it("on a team's board it says that others see it, and in a personal one it does not", async () => {
  const { h } = host([row("t1", "Send the invoice")]);
  await mount(h);
  expect(says()).not.toContain("Others on this board");
  render(null, root); store?.dispose();
  const { Store: S } = await import("../src/store");
  const org = vi.spyOn(S.prototype, "orgWorkspace").mockReturnValue(true);
  try {
    await mount(host([row("t1", "Send the invoice")]).h, { workspace: () => "acct/ws_1" });
    expect(says()).toContain("Others on this board see a changed date.");
  } finally { org.mockRestore(); }
});
