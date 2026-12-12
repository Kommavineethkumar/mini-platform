// Theme wipe (labs.wipe): the latest choice wins when changes come inside one sweep, and the Shift-key listeners follow the lab.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { labWipe } from "./labSignals";
import {
  resetWipeForTest, WIPE_HOLD_MS, wipeToPack, wipeToTarget, wipeToTheme, wireWipeKeys,
  type ShellTheme, type ThemeHooks, type WipeAnim, type WipeEnv,
} from "./themeWipe";

const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

/** A stand-in page: view transitions whose `ready` and animations we finish by hand. */
function fakeEnv() {
  const anims: (WipeAnim & { pseudo: string; rates: number[]; done(): void })[] = [];
  let readyOk!: () => void, finishTr!: () => void;
  let started = 0;
  const env: WipeEnv = {
    startViewTransition: (update) => {
      started++;
      update();
      const ready = new Promise<void>((res) => { readyOk = res; });
      const finished = new Promise<void>((res) => { finishTr = res; });
      return { ready, finished };
    },
    animate: (pseudo) => {
      let done!: () => void;
      const finished = new Promise<void>((r) => { done = r; });
      const a = { pseudo, rates: [] as number[], finished, done: () => { done(); }, updatePlaybackRate(r: number) { a.rates.push(r); }, cancel() {} };
      anims.push(a);
      return a;
    },
    reduced: () => false,
    width: () => 1000,
    height: () => 600,
    mark: () => () => {},
  };
  return {
    env, anims,
    get started() { return started; },
    ready: async () => { readyOk(); await flush(); },
    end: async () => { anims.filter((a) => a.pseudo === "::view-transition-new(root)").at(-1)?.done(); await flush(); finishTr(); await flush(); },
  };
}

function hooks(start: ShellTheme = "light") {
  const log: string[] = [];
  let pref: ShellTheme = start;
  let pack: string | null = null;
  const h: ThemeHooks = {
    resolved: () => pref,
    show: (p) => { pref = p as ShellTheme; log.push(`show:${p}`); },
    pref: () => pref,
    save: (p) => { pref = p as ShellTheme; log.push(`save:${p}`); },
    system: () => "light",
    pack: () => pack,
    showPack: (id) => { pack = id; log.push(`showPack:${id}`); return Promise.resolve(); },
    savePack: (id) => { pack = id; log.push(`savePack:${id}`); },
    packInfo: (id) => (id === null ? { name: "Mini" } : { name: id }),
    recent: () => [],
  };
  return { h, log, get pref() { return pref; }, get pack() { return pack; } };
}

beforeEach(() => { labWipe.value = true; resetWipeForTest(); });
afterEach(() => { labWipe.value = false; resetWipeForTest(); vi.useRealTimers(); });

describe("theme wipe: changes inside one sweep", () => {
  it("Dark then Light inside one sweep ends on Light, saved last", async () => {
    const f = fakeEnv();
    const t = hooks("light");
    wipeToTheme("dark", t.h, f.env);
    await f.ready();
    wipeToTheme("light", t.h, f.env); // while the line is still crossing
    await f.end();
    expect(t.pref).toBe("light");
    expect(t.log.at(-1)).toBe("save:light");
    expect(t.log).not.toContain("save:dark");
  });

  it("a sweep that was overtaken does not put the old theme back when it is let go early", async () => {
    const f = fakeEnv();
    const t = hooks("light");
    const first = wipeToTarget({ kind: "mode", to: "dark" }, t.h, { env: f.env });
    await f.ready();
    wipeToTheme("system", t.h, f.env);
    first?.release();
    await f.end();
    expect(t.pref).toBe("system");
    expect(t.log).toEqual(["show:dark", "save:system"]);
  });

  it("two packs inside one sweep end on the second", async () => {
    const f = fakeEnv();
    const t = hooks();
    wipeToPack("paper", t.h, f.env);
    await f.ready();
    wipeToPack("night", t.h, f.env);
    await f.end();
    expect(t.pack).toBe("night");
    expect(t.log.at(-1)).toBe("savePack:night");
    expect(t.log).not.toContain("savePack:paper");
  });

  it("a mode choice and a pack choice are separate: both are kept", async () => {
    const f = fakeEnv();
    const t = hooks("light");
    wipeToTheme("dark", t.h, f.env);
    await f.ready();
    wipeToPack("paper", t.h, f.env); // a plain save while the line runs
    await f.end();
    expect(t.pref).toBe("dark");
    expect(t.pack).toBe("paper");
    expect(t.log).toContain("save:dark");
    expect(t.log).toContain("savePack:paper");
  });

  it("a later sweep starts clean once the first has landed", async () => {
    const f = fakeEnv();
    const t = hooks("light");
    wipeToTheme("dark", t.h, f.env);
    await f.ready();
    await f.end();
    wipeToTheme("light", t.h, f.env);
    await f.ready();
    await f.end();
    expect(t.log).toEqual(["show:dark", "save:dark", "show:light", "save:light"]);
  });
});

describe("theme wipe: the Shift keys follow the lab", () => {
  function setup(on: boolean) {
    labWipe.value = on;
    vi.useFakeTimers();
    const target = new EventTarget();
    const add = vi.spyOn(target, "addEventListener");
    const remove = vi.spyOn(target, "removeEventListener");
    const f = fakeEnv();
    const t = hooks("light");
    const off = wireWipeKeys(target as unknown as Window, t.h, { env: () => f.env });
    const key = (type: "keydown" | "keyup", code: string) => {
      const e = new Event(type) as Event & { code: string; key: string };
      e.code = code; e.key = "Shift";
      target.dispatchEvent(e);
    };
    return { f, t, key, off, add, remove };
  }

  it("with the lab off, no listener is attached and both Shift keys do nothing; turning it on attaches them", () => {
    const s = setup(false);
    expect(s.add).not.toHaveBeenCalled();
    s.key("keydown", "ShiftLeft"); s.key("keydown", "ShiftRight");
    vi.advanceTimersByTime(WIPE_HOLD_MS * 3);
    expect(s.f.started).toBe(0);
    s.key("keyup", "ShiftLeft"); s.key("keyup", "ShiftRight");
    labWipe.value = true;
    expect(s.add.mock.calls.map((c) => c[0]).sort()).toEqual(["blur", "keydown", "keyup"]);
    s.key("keydown", "ShiftLeft"); s.key("keydown", "ShiftRight");
    vi.advanceTimersByTime(WIPE_HOLD_MS);
    expect(s.f.started).toBe(1);
    s.off();
  });

  it("turning the lab off before the hold is long enough cancels it", () => {
    const s = setup(true);
    s.key("keydown", "ShiftLeft"); s.key("keydown", "ShiftRight");
    vi.advanceTimersByTime(WIPE_HOLD_MS - 100);
    labWipe.value = false;
    expect(s.remove.mock.calls.map((c) => c[0]).sort()).toEqual(["blur", "keydown", "keyup"]);
    vi.advanceTimersByTime(WIPE_HOLD_MS * 3);
    expect(s.f.started).toBe(0);
    s.off();
  });

  it("turning the lab off mid-sweep runs the line back and leaves the old theme", async () => {
    const s = setup(true);
    s.key("keydown", "ShiftLeft"); s.key("keydown", "ShiftRight");
    vi.advanceTimersByTime(WIPE_HOLD_MS);
    await s.f.ready();
    labWipe.value = false;
    expect(s.f.anims[0]?.rates).toEqual([-2]);
    await s.f.end();
    expect(s.t.pref).toBe("light");
    s.off();
  });

  it("after the lab is turned off, a hold that was begun earlier starts nothing when the keys come back", () => {
    const s = setup(true);
    s.key("keydown", "ShiftLeft");
    labWipe.value = false;
    s.key("keydown", "ShiftRight");
    vi.advanceTimersByTime(WIPE_HOLD_MS * 3);
    expect(s.f.started).toBe(0);
    s.off();
  });
});
