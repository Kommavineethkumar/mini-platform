import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFaultReporter, isBlankPage } from "../src/faults";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const page = (text: string, media = false) => ({ body: { innerText: text, textContent: text, querySelector: () => (media ? {} : null) } }) as unknown as Document;

describe("isBlankPage", () => {
  it("is blank with no text and nothing to look at, in a body that is missing too", () => {
    expect(isBlankPage(page(""))).toBe(true);
    expect(isBlankPage(page("  \n "))).toBe(true);
    expect(isBlankPage({ body: null } as unknown as Document)).toBe(true);
  });
  it("is not blank with text, or with a picture, canvas or control on it", () => {
    expect(isBlankPage(page("Notes"))).toBe(false);
    expect(isBlankPage(page("", true))).toBe(false);
  });
});

describe("installFaultReporter", () => {
  let handlers: Map<string, (e: Record<string, unknown>) => void>;
  let posts: { type: string; payload: Record<string, unknown> }[];
  let text = "Notes";
  const doc = () => ({
    defaultView: { addEventListener: (t: string, f: (e: Record<string, unknown>) => void) => handlers.set(t, f), removeEventListener: (t: string) => handlers.delete(t) },
    body: { get innerText() { return text; }, querySelector: () => null },
  }) as unknown as Document;
  const start = () => installFaultReporter({ post: (type, payload) => posts.push({ type, payload }) }, doc());
  beforeEach(() => { vi.useFakeTimers(); handlers = new Map(); posts = []; text = "Notes"; });
  afterEach(() => vi.useRealTimers());

  it("reports an uncaught error a moment later, with the page still usable", () => {
    start();
    present(handlers.get("error"))({ error: new TypeError("x is not a function"), message: "Script error." });
    expect(posts).toEqual([]);
    vi.advanceTimersByTime(300);
    expect(posts).toEqual([{ type: "app.error", payload: { kind: "error", blank: false, message: "x is not a function" } }]);
  });

  it("does not report the browser's resize-observer notice: nothing broke, and an app that lays out in a narrow window raises it", () => {
    start();
    present(handlers.get("error"))({ message: "ResizeObserver loop completed with undelivered notifications." });
    present(handlers.get("error"))({ message: "ResizeObserver loop limit exceeded" });
    vi.advanceTimersByTime(1000);
    expect(posts).toEqual([]);
    present(handlers.get("error"))({ error: new TypeError("x is not a function") });
    vi.advanceTimersByTime(300);
    expect(posts).toHaveLength(1);
  });

  it("keeps quiet about WebKit's nameless form of that notice, unless the page went blank", () => {
    start();
    present(handlers.get("error"))({ message: "Script error.", lineno: 0 });
    vi.advanceTimersByTime(1000);
    expect(posts).toEqual([]);
    text = "";
    present(handlers.get("error"))({ message: "Script error.", lineno: 0 });
    vi.advanceTimersByTime(300);
    expect(posts).toEqual([{ type: "app.error", payload: { kind: "error", blank: true, message: "Script error." } }]);
  });

  it("says the page is blank when the error emptied it", () => {
    start();
    present(handlers.get("unhandledrejection"))({ reason: new Error("render failed") });
    text = ""; // the throw unmounted the app's root before the report went out
    vi.advanceTimersByTime(300);
    expect(present(posts[0]).payload).toEqual({ kind: "rejection", blank: true, message: "render failed" });
  });

  it("sends a message once, at most three reports, and keeps to a short plain message", () => {
    start();
    for (let i = 0; i < 6; i++) present(handlers.get("error"))({ error: new Error("same") });
    for (let i = 0; i < 6; i++) present(handlers.get("unhandledrejection"))({ reason: `other ${i}\n\n ${"y".repeat(400)}` });
    vi.advanceTimersByTime(1000);
    expect(posts).toHaveLength(3);
    expect((present(posts[1]).payload.message as string).length).toBeLessThanOrEqual(160);
    expect(present(posts[1]).payload.message).not.toMatch(/\n/);
  });

  it("stops listening, and drops a report still waiting, when it is stopped", () => {
    const stop = start();
    present(handlers.get("error"))({ error: new Error("late") });
    stop();
    vi.advanceTimersByTime(1000);
    expect(posts).toEqual([]);
    expect(handlers.size).toBe(0);
  });
});
