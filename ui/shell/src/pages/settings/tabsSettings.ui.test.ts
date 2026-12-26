// @vitest-environment happy-dom
// Settings › General › Tabs, rendered: the rows, instant saves, the lists of counts, and what a person sees when the Browser is missing or the host fails.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ShellApp } from "../../api/client";
import { api } from "../../api/client";
import { apps, eventTaps } from "../../state/store";
import { TIDY_OFFER_MIN, tidyOfferMin } from "../../state/tidyOffer";
import { BROWSER_APP } from "./engineLogic";
import { focusSettingSoon } from "./SettingsUi";
import { TabsSettings } from "./Tabs";

const browserApp = () => ({ id: BROWSER_APP, enabled: true, manifest: { name: "Browser" } } as ShellApp);
let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  apps.value = [browserApp()];
});
afterEach(() => { render(null, root); root.remove(); apps.value = []; tidyOfferMin.value = TIDY_OFFER_MIN; localStorage.clear(); vi.restoreAllMocks(); });

const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const page = (o: Record<string, unknown> = {}) => ({ toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {}, ...o });
const mount = async (saved: Record<string, unknown> = {}, props = page()) => {
  vi.spyOn(api, "settings").mockResolvedValue(saved);
  await act(() => { render(h(TabsSettings, props), root); });
  await settle();
  return props;
};
const row = (id: string) => { const el = root.querySelector(`[data-setting="${id}"]`); if (!el) throw new Error(`no row ${id}`); return el as HTMLElement; };
const toggle = (id: string) => row(id).querySelector('button[role="switch"]') as HTMLButtonElement;
const list = (id: string) => row(id).querySelector("select") as HTMLSelectElement;
const pick = async (id: string, value: string) => { await act(() => { const l = list(id); l.value = value; l.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };

describe("Settings › Tabs", () => {
  it("shows the seven rows with the saved values, and the defaults for what was never saved", async () => {
    await mount({ tabStrip: "always", newTabsOnTop: true, sleepAfterMinutes: 12, tidyAfterDays: 14 });
    expect(["tab-layout", "tab-new-top", "tab-new-group", "tab-sleep", "tab-tidy-days", "tab-tidy-auto", "tab-memory"].every((id) => root.querySelector(`[data-setting="${id}"]`))).toBe(true);
    expect(row("tab-layout").textContent).toContain("Top bar");
    expect(toggle("tab-new-top").getAttribute("aria-checked")).toBe("true");
    expect(toggle("tab-new-group").getAttribute("aria-checked")).toBe("false");
    expect(list("tab-sleep").value).toBe("12");
    expect(list("tab-tidy-days").value).toBe("14");
    expect(list("tab-memory").value).toBe("8");
  });

  it("keeps at most six rows outside More options", async () => {
    await mount({ tidyAfterDays: 14 });
    const more = root.querySelector("details.set-disc") as HTMLElement;
    expect(more.textContent).toContain("Tabs kept awake");
    expect(root.querySelectorAll("[data-setting^='tab-']").length - more.querySelectorAll("[data-setting^='tab-']").length).toBe(6);
  });

  it("offers the tidy line in More options: Off, 10, 20 or 30 tabs, 10 until chosen", async () => {
    await mount();
    const more = root.querySelector("details.set-disc") as HTMLElement;
    const r = more.querySelector('[data-setting="tab-tidy-offer"]') as HTMLElement;
    expect(r).not.toBeNull();
    expect(r.textContent).toContain("Offer to tidy untouched tabs");
    expect(r.textContent).toContain("A line above your ungrouped tabs. Nothing moves until you press Group all.");
    const sel = r.querySelector("select") as HTMLSelectElement;
    expect([...sel.options].map((o) => o.textContent)).toEqual(["Off", "10 tabs", "20 tabs", "30 tabs"]);
    expect(sel.value).toBe("10");
    expect(sel.getAttribute("aria-label")).toBe("Offer to tidy untouched tabs");
  });

  it("shows the count already chosen, including Off", async () => {
    tidyOfferMin.value = 0;
    await mount();
    expect((row("tab-tidy-offer").querySelector("select") as HTMLSelectElement).value).toBe("0");
    tidyOfferMin.value = 30;
    await settle();
    expect((row("tab-tidy-offer").querySelector("select") as HTMLSelectElement).value).toBe("30");
  });

  it("saves the choice in the core settings, not in the Browser's settings", async () => {
    await mount();
    const core = vi.spyOn(api, "saveCoreSettings").mockResolvedValue(undefined as never);
    const browser = vi.spyOn(api, "saveSettings").mockResolvedValue(undefined as never);
    const sel = row("tab-tidy-offer").querySelector("select") as HTMLSelectElement;
    await act(() => { sel.value = "20"; sel.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(core).toHaveBeenCalledWith({ "sidebar.tidyOfferMin": 20 });
    expect(browser).not.toHaveBeenCalled();
    expect(tidyOfferMin.value).toBe(20);
  });

  it("saves a toggle at once, sending only that key", async () => {
    await mount({ homePage: "mini://newtab" });
    const save = vi.spyOn(api, "saveSettings").mockResolvedValue(undefined as never);
    await act(() => { toggle("tab-new-group").click(); });
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(BROWSER_APP, { newTabsInGroup: true });
    expect(toggle("tab-new-group").getAttribute("aria-checked")).toBe("true");
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it("saves a count when it is chosen, as the number the Browser keeps", async () => {
    await mount();
    const save = vi.spyOn(api, "saveSettings").mockResolvedValue(undefined as never);
    await pick("tab-sleep", "15");
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(BROWSER_APP, { sleepAfterMinutes: 15 });
    expect(list("tab-sleep").value).toBe("15");
    await pick("tab-tidy-days", "30");
    expect(save).toHaveBeenLastCalledWith(BROWSER_APP, { tidyAfterDays: 30 });
  });

  it("Never and No limit save 0", async () => {
    await mount({ tidyAfterDays: 30 });
    const save = vi.spyOn(api, "saveSettings").mockResolvedValue(undefined as never);
    for (const [id, key, words] of [["tab-sleep", "sleepAfterMinutes", "Never"], ["tab-tidy-days", "tidyAfterDays", "Never"], ["tab-memory", "maxLiveTabs", "No limit"]] as const) {
      expect([...list(id).options].at(-1)?.textContent).toBe(words);
      await pick(id, "0");
      expect(save).toHaveBeenLastCalledWith(BROWSER_APP, { [key]: 0 });
    }
  });

  it("keeps a number set elsewhere in its list, and rewrites nothing", async () => {
    await mount({ sleepAfterMinutes: 9 });
    const save = vi.spyOn(api, "saveSettings");
    expect(list("tab-sleep").value).toBe("9");
    expect(list("tab-sleep").selectedOptions[0]?.textContent).toBe("9 minutes");
    expect(save).not.toHaveBeenCalled();
  });

  it("leaves the tidy switch out until days are set, and a search for it still finds it", async () => {
    await mount();
    expect(root.querySelector('[data-setting="tab-tidy-auto"]')).toBeNull();
    let stop = () => {};
    await act(() => { stop = focusSettingSoon("tab-tidy-auto", root, { every: 5 }); });
    await settle();
    stop();
    expect(toggle("tab-tidy-auto").disabled).toBe(true);
    expect(row("tab-tidy-auto").textContent).toContain("Set the days above first.");
  });

  it("says why a tidy switch that is on does nothing yet, and drops that line once days are set", async () => {
    await mount({ autoTidy: true });
    expect(row("tab-tidy-auto").textContent).toContain("Set the days above first.");
    await act(() => { render(null, root); });
    await mount({ tidyAfterDays: 14 });
    expect(row("tab-tidy-auto").textContent).not.toContain("Set the days above first.");
  });

  it("lets the tidy switch be used once days are set, and one that is already on be turned off without them", async () => {
    await mount({ tidyAfterDays: 14 });
    expect(toggle("tab-tidy-auto").disabled).toBe(false);
    await act(() => { render(null, root); });
    await mount({ tidyAfterDays: 0, autoTidy: true });
    expect(toggle("tab-tidy-auto").disabled).toBe(false);
  });

  it("makes the Tab layout line follow the chosen option", async () => {
    await mount({ tabStrip: "never" });
    expect(row("tab-layout").textContent).toContain("Tabs stay in the sidebar.");
    expect(row("tab-layout").textContent).not.toContain("Automatic moves");
    await act(() => { render(null, root); });
    await mount({ tabStrip: "always" });
    expect(row("tab-layout").textContent).toContain("Tabs stay in the top bar.");
    await act(() => { render(null, root); });
    await mount();
    expect(row("tab-layout").textContent).toContain("Automatic moves tabs to the top when the sidebar is closed.");
  });

  it("puts a change back and says so when the host refuses it", async () => {
    await mount();
    vi.spyOn(api, "saveSettings").mockRejectedValue(new Error("boom"));
    await act(() => { toggle("tab-new-top").click(); });
    await settle();
    expect(toggle("tab-new-top").getAttribute("aria-checked")).toBe("false");
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Your change was not saved.");
  });

  it("sends two quick changes one after the other", async () => {
    await mount();
    const order: string[] = [];
    let release!: () => void;
    const first = new Promise<void>((r) => { release = r; });
    vi.spyOn(api, "saveSettings").mockImplementation(async (_id, s) => { order.push(`start ${Object.keys(s)[0]}`); if ("newTabsOnTop" in s) await first; order.push(`end ${Object.keys(s)[0]}`); return undefined as never; });
    await act(() => { toggle("tab-new-top").click(); });
    await act(() => { toggle("tab-new-group").click(); });
    expect(order).toEqual(["start newTabsOnTop"]);
    release();
    await settle();
    expect(order).toEqual(["start newTabsOnTop", "end newTabsOnTop", "start newTabsInGroup", "end newTabsInGroup"]);
  });

  it("picking a layout saves its value", async () => {
    await mount();
    const save = vi.spyOn(api, "saveSettings").mockResolvedValue(undefined as never);
    const trigger = row("tab-layout").querySelector("select");
    if (!trigger) throw new Error("no layout choice");
    await act(() => { trigger.value = "never"; trigger.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(save).toHaveBeenCalledWith(BROWSER_APP, { tabStrip: "never" });
  });

  it("shows Automatic for a hand-edited layout and does not rewrite it", async () => {
    await mount({ tabStrip: "sideways" });
    const save = vi.spyOn(api, "saveSettings");
    expect(row("tab-layout").textContent).toContain("Automatic");
    expect(save).not.toHaveBeenCalled();
  });

  it("follows a change made elsewhere", async () => {
    await mount();
    await act(() => { for (const tap of eventTaps) tap({ type: "app.settings", appId: BROWSER_APP, settings: { newTabsOnTop: true } } as never); });
    expect(toggle("tab-new-top").getAttribute("aria-checked")).toBe("true");
  });

  it("without the Browser, says so and offers the Library; nothing is read", async () => {
    apps.value = [];
    const read = vi.spyOn(api, "settings").mockResolvedValue({});
    const props = page();
    await act(() => { render(h(TabsSettings, props), root); });
    await settle();
    expect(root.textContent).toContain("The Browser is not installed");
    expect(root.querySelector("[data-setting='tab-sleep']")).toBeNull();
    const open = [...root.querySelectorAll("button")].find((b) => b.textContent === "Open Library");
    if (!open) throw new Error("no Open Library button");
    await act(() => { open.click(); });
    expect(props.navigate).toHaveBeenCalledWith("library", { tab: "apps", sub: "" });
    expect(read).not.toHaveBeenCalled();
  });

  it("offers Try again when the settings cannot be read, with no controls to fool with", async () => {
    vi.spyOn(api, "settings").mockRejectedValue(new Error("down"));
    await act(() => { render(h(TabsSettings, page()), root); });
    await settle();
    expect(root.querySelector("[data-setting='tab-sleep']")).toBeNull();
    expect([...root.querySelectorAll("button")].some((b) => /try again/i.test(b.textContent ?? ""))).toBe(true);
  });
});
