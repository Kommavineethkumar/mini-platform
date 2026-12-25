import { describe, expect, it } from "vitest";
import { backgroundOf, blocker, islandView, ISLAND_KEY, keepView, loginView, pauseLine, patchFor, KEEP_KEY, LOGIN_KEY, LOCKED_MESSAGE, NOT_DESKTOP_MESSAGE } from "./backgroundLogic";

const base = { supported: true, keepRunning: false, startAtLogin: false, allowed: true, pausedUntil: null, platform: { tray: { available: true, name: "menu bar" }, login: { supported: true, status: "off", backend: "SMAppService" }, dock: true } };

describe("backgroundOf", () => {
  it("reads the host's answer", () => {
    const i = backgroundOf(base);
    expect(i).toMatchObject({ supported: true, keepRunning: false, startAtLogin: false, allowed: true, pausedUntil: null, dock: true });
    expect(i.tray).toEqual({ available: true, name: "menu bar" });
    expect(i.login).toEqual({ supported: true, status: "off", backend: "SMAppService" });
  });
  it("reads a host that does not know background Mini as unsupported, and never throws", () => {
    for (const body of [undefined, null, {}, [], "x", 3]) {
      const i = backgroundOf(body);
      expect(i.supported).toBe(false);
      expect(i.keepRunning).toBe(false);
      expect(i.allowed).toBe(true);
      expect(i.tray).toBeNull();
      expect(i.login).toBeNull();
    }
  });
  it("ignores a login status it does not know", () => {
    expect(backgroundOf({ ...base, platform: { login: { status: "weird" } } }).login?.status).toBe("unavailable");
  });
});

describe("the toggles", () => {
  it("are off by default and can be turned on", () => {
    const i = backgroundOf(base);
    expect(keepView(i)).toMatchObject({ on: false, disabled: false, locked: false });
    expect(loginView(i)).toMatchObject({ on: false, disabled: false, locked: false });
    expect(keepView(i).sub).toContain("menu bar");
  });
  it("lock off together when the organisation says so", () => {
    const i = backgroundOf({ ...base, allowed: false, keepRunning: false, startAtLogin: false });
    expect(blocker(i)).toEqual({ text: LOCKED_MESSAGE, locked: true });
    for (const v of [keepView(i), loginView(i)]) expect(v).toMatchObject({ on: false, disabled: true, locked: true, sub: LOCKED_MESSAGE });
  });
  it("an organisation lock wins over a stored choice", () => {
    const i = backgroundOf({ ...base, allowed: false, keepRunning: true, startAtLogin: true });
    expect(keepView(i).on).toBe(false);
    expect(loginView(i).on).toBe(false);
  });
  it("are unavailable in a Mini without a window", () => {
    const i = backgroundOf({ ...base, supported: false });
    expect(keepView(i)).toMatchObject({ disabled: true, locked: false, sub: NOT_DESKTOP_MESSAGE });
    expect(loginView(i).disabled).toBe(true);
  });
  it("keep running says why a desktop without a tray cannot do it, but can still be turned off", () => {
    const reason = "This desktop does not show tray icons.";
    const off = backgroundOf({ ...base, platform: { tray: { available: false, name: "system tray", reason } } });
    expect(keepView(off)).toMatchObject({ on: false, disabled: true, sub: reason });
    expect(loginView(off).disabled).toBe(false);
    const on = backgroundOf({ ...base, keepRunning: true, platform: { tray: { available: false, name: "system tray", reason } } });
    expect(keepView(on)).toMatchObject({ on: true, disabled: false });
  });
  it("start at login shows a macOS approval request", () => {
    const i = backgroundOf({ ...base, startAtLogin: true, platform: { login: { supported: true, status: "needs-approval", note: "Turned off in System Settings." } } });
    expect(loginView(i)).toMatchObject({ on: true, disabled: false, sub: "Turned off in System Settings." });
  });
  it("start at login says it opens without a window only when background Mini is on", () => {
    expect(loginView(backgroundOf({ ...base, startAtLogin: true })).sub).toContain("with its window");
    expect(loginView(backgroundOf({ ...base, startAtLogin: true, keepRunning: true })).sub).toContain("without a window");
  });
  it("writes only its own key", () => {
    expect(patchFor(KEEP_KEY, true)).toEqual({ "background.keepRunning": true });
    expect(patchFor(LOGIN_KEY, false)).toEqual({ "background.startAtLogin": false });
  });
});

describe("pauseLine", () => {
  const fmt = () => "14:30";
  it("says until when, only while the pause lasts", () => {
    expect(pauseLine(backgroundOf({ ...base, pausedUntil: 2000 }), 1000, fmt)).toContain("paused until 14:30");
    expect(pauseLine(backgroundOf({ ...base, pausedUntil: 500 }), 1000, fmt)).toBeUndefined();
    expect(pauseLine(backgroundOf(base), 1000, fmt)).toBeUndefined();
  });

  it("offers the island only on your computer desktop app, whatever the organisation says about background Mini", () => {
    expect(backgroundOf(base).island).toBe(false);
    expect(backgroundOf({ ...base, island: "yes" }).island).toBe(false);
    expect(islandView(backgroundOf(base))).toMatchObject({ on: false, disabled: false, locked: false });
    expect(islandView(backgroundOf({ ...base, island: true, allowed: false }))).toMatchObject({ on: true, disabled: false, locked: false });
    expect(islandView(backgroundOf({ ...base, supported: false }))).toBeUndefined();
    expect(islandView(backgroundOf({ ...base, platform: { tray: { available: true, name: "system tray" } } }))).toBeUndefined();
    expect(patchFor(ISLAND_KEY, true)).toEqual({ "island.notch": true });
  });
});
