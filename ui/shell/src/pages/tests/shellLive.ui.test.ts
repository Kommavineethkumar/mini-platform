// @vitest-environment happy-dom
// The shell keeps itself live and fits every platform: motion chosen on another device shows in Settings › General
// (PL-20), schedule / background / restore events reach the pages that show them (PL-19), shortcuts are written the
// platform's way, and the frame CSS knows about safe areas, fingers and the macOS-only traffic lights.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { formatShortcut, isApplePlatform } from "@mini/kit";
import { api } from "../../api/client";
import { activityTick, catalogVersion, handleEvent, mcpTick, modelsTick, motionPref, rulesTick, runningTick, scheduleTick, vaultTick } from "../../state/store";
import { General } from "../settings/General";
import { ShortcutsSheet } from "../../frame/Overlays";
import { shortcutLabel } from "../../frame/TopbarActions";

const props = { navigate: () => {}, openApp: () => {}, toast: () => {} };
let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  // Sections of General this file does not look at still ask the host for things: answer with nothing.
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const ev = (type: string, extra: Record<string, unknown> = {}) => ({ type, at: Date.now(), ...extra }) as never;

describe("motion follows the profile (PL-20)", () => {
  it("a choice saved elsewhere arrives with settings.changed and Settings › General shows it without a reload", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    await act(() => { render(h(General as never, props as never), root); });
    await settle();
    const selected = () => root.querySelector('[role="tablist"][aria-label="Motion"] [aria-selected="true"]')?.textContent;
    expect(selected()).toBe("Full");
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "general.motion": "reduced" });
    handleEvent(ev("settings.changed"));
    await settle(250); // the store debounces settings reads
    expect(motionPref.value).toBe("reduced");
    expect(document.documentElement.getAttribute("data-motion")).toBe("reduced");
    expect(selected()).toBe("Reduced");
  });
});

describe("host events the shell used to drop (PL-19)", () => {
  it("schedule and background events bump the ticks their pages reload on", () => {
    const s0 = scheduleTick.value, r0 = runningTick.value;
    handleEvent(ev("schedule.fired", { id: "r1", status: "ok", at: 1 }));
    handleEvent(ev("schedule.paused", { id: "r1", reason: "failures", failures: 3 }));
    handleEvent(ev("running.changed", { appId: "dev.mini.recipes" }));
    handleEvent(ev("service.exited", { appId: "dev.mini.recipes", id: "svc", code: 0, signal: null, expected: true }));
    expect([scheduleTick.value - s0, runningTick.value - r0]).toEqual([2, 2]);
  });
  it.each(["data.restored", "events.lagged"])("%s refreshes the window and tells every live page to reload", async (type) => {
    const spies = [vi.spyOn(api, "apps").mockResolvedValue([]), vi.spyOn(api, "requests").mockResolvedValue([]), vi.spyOn(api, "contexts").mockResolvedValue({ local: [], accounts: [], active: { workspace: "w" } } as never), vi.spyOn(api, "sessions").mockResolvedValue([]), vi.spyOn(api, "coreSettings").mockResolvedValue({})];
    const ticks = [modelsTick, rulesTick, mcpTick, vaultTick, activityTick, catalogVersion, scheduleTick, runningTick];
    const before = ticks.map((t) => t.value);
    handleEvent(ev(type));
    await settle(60);
    for (const s of spies) expect(s).toHaveBeenCalled();
    expect(ticks.map((t, i) => t.value - before[i]!)).toEqual(ticks.map(() => 1));
  });
});

describe("shortcuts are written the platform's way", () => {
  it("the shortcuts sheet and top-bar tooltips use the kit's formatter", async () => {
    await act(() => { render(h(ShortcutsSheet, {}), root); });
    const text = document.body.textContent ?? "";
    expect(text).toContain(formatShortcut("Mod+K"));
    expect(text).toContain(formatShortcut("Mod+Shift+A"));
    if (!isApplePlatform()) expect(text).not.toContain("⌘");
    expect(shortcutLabel("Mod+Shift+N")).toBe(formatShortcut("Mod+Shift+N"));
  });
});

describe("frame CSS for every platform", () => {
  const styles = readFileSync("src/styles.css", "utf8");
  const sidebar = readFileSync("src/sidebar.css", "utf8");
  const launcher = readFileSync("src/frame/launcher.css", "utf8");
  it("leaves room for traffic lights only on macOS", () => {
    expect(styles).toContain(".shell.traffic.rail .topband, .shell.traffic.nosb .topband { padding-left: 80px; }");
    expect(styles).not.toContain(".shell.desktop.rail .topband");
  });
  it("keeps the band, panes and drawer clear of safe areas and gives fingers bigger targets", () => {
    expect(styles).toMatch(/\.main \{ top: calc\(48px \+ var\(--safe-top\)\)/);
    expect(styles).toMatch(/@media \(max-width: 720px\)[\s\S]*\.tb-layouts \{ display: none; \}/);
    // Finger-sized rows come from the kit's density tokens (32 px under a mouse, --row's 40 under a finger), not a media query.
    // The search pill is a little taller than a row under a mouse (36 px) and takes the same token under a finger.
    for (const [sel, floor] of [[".sb-item", 32], [".sb-loose", 32], [".search-pill", 36]] as const) expect(sidebar).toMatch(new RegExp(`\\${sel} \\{[^}]*min-height: max\\(${floor}px, var\\(--row, 28px\\)\\)`));
    expect(sidebar).not.toMatch(/@media \(pointer: coarse\)/);
    expect(sidebar).toMatch(/\.sidebar\.sheet \{ padding: 0; left: calc\(8px \+ var\(--safe-left\)\)/);
    expect(launcher).toMatch(/@media \(max-width: 720px\)[\s\S]*\.lc-panel \{[^}]*calc\(100 \* var\(--dvh\) - var\(--lc-top\) - 8px - var\(--bottom-inset\)\)/);
  });
});
