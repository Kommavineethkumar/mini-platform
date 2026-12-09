// @vitest-environment happy-dom
// When the host cannot be asked for the palette's full action list, the palette goes on with what the shell knows and says so:
// a quiet line in its footer with Retry. It lies over the key hints, so the list and the footer do not move; Retry asks again,
// and the line goes when the host answers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, paletteOpen, paletteSeed, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { Palette } from "./Palette";
import { must } from "../testSupport";

let answer: "fail" | "ok" = "fail";
const actions = vi.fn(async () => {
  if (answer === "fail") throw new Error("The host did not answer.");
  return [{ id: "notes.new.v1", appId: "dev.mini.notes", appName: "Notes", title: "New note", sideEffect: "none", input: { type: "object", properties: {} } }];
});
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: () => actions(), coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const note = () => root.querySelector<HTMLElement>(".pal-foot .pal-foot-note");
const retry = () => root.querySelector<HTMLButtonElement>(".pal-foot .pal-retry");
const openPalette = async () => { act(() => render(h(Palette, {}), root)); await flush(); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  answer = "fail"; actions.mockClear();
  apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; vi.unstubAllGlobals(); });

describe("palette with the host failing", () => {
  it("says results may be incomplete, in the footer and not in the list", async () => {
    await openPalette();
    expect(note()?.textContent).toContain("Results may be incomplete");
    expect(note()?.getAttribute("role")).toBe("status");
    expect(root.querySelector(".pal-list .pal-foot-note")).toBeNull();
    expect(retry()).not.toBeNull();
  });

  it("keeps the footer's own hints in the layout, hidden, so appearing moves nothing; the hints are only hidden by the note's data flag", async () => {
    await openPalette();
    const foot = must(root.querySelector<HTMLElement>(".pal-foot"));
    expect(foot.hasAttribute("data-incomplete")).toBe(true);
    // the hints are still children of the foot (the stylesheet hides them with visibility, which keeps their boxes)
    expect([...foot.querySelectorAll(":scope > span")].map((s) => s.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("move"), expect.stringContaining("close")]));
  });

  it("Retry asks the host again and clears the line when it answers", async () => {
    await openPalette();
    expect(actions).toHaveBeenCalledTimes(1);
    answer = "ok";
    await act(async () => { must(retry()).click(); });
    await flush();
    expect(actions).toHaveBeenCalledTimes(2);
    expect(note()).toBeNull();
    expect(root.querySelector(".pal-foot")?.hasAttribute("data-incomplete")).toBe(false);
  });

  it("stays quiet when the host answers the first time", async () => {
    answer = "ok";
    await openPalette();
    expect(note()).toBeNull();
  });

  it("a failed Retry keeps the line without raising a toast", async () => {
    await openPalette();
    await act(async () => { must(retry()).click(); });
    await flush();
    expect(note()).not.toBeNull();
    expect(toasts.value).toHaveLength(0);
  });
});

describe("the stylesheet", () => {
  it("lays the note over the hints without taking room, and hides the hints but not 'esc close'", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(`${process.cwd()}/src/styles.css`, "utf8");
    expect(css).toMatch(/\.pal-foot\[data-incomplete\] > span:not\(:last-of-type\)\s*\{\s*visibility:\s*hidden/);
    expect(css).toMatch(/\.pal-foot-note\s*\{[^}]*position:\s*absolute/);
  });
});
