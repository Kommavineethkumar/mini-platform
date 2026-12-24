// @vitest-environment happy-dom
// Today on your phone (labs.phonetoday): the pure wire both ends share (src/today.ts) and the card on the phone's first tab
// (ui/Today.tsx). The phone names a thing by its id and sends no words; a call at a web address opens on the phone, only when pressed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { RemoteCommand, RemoteCommandResult } from "../src/protocol";
import { emptySnapshot, normalizeSnapshot } from "../src/model";
import { MAX_DUE, TODAY_STATUS, ahead, eventWhen, joinable, parseToday, parseTodayWire, takeTodayDigest, todayCommand, todayItem, type Today as Day, type TodayWire } from "../src/today";
import { DUE_FIRST, SLOW_MS, Today, WISH_MS } from "../src/ui/Today";
import type { RemoteCtl } from "../src/ui/state";

// Thursday 24 December 2026, 11:20.
const NOW = new Date(2026, 11, 24, 11, 20).getTime();
const at = (h: number, m = 0) => new Date(2026, 11, 24, h, m).getTime();
const day = (o: Partial<Day> = {}): Day => ({
  v: 1, day: "2026-12-24", more: 0, dueMore: 0, silent: [],
  events: [{ id: "e1", title: "Design review", start: at(11, 30), end: at(12), join: { url: "https://meet.example/abc" } }, { id: "e2", start: at(15), end: at(16) }],
  due: [{ id: "d1", title: "Send the invoice", where: "To do", can: true }, { id: "d2", title: "Renew passport", where: "To do", late: true, can: true }, { id: "d3", title: "Sign off the report", where: "In review" }], ...o,
});

describe("the wire", () => {
  it("reads only a look, or an id with what to do, and never words", () => {
    expect(parseTodayWire({ today: 1, kind: "look", id: "x", text: "hi" })).toEqual({ today: 1, kind: "look" });
    for (const kind of ["tick", "untick", "open"]) expect(parseTodayWire({ today: 1, kind, id: "a1", title: "x" })).toEqual({ today: 1, kind, id: "a1" });
    for (const bad of [null, "x", {}, { today: 2, kind: "look" }, { today: 1, kind: "delete", id: "a1" }, { today: 1, kind: "tick" }, { today: 1, kind: "tick", id: "../x" }, { today: 1, kind: "tick", id: "x".repeat(99) }]) expect(parseTodayWire(bad)).toBeNull();
    expect(todayCommand({ today: 1, kind: "look" })).toEqual({ op: "focus_app", appId: "core", viewId: "today", openIfClosed: false, target: "host", params: { today: 1, kind: "look" } });
  });

  it("is checked again as it arrives, and never shows among the top bar's items", () => {
    const other = { appId: "dev.mini.notes", text: "2" };
    expect(takeTodayDigest([other, todayItem(day())])).toEqual({ digest: day(), rest: [other] });
    const snap = normalizeSnapshot({ shell: { statusItems: [other, { appId: TODAY_STATUS, today: day() }] } });
    expect(snap.today).toEqual(day());
    expect(snap.shell.statusItems).toEqual([other]);
    const odd = parseToday({ ...day(), day: "today", more: -4, silent: ["a\nb", 3], events: [{ id: "e", title: "x", end: at(12), start: "now", join: { url: "javascript:alert(1)" } }, { id: "e3", end: "x" }, { id: "e4", title: "In the clear", start: at(11), end: at(12), join: { url: "http://meet.example/" } }], due: Array.from({ length: 50 }, (_, i) => ({ id: `d${i}`, title: `x${"y".repeat(500)}`, where: 4 })) });
    expect([odd?.day, odd?.more, odd?.silent, odd?.due.length]).toEqual(["", 0, ["a b"], MAX_DUE]);
    expect(odd?.events.map((e) => [e.id, e.start, e.join])).toEqual([["e", null, undefined], ["e4", at(11), undefined]]);
    for (const bad of [null, [], { v: 2 }]) expect(parseToday(bad)).toBeNull();
  });

  it("says when in words, by the phone's own clock", () => {
    expect(eventWhen({ start: at(11), end: at(12) }, NOW)).toMatch(/^Now, until 12:00/);
    expect(eventWhen({ start: at(11, 30), end: at(12) }, NOW)).toMatch(/^In 10 min, at 11:30/);
    expect(eventWhen({ start: at(15), end: at(16) }, NOW)).toMatch(/^At 0?3:00|^At 15:00/);
    expect(eventWhen({ start: null, end: at(23) }, NOW)).toBe("All day");
    const all = { id: "a", start: null, end: at(23, 59) }, over = { id: "o", start: at(9), end: at(10) }, next = { id: "n", start: at(13), end: at(14) };
    expect(ahead([all, over, next], NOW).map((e) => e.id)).toEqual(["n", "a"]);
    expect(joinable({ id: "x", start: at(11, 31), end: at(12), join: { here: true } }, NOW)).toBe(false);
    expect(joinable({ id: "x", start: at(11, 30), end: at(12), join: { here: true } }, NOW)).toBe(true);
  });
});

describe("the card on the phone", () => {
  let root: HTMLElement, sent: TodayWire[], said: [string, string | undefined][], answer: RemoteCommandResult, needs: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    root = document.body.appendChild(document.createElement("div")); sent = []; said = []; answer = { ok: true }; needs = vi.fn();
  });
  afterEach(async () => { await act(async () => render(null, root)); root.remove(); vi.useRealTimers(); });
  const say = (text: string, kind?: string) => { said.push([text, kind]); };
  const haptic = () => {};
  const source = { send: async (c: RemoteCommand) => { sent.push((c as unknown as { params: TodayWire }).params); return answer; } };
  const show = async (today: Day | null, o: { online?: boolean; requests?: number } = {}) => {
    const s = emptySnapshot();
    const snapshot = { ...s, today, requests: Array.from({ length: o.requests ?? 0 }, () => ({})) };
    const ctl = { snapshot, visible: true, source, say, haptic, feedback: {} } as unknown as RemoteCtl;
    await act(async () => { render(<Today ctl={ctl} online={o.online ?? true} onNeeds={needs} />, root); });
  };
  const words = () => root.textContent ?? "";
  const button = (t: string) => [...root.querySelectorAll<HTMLElement>("button, a")].find((b) => b.textContent === t || b.getAttribute("aria-label") === t);
  const press = (t: string) => act(async () => { button(t)!.click(); });
  const boxes = () => [...root.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const pressed = () => sent.filter((w) => w.kind !== "look");

  it("is not there while the computer publishes no day", async () => {
    await show(null, { requests: 2 });
    expect(root.childElementCount).toBe(0);
    expect(sent).toEqual([]);
  });

  it("says what is next with its call, the rest of the day, and what is due, and asks for a fresh day once", async () => {
    await show(day());
    expect(sent).toEqual([{ today: 1, kind: "look" }]);
    expect(root.querySelector(".td-next")?.textContent).toMatch(/Design review.*In 10 min, at 11:30.*Join/);
    const join = button("Join Design review") as HTMLAnchorElement;
    expect([join.href, join.target, join.rel]).toEqual(["https://meet.example/abc", "_blank", "noopener noreferrer"]);
    expect(root.querySelector(".td-later")?.textContent).toContain("An event only you see");
    expect(boxes()).toHaveLength(2);
    expect(words()).toContain("Overdue");
    expect(words()).toContain("Sign off the report");
    await show(day({ events: [{ id: "e2", start: at(15), end: at(16) }] }));
    expect(words()).toContain("Its name stays on your computer");
    await press("Open this event on your computer");
    expect(pressed()).toEqual([{ today: 1, kind: "open", id: "e2" }]);
    expect(said).toEqual([["Opened on your computer.", "ok"]]);
    expect(sent.filter((w) => w.kind === "look")).toHaveLength(1);
  });

  it("ticks at once, tells the computer the id alone, and can put it back", async () => {
    await show(day());
    await act(async () => { boxes()[0]?.click(); });
    expect(boxes()[0]?.checked).toBe(true);
    expect(pressed()).toEqual([{ today: 1, kind: "tick", id: "d1" }]);
    await show(day({ due: day().due.map((x) => (x.id === "d1" ? { ...x, done: true as const } : x)) }));
    await wait(WISH_MS + 100);
    expect(boxes()[0]?.checked).toBe(true);
    expect(root.querySelector(".td-row.done")?.textContent).toBe("Send the invoiceDone");
    await act(async () => { boxes()[0]?.click(); });
    expect(pressed().at(-1)).toEqual({ today: 1, kind: "untick", id: "d1" });
  });

  it("puts the box back and says why when it did not work, when it waits for a yes, or when nothing came", async () => {
    await show(day());
    await act(async () => { boxes()[0]?.click(); });
    await show(day({ say: { id: "d1", text: "This needs your yes first. It waits in Requests." } }));
    expect(boxes()[0]?.checked).toBe(false);
    expect(said).toEqual([["This needs your yes first. It waits in Requests.", "err"]]);
    await act(async () => { boxes()[1]?.click(); });
    expect(boxes()[1]?.checked).toBe(true);
    await wait(WISH_MS + 100);
    expect(boxes()[1]?.checked).toBe(false);
  });

  it("a phone that may only read keeps the day and loses the boxes", async () => {
    answer = { ok: false, error: { code: "forbidden", message: "no" } };
    await show(day());
    await wait(10);
    expect(boxes()).toHaveLength(0);
    expect(words()).toContain("Send the invoice");
    expect(button("Join Design review")).toBeDefined();
    expect(said).toEqual([]);
  });

  it("leads to what waits for a yes", async () => {
    await show(day(), { requests: 2 });
    await press("2 requests wait for your yes");
    expect(needs).toHaveBeenCalledOnce();
  });

  it("says plainly when it is still reading, locked, offline, empty, or missing an app", async () => {
    const none = { events: [], due: [] };
    await show(day({ ...none, day: "" }));
    expect(words()).toContain("Reading your day…");
    await wait(SLOW_MS + 100);
    expect(words()).toContain("Check that Mini is open there.");
    await show(day({ ...none, day: "", locked: true }));
    expect(words()).toContain("Mini is locked on your computer.");
    await show(day({ day: "2026-12-23" }), { online: false });
    expect(words()).toContain("once your computer is reachable");
    expect(words()).not.toContain("Send the invoice");
    await show(day(none));
    expect(words()).toContain("Nothing more today.");
    await show(day({ silent: ["Schedule"], events: [] }));
    expect(words()).toContain("Schedule did not answer, so this may not be all.");
  });

  it("shows a few of many, and the rest on a press", async () => {
    await show(day({ due: Array.from({ length: MAX_DUE }, (_, i) => ({ id: `d${i}`, title: `Task ${i}`, where: "", can: true as const })), dueMore: 12 }));
    expect(boxes()).toHaveLength(DUE_FIRST);
    expect(words()).not.toContain("on your computer");
    await press(`Show ${MAX_DUE - DUE_FIRST} more`);
    expect(boxes()).toHaveLength(MAX_DUE);
    expect(words()).toContain("And 12 more on your computer");
  });
});
