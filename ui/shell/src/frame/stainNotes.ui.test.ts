// @vitest-environment happy-dom
// Stain reaches Notes (round seventy-eight): the switch and the values are the Agent's, which Notes cannot read, so the shell
// asks the Agent as the person and tells Notes frames, and only them, `labs.stain {on, values}`. Nothing is read while no
// Notes document is open; nothing is asked of the Agent while the lab is off; a failure shows no marks rather than stale ones.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MiniEvent } from "@mini/types";
import { markReady, registerFrame } from "./bridge";
import { NOTES_APP } from "./kinNotes";
import { REFRESH_AFTER_MS, STAIN_COMMAND, cleanNoteStains, createStainNotes } from "./stainNotes";

const SITE = "harbourferries.example";
const VALUES = [{ value: "pay@harbourferries.example", origin: SITE }, { value: "https://harbourferries.example/pay", origin: SITE }];

function relay(over: { on?: boolean; open?: boolean; values?: unknown; fail?: boolean } = {}) {
  const state = { on: over.on ?? true, open: over.open ?? true, values: over.values ?? { values: VALUES }, fail: over.fail ?? false };
  const told: Record<string, unknown>[] = [];
  const readOn = vi.fn(async () => state.on);
  const fetch = vi.fn(async () => { if (state.fail) throw new Error("refused"); return state.values; });
  const timers: (() => void)[] = [];
  const r = createStainNotes({
    readOn, fetch, notesOpen: () => state.open,
    tell: (m) => { told.push(m); },
    setTimer: (fn) => { timers.push(fn); return timers.length; },
    clearTimer: (t) => { timers[(t as number) - 1] = () => {}; },
  });
  return { r, state, told, readOn, fetch, timers, args: () => told.map((m) => m.args) };
}
const settings = (labsStain: unknown): MiniEvent => ({ type: "app.settings", at: 1, appId: "dev.mini.agent", settings: { labsStain } });
const agentWrote = (app: string, sideEffect = "local"): MiniEvent => ({ type: "activity.appended", at: 1, activity: { kind: "action.invoke", result: "ok", appId: app, action: `${app}.update.v1`, actor: { kind: "agent", appId: "dev.mini.agent", runId: "run_1" }, detail: { sideEffect } } });
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the shell tells Notes which values came from web pages", () => {
  it("a Notes document that gets ready hears the values while the lab is on", async () => {
    const { r, args, fetch } = relay();
    r.ready();
    await flush();
    expect(args()).toEqual([{ on: true, values: VALUES }]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("asks the Agent nothing while the lab is off, and says nothing to a frame that never heard it on", async () => {
    const { r, told, fetch } = relay({ on: false });
    r.ready();
    await flush();
    expect(told).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reads nothing while no Notes document is open", async () => {
    const { r, told, readOn, fetch } = relay({ open: false });
    r.ready();
    r.tap(settings(true));
    await flush();
    expect(told).toEqual([]);
    expect(readOn).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("follows the switch from the Agent's settings, off taking the marks away", async () => {
    const { r, args, state, readOn } = relay({ on: false });
    r.tap(settings(true));
    await flush();
    state.on = false;
    r.tap(settings(false));
    await flush();
    expect(args()).toEqual([{ on: true, values: VALUES }, { on: false }]);
    expect(readOn).not.toHaveBeenCalled(); // the event said it
  });

  it("asks again shortly after an Agent run changed something in Notes, not for a read or another app", async () => {
    const { r, args, timers, state } = relay();
    r.tap(agentWrote("dev.mini.files"));
    r.tap(agentWrote(NOTES_APP, "none"));
    expect(timers).toHaveLength(0);
    r.tap(agentWrote(NOTES_APP));
    r.tap(agentWrote(NOTES_APP));
    expect(timers).toHaveLength(2);
    state.values = { values: [VALUES[0]] };
    for (const t of timers) t();
    await flush();
    expect(args()).toEqual([{ on: true, values: [VALUES[0]] }]); // the first timer was cleared by the second
    expect(REFRESH_AFTER_MS).toBeGreaterThan(0);
  });

  it("takes the marks away when the Agent cannot be asked", async () => {
    const { r, args, state } = relay();
    r.ready();
    await flush();
    state.fail = true;
    r.ready();
    await flush();
    expect(args()).toEqual([{ on: true, values: VALUES }, { on: false }]);
  });

  it("keeps only well-formed values", () => {
    expect(cleanNoteStains({ values: [...VALUES, VALUES[0], { value: "x\ny", origin: SITE }, { value: "a@b.example", origin: "NOT A HOST" }, { value: "", origin: SITE }, 4] })).toEqual(VALUES);
    expect(cleanNoteStains(null)).toEqual([]);
  });
});

describe("through the bridge", () => {
  const regs: { unregister(): void }[] = [];
  afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); });

  it("only Notes frames hear it", async () => {
    const got = new Map<string, Record<string, unknown>[]>();
    for (const appId of [NOTES_APP, "dev.mini.browser"]) {
      const mine: Record<string, unknown>[] = [];
      got.set(appId, mine);
      const win = { postMessage: (m: Record<string, unknown>) => { mine.push(m); } } as unknown as Window;
      const reg = registerFrame({ itemId: `${appId}-1`, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
      regs.push(reg);
      markReady(reg.ctx);
    }
    const { broadcast } = await import("./bridge");
    const r = createStainNotes({ readOn: async () => true, fetch: async () => ({ values: VALUES }), notesOpen: () => true, tell: (m) => { broadcast(m, (c) => c.appId === NOTES_APP); } });
    await r.refresh();
    const heard = (appId: string) => (got.get(appId) ?? []).filter((m) => m.type === "command" && m.name === STAIN_COMMAND).map((m) => m.args);
    expect(heard(NOTES_APP)).toEqual([{ on: true, values: VALUES }]);
    expect(heard("dev.mini.browser")).toEqual([]);
  });
});
