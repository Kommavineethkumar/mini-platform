// @vitest-environment happy-dom
// Pre-mended, STA-04 "Mini is offline": with the lab on, a quiet chip in the top band while there is no network; pressing it
// opens the three-part card with the organisation's last sync; it goes when the network is back, with one notice. Nothing is
// staged, changed or retried, and with the lab off nothing shows and the host is not asked.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { contexts, toasts } from "../state/store";
import { labPremended, resetLabsForTest } from "../state/labs";
import { offlineSince, resetOffline } from "../state/offline";
import { OfflineChip } from "./OfflineChip";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

let root: HTMLElement;
const setOnline = (v: boolean) => Object.defineProperty(navigator, "onLine", { value: v, configurable: true });
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const chip = () => document.querySelector<HTMLButtonElement>('[data-testid="offline-chip"]');
const facts = () => [...document.querySelectorAll(".mini-fail-facts > .mini-fail-fact")].map((f) => [f.querySelector("dt")?.textContent, f.querySelector("dd")?.textContent]);
const goOffline = async () => { await act(async () => { setOnline(false); window.dispatchEvent(new Event("offline")); }); await flush(); };
const goOnline = async () => { await act(async () => { setOnline(true); window.dispatchEvent(new Event("online")); }); await flush(); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  setOnline(true);
  toasts.value = [];
  contexts.value = {
    local: [], active: { account: "a1", org: "o1", workspace: "w1" },
    accounts: [{ id: "a1", portalUrl: "https://portal.acme.example", user: { id: "u", email: "u@acme.example", name: "U" }, orgs: [{ id: "o1", name: "Acme", role: "member", workspaces: [] }] }],
  } as never;
  labPremended.value = true;
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  resetOffline(); resetLabsForTest(); setOnline(true); contexts.value = null; toasts.value = [];
  vi.useRealTimers(); vi.restoreAllMocks();
});

it("shows nothing while online, a chip while offline, and the card with the last sync on press", async () => {
  const synced = Date.now() - 12 * 60_000;
  const policy = vi.spyOn(api, "policy").mockResolvedValue({ org: "o1", fetchedAt: synced } as never);
  act(() => { render(h(OfflineChip, {}), root); });
  expect(chip()).toBeNull();

  await goOffline();
  expect(policy).toHaveBeenCalledTimes(1);
  const c = must(chip(), "chip");
  expect(c.textContent).toBe("Offline");
  expect(c.getAttribute("aria-label")).toMatch(/^Offline since \d\d:\d\d\. Show what still works$/);
  expect(c.getAttribute("aria-expanded")).toBe("false");
  // The polite region holds the chip, so its arrival is announced.
  expect(c.closest("[aria-live]")?.getAttribute("aria-live")).toBe("polite");

  act(() => { c.click(); });
  await flush();
  expect(c.getAttribute("aria-expanded")).toBe("true");
  const panel = must(document.querySelector('[data-testid="offline-panel"]'), "panel");
  expect(panel.textContent).toContain("You’re offline");
  expect(facts().map(([k]) => k)).toEqual(["1What happened", "2What is safe", "3One thing to do"]);
  expect(must(facts()[0])[1]).toMatch(/^This computer has had no network since \d\d:\d\d, so Mini can’t reach the internet or Acme’s portal\.$/);
  expect(must(facts()[1])[1]).toBe("Apps that work on this computer keep working, and nothing you saved was lost.");
  expect(document.querySelector('[data-testid="offline-synced"]')?.textContent).toMatch(/^Acme was last synced (?:at |yesterday at )\d\d:\d\d\.$/);
  // No fix is staged and the card offers nothing to press: nothing Mini could change brings a network back.
  expect(panel.querySelectorAll("button").length).toBe(0);
});

it("goes when the network is back, with one notice after more than a blink and none after a blink", async () => {
  vi.spyOn(api, "policy").mockResolvedValue({ org: "o1", fetchedAt: null } as never);
  act(() => { render(h(OfflineChip, {}), root); });
  await goOffline();
  act(() => { must(chip(), "chip").click(); });
  await flush();
  expect(document.querySelector('[data-testid="offline-synced"]')?.textContent).toBe("Acme has not synced to this computer yet.");

  // Pretend it went five minutes ago.
  offlineSince.value = Date.now() - 5 * 60_000;
  await goOnline();
  expect(chip()).toBeNull();
  expect(document.querySelector('[data-testid="offline-panel"]')).toBeNull();
  expect(toasts.value.map((t) => t.text)).toEqual(["Back online. You were offline for 5 minutes."]);

  // A blink: offline and straight back says nothing more.
  await goOffline();
  await goOnline();
  expect(toasts.value).toHaveLength(1);
});

it("starts as offline when the window opens with no network, and names no organisation in a local workspace", async () => {
  contexts.value = { local: [{ id: "w0", name: "Personal" }], active: { workspace: "w0" }, accounts: [] } as never;
  const policy = vi.spyOn(api, "policy");
  setOnline(false);
  act(() => { render(h(OfflineChip, {}), root); });
  await flush();
  expect(chip()?.textContent).toBe("Offline");
  expect(policy).not.toHaveBeenCalled();
  act(() => { must(chip(), "chip").click(); });
  await flush();
  expect(must(facts()[0])[1]).toMatch(/so Mini can’t reach the internet\.$/);
  expect(document.querySelector('[data-testid="offline-synced"]')).toBeNull();
});

it("with the lab off: no chip, no host read and no notice", async () => {
  labPremended.value = false;
  const policy = vi.spyOn(api, "policy");
  act(() => { render(h(OfflineChip, {}), root); });
  await goOffline();
  expect(document.querySelector('[data-testid="offline-chip-region"]')).toBeNull();
  expect(policy).not.toHaveBeenCalled();
  offlineSince.value = Date.now() - 60_000;
  await goOnline();
  expect(toasts.value).toHaveLength(0);
});

it("with the lab off nothing follows the network; turning it off mid-outage forgets it, and turning it on again while still offline shows it", async () => {
  vi.spyOn(api, "policy").mockResolvedValue({ org: "o1", fetchedAt: Date.now() - 60_000 } as never);
  act(() => { render(h(OfflineChip, {}), root); });
  await goOffline();
  expect(chip()).not.toBeNull();
  act(() => { labPremended.value = false; });
  await flush();
  expect(chip()).toBeNull();
  expect(offlineSince.value).toBeNull();
  // The network comes back and goes again while the lab is off: no state is kept.
  await goOnline();
  await goOffline();
  expect(offlineSince.value).toBeNull();
  // Still offline when the lab comes back: the chip is there at once.
  act(() => { labPremended.value = true; });
  await flush();
  expect(chip()).not.toBeNull();
});
