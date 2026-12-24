// @vitest-environment happy-dom
// The keyboard keeps its place on a page when the control that had it goes away (common/keepPlace.ts, used by every `Page`): a row
// removed, a button swapped for words, a row moved, a button turned off while its action runs. Each test mounts the real part
// inside `Page` and presses its button as Return does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";

const lassoSave = vi.hoisted(() => ({ now: (_p: unknown) => {} }));
vi.mock("../../state/lasso", async () => {
  const { signal } = await import("@preact/signals");
  const { DEFAULT_PREFS } = await import("../../state/lassoActions");
  const lassoPrefs = signal(structuredClone(DEFAULT_PREFS));
  lassoSave.now = (p) => { lassoPrefs.value = p as never; };
  return { lassoPrefs, saveLassoPrefs: async (p: unknown) => { lassoSave.now(p); } };
});

import { Button } from "@mini/kit";
import { api } from "../../api/client";
import { must } from "../../testSupport";
import { PINS_KEY, palettePins } from "../../frame/palette/pins";
import { LassoSettings } from "../settings/Lasso";
import { PalettePins } from "../settings/PalettePins";
import { QuicklinksEditor } from "../settings/Quicklinks";
import { Models } from "../settings/Models";
import { useAction } from "../common/hooks";
import { Page } from "../common/ui";

let root: HTMLElement;
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const mount = async (child: ComponentChildren) => { act(() => { render(h(Page, null, child), root); }); await settle(); };
const btn = (label: string) => must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label), label);
/** Press a control the keyboard is on. */
const press = async (el: HTMLElement) => { el.focus(); act(() => el.click()); await settle(); };
const at = () => { const a = document.activeElement as HTMLElement; return a === document.body ? "the page" : a.getAttribute("aria-label") ?? a.textContent?.trim(); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("null", { status: 404 })));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; palettePins.value = []; localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Tab on its way to the next control", () => {
  it("is not called back by what the control it leaves draws as it loses focus (a help tip that goes away)", async () => {
    const Tip = () => {
      const [on, set] = useState(false);
      return h("div", null, h("button", { "aria-label": "About", onFocus: () => set(true), onBlur: () => set(false) }, "?"), on && h("span", { role: "tooltip" }, "What it does."), h("button", null, "Next"));
    };
    await mount(h(Tip, {}));
    btn("About").focus(); await settle();
    expect(root.querySelector("[role=tooltip]")).toBeTruthy();
    // Between the two controls the browser has focus nowhere, and the tip is taken out in that moment.
    btn("About").blur(); await settle();
    expect(root.querySelector("[role=tooltip]")).toBeNull();
    expect(at()).toBe("the page");
  });
});

describe("a row that goes", () => {
  it("Unpin leaves the keyboard on the next pin's Unpin, then on the one before when it was the last", async () => {
    localStorage.setItem(PINS_KEY, JSON.stringify(["app:a.a", "app:b.b", "app:c.c", "app:d.d"]));
    await mount(h(PalettePins, {}));
    const names = () => [...root.querySelectorAll("[data-pin] button")].map((b) => b.getAttribute("aria-label"));
    const [, second, third, last] = names();
    await press(btn(must(second)));
    expect(at()).toBe(third);
    await press(btn(must(last)));
    // Never on "Unpin all" under the list.
    expect(at()).toBe(third);
  });

  it("removing the last quicklink goes to the one before, and removing the only one to Add quicklink", async () => {
    await mount(h(QuicklinksEditor, { value: [{ title: "One", url: "https://one.test" }, { title: "Two", url: "https://two.test" }], save: async () => {} }));
    await press(btn("Remove Two"));
    expect(at()).toBe("Remove One");
    await press(btn("Remove One"));
    expect(at()).toBe("Add quicklink");
  });

  it("removing a model provider from its dialog comes back to the table, not to the top of the page", async () => {
    let list = [{ id: "p1", kind: "openai", models: [], apiKeyItem: "k" }, { id: "p2", kind: "ollama", models: [], baseUrl: "http://x" }];
    vi.spyOn(api, "providers").mockImplementation(async () => list as never);
    vi.spyOn(api, "acpRegistrations").mockResolvedValue([] as never);
    vi.spyOn(api, "routing").mockResolvedValue({} as never);
    vi.spyOn(api, "deleteProvider").mockImplementation(async (id) => { list = list.filter((p) => p.id !== id); return undefined as never; });
    await mount(h(Models, { navigate() {}, toast() {}, openApp() {} } as never));
    const removes = () => [...root.querySelectorAll<HTMLButtonElement>('.tbl button[aria-label^="More for"]')];
    await press(must(removes()[1]));
    await press(must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Remove")));
    await press(must([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] .df button, [role="alertdialog"] .df button')].find((b) => b.textContent === "Remove")));
    expect(removes().length).toBe(1);
    expect(document.activeElement).toBe(removes()[0]);
  });

  it("does not let a held Return press the next row's button as well", async () => {
    localStorage.setItem(PINS_KEY, JSON.stringify(["app:a.a", "app:b.b"]));
    await mount(h(PalettePins, {}));
    await press(must(root.querySelector<HTMLElement>("[data-pin] button")));
    const again = new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
    (document.activeElement as HTMLElement).dispatchEvent(again);
    expect(again.defaultPrevented).toBe(true);
    document.activeElement?.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    const fresh = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    (document.activeElement as HTMLElement).dispatchEvent(fresh);
    expect(fresh.defaultPrevented).toBe(false);
  });
});

describe("a control that stays but loses the keyboard", () => {
  it("a shortcut moved up or down in the Selection shortcuts list keeps it on its own More button", async () => {
    await mount(h(LassoSettings, {} as never));
    const more = () => [...root.querySelectorAll<HTMLElement>(".set-row button[aria-haspopup=menu]")];
    for (const [i, item, to] of [[0, "Move down", 1], [1, "Move up", 0]] as const) {
      const label = must(more()[i]).getAttribute("aria-label");
      await press(must(more()[i]));
      await press(must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === item)));
      expect(must(more()[to]).getAttribute("aria-label")).toBe(label);
      expect(at()).toBe(label);
    }
  });

  it("a button turned off while its action runs has it back when it is on again", async () => {
    let done = () => {};
    const Row = () => { const act = useAction(); return h(Button, { disabled: act.busy, onClick: () => void act.run(() => new Promise<void>((r) => { done = r; })) }, "Check"); };
    await mount(h(Row, {}));
    await press(btn("Check"));
    expect(btn("Check").disabled).toBe(true);
    // What Chromium does to a focused button that is turned off.
    btn("Check").disabled = false; btn("Check").blur(); btn("Check").disabled = true;
    expect(at()).toBe("the page");
    done(); await settle();
    expect(at()).toBe("Check");
  });

  it("a button swapped for plain words hands it to the next control there", async () => {
    const Row = () => { const [used, setUsed] = useState(false); return h("div", {}, used ? h("span", {}, "In use") : h(Button, { onClick: () => setUsed(true) }, "Use this theme"), h(Button, {}, "Details")); };
    await mount([h(Button, {}, "Top of the page"), h(Row, {})]);
    await press(btn("Use this theme"));
    expect(at()).toBe("Details");
  });
});

describe("what it leaves alone", () => {
  it("a press with the mouse that left nothing with the keyboard", async () => {
    localStorage.setItem(PINS_KEY, JSON.stringify(["app:a.a", "app:b.b"]));
    await mount(h(PalettePins, {}));
    const b = must(root.querySelector<HTMLElement>("[data-pin] button"));
    must(root.querySelectorAll<HTMLElement>("[data-pin] button")[1]).focus();
    // WebKit: a press on a button takes focus off what had it and gives it to nothing.
    b.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    (document.activeElement as HTMLElement).blur();
    act(() => b.click()); await settle();
    expect(at()).toBe("the page");
  });

  it("the pane beside it, such as the home page, which draws no Page: focus lost there is not pulled over here", async () => {
    await mount(h(Button, { children: "On the page" }));
    const home = document.createElement("div"); home.className = "pane"; home.tabIndex = -1;
    home.innerHTML = "<button>Row</button><button>Next row</button>";
    document.body.appendChild(home);
    btn("On the page").focus();
    btn("Row").focus();
    btn("Row").remove();
    root.firstElementChild?.append(document.createElement("p")); // the page draws something at that moment
    await settle();
    expect(at()).toBe("the page"); // left to the shell's own keeper, which gives it to that pane
    home.focus();
    await settle();
    expect(document.activeElement).toBe(home);
  });
});
