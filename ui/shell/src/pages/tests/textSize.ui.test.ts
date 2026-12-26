// @vitest-environment happy-dom
// Settings › General › Text size (NU8): four sizes in a segmented control, the choice written on <html> as --text-scale and
// kept on this device, shown live when it changes elsewhere, and found as "Appearance" or by searching for text size.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { applyTextSize } from "@mini/kit";
import { api } from "../../api/client";
import { Appearance } from "../settings/Appearance";
import { sectionOf } from "../settings";
import { searchSettings } from "../settings/search";
import { labA11yPreview } from "../../state/labSignals";

const props = { navigate: () => {}, openApp: () => {}, toast: () => {} };
let root: HTMLDivElement;
beforeEach(() => {
  labA11yPreview.value = false; // the plain rows are what shows with the previewing lab (on by default) turned off
  root = document.createElement("div"); document.body.appendChild(root);
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  localStorage.clear(); document.documentElement.style.removeProperty("--text-scale");
});
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const control = () => root.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Text size"]');
const selected = () => control()?.querySelector('[aria-checked="true"]')?.textContent;
const pick = (label: string) => act(() => [...control()!.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === label)!.click());

describe("Settings › Appearance › Text size", () => {
  it("offers Small, Default, Large and Larger with Theme and Accent colour, Default first time", async () => {
    await act(() => { render(h(Appearance as never, props as never), root); });
    await settle();
    expect([...control()!.querySelectorAll('[role="radio"]')].map((b) => b.textContent)).toEqual(["Small", "Default", "Large", "Larger"]);
    expect(selected()).toBe("Default");
    // The page starts with Theme; the size is in its card, over the drawn example that follows all three.
    const titles = (box: ParentNode | null | undefined) => [...(box?.querySelectorAll(".set-row") ?? [])].map((r) => r.querySelector(".ti")?.textContent?.replace(/\?$/, ""));
    expect(titles(root)[0]).toBe("Theme");
    expect(titles(control()?.closest(".set-group"))).toEqual(["Theme", "Accent colour", "Text size"]);
  });

  it("scales Mini's text at once and keeps the choice on this device", async () => {
    await act(() => { render(h(Appearance as never, props as never), root); });
    await settle();
    pick("Larger");
    expect(document.documentElement.style.getPropertyValue("--text-scale")).toBe("1.3");
    expect(localStorage.getItem("mini.textSize")).toBe('"larger"');
    expect(selected()).toBe("Larger");
    pick("Small");
    expect(document.documentElement.style.getPropertyValue("--text-scale")).toBe("0.9");
    pick("Default");
    expect(document.documentElement.style.getPropertyValue("--text-scale")).toBe("");
    expect(api.coreSettings).toHaveBeenCalled(); // the page loaded; the size itself is not a core setting
  });

  it("shows a size chosen in another window", async () => {
    await act(() => { render(h(Appearance as never, props as never), root); });
    await settle();
    act(() => applyTextSize("large"));
    expect(selected()).toBe("Large");
  });

  it("is where Appearance and a search for text size lead", () => {
    expect(sectionOf("appearance")).toBe("appearance");
    expect(sectionOf("text-size")).toBe("appearance");
    const [hit] = searchSettings([{ value: "appearance", label: "Appearance", icon: "eye" }, { value: "privacy", label: "Privacy and data", icon: "lock" }], "text size");
    expect(hit).toMatchObject({ value: "appearance", match: "Text size", row: "text-size" });
    expect(searchSettings([{ value: "appearance", label: "Appearance", icon: "eye" }], "font size")[0]).toMatchObject({ match: "Font size", row: "text-size" });
  });
});
