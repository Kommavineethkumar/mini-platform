// Pre-mended, STA-10: the words for a window that could not start, and the switch kept on this device for it.
import { describe, expect, it } from "vitest";
import { BOOT_KEY, bootFailure, bootWords, hostAnswered, keepBootSwitch, readBootSwitch } from "./hostLostModel";
import { HostError } from "../api/client";

const memory = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };

describe("the switch kept for the start screen", () => {
  it("is off until a value was read, then follows the last one", () => {
    const s = memory();
    expect(readBootSwitch(s)).toBe(false);
    keepBootSwitch(s, true);
    expect(s.m.get(BOOT_KEY)).toBe("1");
    expect(readBootSwitch(s)).toBe(true);
    keepBootSwitch(s, false);
    expect(readBootSwitch(s)).toBe(false);
  });
  it("keeps nothing and reads off where storage refuses", () => {
    const bad = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(() => keepBootSwitch(bad, true)).not.toThrow();
    expect(readBootSwitch(bad)).toBe(false);
    expect(readBootSwitch(undefined)).toBe(false);
  });
});

describe("which start failure it is", () => {
  it("reads the shell's own words", () => {
    expect(bootFailure("Cannot reach Mini on this computer. Is it still running?")).toBe("host");
    expect(bootFailure("Failed to fetch")).toBe("host");
    expect(bootFailure("Mini lost its session with this computer. Reload the window to reconnect.")).toBe("session");
    expect(bootFailure("Failed to fetch dynamically imported module: /assets/WindowApp.js", { code: true })).toBe("code");
    expect(bootFailure("No shell token. Start the host with `mini serve --dev` or open Mini from the desktop app.")).toBe("other");
  });
});

describe("the card's words", () => {
  it("a host that did not answer: three parts, tries again by itself, and counts its tries", () => {
    const w = bootWords({ error: "Cannot reach Mini on this computer. Is it still running?" });
    expect(w).toMatchObject({
      title: "Mini cannot reach its host",
      happened: "This window cannot reach Mini’s host, so it cannot open your desk.",
      safe: "This window had not opened anything yet, so nothing in it was lost.",
      todo: "Check that Mini is still running on this computer. This window tries again by itself, or press Try again.",
      action: { id: "retry", label: "Try again" }, retries: true,
    });
    expect(w.details).toBe("Cannot reach Mini on this computer. Is it still running?");
    const since = new Date(2026, 11, 9, 15, 2).getTime();
    expect(bootWords({ error: "Failed to fetch", tries: 1, since }).happened).toContain("It has asked again 1 time since 15:02.");
    expect(bootWords({ error: "Failed to fetch", tries: 3, since }).happened).toContain("It has asked again 3 times since 15:02.");
  });
  it("names the other computer for a remote environment", () => {
    expect(bootWords({ error: "Failed to fetch", remote: true }).todo).toBe("Check that the computer you connected to is on and Mini is running there. This window tries again by itself, or press Try again.");
  });
  it("a lost session and this window's own code reload only on a press, and never try by themselves", () => {
    const s = bootWords({ error: "Mini lost its session with this computer. Reload the window to reconnect." });
    expect(s).toMatchObject({ title: "This window lost its session with Mini", todo: "Reload the window to connect again.", action: { id: "reload", label: "Reload the window" }, retries: false });
    const c = bootWords({ error: "Failed to fetch dynamically imported module", code: true });
    expect(c).toMatchObject({ title: "This window did not finish loading", happened: "Part of Mini’s own code for this window did not load.", action: { id: "reload" }, retries: false });
    expect(c.details).toBe("Failed to fetch dynamically imported module");
  });
  it("anything else keeps its own words as what happened, with nothing extra behind Details", () => {
    const o = bootWords({ error: "No shell token. Start the host with `mini serve --dev`." });
    expect(o).toMatchObject({ kind: "other", happened: "No shell token. Start the host with `mini serve --dev`.", action: { id: "reload" }, retries: false });
    expect(o.details).toBeUndefined();
    expect(bootWords({ error: "" }).happened).toBe("Mini could not start this window.");
  });
  it("no sentence uses an em dash", () => {
    for (const w of [bootWords({ error: "Failed to fetch", remote: true, tries: 2, since: 0 }), bootWords({ error: "Mini lost its session with this computer." }), bootWords({ error: "x", code: true }), bootWords({ error: "y" })]) {
      expect([w.title, w.happened, w.safe, w.todo, w.action.label].join(" ")).not.toContain("—");
    }
  });
});

describe("whether the host answered", () => {
  it("an answer, even a refusal, is the host being there; no answer is not", () => {
    expect(hostAnswered({ ok: true })).toBe(true);
    expect(hostAnswered({ ok: false, error: new HostError(401, { code: "unauthenticated", message: "" } as never) })).toBe(true);
    expect(hostAnswered({ ok: false, error: new TypeError("Failed to fetch") })).toBe(false);
    expect(hostAnswered({ ok: false, error: new Error("a pack preview makes no request") })).toBe(false);
    expect(hostAnswered({ ok: false, error: null })).toBe(false);
  });
});
