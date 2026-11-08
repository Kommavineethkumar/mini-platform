import { describe, expect, it } from "vitest";
import { formatArgs, installConsoleLog } from "./consoleLog";

function fakeWindow() {
  const handlers: Record<string, ((e: any) => void)[]> = {};
  const logged: string[] = [];
  const console = { warn: (...a: unknown[]) => void logged.push(`warn:${a.join(" ")}`), error: (...a: unknown[]) => void logged.push(`error:${a.join(" ")}`) };
  const w = {
    console,
    addEventListener: (t: string, h: (e: any) => void) => void (handlers[t] ??= []).push(h),
    removeEventListener: (t: string, h: (e: any) => void) => { handlers[t] = (handlers[t] ?? []).filter((x) => x !== h); },
  };
  return { w: w as unknown as Window & typeof globalThis, handlers, logged };
}

describe("shell console to the log file", () => {
  it("sends warnings and errors, keeps the console working, and undoes itself", () => {
    const { w, logged } = fakeWindow();
    const sent: any[] = [];
    const undo = installConsoleLog((m) => sent.push(m), () => 0, w);
    w.console.warn("slow", "frame");
    w.console.error(new Error("boom"));
    expect(sent.map((m) => [m.level, m.text.startsWith("Error: boom") || m.text])).toEqual([["warn", "slow frame"], ["error", true]]);
    expect(logged).toHaveLength(2);
    undo();
    w.console.warn("after");
    expect(sent).toHaveLength(2);
  });

  it("reports uncaught errors and rejections, and rate limits a flood", () => {
    const { w, handlers } = fakeWindow();
    const sent: any[] = [];
    let t = 0;
    installConsoleLog((m) => sent.push(m), () => t, w);
    handlers.error![0]!({ message: "x is not a function", filename: "http://127.0.0.1/assets/index.js", lineno: 4 });
    handlers.unhandledrejection![0]!({ reason: "nope" });
    expect(sent.map((m) => m.text)).toEqual(["uncaught: x is not a function (index.js:4)", "unhandled rejection: nope"]);
    for (let i = 0; i < 100; i++) w.console.error("again");
    expect(sent.length).toBe(30);
    t = 61_000;
    w.console.error("later");
    expect(sent.length).toBe(31);
  });

  it("caps long text and survives odd values", () => {
    expect(formatArgs(["a".repeat(2000)]).length).toBe(803);
    const cyc: any = {}; cyc.self = cyc;
    expect(formatArgs([cyc, undefined, 3])).toContain("undefined 3");
  });

  it("does not let a failing channel break the shell", () => {
    const { w } = fakeWindow();
    installConsoleLog(() => { throw new Error("ipc gone"); }, () => 0, w);
    expect(() => w.console.error("still fine")).not.toThrow();
  });
});
