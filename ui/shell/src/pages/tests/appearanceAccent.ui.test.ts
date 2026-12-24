// @vitest-environment happy-dom
// Settings › Appearance › Accent colour, Density, Reduce transparency and Increase contrast (state/appearance.ts): rows with ids Settings search
// jumps to, sharing the Look panel's signals both ways.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { Appearance } from "../settings/Appearance";
import { accentPref, contrastPref, densityPref, setAppearanceDepsForTests, setContrast, setDensity, transparencyPref } from "../../state/appearance";
import { labA11yPreview } from "../../state/labSignals";

const props = { navigate: () => {}, openApp: () => {}, toast: () => {} };
let root: HTMLDivElement;
const save = vi.fn(async () => ({}));
beforeEach(() => {
  labA11yPreview.value = false; // the plain rows are what shows with the previewing lab (on by default) turned off
  root = document.createElement("div"); document.body.appendChild(root);
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  setAppearanceDepsForTests({ save });
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); save.mockClear();
  accentPref.value = "system"; densityPref.value = "comfortable"; transparencyPref.value = "system"; contrastPref.value = "system";
});
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };

describe("Settings › Appearance › accent and density", () => {
  it("has the rows, and they follow and write the panel's signals", async () => {
    await act(() => { render(h(Appearance as never, props as never), root); });
    await settle();
    for (const id of ["accent", "density", "transparency", "contrast"]) expect(root.querySelector(`[data-setting="${id}"]`), id).not.toBeNull();
    const density = root.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Density"]')!;
    const sel = () => density.querySelector('[aria-checked="true"]')?.textContent;
    expect(sel()).toBe("Comfortable");
    act(() => setDensity("compact")); // the panel's choice shows here
    expect(sel()).toBe("Compact");
    act(() => [...density.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "Comfortable")!.click());
    expect(densityPref.value).toBe("comfortable");
    expect(save).toHaveBeenLastCalledWith("appearance.density", "comfortable");
    const tr = root.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Reduce transparency"]')!;
    act(() => [...tr.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "On")!.click());
    expect(transparencyPref.value).toBe("reduced");
    const ct = root.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Increase contrast"]')!;
    const ctSel = () => ct.querySelector('[aria-checked="true"]')?.textContent;
    expect(ctSel()).toBe("System");
    act(() => [...ct.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "On")!.click());
    expect(contrastPref.value).toBe("more");
    expect(save).toHaveBeenLastCalledWith("appearance.contrast", "more");
    act(() => setContrast("system")); // the panel's switch shows here
    expect(ctSel()).toBe("System");
  });
});
