// @vitest-environment happy-dom
// Theme wipe (labs.wipe): the palette's "Toggle Light / Dark Appearance" command and a saved Look sweep the theme in when the
// lab is on, and change it plainly when it is off. A sweep shows the theme at once but saves it only when the line lands.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMANDS } from "./commands";
import { applyLook, currentLook } from "../state/looks";
import { labWipe } from "../state/labSignals";
import { resetWipeForTest } from "../state/themeWipe";
import { themePref } from "../state/store";

const saved = () => { const v = localStorage.getItem("mini.theme"); return v === null ? null : (JSON.parse(v) as string); };
const root = () => document.documentElement;
/** What the page was marked with each time a view transition started: the wipe marks `data-theme-wipe`, a cross-fade does not. */
let started: (string | null)[] = [];
let finish: () => void = () => {};
let landAnims: (() => void)[] = [];

beforeEach(() => {
  localStorage.clear();
  themePref.value = "light";
  labWipe.value = true;
  resetWipeForTest();
  started = [];
  landAnims = [];
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
  (document as unknown as { startViewTransition: unknown }).startViewTransition = (update: () => void | Promise<void>) => {
    started.push(root().getAttribute("data-theme-wipe"));
    void update();
    return { ready: Promise.resolve(), finished: new Promise<void>((r) => { finish = r; }) };
  };
  (root() as unknown as { animate: unknown }).animate = () => ({
    finished: new Promise<void>((r) => { landAnims.push(r); }), updatePlaybackRate() {}, cancel() {},
  });
});
afterEach(() => {
  labWipe.value = false;
  resetWipeForTest();
  delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
  delete (root() as unknown as { animate?: unknown }).animate;
  root().removeAttribute("data-theme-wipe");
  vi.unstubAllGlobals();
  themePref.value = "system";
});
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const land = async () => { for (const l of landAnims) l();
  await settle(); finish(); await settle(); };
const wipes = () => started.filter((m) => m !== null);

describe("the palette's Toggle Light / Dark Appearance", () => {
  it("sweeps when the lab is on: shown at once, saved when the line lands", async () => {
    COMMANDS.toggleTheme?.();
    await settle();
    expect(wipes()).toHaveLength(1);
    expect(themePref.value).toBe("dark");
    expect(saved()).not.toBe("dark"); // not kept yet
    await land();
    expect(saved()).toBe("dark");
  });

  it("is a plain change when the lab is off", async () => {
    labWipe.value = false;
    COMMANDS.toggleTheme?.();
    await settle();
    expect(wipes()).toHaveLength(0);
    expect(themePref.value).toBe("dark");
    expect(saved()).toBe("dark");
  });

  it("two presses inside one sweep end on the theme you started from", async () => {
    COMMANDS.toggleTheme?.();
    await settle();
    COMMANDS.toggleTheme?.();
    await settle();
    await land();
    expect(themePref.value).toBe("light");
    expect(saved()).toBe("light");
  });
});

describe("a saved Look", () => {
  const darkLook = () => ({ ...currentLook.peek(), theme: "dark" as const });

  it("sweeps its theme in when the lab is on", async () => {
    applyLook(darkLook());
    await settle();
    expect(wipes()).toHaveLength(1);
    expect(themePref.value).toBe("dark");
    expect(saved()).not.toBe("dark");
    await land();
    expect(saved()).toBe("dark");
  });

  it("changes its theme plainly when the lab is off", async () => {
    labWipe.value = false;
    applyLook(darkLook());
    await settle();
    expect(wipes()).toHaveLength(0);
    expect(themePref.value).toBe("dark");
    expect(saved()).toBe("dark");
  });
});
