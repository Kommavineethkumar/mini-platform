// Engine as a lens (Labs): the ring and its panel against a fake engine list. One engine shows the ring and says plainly that the
// switch and the site memory are unavailable; two engines let the person preview what changes, turn the lens, and remember a site.
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";
import { Popover } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineInfo, SiteRules } from "../engines/model";

// A missing element should fail the test with a clear message.
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`expected ${what} to be present`);
  return value;
}

const builtIn: EngineInfo = { id: "system", family: "webkit", label: "Built-in", builtIn: true, installed: true, downloaded: true, available: true };
const chromium: EngineInfo = { id: "chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: true, available: true };

const engines = signal<EngineInfo[]>([builtIn]);
const siteRules = signal<SiteRules>({});
const currentEngine = signal<string | undefined>("system");
let here = "system";
const pages = signal<Record<string, { wvId: string; engine: string; loading: boolean }>>({ a: { wvId: "wv-a", engine: "system", loading:false } });
const tabs = signal<{ tabs: Array<typeof tab & { profile?: string }> }>({ tabs: [] });
const saveRule = vi.fn(async (host: string, engine: string | null) => {
  const { [host]: _drop, ...rest } = siteRules.value;
  siteRules.value = engine ? { ...rest, [host]: engine } : rest;
});
const requestEngine = vi.fn(async () => {});
const quietToast = vi.fn();
let sourceStill = true;
let sourceUrl: string | undefined;

vi.mock("../engines/registry", () => ({ engines, siteRules, currentEngine, saveRule, engineBusy: () => false, engineById: (id?: string | null) => engines.value.find((e) => e.id === id) }));
vi.mock("../engines/switch", () => ({ requestEngine }));
vi.mock("../pages", () => ({ engineOfTab: () => here, pages }));
vi.mock("../live", () => ({ quietToast }));
vi.mock("../state", () => ({ settings: signal({ labsLens: true }), tabs }));
vi.mock("../integrations", () => ({
  capturePageActionSource: (tabId: string) => ({ tabId, url: sourceUrl ?? tab.url }),
  isCurrentPageActionSource: () => sourceStill,
  pageActionChanged: "The page or workspace changed.",
}));

const tab = { id: "a", url: "https://huddle.example/room", private: false, agent: false, control: "person" as const, engine: null };
const { LensPanel, LensRing } = await import("./EngineLens");
const { lensView, lensOn } = await import("../lens");

let root: HTMLDivElement;
const onDone = vi.fn();
const onMore = vi.fn();
const panel = async (t = tab) => act(() => render(h(LensPanel, { tab: t, onDone, onMore }), root));
const opt = (name: string) => [...root.querySelectorAll<HTMLButtonElement>(".lens-opt")].find((b) => b.textContent?.includes(name))!;
const tick = () => root.querySelector<HTMLInputElement>(".lens-site input[type=checkbox]")!;
const say = () => root.querySelector("[data-testid=lens-change]")!.textContent;

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  tabs.value = { tabs: [tab] };
  pages.value = { a: { wvId: "wv-a", engine: "system", loading:false } };
  engines.value = [builtIn]; siteRules.value = {}; currentEngine.value = "system"; here = "system"; sourceStill = true; sourceUrl = undefined;
  saveRule.mockClear(); requestEngine.mockClear(); quietToast.mockClear(); onDone.mockClear(); onMore.mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("the lens popup", () => {
  it("enters the popup from the focused ring, previews with ArrowDown, and returns on Escape", async () => {
    engines.value = [builtIn, chromium];
    function Harness() {
      const [open, setOpen] = useState(false);
      return h("div", {},
        h(LensRing, { view: lensView(tab), onOpen: () => setOpen(true) }),
        open && h(Popover, { x: 20, y: 20, label: "Engine lens", onClose: () => setOpen(false) },
          h(LensPanel, { tab, onDone, onMore })),
      );
    }
    await act(() => render(h(Harness, {}), root));
    const ring = must(root.querySelector<HTMLButtonElement>("[data-testid=lens-ring]"), "lens ring");
    ring.focus();
    expect(document.activeElement).toBe(ring);
    await act(() => ring.click());
    const menu = must(document.querySelector<HTMLElement>('[role="menu"][aria-label="Engine lens"]'), "lens popup");
    const choices = [...menu.querySelectorAll<HTMLButtonElement>(".lens-opt")];
    expect(choices).toHaveLength(2);
    const initial = document.activeElement;
    await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
    const afterArrow = document.activeElement;
    const preview = menu.querySelector("[data-testid=lens-change]")?.textContent;
    await act(async () => {
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(requestEngine).not.toHaveBeenCalled();
    expect(saveRule).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(onMore).not.toHaveBeenCalled();
    expect(document.querySelector('[role="menu"][aria-label="Engine lens"]')).toBeNull();
    expect(document.activeElement).toBe(ring);
    expect(initial).toBe(choices[0]);
    expect(afterArrow).toBe(choices[1]);
    expect(preview).toContain("This tab reloads in Chromium");
  });

  it("starts on the available menu action when the Lens lists no engine", async () => {
    engines.value = [];
    function Harness() {
      const [open, setOpen] = useState(false);
      return h("div", {},
        h(LensRing, { view: lensView(tab), onOpen: () => setOpen(true) }),
        open && h(Popover, { x: 20, y: 20, label: "Engine lens", onClose: () => setOpen(false) },
          h(LensPanel, { tab, onDone, onMore })),
      );
    }
    await act(() => render(h(Harness, {}), root));
    const ring = must(root.querySelector<HTMLButtonElement>("[data-testid=lens-ring]"), "lens ring");
    ring.focus();
    await act(() => ring.click());
    const menu = must(document.querySelector<HTMLElement>('[role="menu"][aria-label="Engine lens"]'), "lens popup");
    const footer = must(menu.querySelector<HTMLButtonElement>(".lens-foot button"), "safe Lens menu action");
    expect(document.activeElement).toBe(footer);
    expect(requestEngine).not.toHaveBeenCalled();
    expect(saveRule).not.toHaveBeenCalled();
    expect(onMore).not.toHaveBeenCalled();
  });
});

describe("the ring", () => {
  it("follows the Browser's own Labs switch", () => { expect(lensOn.value).toBe(true); });

  it("wears the colour of the engine in use and says why", async () => {
    engines.value = [builtIn, chromium]; here = "chromium"; siteRules.value = { "huddle.example": "chromium" };
    const open = vi.fn();
    await act(() => render(h(LensRing, { view: lensView(tab), onOpen: open }), root));
    const ring = must(root.querySelector<HTMLButtonElement>("[data-testid=lens-ring]"), "lens ring");
    expect(ring.classList.contains("lens-chromium")).toBe(true);
    expect(ring.textContent).toContain("Chromium");
    expect(ring.textContent).toContain("site");
    expect(ring.getAttribute("aria-label")).toBe("Engine lens: Chromium, remembered for huddle.example. huddle.example is set to always open in Chromium.");
    await act(() => ring.click());
    expect(open).toHaveBeenCalledOnce();
  });
});

describe("with one engine on this computer", () => {
  it("shows the ring's lens but says honestly that there is nothing to switch to", async () => {
    engines.value = [builtIn, { ...chromium, downloaded: false, downloadBytes: 197 * 1024 * 1024 }];
    await panel();
    expect(say()).toBe("Only one engine can run on this computer, so there is no other lens to turn to yet.");
    expect(opt("Chromium").getAttribute("aria-disabled")).toBe("true");
    await act(() => opt("Chromium").click());
    expect(requestEngine).not.toHaveBeenCalled();
    await act(() => { opt("Chromium").dispatchEvent(new FocusEvent("focus")); });
    expect(say()).toBe("Chromium: Not downloaded yet (197 MB). Get it in How Mini browses.");
    expect(tick().disabled).toBe(true);
    expect(root.textContent).toContain("Only one engine can run on this computer, so there is nothing for a site to remember yet.");
  });

  it("says so when the host listed no engines at all", async () => {
    engines.value = []; here = undefined as unknown as string;
    await panel();
    expect(say()).toBe("This version of Mini lists one engine, so there is no other lens to turn to.");
    expect(must(root.querySelector("[data-testid=lens-why]"), "lens why").textContent).toContain("lists one engine");
  });
});

describe("with two engines", () => {
  beforeEach(() => { engines.value = [builtIn, chromium]; });

  it("previews what changes, then turns the lens on a press", async () => {
    await panel();
    expect(say()).toBe("Point at a lens to see what changes before you turn it.");
    await act(() => { opt("Chromium").dispatchEvent(new MouseEvent("mouseenter")); });
    expect(say()).toContain("This tab reloads in Chromium");
    expect(say()).toContain("Other tabs stay as they are.");
    await act(() => opt("Chromium").click());
    expect(onDone).toHaveBeenCalledOnce();
    expect(requestEngine).toHaveBeenCalledExactlyOnceWith("a", "chromium");
    expect(saveRule).not.toHaveBeenCalled();
  });

  it.each([{profile:"project-example"}, {agent:true}, {private:true}])("explains why a lens cannot serve this confirmed profile (%j)", async profile => {
    engines.value = [builtIn, {...chromium, features:{ profiles:false }}];
    const reviewed = {...tab, ...profile};
    tabs.value = { tabs:[reviewed] };
    await panel(reviewed);
    const choice = opt("Chromium");
    expect(choice.getAttribute("aria-disabled")).toBe("true");
    expect(choice.textContent).toContain("Not for this profile.");
    expect(opt("Built-in").getAttribute("aria-checked")).toBe("true");
    await act(() => { choice.focus(); choice.click(); });
    expect(say()).toBe("Chromium: Not for this profile.");
    expect(onDone).not.toHaveBeenCalled();
    expect(requestEngine).not.toHaveBeenCalled();
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("does not claim eligibility when a project page has not been confirmed", async () => {
    engines.value = [builtIn, {...chromium, features:{ profiles:false }}];
    const reviewed = {...tab, profile:"project-example"};
    tabs.value = { tabs:[reviewed] };
    pages.value = {};
    await panel(reviewed);
    const choice = opt("Chromium");
    expect(choice.getAttribute("aria-disabled")).toBe("true");
    expect(choice.textContent).toContain("Not confirmed for this tab.");
    expect(choice.textContent).not.toContain("Not for this profile.");
    await act(() => { choice.click(); });
    expect(requestEngine).not.toHaveBeenCalled();
  });

  it("restores the focused lens preview when the pointer leaves the engine choices", async () => {
    await panel();
    await act(() => opt("Chromium").focus());
    expect(document.activeElement).toBe(opt("Chromium"));
    expect(say()).toContain("This tab reloads in Chromium");
    await act(() => { opt("Built-in").dispatchEvent(new MouseEvent("mouseenter")); });
    expect(say()).not.toContain("This tab reloads in Chromium");
    await act(() => { root.querySelector(".lens-opts")!.dispatchEvent(new MouseEvent("mouseleave")); });
    expect(document.activeElement).toBe(opt("Chromium"));
    expect(say()).toContain("This tab reloads in Chromium");
  });

  it("clears a keyboard preview once focus leaves the engine choices", async () => {
    await panel();
    await act(() => opt("Chromium").focus());
    expect(say()).toContain("This tab reloads in Chromium");
    await act(() => root.querySelector<HTMLButtonElement>(".lens-foot button")!.focus());
    expect(say()).toBe("Point at a lens to see what changes before you turn it.");
  });

  it("does not revive a hover preview when the same option is listed again", async () => {
    await panel();
    const prompt = "Point at a lens to see what changes before you turn it.";
    const hover = (choice: HTMLButtonElement) => act(() => {
      choice.dispatchEvent(new MouseEvent("mouseenter"));
    });
    const first = must(opt("Chromium"), "first Chromium option");
    expect(say()).toBe(prompt);
    await hover(first);
    expect(say()).toContain("This tab reloads in Chromium");

    await act(() => { engines.value = [{ ...builtIn }, { ...chromium }]; });
    expect(opt("Chromium")).toBe(first);
    expect(say()).toContain("This tab reloads in Chromium");

    await act(() => { engines.value = [builtIn]; });
    expect(first.isConnected).toBe(false);
    expect(opt("Chromium")).toBeUndefined();
    expect(say()).toBe("Only one engine can run on this computer, so there is no other lens to turn to yet.");

    await act(() => { engines.value = [builtIn, chromium]; });
    const replacement = must(opt("Chromium"), "new Chromium option");
    expect(replacement).not.toBe(first);
    const beforeNewHover = say();
    await hover(replacement);
    expect(say()).toContain("This tab reloads in Chromium");
    await act(() => { replacement.focus(); });
    await act(() => { engines.value = [{ ...builtIn }, { ...chromium }]; });
    expect(document.activeElement).toBe(replacement);
    expect(say()).toContain("This tab reloads in Chromium");
    expect(requestEngine).not.toHaveBeenCalled();
    expect(saveRule).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(onMore).not.toHaveBeenCalled();
    expect(beforeNewHover).toBe(prompt);
  });

  it("does nothing on a press of the lens already in use", async () => {
    await panel();
    expect(opt("Built-in").getAttribute("aria-checked")).toBe("true");
    await act(() => opt("Built-in").click());
    expect(requestEngine).not.toHaveBeenCalled();
  });

  it("remembers the site for the engine in use, and forgets it on untick", async () => {
    await panel();
    expect(root.textContent).toContain("Always open huddle.example in Built-in");
    await act(async () => { tick().click(); });
    expect(saveRule).toHaveBeenLastCalledWith("huddle.example", "system");
    await panel();
    expect(tick().checked).toBe(true);
    await act(async () => { tick().click(); });
    expect(saveRule).toHaveBeenLastCalledWith("huddle.example", null);
    expect(siteRules.value).toEqual({});
  });

  it("keeps the native and drawn check in sync when forgetting the site fails", async () => {
    await panel();
    await act(async () => { tick().click(); });
    await vi.waitFor(() => {
      expect(tick().checked).toBe(true);
      expect(root.textContent).not.toContain("Saving site preference…");
    });
    let refuse = (_error: Error) => {};
    saveRule.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { refuse = reject; }));
    const box = tick();
    box.focus();
    await act(async () => { box.click(); });
    expect(box.checked).toBe(true);
    expect(document.activeElement).toBe(box);
    expect(root.textContent).toContain("Saving site preference…");
    expect(saveRule).toHaveBeenCalledTimes(2);
    await act(async () => { box.click(); });
    expect(saveRule).toHaveBeenCalledTimes(2);
    await act(async () => { refuse(new Error("Not saved")); });
    await vi.waitFor(() => {
      expect(quietToast).toHaveBeenCalledWith("Not saved");
      expect(box.checked).toBe(true);
      expect(root.textContent).not.toContain("Saving site preference…");
    });
    await act(async () => { box.click(); });
    expect(saveRule.mock.calls).toEqual([["huddle.example", "system"], ["huddle.example", null], ["huddle.example", null]]);
    expect(box.checked).toBe(false);
    expect(document.activeElement).toBe(box);
  });

  it("turns a remembered site with the lens, so the next visit opens there too", async () => {
    siteRules.value = { "huddle.example": "system" };
    await panel();
    await act(() => { opt("Chromium").dispatchEvent(new MouseEvent("mouseenter")); });
    expect(say()).toContain("huddle.example opens in Chromium from now on.");
    await act(async () => { opt("Chromium").click(); });
    expect(saveRule).toHaveBeenCalledExactlyOnceWith("huddle.example", "chromium");
    expect(requestEngine).toHaveBeenCalledExactlyOnceWith("a", "chromium");
  });

  it("does not switch an unremembered tab that navigated away from the engine preview", async () => {
    await panel();
    sourceUrl = "https://another.example/new-page";
    await act(async () => { opt("Chromium").click(); });
    expect(requestEngine).not.toHaveBeenCalled();
    expect(saveRule).not.toHaveBeenCalled();
    expect(quietToast).toHaveBeenCalledWith("The page or workspace changed.");
  });

  it("does not reopen a tab that moved on while the rule was saved", async () => {
    siteRules.value = { "huddle.example": "system" };
    sourceStill = false;
    await panel();
    await act(async () => { opt("Chromium").click(); });
    expect(saveRule).toHaveBeenCalledOnce();
    expect(requestEngine).not.toHaveBeenCalled();
  });

  it("leaves a private tab's site unremembered and a driven tab untouched", async () => {
    await panel({ ...tab, private: true });
    expect(tick().disabled).toBe(true);
    expect(root.textContent).toContain("Private tabs don't remember sites.");
    await panel({ ...tab, agent: true, control: "agent" as unknown as "person" });
    expect(say()).toContain("The Agent is using this tab");
    await act(() => opt("Chromium").click());
    expect(requestEngine).not.toHaveBeenCalled();
  });

  it("opens the full engine options", async () => {
    await panel();
    const more = [...root.querySelectorAll("button")].find((b) => b.textContent === "How Mini browses")!;
    await act(() => more.click());
    expect(onMore).toHaveBeenCalledOnce();
  });
});
