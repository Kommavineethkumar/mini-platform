// @vitest-environment happy-dom
// Settings › Hand-off (Cairn's page): says stones stay on this computer, "Keep my stones" is off by default and saves the core
// setting, each kept stone is listed with where it waits, and a paired device can be revoked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { labCairn } from "../../state/labs";
import { draftStone, emptyCairn, keepStone } from "../../state/cairn";
import { resetCairnForTest } from "../../state/cairnStore";
import { HANDOFF_STAY, Handoff } from "./Handoff";

let root: HTMLElement;
let saved: Record<string, unknown>;
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
const byText = (sel: string, text: string) => [...root.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.trim() === text);
const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };

beforeEach(() => {
  saved = {};
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ ...saved }));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s: Record<string, unknown>) => { Object.assign(saved, s); return {} as never; });
  vi.spyOn(api, "relayDevices").mockResolvedValue({ devices: [{ id: "d1", label: "Pixel", scope: "read", createdAt: 1, lastUsedAt: 2, expiresAt: 3 }] } as never);
  vi.spyOn(api, "forgetRelayDevice").mockResolvedValue({ forgotten: true });
  const now = Date.now();
  const d = draftStone(emptyCairn(), { paneId: "v1", appId: "dev.mini.notes", viewId: "main", app: "Notes", title: "Venue shortlist", kind: "edit" }, "left", now);
  resetCairnForTest(keepStone(d.state, d.stone!.id, now));
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  labCairn.value = false;
  resetCairnForTest();
  vi.restoreAllMocks();
});

describe("Settings › Hand-off", () => {
  it("lists kept stones and paired devices, and says stones stay on this computer", async () => {
    act(() => { labCairn.value = true; });
    act(() => render(h(Handoff, props), root));
    await settle();
    expect(root.textContent).toContain(HANDOFF_STAY);
    expect(root.textContent).toContain("Private windows never draft a stone.");
    expect(root.textContent).toContain("Pick up the edit in Venue shortlist.");
    expect(root.textContent).toContain("Notes: Venue shortlist · waits on this computer");
    expect(root.textContent).toContain("Pixel");
    expect(root.textContent).toContain("holds no stones");
    expect(root.textContent).not.toContain("Cairn is off");
    expect(root.textContent).not.toMatch(/[—–]/);
  });

  it("Keep my stones is off by default and saves the core setting", async () => {
    act(() => { labCairn.value = true; });
    act(() => render(h(Handoff, props), root));
    await settle();
    const sw = root.querySelector<HTMLElement>('[role="switch"][aria-label="Keep my stones"]')!;
    expect(sw.getAttribute("aria-checked")).toBe("false");
    await act(async () => { sw.click(); });
    await settle();
    expect(JSON.stringify(saved)).toContain("keepStones");
    expect(root.querySelector('[role="switch"][aria-label="Keep my stones"]')!.getAttribute("aria-checked")).toBe("true");
  });

  it("revokes a paired device", async () => {
    act(() => { labCairn.value = true; });
    act(() => render(h(Handoff, props), root));
    await settle();
    await act(async () => { byText("button", "Revoke Pixel")!.click(); });
    await settle();
    expect(api.forgetRelayDevice).toHaveBeenCalledWith("d1");
  });

  it("points to Labs while Cairn is off", async () => {
    act(() => render(h(Handoff, props), root));
    await settle();
    expect(root.textContent).toContain("Cairn is off");
    byText("button", "Turn it on in Labs")!.click();
    expect(props.navigate).toHaveBeenCalledWith("settings", { section: "labs", row: "lab-cairn" });
  });
});
