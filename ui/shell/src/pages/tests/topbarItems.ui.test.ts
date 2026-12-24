// @vitest-environment happy-dom
// Settings › Appearance › Top bar (SET-09): the Search entry, Relay chip and Voice button rows, kept on this device, and the band
// following each switch at once. (The Relay chip in the band itself: pages/relay/indicator.test.ts.)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { api } from "../../api/client";
import { Appearance } from "../settings/Appearance";
import { BandSearch } from "../../frame/TopBand";
import { IslandView } from "../../frame/Island";
import { apps, paletteOpen, topbarRelayChip, topbarSearchEntry, topbarVoiceButton } from "../../state/store";
import { labA11yPreview } from "../../state/labSignals";
import { ROW_IDS, searchSettings } from "../settings/search";

vi.mock("../../frame/voice/IslandHost", () => ({ IslandHost: () => null }));

const props = { navigate: () => {}, openApp: () => {}, toast: () => {} };
const VOICE = { id: "dev.mini.voice", enabled: true, scope: { kind: "user" }, manifest: { id: "dev.mini.voice", name: "Voice", entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Voice", slots: ["full-page"] }] } } as unknown as InstalledApp;
let root: HTMLDivElement;
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const sw = (label: string) => root.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`);

beforeEach(() => {
  labA11yPreview.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  // Remote access is in use, so its row is there (it is left out until then: settings/moreOptions.ui.test.ts).
  vi.spyOn(api, "relay").mockResolvedValue({ status: { state: "running", sessions: 1 }, config: {} } as never);
  topbarSearchEntry.value = false; topbarRelayChip.value = true; topbarVoiceButton.value = true; paletteOpen.value = false;
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  topbarSearchEntry.value = false; topbarRelayChip.value = true; topbarVoiceButton.value = true; paletteOpen.value = false; apps.value = [];
});

describe("Settings › Appearance › Top bar", () => {
  it("has a switch for the Search entry, the Relay chip and the Voice button, kept on this device", async () => {
    await act(() => { render(h(Appearance as never, props as never), root); });
    await settle();
    for (const id of ["topbar-search", "topbar-relay", "topbar-voice", "island"]) expect(root.querySelector(`[data-setting="${id}"]`), id).not.toBeNull();
    // As shipped: the Search entry is new to the band and starts off; the other two start on.
    expect(sw("Search in the top bar")?.getAttribute("aria-checked")).toBe("false");
    expect(sw("Remote sessions in the top bar")?.getAttribute("aria-checked")).toBe("true");
    expect(sw("Voice button in the top bar")?.getAttribute("aria-checked")).toBe("true");
    await act(() => { sw("Search in the top bar")?.click(); });
    await act(() => { sw("Remote sessions in the top bar")?.click(); });
    await act(() => { sw("Voice button in the top bar")?.click(); });
    expect([topbarSearchEntry.value, topbarRelayChip.value, topbarVoiceButton.value]).toEqual([true, false, false]);
    expect(JSON.parse(localStorage.getItem("mini.topbar.search") ?? "null")).toBe(true);
    expect(JSON.parse(localStorage.getItem("mini.topbar.relay") ?? "null")).toBe(false);
    expect(JSON.parse(localStorage.getItem("mini.topbar.voice") ?? "null")).toBe(false);
    expect(sw("Search in the top bar")?.getAttribute("aria-checked")).toBe("true");
  });

  it("is found by Settings search", () => {
    for (const [q, row] of [["relay chip", "topbar-relay"], ["voice button", "topbar-voice"], ["search entry", "topbar-search"]] as const) {
      expect(ROW_IDS.appearance?.[q]).toBe(row);
      expect(searchSettings([{ value: "appearance", label: "Appearance", icon: "brush" }], q)[0]?.row, q).toBe(row);
    }
  });
});

describe("the band follows the switches", () => {
  it("draws the Search entry only when it is on, and it opens the bar", async () => {
    await act(() => { render(h(BandSearch, {}), root); });
    expect(root.querySelector('[data-testid="band-search"]')).toBeNull();
    await act(() => { topbarSearchEntry.value = true; });
    const b = root.querySelector<HTMLButtonElement>('[data-testid="band-search"]');
    expect(b?.textContent).toContain("Search");
    await act(() => { b?.click(); });
    expect(paletteOpen.value).toBe(true);
  });

  it("hides the island's Voice button when it is off", async () => {
    apps.value = [VOICE];
    await act(() => { render(h(IslandView, {}), root); });
    const voice = () => root.querySelector('button[aria-label="Start voice"]');
    expect(voice()).not.toBeNull();
    await act(() => { topbarVoiceButton.value = false; });
    expect(voice()).toBeNull();
    await act(() => { topbarVoiceButton.value = true; });
    expect(voice()).not.toBeNull();
  });
});
