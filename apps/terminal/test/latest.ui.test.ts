// @vitest-environment happy-dom
// The way back to the newest output (src/latest.ts): only while a pane is scrolled back, never over a program that has the whole screen.
import type { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LatestPill, readingBack } from "../src/latest";

let host: HTMLDivElement, hears: Record<string, () => void>, buffer: { type: string; baseY: number; viewportY: number }, term: { scrollToBottom: ReturnType<typeof vi.fn>; scrollLines: ReturnType<typeof vi.fn>; focus: ReturnType<typeof vi.fn> }, went: ReturnType<typeof vi.fn>, pill: LatestPill;
const on = (name: string) => (fn: () => void) => { hears[name] = fn; return { dispose() { delete hears[name]; } }; };
const button = () => host.querySelector<HTMLButtonElement>(".latest-pill");
const scrollTo = (viewportY: number) => { buffer.viewportY = viewportY; hears.scroll(); vi.runAllTimers(); };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout"] });
  host = document.body.appendChild(document.createElement("div"));
  hears = {};
  buffer = { type: "normal", baseY: 100, viewportY: 100 };
  term = { scrollToBottom: vi.fn(), scrollLines: vi.fn(), focus: vi.fn() };
  went = vi.fn();
  pill = new LatestPill(host, { ...term, onScroll: on("scroll"), onResize: on("resize"), onWriteParsed: on("write"), buffer: { active: buffer, onBufferChange: on("buffer") } } as unknown as Terminal, went);
});
afterEach(() => { pill.dispose(); host.remove(); vi.useRealTimers(); });

it("counts a few rows as reading back, and no program with its own screen", () => {
  expect(readingBack({ type: "normal", baseY: 100, viewportY: 98 })).toBe(false);
  expect(readingBack({ type: "normal", baseY: 100, viewportY: 97 })).toBe(true);
  expect(readingBack({ type: "alternate", baseY: 100, viewportY: 0 })).toBe(false);
});

it("comes while the pane is scrolled back, says when more was printed, and goes at the end", () => {
  hears.write();
  expect(pill.said).toBeNull();
  scrollTo(40);
  expect(pill.said).toBe("Latest");
  expect(button()?.tabIndex).toBe(0);
  hears.write();
  expect(pill.said).toBe("New output");
  scrollTo(100);
  expect(button()).toBeNull();
  scrollTo(10);
  expect(pill.said).toBe("Latest");
});

it("a press goes down and gives the terminal the keyboard", () => {
  scrollTo(40);
  button()?.click();
  expect(term.scrollToBottom).toHaveBeenCalledOnce();
  expect(went).toHaveBeenCalledOnce();
  expect(button()).toBeNull();
});

it("leaves nothing behind when the session closes", () => {
  scrollTo(40);
  pill.dispose();
  expect(button()).toBeNull();
  expect(hears).toEqual({});
});
