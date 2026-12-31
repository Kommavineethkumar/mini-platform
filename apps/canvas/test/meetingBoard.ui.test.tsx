// @vitest-environment happy-dom
// "Open its board" from Schedule on a real board (MeetingBoard.tsx): the whole Canvas over one team room, with Schedule played by a
// few lines. Two people at the same moment, and what is read of what is sent, are in meetingFrames.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabDriverEvent } from "@mini/sdk";
import type { CollabRole } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, settings: {} as Record<string, unknown>, params: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>(), active: new Set<(on: boolean) => void>(),
  openView: vi.fn(), toast: vi.fn(), cap: vi.fn(), call: vi.fn(),
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1", account: "acc_1", org: "org_1" }; }, get settings() { return mocks.settings; },
      get view() { return { params: mocks.params }; }, handle, duplicate: real.makeDuplicate(handle),
      on: (name: string, cb: (v: unknown) => void) => { const s = mocks.on.get(name) ?? new Set(); mocks.on.set(name, s.add(cb)); return () => { s.delete(cb); }; },
      ui: { setTitle: () => {}, toast: mocks.toast, openView: mocks.openView }, activeInterval: () => () => {},
      visible: true, onActive: (cb: (on: boolean) => void) => { mocks.active.add(cb); cb(true); return () => { mocks.active.delete(cb); }; },
      cap: mocks.cap, call: mocks.call,
    },
  };
});
import { App } from "../src/App";
import { dayOf, LIST_EVENTS, meetingLink, MEETINGS_ROOM, NONE_HERE, SECTIONS, whenSaid } from "../src/meetingFrames";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 1400], ["clientHeight", 900]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const HOUR = 3_600_000;
/** Three in the afternoon, `n` days from now. */
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(15, 0, 0, 0); return d.getTime(); };
let net: ReturnType<typeof relay>, events: object[], installed: boolean, press = 0;
const params = (over: object = {}) => ({ meeting: { v: 1, key: "e1", title: "Weekly planning", start: day(3), end: day(3) + HOUR, agenda: "Budget\nHiring", ...over }, at: Date.now() - ++press });
const tick = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const eventually = async (check: () => void) => { for (let i = 0; ; i++) { try { check(); return; } catch (e) { if (i > 80) throw e; } await tick(25); } };
const opened: { close(): void }[] = [];
async function person(id: string, name: string, role: CollabRole = "member", scope = teamScope(role, { id, name })) {
  const el = document.createElement("div");
  document.body.append(el);
  mocks.collab = fakeCollab(scope, net).collab;
  await act(async () => { render(<App />, el); });
  await tick(150);
  const me = {
    el, close() { render(null, el); el.remove(); },
    marks: () => [...el.querySelectorAll<HTMLButtonElement>(".meeting-mark")],
    words: () => me.marks().map((m) => m.textContent),
    notice: () => el.querySelector(".handoff-notice")?.textContent ?? "",
  };
  opened.push(me);
  return me;
}
const send = async (p: object) => { await act(async () => { for (const cb of [...(mocks.on.get("command") ?? [])]) cb({ name: "view.params", args: p }); }); await tick(80); };
type Kept = { kind: string; text?: string; parent: { id: string } };
const shapes = () => [...net.entries].filter(([, e]) => !e.tomb).map(([id, e]) => ({ id, ...(e.value as Kept) }));
const frames = () => shapes().filter((s) => s.kind === "frame" && s.parent.id === "root");
const link = (key = "e1") => net.room(MEETINGS_ROOM).entries.get(meetingLink(key))?.value as Record<string, unknown> | undefined;
const click = async (b: HTMLElement | undefined | null) => { await act(async () => { b?.click(); }); await tick(60); };
const asks = () => mocks.call.mock.calls.filter(([a]) => a === LIST_EVENTS);

beforeEach(() => {
  net = relay(); events = []; installed = true;
  mocks.settings = { labsBoardTime: true }; mocks.params = {}; mocks.on.clear(); mocks.active.clear();
  mocks.openView.mockReset(); mocks.toast.mockReset();
  mocks.cap.mockReset().mockImplementation(async () => ({ actions: installed ? [{ id: LIST_EVENTS }] : [] }));
  mocks.call.mockReset().mockImplementation(async (action: string) => (action === LIST_EVENTS ? { events, truncated: false } : {}));
});
afterEach(() => { for (const p of opened.splice(0)) p.close(); });

it("makes the meeting's frame on the first press, brings the next press to the same one, and opens the event from its mark", async () => {
  mocks.params = params();
  const asha = await person("usr_asha", "Asha");
  await eventually(() => expect(asha.words()).toEqual([whenSaid({ start: day(3), end: day(3) + HOUR }, Date.now())]));
  const [frame, ...rest] = frames();
  expect(rest).toEqual([]);
  expect(frame?.text).toBe("Weekly planning");
  expect(shapes().filter((s) => s.parent.id === frame?.id).map((s) => s.text)).toEqual([...SECTIONS]);
  expect(shapes().filter((s) => s.kind === "sticky").map((s) => s.text)).toEqual(["Budget", "Hiring", undefined, undefined, undefined]);
  // The empty note under Notes is open to type into.
  const field = asha.el.querySelector<HTMLTextAreaElement>("textarea.text-edit");
  expect(shapes().find((s) => s.id === shapes().find((x) => x.id === field?.dataset.shape)?.parent.id)?.text).toBe("Notes");
  expect(asha.notice()).toContain("Made a frame for “Weekly planning”");
  expect(asha.notice()).toContain("2 lines from the event are in it as sticky notes.");
  expect(link()).toEqual({ kind: "meeting", key: "e1", title: "Weekly planning", start: day(3), end: day(3) + HOUR, name: "Asha", state: "made", frame: frame?.id });

  // The same press again, as a restored view brings it, does nothing; a new one leads to the same frame.
  const n = shapes().length;
  await send(mocks.params);
  await send(params({ start: day(4), end: day(4) + HOUR }));
  expect(shapes()).toHaveLength(n);
  await eventually(() => expect(link()?.start).toBe(day(4)));
  await click(asha.marks()[0]);
  expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "e1", day: dayOf(day(4)) } });
  expect(asha.marks()[0]?.getAttribute("aria-label")).toMatch(/^Weekly planning, .*\. Open it in Schedule$/);
}, 20_000);

it("covers nothing that is on the board, and one Undo takes the frame away and frees the meeting", async () => {
  net.entries.set("s:1", { value: { kind: "sticky", parent: { id: "root", pos: "V" }, x: 600, y: 300, w: 160, h: 160, rot: 0, fill: "accent", stroke: "accent", text: "Mine" }, seq: 1, by: "usr_asha" });
  const asha = await person("usr_asha", "Asha");
  await send(params());
  await eventually(() => expect(asha.marks()).toHaveLength(1));
  const f = net.entries.get(frames()[0]?.id ?? "")?.value as { x: number; y: number; w: number; h: number };
  expect(f.x >= 760 || f.x + f.w <= 600 || f.y >= 460 || f.y + f.h <= 300).toBe(true);
  const undo = [...asha.el.querySelectorAll<HTMLButtonElement>(".handoff-notice button")].find((b) => b.textContent === "Undo");
  // A real press takes the keyboard from the note first.
  await act(async () => { undo?.focus(); });
  await click(undo);
  await eventually(() => expect(shapes().map((s) => s.text)).toEqual(["Mine"]));
  expect(asha.marks()).toEqual([]);
  await send(params());
  await eventually(() => expect(frames()).toHaveLength(1));
  expect(link()?.frame).toBe(frames()[0]?.id);
}, 20_000);

it("gives the frame the event's new name in one step of Undo, unless a person named it", async () => {
  const asha = await person("usr_asha", "Asha"), frameText = () => frames()[0]?.text;
  await send(params());
  await eventually(() => expect(frameText()).toBe("Weekly planning"));
  await act(async () => { (asha.el.querySelector("textarea.text-edit") as HTMLElement | null)?.blur(); });
  await send(params({ title: "Planning" }));
  await eventually(() => expect(frameText()).toBe("Planning"));
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, metaKey: false, bubbles: true })); });
  await eventually(() => expect(frameText()).toBe("Weekly planning"));
  expect(frames()).toHaveLength(1);
  // Put back by hand: it stays, now and after the next name.
  await send(params({ title: "Planning" }));
  await send(params({ title: "Spring planning" }));
  await eventually(() => expect(link()?.title).toBe("Spring planning"));
  await tick(100);
  expect(frameText()).toBe("Weekly planning");
}, 20_000);

it("gives each time of a repeating meeting its own frame, with a way to last time's while it is selected", async () => {
  const asha = await person("usr_asha", "Asha"), time = (n: number) => ({ key: `s@${dayOf(day(n))}`, series: "s", title: "Standup", start: day(n), end: day(n) + HOUR });
  await send(params(time(1)));
  await eventually(() => expect(asha.marks()).toHaveLength(1));
  await send(params(time(2)));
  await eventually(() => expect(asha.words().filter((w) => w === "Last time")).toHaveLength(1));
  expect(frames()).toHaveLength(2);
  await click(asha.marks().find((m) => m.textContent === "Last time"));
  // The first one has none before it.
  expect(asha.words()).not.toContain("Last time");
}, 20_000);

it("brings someone who may only look to the frame there is, and says so when there is none", async () => {
  const vic = await person("usr_vic", "Vic", "viewer");
  await send(params());
  await eventually(() => expect(vic.el.textContent).toContain(NONE_HERE));
  expect(shapes()).toEqual([]);
  expect(link()).toBeUndefined();
  net.entries.set("b:1", { value: { kind: "frame", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 600, h: 400, rot: 0, fill: "accent", stroke: "accent", text: "Weekly planning" }, seq: 1, by: "usr_ben" });
  net.room(MEETINGS_ROOM).entries.set(meetingLink("e1"), { value: { kind: "meeting", key: "e1", title: "Weekly planning", start: day(3), end: day(3) + HOUR, name: "Ben", state: "made", frame: "b:1" }, seq: 1, by: "usr_ben" });
  vic.close(); opened.pop();
  mocks.params = params({ title: "Renamed" });
  const val = await person("usr_val", "Val", "viewer");
  await eventually(() => expect(val.marks()).toHaveLength(1));
  expect(val.el.textContent).not.toContain(NONE_HERE);
  expect(link()?.title).toBe("Weekly planning");
}, 20_000);

it("shows the time Schedule has now, asked once, and never puts it on the board", async () => {
  events = [{ id: "e1", title: "Weekly planning", start: `${dayOf(day(5))}T09:30`, end: `${dayOf(day(5))}T10:00`, day: dayOf(day(5)) }];
  const asha = await person("usr_asha", "Asha");
  expect(asks()).toEqual([]);
  await send(params());
  const nine = new Date(day(5)).setHours(9, 30);
  await eventually(() => expect(asha.words()).toEqual([whenSaid({ start: nine, end: nine + HOUR }, Date.now())]));
  expect(asks()).toHaveLength(1);
  expect(asks()[0]?.[1]).toEqual({ from: dayOf(Date.now()), to: dayOf(day(30)), limit: 100 });
  expect(link()?.start).toBe(day(3));
  await click(asha.marks()[0]);
  expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({ params: { eventId: "e1", day: dayOf(nine) } }));
}, 20_000);

it("puts no Only me event on a team's board, whoever sends it", async () => {
  const asha = await person("usr_asha", "Asha");
  await send(params({ key: "me:e1" }));
  await tick(200);
  expect([shapes(), link("me:e1"), asha.notice()]).toEqual([[], undefined, ""]);
}, 20_000);

it("shows no mark without Schedule, and with the switch off opens no room, asks nothing and makes nothing", async () => {
  installed = false;
  const asha = await person("usr_asha", "Asha");
  await send(params());
  await eventually(() => expect(frames()).toHaveLength(1));
  await tick(100);
  expect(asha.marks()).toEqual([]);
  asha.close(); opened.pop();
  installed = true; mocks.settings = {}; mocks.cap.mockClear(); mocks.call.mockClear();
  mocks.params = params({ key: "e2" });
  const open = vi.fn(), ben = fakeCollab(teamScope("member", { id: "usr_ben", name: "Ben" }), net).collab;
  const el = document.createElement("div");
  mocks.collab = { ...ben, room: (name: string, o: never) => { open(name); return ben.room(name, o); } };
  await act(async () => { render(<App />, el); });
  await tick(300);
  expect(open).not.toHaveBeenCalledWith(MEETINGS_ROOM);
  expect(asks()).toEqual([]);
  expect(frames()).toHaveLength(1);
  expect(el.querySelector(".meeting-mark")).toBeNull();
  render(null, el);
}, 20_000);

it("leads the event to its frame when the connection goes while the frame is made", async () => {
  // From the frame on, all she writes waits on her device until `back`.
  const open = net.driver, kept: (() => Promise<void>)[] = [];
  let online = true;
  vi.spyOn(net, "driver").mockImplementation((ctx) => {
    const d = open(ctx);
    let deliver: ((m: CollabDriverEvent) => void) | undefined;
    return { ...d, listen: (cb) => { deliver = cb; return d.listen(cb); }, send: async (ops) => {
      if (ops.some((op) => op.op === "set" && (op.value as Kept).kind === "frame")) online = false;
      if (online) return d.send(ops);
      kept.push(async () => { const result = await d.send(ops); deliver?.({ k: "flushed", ops, result, resend: true }); });
      return { head: 0, applied: [], rejected: [], queued: true };
    } };
  });
  const asha = await person("usr_asha", "Asha");
  await send(params());
  await eventually(() => expect(asha.notice()).toContain("Made a frame for “Weekly planning”"));
  expect(asha.notice()).toContain("The others see it when you are back online.");
  expect(asha.marks()).toHaveLength(1);
  expect(frames()).toEqual([]);
  await act(async () => { for (const go of kept.splice(0)) await go(); });
  await tick();
  expect(frames()).toHaveLength(1);
  expect(link()).toMatchObject({ state: "made", frame: frames()[0]?.id });
}, 20_000);

it("works on a person's own board too, on this device", async () => {
  const team = teamScope("member", { id: "usr_asha", name: "Asha" });
  const asha = await person("usr_asha", "Asha", "member", { ...team, kind: "personal", key: "local/ws_1", role: "owner" } as never);
  await send(params());
  await eventually(() => expect(asha.marks()).toHaveLength(1));
  expect(asha.notice()).toContain("Made a frame");
  // Nothing to match a personal Schedule's answer by, so it is not asked.
  expect(asks()).toEqual([]);
}, 20_000);
