// @vitest-environment happy-dom
// Settings › General › Changed from default: a new Mini has nothing to list; what is changed is listed with where it is, and goes back
// alone or all at once, with Undo.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getTextFont, getTextSize, setTextFont, setTextSize } from "@mini/kit";
import { api, invalidateCoreSettingsCache } from "../../api/client";
import { loadCommands } from "../../frame/commandsLoader";
import { forgetSettingFacts } from "../../frame/palette/settingFacts";
import { SETTINGS } from "../../frame/palette/settingRows";
import { densityPref, setDensity } from "../../state/appearance";
import { setTipsOff } from "../../state/firstHints";
import { gesturePrefs } from "../../state/gestures";
import { EMPTY_GESTURES } from "../../state/gesturesModel";
import { shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { EMPTY_PREFS, bindingOf, formatChord } from "../../state/shortcutsModel";
import { apps, eventTaps, themePref, topbarVoiceButton } from "../../state/store";
import { must } from "../../testSupport";
import { ENTRY_DEFAULTS, NOT_LISTED, PASSING, changedSettings, loadChangedFacts, putSetting } from "./changedModel";
import { ChangedSettings } from "./ChangedSettings";
import { BROWSER_APP } from "./engineLogic";
import { ROW_IDS, searchSettings } from "./search";
import { VOICE_APP_ID } from "./voiceModel";

// The names of actions come with the shell's commands, which are slow to load the first time here.
beforeAll(async () => { await loadCommands(); }, 60_000);

let core: Record<string, unknown>, own: Record<string, Record<string, unknown>>;
let root: HTMLElement;
const app = (id: string) => ({ id, enabled: true, manifest: { id, name: id, views: [{ id: "main" }] } }) as never;
beforeEach(() => {
  core = {}; own = { [BROWSER_APP]: {}, [VOICE_APP_ID]: {} };
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s) => { Object.assign(core, s); invalidateCoreSettingsCache(); return {} as never; });
  vi.spyOn(api, "settings").mockImplementation(async (id) => structuredClone(own[id] ?? {}));
  vi.spyOn(api, "saveSettings").mockImplementation(async (id, s) => { own[id] = { ...own[id], ...s }; return {} as never; });
  apps.value = [app(BROWSER_APP), app(VOICE_APP_ID)];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); document.body.innerHTML = "";
  act(() => { setTextSize("default"); setTextFont("default"); setDensity("comfortable"); setTipsOff(false); topbarVoiceButton.value = true; themePref.value = "system"; });
  shortcutPrefs.value = EMPTY_PREFS; gesturePrefs.value = EMPTY_GESTURES;
  apps.value = []; forgetSettingFacts(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("what is changed", () => {
  it("is nothing on a new Mini", async () => {
    expect(changedSettings(await loadChangedFacts()).map((c) => `${c.title}: ${c.now} (${c.dflt})`)).toEqual([]);
  });
  it("covers every setting the command bar can change, but for the ones that come and go in a day", () => {
    expect(SETTINGS.map((e) => e.id).filter((id) => !(id in ENTRY_DEFAULTS) && !PASSING.has(id))).toEqual([]);
    expect(Object.keys(ENTRY_DEFAULTS).filter((id) => PASSING.has(id))).toEqual([]);
  });
  it("lists the shell's, the host's and the two apps' settings in words, and puts each back where it is kept", async () => {
    setTextSize("large"); setTipsOff(true);
    core["general.reopenWindowsAndTabs"] = false;
    own[BROWSER_APP] = { sleepAfterMinutes: 20, other: "kept" };
    own[VOICE_APP_ID] = { rate: 1.5, wake: "tap", other: "kept" };
    const facts = await loadChangedFacts();
    expect(changedSettings(facts).map((c) => [c.section, c.title, c.now, c.dflt])).toEqual([
      ["general", "Reopen windows and tabs", "Off", "On"], ["general", "Show tips", "Off", "On"],
      ["tabs", "Sleep idle tabs after", "20 minutes", "3 minutes"],
      ["appearance", "Text size", "Large", "Default"],
      ["voice", "Speaking rate", "1.5×", "1×"], ["voice", "When a session starts", "Wait for a tap", "Listen at once"],
    ]);
    for (const c of changedSettings(facts)) expect(await putSetting(c.id, c.back, facts), c.title).toBe(true);
    expect(changedSettings(await loadChangedFacts())).toEqual([]);
    expect(core["general.reopenWindowsAndTabs"]).toBe(true);
    expect(own[BROWSER_APP]).toEqual({ sleepAfterMinutes: 3, other: "kept" });
    expect(own[VOICE_APP_ID]).toEqual({ rate: 1, wake: "listen", other: "kept" });
    expect(getTextSize()).toBe("default");
  });
  it("lists a changed key and a changed gesture by what they do, and puts each back alone", async () => {
    shortcutPrefs.value = { overrides: { toggleSidebar: { key: "Alt+Shift+Z" }, togglePalette: { key: null }, "open:gone.app": { key: "Alt+Shift+G" } }, capsHyper: false };
    gesturePrefs.value = { swipes: { "topbar.swipe": "pane" }, presses: { "pane.double": "closeView" } };
    const facts = await loadChangedFacts(), list = changedSettings(facts);
    const was = (cmd: string) => { const c = bindingOf({}, cmd, "key", { os: shortcutOs, hyper: false }); return c ? formatChord(c, shortcutOs) : "No key"; };
    expect(list.map((c) => [c.section, c.title, c.now, c.dflt])).toEqual([
      ["shortcuts", "Swipe sideways on the top bar", "Switch pane", "Do nothing"],
      ["shortcuts", "Double-click a pane's name", "Close view", "Do nothing"],
      ["shortcuts", "Show or hide the sidebar", formatChord("Alt+Shift+Z", shortcutOs), was("toggleSidebar")],
      ["shortcuts", "Open the bar", "No key", was("togglePalette")],
      ["shortcuts", "An action that is not here now", formatChord("Alt+Shift+G", shortcutOs), "No key"],
    ]);
    const before = structuredClone(shortcutPrefs.value.overrides), one = must(list[2]);
    expect(await putSetting(one.id, one.back, facts)).toBe(true);
    expect(Object.keys(shortcutPrefs.value.overrides)).toEqual(["togglePalette", "open:gone.app"]);
    expect((core.shortcuts as { bindings: unknown }).bindings).toEqual(shortcutPrefs.value.overrides);
    // Undo: the row is not in the list any more, and the key still comes back as it was.
    expect(await putSetting(one.id, one.value, facts)).toBe(true);
    expect(shortcutPrefs.value.overrides).toEqual(before);
    for (const c of changedSettings(facts)) await putSetting(c.id, c.back, facts);
    expect(changedSettings(await loadChangedFacts())).toEqual([]);
    expect(gesturePrefs.value).toEqual(EMPTY_GESTURES);
  });
  it("leaves out a Hyper key while its lab is off", async () => {
    shortcutPrefs.value = { overrides: { voice: { hyper: "Hyper+J" } }, capsHyper: true };
    expect(changedSettings(await loadChangedFacts())).toEqual([]);
  });
  it("leaves out what the organisation chose", async () => {
    core["general.startPage"] = "newtab"; core["general.startPageLocked"] = true;
    expect(changedSettings(await loadChangedFacts())).toEqual([]);
  });
});

describe("the list", () => {
  const navigate = vi.fn(), onChanged = vi.fn();
  const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
  const titles = () => [...document.querySelectorAll(".chg-t")].map((e) => e.textContent);
  const said = () => document.querySelector(".chg-said span")?.textContent ?? "";
  const press = (name: string) => act(async () => { must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name), name).click(); });
  const open = async () => {
    await act(async () => { render(h(ChangedSettings, { navigate, onChanged }), root); });
    await press("See changes");
    await vi.waitFor(() => expect(document.querySelector(".chg-list, .chg-none")).not.toBeNull());
  };
  beforeEach(() => { navigate.mockClear(); onChanged.mockClear(); });

  it("says plainly when there is nothing, and what is not looked at", async () => {
    await open();
    expect(dialog()?.textContent).toContain("Every setting looked at here is how Mini came.");
    expect(dialog()?.textContent).toContain(NOT_LISTED);
    await press("Done");
    expect(dialog()).toBeNull();
    expect(onChanged).not.toHaveBeenCalled();
  });
  it("puts one back, moves the keyboard to the next, and Undo brings it back", async () => {
    setTextSize("large"); setDensity("compact");
    await open();
    expect(titles()).toEqual(["Text size", "Density"]);
    await press("Put back Text size");
    await vi.waitFor(() => expect(said()).toBe("Text size is back to Default."));
    expect(titles()).toEqual(["Density"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Put back Density");
    await press("Undo");
    await vi.waitFor(() => expect(said()).toBe("Text size is Large again."));
    expect(getTextSize()).toBe("large");
    await press("Done");
    expect(onChanged).toHaveBeenCalledOnce();
  });
  it("puts all back, says how many, and one Undo returns them all", async () => {
    setTextFont("google" as never); setDensity("compact"); topbarVoiceButton.value = false;
    const font = getTextFont();
    await open();
    expect(titles()).toHaveLength(font === "default" ? 2 : 3);
    const n = titles().length;
    await press("Put all back");
    await vi.waitFor(() => expect(said()).toBe(`${n} settings are back to how Mini came.`));
    expect(titles()).toEqual([]);
    expect([densityPref.value, topbarVoiceButton.value, getTextFont()]).toEqual(["comfortable", true, "default"]);
    expect(document.activeElement?.textContent).toBe("Undo");
    await press("Undo");
    await vi.waitFor(() => expect(said()).toBe("Your settings are as you had them."));
    expect([densityPref.value, topbarVoiceButton.value, getTextFont()]).toEqual(["compact", false, font]);
  });
  it("keeps one that could not be saved in the list and says so", async () => {
    core["general.reopenWindowsAndTabs"] = false; setDensity("compact");
    await open();
    vi.mocked(api.saveCoreSettings).mockImplementation(async (s) => { if ("general.reopenWindowsAndTabs" in s) throw new Error("no"); Object.assign(core, s); invalidateCoreSettingsCache(); return {} as never; });
    await press("Put all back");
    await vi.waitFor(() => expect(said()).toBe("Density is back to Comfortable. 1 setting could not be changed."));
    expect(titles()).toEqual(["Reopen windows and tabs"]);
  });
  it("opens a setting where it is", async () => {
    setDensity("compact");
    await open();
    await press("Show Density in Appearance › Look");
    expect(dialog()).toBeNull();
    expect(navigate).toHaveBeenCalledWith("settings", expect.objectContaining({ section: "appearance", row: "density" }));
  });
  it("says how many beside the name, nothing when there are none, and follows a change made elsewhere", async () => {
    const count = () => root.querySelector(".chg-count")?.textContent;
    const ask = vi.spyOn(api, "settings");
    await act(async () => { render(h(ChangedSettings, { navigate, onChanged }), root); });
    await vi.waitFor(() => expect(ask).toHaveBeenCalled());
    expect(count()).toBeUndefined();
    await act(async () => { setDensity("compact"); });
    await vi.waitFor(() => expect(count()).toBe(", 1 setting"));
    core["general.reopenWindowsAndTabs"] = false; invalidateCoreSettingsCache();
    await act(async () => { for (const tap of [...eventTaps]) tap({ type: "settings.changed" } as never); });
    await vi.waitFor(() => expect(count()).toBe(", 2 settings"));
  });
  it("is found by what people call it", () => {
    for (const q of ["reset settings", "restore defaults", "what I changed"]) expect(searchSettings([{ value: "general", label: "General", icon: "gear" }], q)[0], q).toMatchObject({ row: "changed-settings" });
    expect(new Set(Object.values(ROW_IDS.general ?? {})).has("changed-settings")).toBe(true);
  });
});
