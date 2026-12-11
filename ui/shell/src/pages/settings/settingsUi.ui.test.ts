// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { focusSetting, Setting, SettingGroup, settingEl } from "./SettingsUi";
import { engineOptions, mergeVoiceSettings, readVoicePrefs } from "./voiceModel";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const mount = (node: unknown) => act(() => render(node as never, root));

it("draws a group as one card with a title, and rows with one line each", () => {
  mount(h(SettingGroup, { title: "Look" }, h(Setting, { id: "theme", title: "Theme", sub: "Light or dark." }), h(Setting, { id: "motion", title: "Motion", sub: "Fades only." })));
  expect(root.querySelectorAll(".set-group")).toHaveLength(1);
  expect(root.querySelector(".set-group-head .t")?.textContent).toBe("Look");
  expect([...root.querySelectorAll(".set-row .ti")].map((n) => n.textContent)).toEqual(["Theme", "Motion"]);
  expect(root.querySelectorAll(".set-help-btn")).toHaveLength(0); // no "?" without a tip
});

it("keeps the long part behind a ? that opens and closes", () => {
  mount(h(Setting, { id: "motion", title: "Motion", sub: "Fades only.", help: "Reduced keeps fades and drops movement." }));
  const btn = root.querySelector<HTMLButtonElement>(".set-help-btn")!;
  expect(btn.getAttribute("aria-label")).toBe("About Motion");
  expect(btn.getAttribute("aria-expanded")).toBe("false");
  expect(root.textContent).not.toContain("drops movement");
  act(() => btn.click());
  expect(btn.getAttribute("aria-expanded")).toBe("true");
  expect(root.querySelector('[role="note"]')?.textContent).toContain("drops movement");
  act(() => btn.click());
  expect(root.querySelector('[role="note"]')).toBeNull();
});

it("finds a row by its id, scrolls to it and flashes it once", () => {
  vi.useFakeTimers();
  try {
    mount(h(SettingGroup, {}, h(Setting, { id: "theme", title: "Theme" }), h(Setting, { id: "motion", title: "Motion" })));
    const scroll = vi.fn();
    settingEl("motion", root)!.scrollIntoView = scroll;
    expect(focusSetting("nothing", root)).toBe(false);
    expect(focusSetting("motion", root, 500)).toBe(true);
    expect(scroll).toHaveBeenCalledOnce();
    expect(settingEl("motion", root)!.classList.contains("set-flash")).toBe(true);
    expect(settingEl("theme", root)!.classList.contains("set-flash")).toBe(false);
    vi.advanceTimersByTime(600);
    expect(settingEl("motion", root)!.classList.contains("set-flash")).toBe(false);
  } finally { vi.useRealTimers(); }
});

it("reads Voice's settings the way the app does, and merges without dropping what it already had", () => {
  expect(readVoicePrefs(undefined)).toMatchObject({ speakReplies: true, rate: 1, noiseGate: true, narrate: true, wake: "listen" });
  expect(readVoicePrefs({ rate: 9, wake: "tap", noiseGate: "yes", voice: 3 })).toMatchObject({ rate: 2, wake: "tap", noiseGate: true, voice: "" });
  // VOI-04: one line unless Each step is saved; the Labs switch "Narrate each step" is Voice's own setting, off unless saved true.
  expect(readVoicePrefs(undefined)).toMatchObject({ narration: "line", labsNarrateSteps: false });
  expect(readVoicePrefs({ narration: "steps", labsNarrateSteps: true })).toMatchObject({ narration: "steps", labsNarrateSteps: true });
  expect(readVoicePrefs({ narration: "every", labsNarrateSteps: 1 })).toMatchObject({ narration: "line", labsNarrateSteps: false });
  expect(mergeVoiceSettings({ shortcut: "Mod+Shift+KeyM", language: "de-DE" }, { rate: 1.2 })).toEqual({ shortcut: "Mod+Shift+KeyM", language: "de-DE", rate: 1.2 });
  expect(engineOptions([{ id: "oa" }], "gone").map((o) => o.value)).toEqual(["", "browser", "oa", "gone"]);
});
