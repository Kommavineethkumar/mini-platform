// @vitest-environment happy-dom
// The dot on a row that is not how Mini came, and Put back in its "?".
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, invalidateCoreSettingsCache } from "../../api/client";
import { forgetSettingFacts } from "../../frame/palette/settingFacts";
import { densityPref, setDensity } from "../../state/appearance";
import { setTipsOff } from "../../state/firstHints";
import { eventTaps } from "../../state/store";
import { must } from "../../testSupport";
import { SettingsPage } from "./index";

let core: Record<string, unknown>;
let root: HTMLElement;
const toast = vi.fn();
const row = (id: string) => must(root.querySelector<HTMLElement>(`[data-setting="${id}"]`), id);
const dots = () => [...root.querySelectorAll<HTMLElement>(".set-changed")].map((d) => d.closest<HTMLElement>("[data-setting]")?.dataset.setting);
const open = async (section: string) => { await act(async () => { render(h(SettingsPage, { params: { section }, navigate: vi.fn(), openApp: vi.fn(), toast } as never), root); }); };
const ask = (id: string) => act(() => must(row(id).querySelector<HTMLButtonElement>(".set-help-btn")).click());
const back = (id: string) => act(async () => { must(row(id).querySelector<HTMLButtonElement>(".set-tip-back"), "Put back").click(); });
beforeEach(() => {
  core = {};
  localStorage.clear(); toast.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  vi.spyOn(api, "coreSettings").mockImplementation(async () => structuredClone(core));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s) => { Object.assign(core, s); invalidateCoreSettingsCache(); return {} as never; });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  act(() => { setDensity("comfortable"); setTipsOff(false); });
  forgetSettingFacts(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("marks only what was changed, in words too, and says what it was", async () => {
  setDensity("compact");
  await open("appearance");
  await vi.waitFor(() => expect(dots()).toEqual(["density"]));
  expect(row("density").querySelector(".set-changed")?.textContent).toBe("Changed from default");
  await ask("density");
  const tip = must(row("density").querySelector<HTMLElement>(".set-tip"));
  expect(tip.textContent).toContain("Changed from default. It was Comfortable.");
  // A bubble with a button in it is not a tooltip; the "?" is still described by its words.
  expect(tip.getAttribute("role")).toBeNull();
  expect(document.getElementById(row("density").querySelector(".set-help-btn")?.getAttribute("aria-describedby") ?? "")?.textContent).toContain("It was Comfortable.");
  expect(row("theme").querySelector(".set-changed")).toBeNull();
});

it("puts it back where it is, keeps the keyboard on the row, and Undo returns it", async () => {
  setDensity("compact");
  await open("appearance");
  await vi.waitFor(() => expect(dots()).toEqual(["density"]));
  await ask("density"); await back("density");
  await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Density is back to Comfortable.", expect.objectContaining({ label: "Undo" })));
  expect(densityPref.value).toBe("comfortable");
  expect(dots()).toEqual([]);
  expect(row("density").contains(document.activeElement)).toBe(true);
  // The bubble goes with what it said, and does not stay as the plain tip.
  expect(row("density").querySelector(".set-tip")).toBeNull();
  await act(async () => { toast.mock.calls[0]?.[1].run(); });
  await vi.waitFor(() => expect(dots()).toEqual(["density"]));
  expect(densityPref.value).toBe("compact");
});

it("draws a row the host keeps as it now is, and follows a change made elsewhere", async () => {
  core["general.reopenWindowsAndTabs"] = false;
  await open("general");
  const sw = () => root.querySelector('[role="switch"][aria-label="Reopen windows and tabs"]')?.getAttribute("aria-checked");
  await vi.waitFor(() => expect(dots()).toEqual(["reopen-windows"]));
  expect(sw()).toBe("false");
  await ask("reopen-windows"); await back("reopen-windows");
  await vi.waitFor(() => expect(sw()).toBe("true"));
  expect(core["general.reopenWindowsAndTabs"]).toBe(true);
  expect(dots()).toEqual([]);
  await vi.waitFor(() => expect(row("reopen-windows").contains(document.activeElement)).toBe(true));
  core["general.startInStrip"] = true; core["general.reopenWindowsAndTabs"] = false;
  invalidateCoreSettingsCache();
  await act(async () => { for (const tap of [...eventTaps]) tap({ type: "settings.changed", keys: ["general"] } as never); });
  await vi.waitFor(() => expect(dots()).toContain("reopen-windows"));
});

it("leaves the dot when it could not be put back", async () => {
  core["general.reopenWindowsAndTabs"] = false;
  await open("general");
  await vi.waitFor(() => expect(dots()).toEqual(["reopen-windows"]));
  vi.mocked(api.saveCoreSettings).mockRejectedValue(new Error("no"));
  await ask("reopen-windows"); await back("reopen-windows");
  await vi.waitFor(() => expect(row("reopen-windows").querySelector<HTMLButtonElement>(".set-tip-back")?.disabled).toBe(false));
  expect(dots()).toEqual(["reopen-windows"]);
  expect(toast).not.toHaveBeenCalled();
});
