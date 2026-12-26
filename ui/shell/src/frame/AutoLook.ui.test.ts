// @vitest-environment happy-dom
// Auto rules in the UI (frame/AutoLook.tsx, frame/AutoLookSettings.tsx): the Look panel's "Auto" section and Settings ›
// Appearance › Auto rules render the rules, add one with the inline editor (time pickers, days, a Look), edit and delete it,
// show what Auto is doing (and "paused by your change — Resume"), and the real apply path changes the theme.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { setAppearanceDepsForTests } from "../state/appearance";
import { AUTO_KEY, AUTO_LS, OFF, autoPref, type AutoRule } from "../state/autoLook";
import { autoStatus, resetAutoLookForTests, startAutoLook } from "../state/autoLookRuntime";
import { boot, setTheme, themePref } from "../state/store";
import { startAutoLookWhenReady } from "../state/autoLookBoot";
import { AutoLookSection } from "./AutoLook";
import { Appearance } from "../pages/settings/Appearance";

const night: AutoRule = { id: "night", when: { kind: "schedule", from: "19:00", to: "07:00" }, look: { theme: "dark" } };
let root: HTMLDivElement;
const save = vi.fn(async (_k: string, _v: unknown) => ({}));
const q = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)!;
const btn = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text)!;
const input = (el: HTMLInputElement | HTMLSelectElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
const click = (el: HTMLElement) => act(() => { el.click(); });

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  setAppearanceDepsForTests({ save });
  resetAutoLookForTests(); localStorage.removeItem(AUTO_LS); autoPref.value = OFF;
  themePref.value = "light";
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); save.mockClear(); vi.useRealTimers();
  resetAutoLookForTests(); autoPref.value = OFF; themePref.value = "system";
});

describe("the Look panel's Auto section", () => {
  it("gives the schedule's time fields a width on the element the kit renders around them", () => {
    // The kit's time input is width-contained, so it has no natural width: without a width on its wrapper it collapses
    // to its padding in this flex row and the value is clipped away.
    act(() => render(h(AutoLookSection, {}), root));
    click(btn("Add rule"));
    const fields = [...root.querySelectorAll<HTMLElement>(".al-times > div")];
    expect(fields.map((f) => f.querySelector("input")?.type)).toEqual(["time", "time"]);
    expect(root.querySelector(".al-times .al-in")).toBeNull();
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "AutoLook.css"), "utf8");
    expect(css).toMatch(/\.al-times > div \{[^}]*\bflex: 1 1 [\d.]+em;/);
    expect(css).not.toContain(".al-times .al-in");
  });

  it("adds a rule with the editor, which turns Auto on and saves appearance.auto", () => {
    act(() => render(h(AutoLookSection, {}), root));
    expect(q('[aria-labelledby="qs-h-auto"]')).not.toBeNull();
    expect(q('[role="status"]').textContent).toBe("Auto is off.");
    click(btn("Add rule"));
    const form = q<HTMLFormElement>('form[aria-label="New rule"]');
    input(q<HTMLInputElement>('input[aria-label="From"]'), "20:30");
    input(q<HTMLInputElement>('input[aria-label="To"]'), "06:00");
    expect(form.textContent).toContain("Ends the next morning.");
    click(btn("Saturday")); click(btn("Sunday"));
    expect(btn("Sunday").getAttribute("aria-pressed")).toBe("false");
    input(q<HTMLSelectElement>("#qs-auto-new-look"), "builtin:night");
    act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(autoPref.value.enabled).toBe(true);
    expect(autoPref.value.rules).toHaveLength(1);
    expect(autoPref.value.rules[0]).toMatchObject({ when: { kind: "schedule", from: "20:30", to: "06:00", days: [1, 2, 3, 4, 5] }, look: "builtin:night" });
    expect(save).toHaveBeenLastCalledWith(AUTO_KEY, autoPref.value);
    expect(q("ol.al-list").textContent).toContain("Night");
    expect(q("ol.al-list").textContent).toContain("20:30–06:00, weekdays");
    expect(q('button[aria-pressed]').getAttribute("aria-pressed")).toBe("true");
  });
  it("width rules need a bound; Escape cancels; Edit and Delete work", () => {
    autoPref.value = { enabled: true, rules: [night] };
    act(() => render(h(AutoLookSection, {}), root));
    expect(q("ol.al-list").textContent).toContain("Dark");
    expect(q("ol.al-list").textContent).toContain("19:00–07:00");
    click(btn("Edit Dark · 19:00–07:00"));
    input(q<HTMLSelectElement>("#qs-auto-e0-when"), "width");
    const form = q<HTMLFormElement>("form.al-edit");
    act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(q('[role="alert"]').textContent).toBe("Give a smallest or a largest width.");
    expect(q("#qs-auto-e0-min").getAttribute("aria-describedby")).toBe(q('[role="alert"]').id);
    input(q<HTMLInputElement>("#qs-auto-e0-min"), "1800");
    act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(autoPref.value.rules[0]).toEqual({ id: "night", when: { kind: "width", min: 1800 }, look: { theme: "dark" } });
    click(btn("Add rule"));
    act(() => { q("form.al-edit").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector("form.al-edit")).toBeNull();
    click(btn("Delete Dark · Window ≥ 1800 px"));
    expect(autoPref.value.rules).toEqual([]);
    expect(q('[role="status"]').textContent).toBe("Add a rule to start.");
  });
  it("shows the rule applied, the pause after a manual change, and Resume, through the real apply path", () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date(2026, 10, 16, 21, 0));
    autoPref.value = { enabled: true, rules: [{ ...night, name: "Evening" }] };
    startAutoLook({ win: null, displays: () => undefined });
    act(() => render(h(AutoLookSection, {}), root));
    expect(themePref.value).toBe("dark");
    expect(q('[role="status"]').textContent).toBe("Auto: Evening");
    expect(q(".al-item.on .al-now").textContent).toBe("Now");
    vi.advanceTimersByTime(5000);
    act(() => setTheme("light"));
    expect(autoStatus.value.paused).toBe(true);
    expect(q('[role="status"]').textContent).toContain("Auto: Evening · paused by your change");
    click(btn("Resume"));
    expect(themePref.value).toBe("dark");
    expect(q('[role="status"]').textContent).toBe("Auto: Evening");
  });
  it("says when display rules cannot apply in this window", () => {
    act(() => render(h(AutoLookSection, {}), root));
    click(btn("Add rule"));
    input(q<HTMLSelectElement>("#qs-auto-new-when"), "display");
    expect(q("form.al-edit").textContent).toContain("cannot see your displays");
  });
});

describe("Settings › Appearance › Auto rules", () => {
  it("has the rows search jumps to, the switch and the rule list with Move", async () => {
    autoPref.value = { enabled: false, rules: [night, { id: "w", when: { kind: "width", max: 700 }, look: "builtin:focus" }] };
    await act(() => { render(h(Appearance as never, { navigate: () => {}, openApp: () => {}, toast: () => {} } as never), root); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(q('[data-setting="auto-look"]')).not.toBeNull();
    expect(q('[data-setting="auto-rules"]')).not.toBeNull();
    expect(q('[data-setting="auto-look"]').textContent).toContain("Auto is off.");
    click(btn("Move Focus · Window ≤ 700 px up"));
    expect(autoPref.value.rules.map((r) => r.id)).toEqual(["w", "night"]);
    expect(btn("Move Focus · Window ≤ 700 px up").disabled).toBe(true);
    click([...q('[data-setting="auto-look"]').querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "On")!);
    expect(autoPref.value.enabled).toBe(true);
  });
});

describe("starting (state/autoLookBoot.ts)", () => {
  it("loads the runtime only once the settings are read and Auto is on with a rule", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 16, 21, 0));
    boot.value = { state: "loading" };
    autoPref.value = { enabled: true, rules: [night] };
    startAutoLookWhenReady();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(themePref.value).toBe("light");
    act(() => { boot.value = { state: "ready" }; });
    await vi.dynamicImportSettled();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(themePref.value).toBe("dark");
    expect(autoStatus.value.rule?.id).toBe("night");
  });
});
