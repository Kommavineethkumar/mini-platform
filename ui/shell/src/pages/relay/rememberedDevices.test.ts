// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { RelayDevices } from "./Devices";
import { RelayPairing } from "./Pairing";
import type { RelayDevice } from "./model";

let root: HTMLDivElement;
let devices: RelayDevice[];
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label)!;
const device = (over: Partial<RelayDevice> = {}): RelayDevice => ({ id: "mdi_1", label: "My iPhone", scope: "read-only", createdAt: Date.parse("2026-11-01"), lastUsedAt: Date.parse("2026-11-16"), expiresAt: Date.parse("2026-12-16"), ...over });

beforeEach(() => {
  devices = [];
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(api, "relayDevices").mockImplementation(async () => ({ devices: structuredClone(devices) }));
  vi.spyOn(api, "forgetRelayDevice").mockImplementation(async (id) => { devices = devices.filter((d) => d.id !== id); return { forgotten: true }; });
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

describe("Remembered devices", () => {
  it("shows nothing until a device has been remembered", async () => {
    await act(() => render(h(RelayDevices, { sessions: 0 }), root)); await settle();
    expect(root.textContent).toBe("");
  });

  it("lists devices with their access and forgets one on request", async () => {
    devices = [device(), device({ id: "mdi_2", label: "iPad", scope: "full" })];
    await act(() => render(h(RelayDevices, { sessions: 0 }), root)); await settle();
    expect(root.textContent).toContain("My iPhone"); expect(root.textContent).toContain("Read-only"); expect(root.textContent).toContain("Full access");
    expect(root.textContent).toContain("without a new pairing code");
    await act(() => button("Forget My iPhone").click()); await settle();
    expect(api.forgetRelayDevice).toHaveBeenCalledWith("mdi_1");
    expect(root.textContent).not.toContain("My iPhone"); expect(root.textContent).toContain("iPad");
  });
});

describe("Pairing: remember this device", () => {
  const grant = (remember = false) => ({ token: "t", url: "https://mini.example.com/#pair=t", expiresAt: Date.now() + 300_000, scope: "full" as const, remember });
  const mount = async () => { await act(() => render(h(RelayPairing, { enabled: true, toast: vi.fn() }), root)); await settle(); };

  it("is off by default and sends the same request as before", async () => {
    const pair = vi.spyOn(api, "pairRelay").mockResolvedValue(grant());
    await mount();
    expect(button("Remember this device").getAttribute("aria-checked")).toBe("false");
    expect(root.textContent).toContain("Each device needs a fresh pairing code after Relay restarts");
    await act(() => button("Create pairing link").click()); await settle();
    expect(pair).toHaveBeenCalledWith("full");
  });

  it("asks the host to allow remembering only when switched on, and explains what that means", async () => {
    const pair = vi.spyOn(api, "pairRelay").mockResolvedValue(grant(true));
    await mount();
    await act(() => button("Remember this device").click()); await settle();
    expect(root.textContent).toContain("30 days");
    await act(() => button("Create pairing link").click()); await settle();
    expect(pair).toHaveBeenCalledWith("full", true);
  });

  it("drops a link already shown when the option changes, so its grant never disagrees with the screen", async () => {
    vi.spyOn(api, "pairRelay").mockResolvedValue(grant());
    await mount();
    await act(() => button("Create pairing link").click()); await settle();
    expect(root.textContent).toContain("https://mini.example.com/#pair=t");
    await act(() => button("Remember this device").click()); await settle();
    expect(root.textContent).not.toContain("https://mini.example.com/#pair=t");
  });
});
