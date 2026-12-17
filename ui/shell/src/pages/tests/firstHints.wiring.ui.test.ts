// @vitest-environment happy-dom
// First-run hints (flow ONB-22) on the real controls: the top bar's sidebar button and layout buttons, a frame's split
// button, and Settings › General › Show tips.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, bootstrap } from "../../api/client";
import { apps, layout, setMode, sidebarCollapsed, winW } from "../../state/store";
import { presenting } from "../../state/audience";
import { protection } from "../../state/lock";
import { TopBand } from "../../frame/TopBand";
import { FirstHintMount } from "../../frame/FirstHint";
import { hintMemory, resetFirstHintsForTest, shownHint, tipsOff } from "../../state/firstHints";
import { resetShortcutsForTest } from "../../state/shortcuts";
import { General } from "../settings/General";
import { openPalette, useSplit } from "../../frame/frames/actions";

vi.mock("../../frame/voice/IslandHost", () => ({ IslandHost: () => null }));

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

/** A value the test needs to be there (fails the test when it is not). */
const need = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("expected a value"); return v; };
let root: HTMLDivElement;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const chip = () => root.querySelector<HTMLElement>(".first-hint");
const byLabel = (label: string) => need(root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`));

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  vi.spyOn(api, "relay").mockImplementation(() => new Promise(() => {}));
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "w", name: "W" }], accounts: [], active: { workspace: "w" } } as never);
  localStorage.clear();
  resetShortcutsForTest();
  resetFirstHintsForTest();
  protection.value = null; presenting.value = false;
  apps.value = [];
  winW.value = 1400;
  setMode(1);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetFirstHintsForTest(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const bar = async () => { await act(async () => { render(h("div", {}, h(TopBand, {}), h(FirstHintMount, {})), root); }); await settle(); };

describe("the top bar", () => {
  it("the sidebar button shows the sidebar's key once, by the button", async () => {
    // With the sidebar full its toggle sits in the sidebar's own row, so the top bar carries it only while the sidebar is a rail.
    sidebarCollapsed.value = true;
    await bar();
    const btn = need(root.querySelector<HTMLButtonElement>('.topband button[aria-label$="sidebar"]'));
    await act(async () => { btn.click(); });
    await settle();
    expect(chip()?.getAttribute("data-hint")).toBe("sidebar");
    expect(document.activeElement).not.toBe(chip()?.querySelector("button"));
    expect(hintMemory.value.seen).toEqual(["sidebar"]);
    await act(async () => { need(need(chip()).querySelector("button")).click(); });
    await act(async () => { need(root.querySelector<HTMLButtonElement>('.topband button[aria-label$="sidebar"]')).click(); });
    await settle();
    expect(chip()).toBeNull();
  });

  it("splitting with the layout buttons shows the split key; going back to one pane does not", async () => {
    // The top bar keeps one split button (2 panes while one pane shows, 1 pane while split); start split to go back first.
    await act(async () => { setMode(2); });
    await bar();
    const one = byLabel("1 pane");
    await act(async () => { one.click(); });
    await settle();
    expect(layout.value.mode).toBe(1);
    expect(chip()).toBeNull();
    await act(async () => { byLabel("2 panes").click(); });
    await settle();
    expect(layout.value.mode).toBe(2);
    expect(chip()?.getAttribute("data-hint")).toBe("split");
    expect(need(chip()).textContent).toContain("Split into two panes with");
  });

  it("shows nothing while presenting", async () => {
    presenting.value = true;
    await bar();
    await act(async () => { byLabel("2 panes").click(); });
    await settle();
    expect(shownHint.value).toBeNull();
  });
});

describe("a frame's own buttons", () => {
  it("a frame's split button and search button are the slow way too", async () => {
    let split: ReturnType<typeof useSplit> = null;
    const Probe = () => { split = useSplit(); return h("button", { type: "button", "aria-label": "probe", onClick: (e: MouseEvent) => need(split).press(e) }); };
    await act(async () => { render(h("div", {}, h(Probe, {}), h(FirstHintMount, {})), root); });
    await act(async () => { byLabel("probe").click(); });
    await settle();
    expect(chip()?.getAttribute("data-hint")).toBe("split");
    await act(async () => { need(need(chip()).querySelector("button")).click(); });
    await act(async () => { openPalette({ currentTarget: byLabel("probe") }); });
    await settle();
    expect(chip()?.getAttribute("data-hint")).toBe("palette");
  });
});

describe("Settings › General", () => {
  it("Show tips is one switch, on by default, and turning it off turns every hint off", async () => {
    await act(async () => { render(h(General as never, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() } as never), root); });
    await settle();
    // Worded positively: on means tips show. The stored value is still `tipsOff`, so the switch reads it inverted.
    const tipsSwitch = () => need(root.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Show tips"]'));
    expect(root.querySelector('[aria-label="Don\'t show tips"]')).toBeNull();
    const sw = tipsSwitch();
    expect(sw.getAttribute("aria-checked")).toBe("true");
    await act(async () => { sw.click(); });
    expect(tipsOff.value).toBe(true);
    expect(tipsSwitch().getAttribute("aria-checked")).toBe("false");
    await act(async () => { tipsSwitch().click(); });
    expect(tipsOff.value).toBe(false);
    expect(tipsSwitch().getAttribute("aria-checked")).toBe("true");
  });

  it("says that the same switch also covers the command bar's suggested steps in the first week", async () => {
    await act(async () => { render(h(General as never, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() } as never), root); });
    await settle();
    const row = need(root.querySelector<HTMLElement>('[data-setting="tips"]'));
    expect(row.textContent).toContain("Tips show a key the first time you use the sidebar, a split or search, and the command bar suggests a step or two in your first week.");
    expect(row.textContent).not.toContain("once on this device");
  });
});
