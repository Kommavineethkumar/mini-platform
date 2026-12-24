// What the first screen does not need waits for it (state/firstScreen.ts): the window's code, the host's answer, and the app in
// front having opened, or a while without one. Then one job at a time.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IDLE_FALLBACK_MS } from "./idle";

const s = vi.hoisted(() => ({}) as { boot: { value: { state: string } }; win: { value: unknown }; opens: { value: unknown[] }; aux: boolean });
vi.mock("./store", () => ({ get boot() { return s.boot; }, get isAuxiliaryWindow() { return s.aux; } }));
vi.mock("../windowModule", () => ({ get windowModule() { return s.win; } }));
vi.mock("./frameTiming", () => ({ get frameOpens() { return s.opens; } }));

const quiet = (ms = IDLE_FALLBACK_MS) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("requestIdleCallback", undefined);
  Object.assign(s, { boot: signal({ state: "loading" }), win: signal(null), opens: signal([]), aux: false });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("waits for the host, the window's code and the app in front, however long they take", async () => {
  const { afterFirstScreen } = await import("./firstScreen");
  const job = vi.fn();
  afterFirstScreen(job);
  await quiet(20_000);
  s.win.value = {};
  await quiet(20_000);
  expect(job).not.toHaveBeenCalled();
  s.boot.value = { state: "ready" };
  await quiet(500);
  expect(job).not.toHaveBeenCalled(); // the app in front is still opening
  s.opens.value = [{}];
  await quiet();
  expect(job).toHaveBeenCalledTimes(1);
});

it("does not wait for ever for an app: a page of Mini's own is in front, or the app hangs", async () => {
  const { afterFirstScreen, FIRST_APP_WAIT_MS } = await import("./firstScreen");
  const job = vi.fn();
  s.boot.value = { state: "ready" }; s.win.value = {};
  afterFirstScreen(job);
  await quiet(FIRST_APP_WAIT_MS + IDLE_FALLBACK_MS);
  expect(job).toHaveBeenCalledTimes(1);
});

it("runs one job at a time, the next one after a failed one too, and later ones at once", async () => {
  const { afterFirstScreen } = await import("./firstScreen");
  const ran: string[] = [];
  let first!: () => void;
  afterFirstScreen(() => { ran.push("a"); return new Promise<void>((ok) => { first = ok; }); });
  afterFirstScreen(() => { ran.push("b"); throw new Error("no"); });
  afterFirstScreen(() => { ran.push("c"); });
  s.boot.value = { state: "ready" }; s.win.value = {}; s.opens.value = [{}];
  await quiet(5000);
  expect(ran).toEqual(["a"]);
  first();
  await quiet();
  expect(ran).toEqual(["a", "b"]);
  await quiet();
  expect(ran).toEqual(["a", "b", "c"]);
  const late = vi.fn();
  afterFirstScreen(late);
  await quiet();
  expect(late).toHaveBeenCalledTimes(1);
});

it("a window without the frame (the floating search bar, the menu bar) waits only for the host", async () => {
  s.aux = true;
  const { afterFirstScreen, FIRST_APP_WAIT_MS } = await import("./firstScreen");
  const job = vi.fn();
  afterFirstScreen(job);
  s.boot.value = { state: "ready" };
  await quiet(FIRST_APP_WAIT_MS + IDLE_FALLBACK_MS);
  expect(job).toHaveBeenCalledTimes(1);
});
