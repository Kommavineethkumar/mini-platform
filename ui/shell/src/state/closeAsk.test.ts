// Close the main window while work is running (flow SHL-32): whether the close quits, as the desktop decides it, and the question.
import { expect, it, vi } from "vitest";
import { closeOrAsk, closeQuestion, closeQuits, type CloseFacts } from "./closeAsk";
import type { BackgroundInfo } from "./backgroundLogic";
import type { TailItem } from "./pointerTail";

const bg = (over: Partial<BackgroundInfo> = {}): BackgroundInfo => ({
  supported: true, keepRunning: false, startAtLogin: false, island: false, allowed: true, pausedUntil: null,
  tray: { available: true, name: "menu bar" }, login: null, dock: false, ...over,
});
const facts = (over: Partial<CloseFacts> = {}): CloseFacts => ({ isMain: true, background: bg(), otherWindows: 0, ...over });
const work = (n: number) => Array.from({ length: n }, (_, k) => ({ kind: "download", label: "Download", line: `file-${k}.zip · 40%` }) as unknown as TailItem);

it("quits when background Mini is off, not allowed, or has no icon, and no other window is open", () => {
  expect(closeQuits(facts())).toBe(true);
  expect(closeQuits(facts({ background: bg({ keepRunning: true, allowed: false }) }))).toBe(true);
  expect(closeQuits(facts({ background: bg({ keepRunning: true, tray: { available: false, name: "" } }) }))).toBe(true);
});

it("hides when background Mini is usable or a pop-out is open", () => {
  expect(closeQuits(facts({ background: bg({ keepRunning: true }) }))).toBe(false);
  expect(closeQuits(facts({ otherWindows: 1 }))).toBe(false);
});

it("cannot tell for another window, an unread or windowless host, or an icon in an unknown state", () => {
  expect(closeQuits(facts({ isMain: false }))).toBeNull();
  expect(closeQuits(facts({ background: null }))).toBeNull();
  expect(closeQuits(facts({ background: bg({ supported: false }) }))).toBeNull();
  expect(closeQuits(facts({ background: bg({ keepRunning: true, tray: null }) }))).toBeNull();
});

it("words the question like Quit's, saying that closing quits", () => {
  expect(closeQuestion([])).toBeNull();
  expect(closeQuestion(work(1))).toEqual({ title: "Close Mini?", body: "Closing this window quits Mini. One thing is still running, and quitting stops it.", list: ["Download: file-0.zip · 40%"] });
  const q = closeQuestion(work(7));
  expect(q?.body).toBe("Closing this window quits Mini. Seven things are still running, and quitting stops them.");
  expect(q?.list).toHaveLength(6);
  expect(q?.list[5]).toBe("and 2 more");
});

it("asks only when the close quits with work running; otherwise closes at once", () => {
  const close = vi.fn(), ask = vi.fn();
  expect(closeOrAsk(work(2), facts(), close, ask)).toBe("asked");
  expect(ask).toHaveBeenCalledWith(expect.objectContaining({ title: "Close Mini?", confirm: "Close anyway", danger: true }));
  expect(close).not.toHaveBeenCalled();
  expect(closeOrAsk([], facts(), close, ask)).toBe("closed");
  expect(closeOrAsk(work(2), facts({ background: bg({ keepRunning: true }) }), close, ask)).toBe("closed");
  expect(closeOrAsk(work(2), facts({ background: null }), close, ask)).toBe("closed");
  expect(close).toHaveBeenCalledTimes(3);
  expect(ask).toHaveBeenCalledTimes(1);
});
