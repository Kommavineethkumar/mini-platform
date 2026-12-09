import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { labWipe } from "./labSignals";
import {
  holdTargets, holdWipe, notePoint, otherTheme, ShiftPair, startWipe, wipeFrame, wipeRunning, wipeToPack, wipeToTheme, wireWipeKeys, resetWipeForTest,
  DEFAULT_WIPE, WIPE_AUTO_SWEEP_MS, WIPE_BACK_RATE, WIPE_CHAIN_MS, WIPE_HOLD_MS, WIPE_HOLD_SWEEP_MS, WIPE_NAME,
  type ShellTheme, type ThemeHooks, type WipeAnim, type WipeEnv, type WipeStyle,
} from "./themeWipe";

const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

/** A stand-in page: view transitions whose `ready` and animations we finish by hand. */
function fakeEnv(o: { reduced?: boolean; noVT?: boolean; readyFails?: boolean } = {}) {
  const anims: (WipeAnim & { pseudo: string; keyframes: Keyframe[]; timing: KeyframeAnimationOptions; rates: number[]; done(): void; cancelled: boolean })[] = [];
  let readyOk!: () => void, readyBad!: () => void, finishTr!: () => void;
  const marks = { on: 0, off: 0, styles: [] as WipeStyle[] };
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
    height: () => 600,
    mark: (style) => { marks.on++; marks.styles.push(style); return () => { marks.off++; }; },
  };
  return {
    env, anims, marks,
    get started() { return started; },
    ready: async () => { if (o.readyFails) readyBad(); else readyOk(); await flush(); },
    /** The newest sweep's clip animation ends (forward or back), then the transition. */
    end: async () => { anims.filter((a) => a.pseudo === "::view-transition-new(root)").at(-1)!.done(); await flush(); finishTr(); await flush(); },
  };
}

type Packs = Record<string, { name: string; wipe?: import("./themePack").PackWipe }>;
function hooks(start: ShellTheme | "system" = "light", system: ShellTheme = "light", o: { pack?: string | null; packs?: Packs; recent?: (string | null)[] } = {}) {
  const log: string[] = [];
  let pref = start;
  let pack = o.pack ?? null;
  const packs = o.packs ?? {};
  const h: ThemeHooks = {
    resolved: () => (pref === "system" ? system : pref),
    show: (p) => { pref = p; log.push(`show:${p}`); },
    pref: () => pref,
    save: (p) => { pref = p; log.push(`save:${p}`); },
    system: () => system,
    pack: () => pack,
    showPack: (id) => { pack = id; log.push(`showPack:${id}`); return Promise.resolve(); },
    savePack: (id) => { pack = id; log.push(`savePack:${id}`); },
    packInfo: (id) => (id === null ? { name: "Mini" } : packs[id] ?? null),
    recent: () => o.recent ?? [],
  };
  return { h, log, get pref() { return pref; }, get pack() { return pack; } };
}

beforeEach(() => { labWipe.value = true; resetWipeForTest(); });
afterEach(() => { labWipe.value = false; resetWipeForTest(); vi.useRealTimers(); });

describe("theme wipe: the line", () => {
  it("runs from the right edge to the left by default, the handle riding on the line", () => {
    expect(wipeFrame(0, 1000)).toEqual({ clip: "inset(0 0 0 1000px)", handle: "translateX(0px)" });
    expect(wipeFrame(1, 1000)).toEqual({ clip: "inset(0 0 0 0px)", handle: "translateX(-1000px)" });
    expect(wipeFrame(0.5, 1000).clip).toBe("inset(0 0 0 500px)");
    expect(wipeFrame(2, 1000)).toEqual(wipeFrame(1, 1000));
    expect(otherTheme("dark")).toBe("light");
  });

  it("comes from the side a pack asks for, or opens as a circle from a point", () => {
    expect(wipeFrame(0.25, 1000, 600, "left")).toEqual({ clip: "inset(0 750px 0 0)", handle: "translateX(250px)" });
    expect(wipeFrame(0.25, 1000, 600, "top")).toEqual({ clip: "inset(0 0 450px 0)", handle: "translateY(150px)" });
    expect(wipeFrame(0.25, 1000, 600, "bottom")).toEqual({ clip: "inset(450px 0 0 0)", handle: "translateY(-150px)" });
    // From the middle the circle ends at a corner: half the diagonal.
    expect(wipeFrame(1, 1000, 600, "point")).toEqual({ clip: `circle(${Math.round(Math.hypot(500, 300) * 100) / 100}px at 500px 300px)`, handle: "none" });
    // From a click near the top left, it reaches the far corner.
    expect(wipeFrame(1, 1000, 600, "point", { x: 100, y: 50 }).clip).toBe(`circle(${Math.round(Math.hypot(900, 550) * 100) / 100}px at 100px 50px)`);
    expect(wipeFrame(0, 1000, 600, "point").clip).toBe("circle(0px at 500px 300px)");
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

  it("a point sweep animates only the circle, and the handle is drawn in the style given", async () => {
    const f = fakeEnv();
    const style: WipeStyle = { from: "point", line: "accent", handle: "round", at: { x: 10, y: 20 } };
    startWipe({ apply: () => {}, revert: () => {}, commit: () => {}, duration: 500, style }, f.env);
    expect(f.marks.styles).toEqual([style]);
    await f.ready();
    expect(f.anims.map((a) => a.pseudo)).toEqual(["::view-transition-new(root)"]);
    expect(f.anims[0]!.keyframes[0]).toEqual({ clipPath: "circle(0px at 10px 20px)" });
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

describe("theme wipe: theme packs", () => {
  const packs: Packs = {
    pencil: { name: "Pencil", wipe: { from: "left", line: "x-rule", handle: "none" } },
    night: { name: "Night" },
    poster: { name: "Poster", wipe: { from: "top" } },
  };

  it("choosing a pack sweeps it in its own way, shown unsaved, chosen for good when the line lands", async () => {
    const f = fakeEnv();
    const t = hooks("light", "light", { packs });
    wipeToPack("pencil", t.h, f.env);
    expect(t.log).toEqual(["showPack:pencil"]);
    expect(f.marks.styles[0]).toEqual({ from: "left", line: "x-rule", handle: "none" });
    await f.ready();
    expect(f.anims[0]!.keyframes).toEqual([{ clipPath: "inset(0 1000px 0 0)" }, { clipPath: "inset(0 0px 0 0)" }]);
    await f.end();
    expect(t.log).toEqual(["showPack:pencil", "savePack:pencil"]);
  });

  it("a pack that says nothing comes in Mini's way; back to Mini's own works the same", async () => {
    const f = fakeEnv();
    const t = hooks("light", "light", { packs, pack: "night" });
    wipeToPack(null, t.h, f.env);
    expect(f.marks.styles[0]).toEqual(DEFAULT_WIPE);
    await f.ready(); await f.end();
    expect(t.pack).toBeNull();
  });

  it("a click just before decides where a point sweep opens", async () => {
    const f = fakeEnv();
    const t = hooks("light", "light", { packs: { shapes: { name: "Shapes", wipe: { from: "point" } } } });
    notePoint(120, 80);
    wipeToPack("shapes", t.h, f.env);
    expect(f.marks.styles[0]!.at).toEqual({ x: 120, y: 80 });
  });

  it("the same pack, a pack that is gone, or the lab off: a plain choice", () => {
    const f = fakeEnv();
    const t = hooks("light", "light", { packs, pack: "night" });
    wipeToPack("night", t.h, f.env);
    wipeToPack("gone", t.h, f.env);
    labWipe.value = false;
    wipeToPack("pencil", t.h, f.env);
    expect(t.log).toEqual(["savePack:night", "savePack:gone", "savePack:pencil"]);
    expect(f.started).toBe(0);
  });

  it("light and dark sweep the way the pack in use arrives", () => {
    const f = fakeEnv();
    const t = hooks("light", "light", { packs, pack: "poster" });
    wipeToTheme("dark", t.h, f.env);
    expect(f.marks.styles[0]!.from).toBe("top");
    expect(f.marks.styles[0]!.label).toBeUndefined(); // a click names nothing: you just chose it
  });

  it("holding goes back through the themes you used, most recent first, skipping the one in use and any that are gone", () => {
    const t = hooks("light", "light", { packs, pack: "night", recent: ["night", "pencil", "gone", null, "pencil", "poster"] });
    expect(holdTargets(t.h)).toEqual([{ kind: "pack", id: "pencil" }, { kind: "pack", id: null }, { kind: "pack", id: "poster" }]);
    // Nothing else used yet: the easter egg is still the light and dark flip.
    expect(holdTargets(hooks("dark", "light", { recent: [null] }).h)).toEqual([{ kind: "mode", to: "light" }]);
  });

  it("the held sweep names what is coming on the handle", () => {
    const f = fakeEnv();
    holdWipe(hooks("light", "light", { packs, pack: "night", recent: ["pencil"] }).h, f.env);
    expect(f.marks.styles[0]).toMatchObject({ label: "Pencil", from: "left" });
    resetWipeForTest();
    holdWipe(hooks("light").h, f.env);
    expect(f.marks.styles[1]!.label).toBe("Dark");
  });

  it("holding on after a pack lands walks on to the one before; letting go mid-way keeps the last one that landed", async () => {
    vi.useFakeTimers();
    const target = new EventTarget();
    const f = fakeEnv();
    const t = hooks("light", "light", { packs, pack: "night", recent: ["night", "pencil", "poster"] });
    const off = wireWipeKeys(target as unknown as Window, t.h, { env: () => f.env });
    const key = (type: string, code: string) => { const e = new Event(type) as Event & { code: string; key: string }; e.code = code; e.key = "Shift"; target.dispatchEvent(e); };
    key("keydown", "ShiftLeft"); key("keydown", "ShiftRight");
    vi.advanceTimersByTime(WIPE_HOLD_MS);
    await f.ready(); await f.end();
    expect(t.pack).toBe("pencil");
    vi.advanceTimersByTime(WIPE_CHAIN_MS);
    expect(f.started).toBe(2);
    expect(t.log.at(-1)).toBe("showPack:poster");
    await f.ready();
    key("keyup", "ShiftRight");
    await f.end();
    expect(t.pack).toBe("pencil");
    expect(t.log).toEqual(["showPack:pencil", "savePack:pencil", "showPack:poster", "showPack:pencil"]);
    // Holding to the end of the list stops there.
    key("keyup", "ShiftLeft");
    off();
  });
});
