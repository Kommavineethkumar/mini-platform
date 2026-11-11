// @vitest-environment happy-dom
// Settings › General › Text size (NU8): four sizes in a segmented control, the choice written on <html> as --text-scale and
// kept on this device, shown live when it changes elsewhere, and found as "Appearance" or by searching for text size.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { applyTextSize } from "@mini/kit";
import { api } from "../../api/client";
import { General } from "../settings/General";
import { sectionOf } from "../settings";
import { searchSettings } from "../settings/search";

const props = { navigate: () => {}, openApp: () => {}, toast: () => {} };
let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  localStorage.clear(); document.documentElement.style.removeProperty("--text-scale");
});
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const control = () => root.querySelector<HTMLElement>('[role="tablist"][aria-label="Text size"]');
const selected = () => control()?.querySelector('[aria-selected="true"]')?.textContent;
const pick = (label: string) => act(() => [...control()!.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === label)!.click());

describe("Settings › General › Text size", () => {
  it("offers Small, Default, Large and Larger next to Theme and Motion, Default first time", async () => {
    await act(() => { render(h(General as never, props as never), root); });
    await settle();
    expect([...control()!.querySelectorAll('[role="tab"]')].map((b) => b.textContent)).toEqual(["Small", "Default", "Large", "Larger"]);
    expect(selected()).toBe("Default");
    // A SettingRow is a row of [title and sub] and the control: the title is the first line of the first block.
    const rows = [...root.querySelectorAll(".card > div")].map((r) => r.firstElementChild?.firstElementChild?.textContent);
    expect(rows.slice(0, 3)).toEqual(["Theme", "Motion", "Text size"]);
  });

  it("scales Mini's text at once and keeps the choice on this device", async () => {
    await act(() => { render(h(General as never, props as never), root); });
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
    await act(() => { render(h(General as never, props as never), root); });
    await settle();
    act(() => applyTextSize("large"));
    expect(selected()).toBe("Large");
  });

  it("is where Appearance and a search for text size lead", () => {
    expect(sectionOf("appearance")).toBe("general");
    expect(sectionOf("text-size")).toBe("general");
    const [hit] = searchSettings([{ value: "general", label: "General", icon: "gear" }, { value: "privacy", label: "Privacy and data", icon: "lock" }], "text size");
    expect(hit).toMatchObject({ value: "general", match: "Text size" });
    expect(searchSettings([{ value: "general", label: "General", icon: "gear" }], "font size")[0]?.match).toBe("Font size");
  });
});
