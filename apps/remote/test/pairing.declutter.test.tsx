// @vitest-environment happy-dom
// The pair dialog starts with one primary (Direct Link); the duration and the other-network choices sit in
// "More options", which opens by itself once one of them is in use.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { PairingModal } from "../src/ui/PairingModal";
import { emptySnapshot } from "../src/model";
import type { PairingStatus } from "../src/protocol";
import type { RemoteCtl } from "../src/ui/state";

const roots: HTMLElement[] = [];
afterEach(() => { for (const r of roots.splice(0)) { render(null, r); r.remove(); } });

const status = (over: Partial<PairingStatus> = {}): PairingStatus => ({
  active: false, mode: "off", sessionId: null, pairCode: null, pairExpiresAt: null, pairingUrl: null, directPairingUrl: null,
  relayUrl: null, relayConnected: false, localPortalRunning: false, availablePortals: [], devices: [], ...over,
});

function mount(over: Partial<PairingStatus> = {}) {
  const p = status(over);
  const pairing = {
    status: vi.fn(async () => p),
    start: vi.fn(async () => p),
    rotate: vi.fn(async () => p),
    stop: vi.fn(async () => p),
    revoke: vi.fn(async () => p),
  };
  const ctl = { snapshot: emptySnapshot(), pairing: p, source: { pairing }, haptic: vi.fn() } as unknown as RemoteCtl;
  const root = document.createElement("div");
  document.body.append(root);
  roots.push(root);
  act(() => { render(<PairingModal ctl={ctl} onClose={() => {}} />, root); });
  return { root, pairing };
}

const fold = (root: HTMLElement) => {
  const el = root.querySelector<HTMLDetailsElement>("details.pair-more");
  if (!el) throw new Error("no More options fold");
  return el;
};
const button = (root: HTMLElement, name: string) => {
  const el = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
  if (!el) throw new Error(`no button "${name}"`);
  return el;
};
const field = <T extends HTMLElement>(root: HTMLElement, label: string) => {
  const el = root.querySelector<T>(`[aria-label="${label}"]`);
  if (!el) throw new Error(`no field "${label}"`);
  return el;
};
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe("pair a phone: one primary, the rest under More options", () => {
  it("starts calm: Direct Link is the only primary and the fold is closed with no portal", () => {
    const { root } = mount();
    expect(root.querySelector("h3")?.textContent).toBe("On the same network");
    const start = root.querySelector(".pair-start");
    expect(start?.querySelectorAll(".btn.primary").length).toBe(1);
    expect(fold(root).open).toBe(false);
    expect(fold(root).querySelector("summary")?.textContent).toBe("More options");
    expect(fold(root).contains(field(root, "Stays connected for"))).toBe(true);
    expect(fold(root).contains(field(root, "Custom relay URL"))).toBe(true);
    expect([...field<HTMLSelectElement>(root, "What this phone may do").options].map((o) => o.textContent)).toEqual(["Full access", "Read only", "Approvals only", "Selected apps"]);
  });

  it("still sends the session duration chosen inside the fold", async () => {
    const { root, pairing } = mount();
    const duration = field<HTMLSelectElement>(root, "Stays connected for");
    await act(() => { duration.value = "30"; duration.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(fold(root).open).toBe(true);
    await act(() => { button(root, "Connect on this network").click(); });
    await settle();
    expect(pairing.start).toHaveBeenCalledWith(expect.objectContaining({ mode: "direct", deviceTtlMinutes: 30 }));
  });

  it("opens by itself with a connected portal, shows its host name, and starts relay mode", async () => {
    const { root, pairing } = mount({ availablePortals: [{ id: "cloud", url: "https://relay.mini.dev", status: "online" }] });
    expect(fold(root).open).toBe(true);
    expect(root.textContent).toContain("From another network");
    const portal = field<HTMLSelectElement>(root, "Relay portal");
    expect(portal.options[0]?.textContent).toBe("relay.mini.dev");
    expect(portal.options[0]?.value).toBe("https://relay.mini.dev");
    await act(() => { button(root, "Connect through this portal").click(); });
    await settle();
    expect(pairing.start).toHaveBeenCalledWith(expect.objectContaining({ mode: "relay", relayUrl: "https://relay.mini.dev" }));
  });

  it("opens when a portal address is typed, and Connect through this address submits it", async () => {
    const { root, pairing } = mount();
    const input = field<HTMLInputElement>(root, "Custom relay URL");
    await act(() => { input.value = "https://relay.example"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(fold(root).open).toBe(true);
    await act(() => { button(root, "Connect through this address").click(); });
    await settle();
    expect(pairing.start).toHaveBeenCalledWith(expect.objectContaining({ mode: "relay", relayUrl: "https://relay.example" }));
  });

  it("lists paired phones by the network they came from", () => {
    const { root } = mount({ devices: [{ id: "d1", name: "Pixel", via: "relay", lastSeenAt: Date.now() }, { id: "d2", name: "iPhone", via: "direct", lastSeenAt: Date.now() }] as PairingStatus["devices"] });
    const devices = root.querySelector(".devices");
    expect(devices?.querySelector("h3")?.textContent).toBe("Connected phones");
    expect(devices?.textContent).toContain("Another network");
    expect(devices?.textContent).toContain("Same network");
  });
});

describe("separate same-network setup from connection status", () => {
  const directUrl = "https://desktop.example.test/pairing";
  const relayUrl = "https://relay.example.test/pairing";
  const phone: PairingStatus["devices"][number] = { id: "sample", name: "Test phone", via: "direct", pairedAt: 1, lastSeenAt: 2 };
  const scenarios = [
    { case: "Direct link exists with no paired phone", mode: "direct", url: directUrl, relayConnected: false, paired: false, pill: null },
    { case: "Direct link was not supplied", mode: "direct", url: null, relayConnected: false, paired: false, pill: null },
    { case: "Direct setup has a recorded phone", mode: "direct", url: directUrl, relayConnected: false, paired: true, pill: null },
    { case: "Relay itself is connected", mode: "relay", url: relayUrl, relayConnected: true, paired: false, pill: "live" },
    { case: "Relay itself is connecting", mode: "relay", url: relayUrl, relayConnected: false, paired: false, pill: "reconnecting" },
  ] as const;
  it.each(scenarios)("renders $case without touching the pairing", ({ mode, url, relayConnected, paired, pill }) => {
    const { root, pairing } = mount({ active: true, mode, relayConnected,
      pairingUrl: mode === "relay" ? url : null, directPairingUrl: mode === "direct" ? url : null,
      devices: paired ? [phone] : [],
    });
    const badge = root.querySelector(".pair-conn");
    const input = root.querySelector<HTMLInputElement>('[aria-label="Link for the phone"]');
    expect(input?.value ?? null).toBe(url);
    expect(!!root.querySelector('[aria-label="QR code to connect a phone"]')).toBe(Boolean(url));
    expect(!!root.querySelector('[role="alert"]')).toBe(!url);
    expect(button(root, "Get a new code").disabled).toBe(false);
    expect(button(root, "Stop sharing").disabled).toBe(false);
    expect(root.querySelector(".devices")?.textContent).toContain(paired ? "Test phone" : "No phone has connected yet.");
    expect(pairing.status).toHaveBeenCalledTimes(1);
    expect([pairing.start, pairing.rotate, pairing.stop, pairing.revoke].every(fn => fn.mock.calls.length === 0)).toBe(true);
    expect(badge?.querySelector('[role="status"]')?.getAttribute("data-state") ?? null).toBe(pill);
    if (mode === "direct") {
      expect(badge?.textContent).toContain("Same network");
      expect(badge?.textContent).not.toContain("Live");
    } else expect(badge?.querySelector('[role="status"]')?.textContent).toContain("Relay");
  });
});

describe("what a press here did, for a person who does not see the dialog", () => {
  const phone: PairingStatus["devices"][number] = { id: "sample", name: "Test phone", via: "direct", pairedAt: 1, lastSeenAt: 2 };
  const said = (root: HTMLElement) => root.querySelector(".modal > [role=status]")?.textContent;

  it("says the new code, a phone that was revoked, and that sharing stopped, in a line that was there before", async () => {
    const { root, pairing } = mount({ active: true, mode: "direct", pairCode: "K7QX-29MF", directPairingUrl: "https://desktop.example.test/pairing", devices: [phone] });
    expect(said(root)).toBe("");
    pairing.rotate.mockResolvedValueOnce(status({ active: true, pairCode: "ABCD-EFGH" }));
    await act(() => { button(root, "Get a new code").click(); });
    await settle();
    expect(said(root)).toBe("The new code is ABCD-EFGH.");
    await act(() => { button(root, "Disconnect").click(); });
    await settle();
    expect(said(root)).toBe("Test phone is no longer connected.");
    await act(() => { button(root, "Stop sharing").click(); });
    await settle();
    expect(said(root)).toBe("Sharing has stopped.");
  });

  it("ties a refused address to its field until it is changed", async () => {
    const { root, pairing } = mount();
    const input = field<HTMLInputElement>(root, "Custom relay URL");
    const type = (v: string) => act(() => { input.value = v; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await type("http://mini.example.com/path");
    await act(() => { button(root, "Connect through this address").click(); });
    expect(pairing.start).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input.getAttribute("aria-describedby") ?? "")?.textContent).toContain("without a path");
    await type("https://mini.example.com");
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    expect(root.querySelector("#pair-error")).toBeNull();
  });
});
