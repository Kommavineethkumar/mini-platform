import { expect, it, vi } from "vitest";
import type { InvokeRequest, InvokeResponse } from "@mini/types";
import { lettingGo, type StoppableInvoke } from "./letGo";

const hangs = () => {
  const signals: AbortSignal[] = [];
  const invoke: StoppableInvoke = (_r, init) => new Promise((_ok, no) => { const s = init!.signal; signals.push(s); s.addEventListener("abort", () => no(new Error("stopped"))); });
  return { invoke, open: () => signals.filter((s) => !s.aborted).length };
};
const ask = (action: string): InvokeRequest => ({ action, input: {} });

it("ends the questions that are still out when the search is over, and one the search no longer waits for by itself", async () => {
  vi.useFakeTimers();
  try {
    const app = hangs(), one = lettingGo(app.invoke, 2500);
    const failed = Promise.allSettled([one.invoke(ask("a")), one.invoke(ask("b"))]);
    expect(app.open()).toBe(2);
    one.stop();
    expect(app.open()).toBe(0);
    expect((await failed).map((r) => r.status)).toEqual(["rejected", "rejected"]);

    const two = lettingGo(app.invoke, 2500).invoke(ask("c")).catch(() => "ended");
    vi.advanceTimersByTime(2499);
    expect(app.open()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(app.open()).toBe(0);
    expect(await two).toBe("ended");
  } finally { vi.useRealTimers(); }
});

it("passes an answer on, and does not end a question that was answered", async () => {
  let signal: AbortSignal | undefined;
  const ok = { status: "ok", output: 1 } as InvokeResponse;
  const s = lettingGo(async (_r, init) => { signal = init?.signal; return ok; });
  expect(await s.invoke(ask("a"))).toBe(ok);
  s.stop();
  expect(signal?.aborted).toBe(false);
});
