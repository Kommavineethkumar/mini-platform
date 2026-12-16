// @vitest-environment happy-dom
// Rehearsal in the frame (labs.rehearse): off, there is no chip and no list. On, the sidebar's chip says how far along the list is;
// it opens the list beside it, which holds occlusion and starts on the next step, rehearsing it over the screen (decoration only,
// with the same thing said in words). Steps tick themselves from the real thing (the palette opening, a second pane, a lab
// switched), "Hide this list" puts it away until the palette's "Getting started", and a theme pack's welcome retitles and reorders it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Rehearse, RehearseChip, completeStep, openRehearsal, rehearseMemory, rehearseOpen, resetRehearsalForTest, wireRehearsal, keycaps } from "./Rehearse";
import { REHEARSE_OPEN, REHEARSE_PALETTE_COMMANDS } from "./rehearseCommands";
import { eventTaps, layout, paletteOpen } from "../state/store";
import { installOcclusion, occlusionReasons } from "../state/occlusion";
import { labRehearse } from "../state/labSignals";
import { REHEARSE_KEY } from "../state/rehearse";
import { BUILTIN_PACKS, packFile, parseThemePack, setInstalledPacks, themePackPref } from "../state/themePack";

let root: HTMLElement;
const mount = () => act(() => render(h("div", {}, h(RehearseChip, { rail: false }), h(Rehearse, {})), root));
const chip = () => document.querySelector<HTMLButtonElement>("[data-rehearse-chip]");
const list = () => document.querySelector<HTMLElement>(".rh-list");
const steps = () => [...document.querySelectorAll<HTMLButtonElement>(".rh-step")];
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

beforeEach(() => {
  installOcclusion();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  document.documentElement.setAttribute("data-motion", "reduced");
  localStorage.removeItem(REHEARSE_KEY);
  resetRehearsalForTest();
  root = document.createElement("div");
  document.body.append(root);
  layout.value = { mode: 1, items: [] };
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  act(() => { resetRehearsalForTest(); labRehearse.value = false; paletteOpen.value = false; themePackPref.value = null; setInstalledPacks([]); });
  layout.value = { mode: 1, items: [] };
  document.documentElement.removeAttribute("data-motion");
  localStorage.removeItem(REHEARSE_KEY);
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("switch", () => {
  it("off: no chip, no list, no hold, and the palette does not list it", () => {
    mount();
    act(() => { rehearseOpen.value = true; });
    expect(chip()).toBeNull();
    expect(list()).toBeNull();
    expect(occlusionReasons.value).not.toContain("rehearse");
    expect(REHEARSE_PALETTE_COMMANDS.find((c) => c.name === REHEARSE_OPEN)!.available()).toBe(false);
  });
});

describe("the list", () => {
  beforeEach(() => { labRehearse.value = true; });

  it("the chip says how far along it is and opens the list, which holds occlusion and starts on the next step", async () => {
    completeStep("palette");
    mount();
    expect(chip()!.getAttribute("aria-label")).toBe("Getting started, 1 of 5");
    act(() => { chip()!.click(); });
    await flush();
    expect(list()!.getAttribute("role")).toBe("dialog");
    expect(occlusionReasons.value).toContain("rehearse");
    const s = steps();
    expect(s.map((b) => b.textContent)).toEqual(["Find anything", "Put two side by side", "Make it yours", "Ask the Agent", "Try something new"]);
    expect(s[0]!.hasAttribute("data-done")).toBe(true);
    expect(s[1]!.getAttribute("aria-current")).toBe("step");
    expect(document.querySelector(".rh-card-t")!.textContent).toContain("Put two side by side");
    // The rehearsal: decoration over the screen, shown still under reduced motion, with no hand.
    const layer = document.querySelector<HTMLElement>(".rh-layer")!;
    expect(layer.getAttribute("aria-hidden")).toBe("true");
    expect(layer.dataset.phase).toBe("shown");
    expect(layer.querySelector(".rh-ghost")!.textContent).toContain("Your second app");
    expect(layer.querySelector(".rh-hand")).toBeNull();
  });

  it("pointing at another step rehearses that one; a done step offers the faster way", async () => {
    completeStep("palette");
    mount();
    act(() => { rehearseOpen.value = true; });
    await flush();
    act(() => { steps()[0]!.dispatchEvent(new Event("focus")); });
    await flush();
    expect(document.querySelector(".rh-layer")!.getAttribute("data-step")).toBe("palette");
    expect(document.querySelector(".rh-keys")).not.toBeNull();
    expect(document.querySelector(".rh-card-b")!.textContent).toMatch(/from anywhere/);
  });

  it("Escape closes it and gives the hold back", async () => {
    mount();
    act(() => { rehearseOpen.value = true; });
    await flush();
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(list()).toBeNull();
    expect(occlusionReasons.value).not.toContain("rehearse");
  });

  it("steps tick themselves from the real thing, not from what was already so", async () => {
    paletteOpen.value = true; // already open when the watchers start: does not count
    wireRehearsal();
    expect(rehearseMemory.value.done).toEqual([]);
    act(() => { paletteOpen.value = false; });
    act(() => { paletteOpen.value = true; });
    expect(rehearseMemory.value.done).toEqual(["palette"]);
    act(() => { layout.value = { mode: 2, items: [] }; });
    expect(rehearseMemory.value.done).toContain("split");
    act(() => { for (const tap of eventTaps) tap({ type: "settings.changed", at: 1, keys: ["labs.rehearse"] } as never); });
    expect(rehearseMemory.value.done).not.toContain("labs"); // turning this lab on is not trying something new
    act(() => { for (const tap of eventTaps) tap({ type: "app.settings", at: 2, appId: "dev.mini.agent", settings: { labsZoom: true } } as never); });
    expect(rehearseMemory.value.done).toContain("labs");
    expect(JSON.parse(localStorage.getItem(REHEARSE_KEY)!).done).toEqual(["palette", "split", "labs"]);
  });

  it("Hide this list puts it away until the palette's Getting started brings it back", async () => {
    mount();
    act(() => { rehearseOpen.value = true; });
    await flush();
    act(() => { document.querySelector<HTMLButtonElement>(".rh-quiet")!.click(); });
    expect(chip()).toBeNull();
    expect(rehearseMemory.value.hidden).toBe(true);
    act(() => { openRehearsal(); });
    await flush();
    expect(chip()).not.toBeNull();
    expect(list()).not.toBeNull();
  });

  it("a theme pack's welcome titles the list and picks its steps", async () => {
    const f = packFile(BUILTIN_PACKS[0]!) as { kind: string; theme: Record<string, unknown> };
    const parsed = parseThemePack({ ...f, theme: { ...f.theme, id: "acme", name: "Acme", welcome: { title: "Welcome to Acme", steps: ["agent", "palette"] } } });
    if (!parsed.ok) throw new Error(parsed.errors.join("; "));
    setInstalledPacks([{ id: "dev.acme.theme", manifest: { pack: { type: "theme", theme: packFile(parsed.pack).theme } } }]);
    themePackPref.value = "acme";
    mount();
    expect(chip()!.getAttribute("aria-label")).toBe("Welcome to Acme, 0 of 2");
    act(() => { rehearseOpen.value = true; });
    await flush();
    expect(steps().map((b) => b.textContent)).toEqual(["Ask the Agent", "Find anything"]);
  });

  it("the ghosts go when the pointer leaves the list", async () => {
    mount();
    act(() => { rehearseOpen.value = true; });
    await flush();
    act(() => { steps()[1]?.dispatchEvent(new Event("pointerenter")); });
    await flush();
    expect(document.querySelector(".rh-layer")?.getAttribute("data-step")).toBe("split");
    act(() => { steps()[1]?.dispatchEvent(new Event("pointerenter")); document.querySelector(".rh-wrap")?.dispatchEvent(new Event("pointerleave")); });
    await flush();
    expect(document.querySelector(".rh-layer")).toBeNull();
  });

  it("with no Agent button on screen the Agent step says so and sends no hand", async () => {
    mount();
    act(() => { rehearseOpen.value = true; });
    await flush();
    act(() => { steps()[3]?.dispatchEvent(new Event("focus")); });
    await flush();
    expect(document.querySelector(".rh-layer")?.getAttribute("data-step")).toBe("agent");
    expect(document.querySelector(".rh-hand")).toBeNull();
    expect(document.querySelector(".rh-seen")?.textContent).toMatch(/not on screen/);
  });

  it("the Agent step finds the top band's Agent button, whichever way its name reads", async () => {
    for (const name of ["Open agent panel", "Close agent panel"]) {
      const band = document.createElement("button");
      band.setAttribute("aria-label", name);
      band.getBoundingClientRect = () => ({ left: 900, top: 10, right: 928, bottom: 38, width: 28, height: 28, x: 900, y: 10, toJSON: () => ({}) }) as DOMRect;
      document.body.append(band);
      mount();
      act(() => { rehearseOpen.value = true; });
      await flush();
      act(() => { steps()[3]?.dispatchEvent(new Event("focus")); });
      await flush();
      expect(document.querySelector(".rh-layer")?.getAttribute("data-step")).toBe("agent");
      // Reduced motion draws no hand; the words say whether there was a button to walk to.
      expect(document.querySelector(".rh-seen")?.textContent).toMatch(/^Showing it on your screen/);
      act(() => { rehearseOpen.value = false; render(null, root); });
      band.remove();
    }
  });

  it("turned off mid-rehearsal: the list and ghosts go, the watchers stop, and nothing more is stored", async () => {
    mount();
    act(() => { rehearseOpen.value = true; });
    await flush();
    expect(document.querySelector(".rh-layer")).not.toBeNull();
    const taps = eventTaps.size;
    act(() => { labRehearse.value = false; });
    await flush();
    expect(list()).toBeNull();
    expect(document.querySelector(".rh-layer")).toBeNull();
    expect(rehearseOpen.value).toBe(false);
    expect(eventTaps.size).toBe(taps - 1);
    act(() => { paletteOpen.value = false; paletteOpen.value = true; layout.value = { mode: 2, items: [] }; });
    expect(rehearseMemory.value.done).toEqual([]);
    expect(localStorage.getItem(REHEARSE_KEY)).toBeNull();
    act(() => { labRehearse.value = true; });
    await flush();
    expect(list()).toBeNull(); // it does not pop open again by itself
  });

  it("keys are drawn one cap each", () => {
    expect(keycaps("⌘⇧L")).toEqual(["⌘", "⇧", "L"]);
    expect(keycaps("Ctrl+Shift+L")).toEqual(["Ctrl", "Shift", "L"]);
  });
});
