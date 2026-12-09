import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { labWipe } from "./labSignals";
import {
  holdWipe, otherTheme, ShiftPair, startWipe, wipeFrame, wipeRunning, wipeToTheme, wireWipeKeys, resetWipeForTest,
  WIPE_AUTO_SWEEP_MS, WIPE_BACK_RATE, WIPE_HANDLE_W, WIPE_HOLD_MS, WIPE_HOLD_SWEEP_MS, WIPE_NAME,
  type ShellTheme, type ThemeHooks, type WipeAnim, type WipeEnv,
} from "./themeWipe";

const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

/** A stand-in page: view transitions whose `ready` and animations we finish by hand. */
function fakeEnv(o: { reduced?: boolean; noVT?: boolean; readyFails?: boolean } = {}) {
  const anims: (WipeAnim & { pseudo: string; keyframes: Keyframe[]; timing: KeyframeAnimationOptions; rates: number[]; done(): void; cancelled: boolean })[] = [];
  let readyOk!: () => void, readyBad!: () => void, finishTr!: () => void;
  const marks = { on: 0, off: 0 };
  let started = 0;
  const env: WipeEnv = {
    startViewTransition: o.noVT ? null : (update) => {
      started++;
      update();
      const ready = new Promise<void>((res, rej) => { readyOk = res; readyBad = rej; });
      const finished = new Promise<void>((res) => { finishTr = res; });
      void ready.catch(() => finishTr());
      return { ready, finished };
    },
    animate: (pseudo, keyframes, timing) => {
      let done!: () => void;
      const finished = new Promise<void>((r) => { done = r; });
      const a = { pseudo, keyframes, timing, rates: [] as number[], cancelled: false, finished, done: () => { done(); }, updatePlaybackRate(r: number) { a.rates.push(r); }, cancel() { a.cancelled = true; } };
      anims.push(a);
      return a;
    },
    reduced: () => !!o.reduced,
    width: () => 1000,
    mark: () => { marks.on++; return () => { marks.off++; }; },
  };
  return {
    env, anims, marks,
    get started() { return started; },
    ready: async () => { if (o.readyFails) readyBad(); else readyOk(); await flush(); },
    /** The clip animation ends (forward or back), then the transition. */
    end: async () => { anims[0]!.done(); await flush(); finishTr(); await flush(); },
  };
}

function hooks(start: ShellTheme | "system" = "light", system: ShellTheme = "light") {
  const log: string[] = [];
  let pref = start;
  const h: ThemeHooks = {
    resolved: () => (pref === "system" ? system : pref),
    show: (p) => { pref = p; log.push(`show:${p}`); },
    pref: () => pref,
    save: (p) => { pref = p; log.push(`save:${p}`); },
    system: () => system,
  };
  return { h, log, get pref() { return pref; } };
}

beforeEach(() => { labWipe.value = true; resetWipeForTest(); });
afterEach(() => { labWipe.value = false; resetWipeForTest(); vi.useRealTimers(); });

describe("theme wipe: the line", () => {
  it("runs from the right edge to the left, the handle's centre on the line", () => {
    expect(wipeFrame(0, 1000)).toEqual({ clip: "inset(0 0 0 1000px)", handle: `translateX(${WIPE_HANDLE_W / 2}px)` });
    expect(wipeFrame(1, 1000)).toEqual({ clip: "inset(0 0 0 0px)", handle: `translateX(${-(1000 - WIPE_HANDLE_W / 2)}px)` });
    expect(wipeFrame(0.5, 1000).clip).toBe("inset(0 0 0 500px)");
    expect(wipeFrame(2, 1000)).toEqual(wipeFrame(1, 1000));
    expect(otherTheme("dark")).toBe("light");
  });
});

describe("theme wipe: both Shift keys", () => {
  const k = (type: string, code: string, key = code.startsWith("Shift") ? "Shift" : code) => ({ type, code, key });
  it("arms only while both are down, and another key spoils the hold until both are up", () => {
    const p = new ShiftPair();
    expect(p.key(k("keydown", "ShiftLeft"))).toBe(false);
    expect(p.key(k("keydown", "ShiftRight"))).toBe(true);
    expect(p.key(k("keydown", "ShiftRight"))).toBe(true); // key repeat
    expect(p.key(k("keydown", "KeyA", "A"))).toBe(false); // typing a capital
    expect(p.key(k("keyup", "ShiftRight"))).toBe(false);
    expect(p.key(k("keydown", "ShiftRight"))).toBe(false); // still spoiled: ShiftLeft never came up
    p.key(k("keyup", "ShiftLeft")); p.key(k("keyup", "ShiftRight"));
    p.key(k("keydown", "ShiftRight"));
    expect(p.key(k("keydown", "ShiftLeft"))).toBe(true);
  });
});

describe("theme wipe: the sweep", () => {
  it("plays the clip on the new window and the handle together, then keeps the theme", async () => {
    const f = fakeEnv();
    const t = hooks("light");
    const w = startWipe({ apply: () => t.h.show("dark"), revert: () => t.h.show("light"), commit: () => t.h.save("dark"), duration: 500 }, f.env)!;
    expect(f.marks.on).toBe(1);
    expect(t.log).toEqual(["show:dark"]); // the new window, not yet saved
    expect(wipeRunning()).toBe(true);
    await f.ready();
    expect(f.anims.map((a) => a.pseudo)).toEqual(["::view-transition-new(root)", `::view-transition-new(${WIPE_NAME})`]);
    expect(f.anims[0]!.keyframes).toEqual([{ clipPath: "inset(0 0 0 1000px)" }, { clipPath: "inset(0 0 0 0px)" }]);
    expect(f.anims.every((a) => a.timing.duration === 500 && a.timing.fill === "both")).toBe(true);
    await f.end();
    await expect(w.done).resolves.toBe("kept");
    expect(t.log).toEqual(["show:dark", "save:dark"]);
    expect(f.marks.off).toBe(1);
    expect(wipeRunning()).toBe(false);
  });

  it("let go early: the line runs back faster and the old theme comes back unsaved", async () => {
    const f = fakeEnv();
    const t = hooks("light");
    const w = startWipe({ apply: () => t.h.show("dark"), revert: () => t.h.show("light"), commit: () => t.h.save("dark"), duration: 500 }, f.env)!;
    await f.ready();
    w.release();
    expect(f.anims.every((a) => a.rates.at(-1) === -WIPE_BACK_RATE)).toBe(true);
    w.release(); // a second let-go changes nothing
    expect(f.anims[0]!.rates).toHaveLength(1);
    await f.end();
    await expect(w.done).resolves.toBe("undone");
    expect(t.log).toEqual(["show:dark", "show:light"]);
    expect(t.pref).toBe("light");
  });

  it("let go before the picture is ready: nothing moves and the old theme stays", async () => {
    const f = fakeEnv();
    const t = hooks("light");
    const w = startWipe({ apply: () => t.h.show("dark"), revert: () => t.h.show("light"), commit: () => t.h.save("dark"), duration: 500 }, f.env)!;
    w.release();
    await expect(w.done).resolves.toBe("undone");
    await f.ready();
    expect(f.anims).toHaveLength(0);
    expect(t.log).toEqual(["show:dark", "show:light"]);
  });

  it("a let-go after the sweep ended keeps the new theme", async () => {
    const f = fakeEnv();
    const t = hooks("dark");
    const w = startWipe({ apply: () => t.h.show("light"), revert: () => t.h.show("dark"), commit: () => t.h.save("light"), duration: 500 }, f.env)!;
    await f.ready();
    await f.end();
    w.release();
    await expect(w.done).resolves.toBe("kept");
    expect(t.pref).toBe("light");
  });

  it("reduced motion, or no view transitions: the theme just changes", async () => {
    for (const o of [{ reduced: true }, { noVT: true }]) {
      const f = fakeEnv(o);
      const t = hooks("light");
      const w = startWipe({ apply: () => t.h.show("dark"), revert: () => t.h.show("light"), commit: () => t.h.save("dark"), duration: 500 }, f.env)!;
      await expect(w.done).resolves.toBe("kept");
      expect(t.log).toEqual(["show:dark", "save:dark"]);
      expect(f.started).toBe(0);
      expect(f.marks.on).toBe(0);
    }
  });

  it("a transition that never gets its picture keeps the theme it already shows", async () => {
    const f = fakeEnv({ readyFails: true });
    const t = hooks("light");
    const w = startWipe({ apply: () => t.h.show("dark"), revert: () => t.h.show("light"), commit: () => t.h.save("dark"), duration: 500 }, f.env)!;
    await f.ready();
    await expect(w.done).resolves.toBe("kept");
    expect(t.log).toEqual(["show:dark", "save:dark"]);
    await flush();
    expect(f.marks.off).toBe(1);
  });

  it("one sweep at a time", async () => {
    const f = fakeEnv();
    const t = hooks("light");
    startWipe({ apply: () => t.h.show("dark"), revert: () => {}, commit: () => {}, duration: 500 }, f.env);
    expect(startWipe({ apply: () => t.h.show("light"), revert: () => {}, commit: () => {}, duration: 500 }, f.env)).toBeNull();
  });
});

describe("theme wipe: the shell's theme", () => {
  it("a click sweeps once when the colours change, and is a plain save otherwise", async () => {
    const f = fakeEnv();
    const t = hooks("system", "dark");
    wipeToTheme("dark", t.h, f.env); // System already shows dark
    expect(t.log).toEqual(["save:dark"]);
    expect(f.started).toBe(0);
    wipeToTheme("light", t.h, f.env);
    expect(f.started).toBe(1);
    await f.ready();
    expect(f.anims[0]!.timing.duration).toBe(WIPE_AUTO_SWEEP_MS);
    await f.end();
    expect(t.log).toEqual(["save:dark", "show:light", "save:light"]);
  });

  it("with the lab off, it is the old setTheme", () => {
    labWipe.value = false;
    const f = fakeEnv();
    const t = hooks("light");
    wipeToTheme("dark", t.h, f.env);
    expect(t.log).toEqual(["save:dark"]);
    expect(f.started).toBe(0);
    expect(holdWipe(t.h, f.env)).toBeNull();
  });

  it("an early let-go goes back to System, not to the colour System showed", async () => {
    const f = fakeEnv();
    const t = hooks("system", "light");
    const w = holdWipe(t.h, f.env)!;
    expect(t.log).toEqual(["show:dark"]);
    await f.ready();
    expect(f.anims[0]!.timing.duration).toBe(WIPE_HOLD_SWEEP_MS);
    w.release();
    await f.end();
    expect(t.pref).toBe("system");
  });
});

describe("theme wipe: holding both Shift keys", () => {
  function setup() {
    vi.useFakeTimers();
    const target = new EventTarget();
    const win = target as unknown as Window;
    const f = fakeEnv();
    const t = hooks("light");
    let paused = false;
    const off = wireWipeKeys(win, t.h, { env: () => f.env, paused: () => paused });
    const key = (type: "keydown" | "keyup", code: string) => {
      const e = new Event(type) as Event & { code: string; key: string };
      e.code = code; e.key = code.startsWith("Shift") ? "Shift" : code;
      target.dispatchEvent(e);
    };
    return { f, t, key, off, target, pause: (v: boolean) => { paused = v; } };
  }

  it("a short press does nothing; a hold starts the sweep; holding to the end keeps it and starts no second one", async () => {
    const s = setup();
    s.key("keydown", "ShiftLeft"); s.key("keydown", "ShiftRight");
    vi.advanceTimersByTime(WIPE_HOLD_MS - 50);
    s.key("keyup", "ShiftRight");
    vi.advanceTimersByTime(500);
    expect(s.f.started).toBe(0);

    s.key("keydown", "ShiftRight");
    vi.advanceTimersByTime(WIPE_HOLD_MS);
    expect(s.f.started).toBe(1);
    await s.f.ready();
    await s.f.end();
    expect(s.t.log).toEqual(["show:dark", "save:dark"]);
    s.key("keydown", "ShiftRight"); // still held, repeating
    vi.advanceTimersByTime(WIPE_HOLD_MS * 3);
    expect(s.f.started).toBe(1);
    s.off();
  });

  it("letting go mid-sweep runs it back", async () => {
    const s = setup();
    s.key("keydown", "ShiftRight"); s.key("keydown", "ShiftLeft");
    vi.advanceTimersByTime(WIPE_HOLD_MS);
    await s.f.ready();
    s.key("keyup", "ShiftLeft");
    expect(s.f.anims[0]!.rates).toEqual([-WIPE_BACK_RATE]);
    await s.f.end();
    expect(s.t.pref).toBe("light");
    s.off();
  });

  it("typing, leaving the window, recording a shortcut or the lab off: no sweep", () => {
    const s = setup();
    s.key("keydown", "ShiftLeft"); s.key("keydown", "KeyA"); s.key("keydown", "ShiftRight");
    vi.advanceTimersByTime(WIPE_HOLD_MS * 2);
    s.key("keyup", "ShiftLeft"); s.key("keyup", "ShiftRight");
    s.key("keydown", "ShiftLeft"); s.key("keydown", "ShiftRight");
    s.target.dispatchEvent(new Event("blur"));
    vi.advanceTimersByTime(WIPE_HOLD_MS * 2);
    s.pause(true);
    s.key("keydown", "ShiftLeft"); s.key("keydown", "ShiftRight");
    vi.advanceTimersByTime(WIPE_HOLD_MS * 2);
    s.pause(false);
    labWipe.value = false;
    s.key("keyup", "ShiftLeft"); s.key("keydown", "ShiftLeft");
    vi.advanceTimersByTime(WIPE_HOLD_MS * 2);
    expect(s.f.started).toBe(0);
    s.off();
  });
});
