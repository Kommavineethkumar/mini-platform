// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostApi, HostWidget } from "../src/client";
import { FIRST_WAITS, LATE_RETRY_MS, NotYet, firstAnswer } from "../src/core/firstAnswer";
import { Scheduler } from "../src/core/scheduler";
import type { Instance, WidgetDecl } from "../src/core/types";
import { Store, type WState } from "../src/store";
import { StoreCtx } from "../src/ui/ctx";
import { Body } from "../src/ui/Grid";

const notes: WidgetDecl = { appId: "notes", appName: "Notes", id: "pinned", title: "Pinned notes", action: "notes.pinned.v1", sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 300 };
const inst: Instance = { id: "n1", ref: { t: "app", app: "notes", widget: "pinned" }, size: "m" };
const coming: HostWidget = { status: "loading", data: null };
const here: HostWidget = { status: "ok", data: { kind: "metric", value: "3", label: "pinned" } };
const failed: HostWidget = { status: "error", data: null, error: "Notes could not read its list." };

/** A clock the test drives, that lets what a timer started finish before the next one. */
function fakeClock() {
  let now = 1_000_000, id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
  return { settle, clock: { now: () => now, setTimer: (fn: () => void, ms: number) => { timers.set(++id, { at: now + ms, fn }); return id; }, clearTimer: (h: unknown) => { timers.delete(h as number); } },
    advance: async (ms: number) => {
      const end = now + ms;
      for (;;) {
        await settle();
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]); now = Math.max(now, due[1].at); due[1].fn();
      }
      now = end; await settle();
    } };
}

const [WAIT0 = 0, WAIT1 = 0] = FIRST_WAITS;
const host = document.createElement("div");
document.body.append(host);
let store: Store | undefined;
afterEach(() => { render(null, host); store?.dispose(); store = undefined; });

async function open(answers: HostWidget[]) {
  const c = fakeClock();
  const widgetRead = vi.fn(async (): Promise<HostWidget> => (answers.length > 1 ? answers.shift() : answers[0]) ?? coming);
  const api = {
    widgets: async () => ({ decls: [notes], source: "widgets" }), actions: async () => [], invokeRead: async () => ({}), invokePerson: async () => ({}),
    activity: async () => [], requests: async () => ({ ok: true, requests: [] }), summary: async () => ({ count: 0, apps: [], sessions: null, source: "actions" }),
    appIconUrl: () => "", openView: () => {}, askAgent: async () => "intent", toast: () => {}, widgetRead,
  } as HostApi;
  const kv = { get: async (k: string) => (k === "dashboard.v1" ? { v: 1, items: [inst], customs: {} } : null), set: async () => {} };
  const s = new Store({ host: api, kv, clock: c.clock, now: c.clock.now });
  store = s;
  await s.load();
  s.decls.value = [notes];
  s.doc.value = { v: 1, items: [inst], customs: {}, edited: true, seeded: [] };
  s.sync();
  await c.settle();
  const draw = async () => { await act(() => render(<StoreCtx.Provider value={s}><Body inst={inst} st={s.state("n1").value as WState} act={{ open: () => {}, run: async () => true }} /></StoreCtx.Provider>, host)); };
  return { ...c, s, widgetRead, draw };
}

describe("a widget's first answer that comes late", () => {
  it("is asked for again by itself and never shown as a failure", async () => {
    const t = await open([coming, coming, here]);
    await t.draw();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).not.toContain("Try again");
    await t.advance(WAIT0 + WAIT1);
    expect(t.widgetRead).toHaveBeenCalledTimes(3);
    expect(t.s.state("n1").value.status).toBe("ok");
    await t.draw();
    expect(host.textContent).toContain("3");
  });

  it("says so calmly when it takes long, and fills in without a press", async () => {
    const slow = [...FIRST_WAITS.map(() => coming), coming, here];
    const t = await open(slow);
    await t.advance(FIRST_WAITS.reduce((a, b) => a + b, 0));
    await t.draw();
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Waiting for Notes. This fills in by itself.");
    expect(host.querySelector('[role="alert"], button')).toBeNull();
    await t.advance(LATE_RETRY_MS);
    await t.draw();
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.textContent).toContain("3");
  });

  it.each([["at once", [failed]], ["after a wait", [coming, failed]]])("keeps a real error an error, %s", async (_when, answers) => {
    const t = await open(answers);
    await t.advance(WAIT0);
    await t.draw();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Notes could not read its list.");
    expect(host.querySelector("button")?.textContent).toBe("Try again");
    // A failure still backs off: nothing asks again in the next seconds.
    const asked = t.widgetRead.mock.calls.length;
    await t.advance(20_000);
    expect(t.widgetRead).toHaveBeenCalledTimes(asked);
  });
});

it("stops looking once the answer is no longer wanted", async () => {
  const again = vi.fn(async () => here);
  await expect(firstAnswer(coming, again, async () => {}, () => false)).resolves.toBe(coming);
  expect(again).not.toHaveBeenCalled();
});

it("reads a late widget again soon, a little later each time, and at most a minute apart", async () => {
  const c = fakeClock(), s = new Scheduler({ clock: c.clock });
  const load = vi.fn(async () => { throw new NotYet("Notes"); });
  s.add("a", 300, load);
  await c.settle();
  await c.advance(LATE_RETRY_MS); expect(load).toHaveBeenCalledTimes(2);
  await c.advance(LATE_RETRY_MS); expect(load).toHaveBeenCalledTimes(2);
  await c.advance(LATE_RETRY_MS); expect(load).toHaveBeenCalledTimes(3);
  await c.advance(10 * 60_000); expect(load.mock.calls.length).toBeGreaterThan(9);
  s.dispose();
});
