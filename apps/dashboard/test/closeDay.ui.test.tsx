// @vitest-environment happy-dom
// Closing the day from the wrap-up card on the real App: the whole press against a board that keeps what it is told, refusals, a time planned again, and Check-ins.
// The choices themselves, Undo's limits and the morning are in wrapup.ui.test.tsx.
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
const ALL = [action("teamboard.tasks.list.v1", "dev.mini.teamboard"), action("teamboard.task.update.v1", "dev.mini.teamboard"), action("teamboard.today.pick.v1", "dev.mini.teamboard"), action("schedule.about.today.v1", "dev.mini.schedule"), action("checkin.post.v1", "dev.mini.checkin")];
type Row = { id: string; title: string; columnId: string; due: string | null; updatedAt: number };
const row = (id: string, title: string, due: string | null = "2026-01-14"): Row => ({ id, title, columnId: "a", due, updatedAt: 1 });

/** A board that keeps what it is told, as Board does. */
function host(rows: Row[], o: { actions?: ActionDef[]; planned?: unknown; person?: HostApi["invokePerson"] } = {}) {
  const sent: { action: string; input: unknown }[] = [];
  const h = labHost([decl("dev.mini.teamboard", "due-soon"), decl("dev.mini.schedule", "next")], { async actions() { return o.actions ?? ALL; } });
  const apply = (input: unknown) => { const { id, due } = input as { id: string; due: string }; const t = rows.find((r) => r.id === id); if (t) t.due = due; };
  h.invokePerson = async (a, input, asked) => {
    sent.push({ action: a, input });
    if (o.person) await o.person(a, input, asked);
    if (a === "teamboard.today.pick.v1") { const { add = [], remove = [] } = input as { add?: string[]; remove?: string[] }; return { added: add, removed: remove }; }
    apply(input); return { task: {} };
  };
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

it("one press moves only the dates, says the day, keeps the keyboard, and Undo puts them back", async () => {
  const { h, sent, rows } = host([row("t1", "Send the invoice", "2026-01-12"), row("t2", "Book the room")]);
  await mount(h);
  await press("Move 2 to tomorrow");
  expect(sent).toEqual([{ action: "teamboard.task.update.v1", input: { id: "t2", due: "2026-01-15" } }, { action: "teamboard.task.update.v1", input: { id: "t1", due: "2026-01-15" } }]);
  expect(says()).toContain("2 moved to tomorrow. Nothing else is open for today. Enjoy the rest of your day.");
  expect(document.activeElement?.textContent).toBe("Undo");
  await press("Undo");
  expect(rows.map((r) => r.due)).toEqual(["2026-01-12", "2026-01-14"]);
  expect(document.activeElement?.textContent).toBe("Move 2 to tomorrow");
});

it("on a Friday the button says Monday", async () => {
  vi.setSystemTime(at(17, 16));
  const { h, sent } = host([row("t1", "Send the invoice", "2026-01-16")]);
  await mount(h);
  await press("Move to Monday");
  expect(sent[0]?.input).toEqual({ id: "t1", due: "2026-01-19" });
});

it("two presses move it once", async () => {
  const { h, sent } = host([row("t1", "Send the invoice")]);
  await mount(h);
  const b = button("Move to tomorrow");
  await act(async () => { b?.click(); b?.click(); });
  await settle();
  expect(sent.length).toBe(1);
});

it("a task with another date or another name on Board by now is left alone, and that is said", async () => {
  const { h, sent, rows } = host([row("t1", "Send the invoice"), row("t2", "Book the room"), row("t3", "Order paper")]);
  await mount(h);
  rows[0] = row("t1", "Send the invoice", "2026-01-20");
  rows[1] = row("t2", "Book the small room");
  await press("Move 3 to tomorrow");
  expect(sent.map((x) => (x.input as Row).id)).toEqual(["t3"]);
  expect(says()).toContain("“Send the invoice” has a new due date by now, so it was left as it is.");
  expect(says()).toContain("“Book the room” is called “Book the small room” by now, so it was left as it is.");
});

it("waits for the person's yes, and a no is said plainly with the button back", async () => {
  let answer = (_ok: boolean) => {};
  const { h } = host([row("t1", "Send the invoice")], { person: (_a, _i, o) => { o?.onPending?.(); return new Promise((ok, no) => { answer = (yes) => (yes ? ok({}) : no(new DashError("request_denied", "You said no to that."))); }); } });
  await mount(h);
  await press("Move to tomorrow");
  expect(says()).toContain("Mini asks you first. Your answer goes in Requests.");
  await act(async () => { answer(false); });
  await settle();
  expect(says()).toContain("You did not allow it, so nothing was changed.");
  expect(button("Move to tomorrow")?.disabled).toBe(false);
});

it("an answer lost on the way is looked up on the board instead of called a failure", async () => {
  const { h, rows } = host([row("t1", "Send the invoice"), row("t2", "Book the room")], { person: async (_a, input) => { const t = rows.find((r) => r.id === (input as Row).id); if (t) t.due = (input as Row).due; throw new DashError("network_error", "gone"); } });
  await mount(h);
  await press("Move 2 to tomorrow");
  expect(says()).toContain("2 moved to tomorrow.");
});

it("stops at a refusal the next one would meet too, and says what went", async () => {
  let n = 0;
  const { h, sent } = host([row("t1", "Send the invoice"), row("t2", "Book the room"), row("t3", "Order paper")], { person: async () => { if (++n === 2) throw new DashError("denied_by_rule", "A rule blocks that."); return {}; } });
  await mount(h);
  await press("Move 3 to tomorrow");
  expect(sent.length).toBe(2);
  expect(says()).toContain("1 moved to tomorrow.");
  expect(says()).toContain("A rule in Mini does not let the Dashboard change your board.");
  expect(button("Move 2 to tomorrow")).toBeDefined();
});

const TIMES = [{ task: "t1", start: "2026-01-14T11:00", end: "2026-01-14T11:45" }, { task: "t2", start: "2026-01-14T13:00", end: "2026-01-14T14:00" }];
it("a task whose time passed today can be planned again from its choices, on the day chosen for it", async () => {
  const { h, sent } = host([row("t1", "Draft the talk", null), row("t2", "Book the room")], { planned: TIMES });
  await mount(h);
  expect(says()).toMatch(/Draft the talkPlanned for 11:00.* today/);
  await press("Draft the talk: Tomorrow. Change");
  await press(/^Plan again, in Schedule/);
  expect(h.opened.at(-1)).toEqual({ app: "dev.mini.schedule", view: "main", params: { planFor: { app: "dev.mini.teamboard", task: "t1", title: "Draft the talk", minutes: 45, start: "2026-01-15T11:00" }, at: at(17).getTime() } });
  await press("Draft the talk: Tomorrow. Change");
  await press(/^Next week/);
  await press("Draft the talk: Next week. Change");
  await press(/^Plan again, in Schedule/);
  expect(h.opened.at(-1)).toMatchObject({ params: { planFor: { start: "2026-01-19T11:00" } } });
  expect(sent).toEqual([]);
});

it("moved, its time can still be planned again, and a task without one is not asked about", async () => {
  const { h } = host([row("t1", "Draft the talk", null), row("t2", "Book the room"), row("t3", "Order paper")], { planned: TIMES });
  await mount(h);
  expect(button(/^Plan again/)).toBeUndefined();
  await press("Move 3 to tomorrow");
  expect(button("Plan again: Order paper")).toBeUndefined();
  await press("Plan again: Book the room");
  expect(h.opened.at(-1)).toMatchObject({ params: { planFor: { task: "t2", minutes: 60, start: "2026-01-15T13:00" } } });
  expect(button("Plan again: Draft the talk")).toBeDefined();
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
  for (const name of [/^Move/, /Change$/, "Write a check-in", /Plan/]) expect(button(name), String(name)).toBeUndefined();
  expect(h.reads.some((r) => r.action === "schedule.about.today.v1")).toBe(false);
});

it("on a team's board it says that others see it, and in a personal one it does not", async () => {
  const { h } = host([row("t1", "Send the invoice")]);
  await mount(h);
  expect(says()).not.toContain("Your team sees");
  render(null, root); store?.dispose();
  const { Store: S } = await import("../src/store");
  const org = vi.spyOn(S.prototype, "orgWorkspace").mockReturnValue(true);
  try {
    await mount(host([row("t1", "Send the invoice")]).h, { workspace: () => "acct/ws_1" });
    expect(says()).toContain("Your team sees new due dates.");
  } finally { org.mockRestore(); }
});

it("back from another app the board is read again", async () => {
  const { h, rows } = host([row("t1", "Send the invoice"), row("t2", "Book the room")]);
  const s = await mount(h);
  await press(/^Send the invoice/);
  rows[0] = row("t1", "Send the invoice", "2026-01-20");
  await act(async () => { s.hiddenSince.value = Date.now(); });
  await act(async () => { s.hiddenSince.value = null; });
  await settle();
  expect(says()).not.toContain("Send the invoice");
  expect(says()).toContain("Book the room");
});
