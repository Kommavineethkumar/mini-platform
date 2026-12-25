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
import { confirmDlg } from "../../state/store";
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

describe("Settings › Devices and remote access › Hand-off", () => {
  it("lists kept stones and paired devices, and says stones stay on this computer", async () => {
    act(() => { labCairn.value = true; });
    act(() => render(h(Handoff, props), root));
    await settle();
    expect(root.textContent).toContain(HANDOFF_STAY);
    expect(root.textContent).toContain("Mini never drafts one for a private window.");
    expect(root.textContent).toContain("Pick up the edit in Venue shortlist.");
    expect(root.textContent).toContain("Notes: Venue shortlist · waits on this computer");
    expect(root.textContent).toContain("Pixel");
    expect(root.textContent).toContain("holds no pane notes");
    expect(root.textContent).not.toContain("“A note when you leave a pane” is off");
    expect(root.textContent).not.toMatch(/[—–]/);
  });

  it("Keep my pane notes is off by default and saves the core setting", async () => {
    act(() => { labCairn.value = true; });
    act(() => render(h(Handoff, props), root));
    await settle();
    const sw = root.querySelector<HTMLElement>('[role="switch"][aria-label="Keep my pane notes"]')!;
    expect(sw.getAttribute("aria-checked")).toBe("false");
    await act(async () => { sw.click(); });
    await settle();
    expect(JSON.stringify(saved)).toContain("keepStones");
    expect(root.querySelector('[role="switch"][aria-label="Keep my pane notes"]')!.getAttribute("aria-checked")).toBe("true");
  });

  it("revokes a paired device", async () => {
    act(() => { labCairn.value = true; });
    act(() => render(h(Handoff, props), root));
    await settle();
    await act(async () => { byText("button", "Revoke Pixel")!.click(); });
    await settle();
    // Revoking asks first, as the Relay pages do: nothing is revoked until the person confirms.
    expect(api.forgetRelayDevice).not.toHaveBeenCalled();
    expect(confirmDlg.value?.title).toBe("Revoke Pixel?");
    await act(async () => { await confirmDlg.value!.run(); confirmDlg.value = null; });
    await settle();
    expect(api.forgetRelayDevice).toHaveBeenCalledWith("d1");
  });

  it("points to Labs while “A note when you leave a pane” is off", async () => {
    act(() => render(h(Handoff, props), root));
    await settle();
    expect(root.textContent).toContain("“A note when you leave a pane” is off");
    byText("button", "Turn it on in Labs")!.click();
    expect(props.navigate).toHaveBeenCalledWith("settings", { section: "labs", row: "lab-cairn" });
  });
});

const paired = () => root.querySelector('[data-setting="paired-devices"]');
const pairedState = () => paired()?.querySelector('[role="status"]')?.textContent;
const openHandoff = async () => {
  act(() => render(h(Handoff, props), root));
  await settle();
};

it("separates a pending or failed paired-device check from a confirmed empty list", async () => {
  const read = vi.mocked(api.relayDevices);
  let refuse: (error: Error) => void = () => {};
  const pending = new Promise<Awaited<ReturnType<typeof api.relayDevices>>>((_done, reject) => { refuse = reject; });
  read.mockReturnValueOnce(pending).mockResolvedValueOnce({ devices: [] });
  props.navigate.mockClear();
  await openHandoff();
  const waiting = pairedState();
  const waitingText = paired()?.textContent;
  await act(async () => { refuse(new Error("fixture pairing inventory problem")); await pending.catch(() => {}); });
  await settle();
  expect({ waiting, waitingSaysEmpty: waitingText?.includes("No paired devices"),
    failed: pairedState(), failedSaysEmpty: paired()?.textContent?.includes("No paired devices") }).toEqual({
    waiting: "Checking paired devices…", waitingSaysEmpty: false,
    failed: "Mini couldn’t check paired devices.", failedSaysEmpty: false,
  });
  expect(paired()?.textContent).not.toContain("fixture pairing inventory problem");
  expect(byText("button", "Pair a device")).toBeUndefined();
  await act(async () => { window.dispatchEvent(new Event("online")); window.dispatchEvent(new Event("focus")); });
  expect(read).toHaveBeenCalledTimes(1);
  expect(props.navigate).not.toHaveBeenCalled();
  act(() => { byText("button", "Open Use Mini remotely")?.click(); });
  expect(props.navigate).toHaveBeenCalledExactlyOnceWith("settings", { section: "relay" });
  expect(read).toHaveBeenCalledTimes(1);

  act(() => render(null, root));
  await openHandoff();
  expect(pairedState()).toBe("No paired devices.");
  expect(byText("button", "Pair a device")).toBeDefined();
  expect(read).toHaveBeenCalledTimes(2);
  expect(api.forgetRelayDevice).not.toHaveBeenCalled();
  expect(api.saveCoreSettings).not.toHaveBeenCalled();
});

it("does not label an incomplete paired-device reply as empty", async () => {
  vi.mocked(api.relayDevices).mockResolvedValueOnce({} as Awaited<ReturnType<typeof api.relayDevices>>);
  await openHandoff();
  expect(paired()?.textContent).not.toContain("No paired devices");
  expect(pairedState()).toBe("Mini couldn’t check paired devices.");
  expect(byText("button", "Pair a device")).toBeUndefined();
  expect(api.relayDevices).toHaveBeenCalledTimes(1);
  expect(api.forgetRelayDevice).not.toHaveBeenCalled();
});
