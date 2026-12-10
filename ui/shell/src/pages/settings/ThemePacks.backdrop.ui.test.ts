// @vitest-environment happy-dom
// Settings › Appearance › Theme pack, with the backdrop lab (`labs.backdrop`): "Background…" is there only with the lab on, the
// editor closes when the lab goes off, and Save says so when the device would not keep the pack.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { labBackdrop } from "../../state/labSignals";
import { dropUserPack, themePackPref, userPacks } from "../../state/themePack";
import { ThemePackSetting } from "./ThemePacks";

let root: HTMLDivElement;
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  themePackPref.value = "night";
  act(() => render(h(ThemePackSetting, null), root));
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  document.body.innerHTML = "";
  labBackdrop.value = false;
  themePackPref.value = null;
  for (const p of userPacks.value) dropUserPack(p.id);
  vi.restoreAllMocks();
});

describe("Background…", () => {
  it("is absent with the lab off, and there with it on", async () => {
    expect(button("Background…")).toBeUndefined();
    await act(() => { labBackdrop.value = true; });
    expect(button("Background…")).toBeTruthy();
  });

  it("closes the editor when the lab goes off, and it stays closed when the lab comes back", async () => {
    labBackdrop.value = true;
    await settle();
    await act(() => { button("Background…")?.click(); });
    expect(document.querySelector("[data-backdrop-editor]")).toBeTruthy();
    await act(() => { labBackdrop.value = false; });
    expect(document.querySelector("[data-backdrop-editor]")).toBeNull();
    expect(button("Background…")).toBeUndefined();
    await act(() => { labBackdrop.value = true; });
    expect(document.querySelector("[data-backdrop-editor]")).toBeNull();
  });
});

describe("Save", () => {
  const save = async () => {
    labBackdrop.value = true;
    await settle();
    await act(() => { button("Background…")?.click(); });
    await act(() => { button("Save as your copy")?.click(); });
  };

  it("says plainly when the device would not keep the pack", async () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("quota"); });
    await save();
    const note = root.querySelector('[role="status"]')?.textContent ?? "";
    expect(note).toContain("Saved as Night (yours)");
    expect(note).toContain("only until this window closes");
  });

  it("says nothing of the kind when it was kept", async () => {
    await save();
    const note = root.querySelector('[role="status"]')?.textContent ?? "";
    expect(note).toBe("Saved as Night (yours)");
  });
});
