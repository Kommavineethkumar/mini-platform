// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { confirmDlg } from "../../state/store";
import { RelayDevices } from "./Devices";
import { RelayPairing } from "./Pairing";
import type { RelayDevice } from "./model";
import { must } from "../../testSupport";

let root: HTMLDivElement;
let devices: RelayDevice[];
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label)!;
const device = (over: Partial<RelayDevice> = {}): RelayDevice => ({ id: "mdi_1", label: "My iPhone", scope: "read-only", createdAt: Date.parse("2026-11-01"), lastUsedAt: Date.parse("2026-11-16"), expiresAt: Date.parse("2026-12-16"), ...over });

beforeEach(() => {
  devices = [];
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(api, "relayDevices").mockImplementation(async () => ({ devices: structuredClone(devices) }));
  vi.spyOn(api, "relaySessions").mockImplementation(async () => ({ sessions: [] }));
  vi.spyOn(api, "forgetRelayDevice").mockImplementation(async (id) => { devices = devices.filter((d) => d.id !== id); return { forgotten: true }; });
});
afterEach(() => { render(null, root); root.remove(); confirmDlg.value = null; vi.restoreAllMocks(); });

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
    // Last used is a <time> in tabular figures with the full date and time on hover (F9).
    const used = root.querySelector<HTMLTimeElement>("time.num");
    expect(used?.dateTime).toBe(new Date(Date.parse("2026-11-16")).toISOString());
    expect(used?.title).not.toBe("");
    await act(() => button("Forget My iPhone").click()); await settle();
    // Forget asks first, naming the device (SYN-04): nothing is forgotten until it is confirmed.
    expect(confirmDlg.value?.title).toBe("Forget My iPhone?");
    expect(confirmDlg.value?.body).toContain("new pairing code");
    expect(confirmDlg.value?.danger).toBe(true);
    expect(api.forgetRelayDevice).not.toHaveBeenCalled();
    await act(async () => { await confirmDlg.value?.run(); }); await settle();
    expect(api.forgetRelayDevice).toHaveBeenCalledWith("mdi_1");
    expect(root.textContent).not.toContain("My iPhone"); expect(root.textContent).toContain("iPad");
  });

  it("cancelling the confirmation keeps the device", async () => {
    devices = [device()];
    await act(() => render(h(RelayDevices, { sessions: 0 }), root)); await settle();
    await act(() => button("Forget My iPhone").click()); await settle();
    await act(() => { confirmDlg.value = null; }); await settle();
    expect(api.forgetRelayDevice).not.toHaveBeenCalled();
    expect(root.textContent).toContain("My iPhone");
  });

  it("shows a failed forget in place and keeps the device listed", async () => {
    devices = [device()];
    vi.mocked(api.forgetRelayDevice).mockRejectedValueOnce(new Error("Relay is busy"));
    await act(() => render(h(RelayDevices, { sessions: 0 }), root)); await settle();
    await act(() => button("Forget My iPhone").click()); await settle();
    await act(async () => { await confirmDlg.value?.run(); }); await settle();
    expect(root.textContent).toContain("Relay is busy");
    expect(root.textContent).toContain("My iPhone");
  });

  it("shows whether each remembered device is connected, from the sessions it opened", async () => {
    devices = [device(), device({ id: "mdi_2", label: "Studio iPad", scope: "full" })];
    vi.mocked(api.relaySessions).mockResolvedValue({ sessions: [{ id: "mrs_1", label: "My iPhone", createdAt: 1, lastSeenAt: 2, expiresAt: 3, scope: "read-only", remembered: true }] });
    await act(() => render(h(RelayDevices, { sessions: 1 }), root)); await settle();
    const rows = [...root.querySelectorAll<HTMLElement>(".set-row")];
    expect(rows.find((r) => r.textContent?.includes("My iPhone"))?.textContent).toContain("Connected");
    expect(rows.find((r) => r.textContent?.includes("Studio iPad"))?.textContent).toContain("Not connected");
  });

  it("shows no connection state when the session list cannot be read", async () => {
    devices = [device()];
    vi.mocked(api.relaySessions).mockRejectedValue(new Error("offline"));
    await act(() => render(h(RelayDevices, { sessions: 0 }), root)); await settle();
    expect(root.textContent).toContain("My iPhone");
    expect(root.textContent).not.toContain("Connected");
  });
});

describe("Pairing: remember this device", () => {
  const grant = (remember = false) => ({ token: "t", url: "https://mini.example.com/#pair=t", expiresAt: Date.now() + 300_000, scope: "full" as const, remember });
  const mount = async () => { await act(() => render(h(RelayPairing, { enabled: true, toast: vi.fn() }), root)); await settle(); };

  it("is off by default and sends the same request as before", async () => {
    const pair = vi.spyOn(api, "pairRelay").mockResolvedValue(grant());
    await mount();
    expect(button("Remember this device").getAttribute("aria-checked")).toBe("false");
    expect(root.textContent).toContain("The device needs a new link each time remote access is turned on");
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

  it("announces the link once and keeps the per-second countdown out of the live region", async () => {
    vi.spyOn(api, "pairRelay").mockResolvedValue(grant());
    await mount();
    await act(() => button("Create pairing link").click()); await settle();
    const status = root.querySelector('[role="status"]');
    expect(status?.textContent).toBe("Pairing link ready. Access: Full.");
    const countdown = [...root.querySelectorAll('[aria-hidden="true"]')].find((el) => el.textContent?.startsWith("Expires in"));
    expect(countdown?.textContent).toMatch(/^Expires in \d\d:\d\d$/);
    expect(countdown?.classList.contains("num")).toBe(true);
    expect(status?.contains(must(countdown, "countdown"))).toBe(false);
    expect(root.querySelector(".sr-only")?.textContent).toBe("Link expires in 5 min.");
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
