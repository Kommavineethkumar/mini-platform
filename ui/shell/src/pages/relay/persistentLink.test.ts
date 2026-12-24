// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../../api/client";
import { RelayPersistentLink } from "./PersistentLink";
import { linkStatus, type RelayLink } from "./model";

const LINK = "https://mini-relay.web.app/#/k/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
let root: HTMLDivElement;
let link: RelayLink;
const toast = vi.fn();
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const mount = async (relayRunning = true) => { await act(() => render(h(RelayPersistentLink, { relayRunning, disabled: false, toast }), root)); await settle(); };
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label)!;

beforeEach(() => {
  link = { enabled: false, link: null, state: "off", error: null };
  toast.mockReset();
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(api, "relayLink").mockImplementation(async () => structuredClone(link));
  vi.spyOn(api, "setRelayLink").mockImplementation(async ({ enabled, rotate }) => {
    link = enabled ? { enabled: true, link: rotate ? LINK.replace("AAAA", "BBBB") : LINK, state: "idle", error: null } : { enabled: false, link: null, state: "off", error: null };
    return structuredClone(link);
  });
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Persistent link", () => {
  it("labels every state, including the wait for a tunnel", () => {
    expect(linkStatus({ state: "published" }, true)).toEqual({ label: "Live", kind: "ok" });
    expect(linkStatus({ state: "error" }, true).kind).toBe("danger");
    expect(linkStatus({ state: "idle" }, true).label).toBe("Waiting for an address");
    expect(linkStatus({ state: "idle" }, false).label).toBe("Works while remote access is on");
    expect(linkStatus({ state: "off" }, true).label).toBe("Off");
  });

  it("shows nothing where the host has no link endpoint (remote or older host)", async () => {
    vi.spyOn(api, "relayLink").mockRejectedValue(new HostError(403, { code: "FORBIDDEN", message: "no" } as never));
    await mount();
    expect(root.textContent).toBe("");
  });

  it("is off by default and shows no link", async () => {
    await mount();
    expect(root.textContent).toContain("Keep a persistent link for this computer");
    expect(root.textContent).toContain("Anyone with this link can find this computer. Treat it like a password.");
    expect(root.textContent).not.toContain("#/k/");
    expect(button("Persistent link").getAttribute("aria-checked")).toBe("false");
  });

  it("waits until remote access is on, and stays in sight once the link is set up", async () => {
    await mount(false);
    expect(root.textContent).toBe("");
    act(() => render(null, root));
    link = { enabled: true, link: LINK, state: "idle", error: null };
    await mount(false);
    expect(root.textContent).toContain(LINK);
    expect(root.textContent).toContain("Works while remote access is on");
  });

  it("turns on, shows the link, copies it, and explains the encryption", async () => {
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await mount();
    await act(() => button("Persistent link").click()); await settle();
    expect(api.setRelayLink).toHaveBeenCalledWith({ enabled: true });
    expect(root.textContent).toContain(LINK);
    expect(root.textContent).toContain("encrypted on this computer");
    await act(() => button("Copy persistent link").click()); await settle();
    expect(write).toHaveBeenCalledWith(LINK);
    expect(toast).toHaveBeenCalledWith("Persistent link copied");
  });

  it("replaces the link only after confirmation, and turns off cleanly", async () => {
    link = { enabled: true, link: LINK, state: "published", error: null };
    await mount();
    expect(root.textContent).toContain("Live");
    const inDialog = (label: string) => [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === label) as HTMLButtonElement;
    await act(() => button("Replace link").click()); await settle();
    await act(() => inDialog("Cancel").click()); await settle();
    expect(api.setRelayLink).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(() => button("Replace link").click()); await settle();
    await act(() => inDialog("Replace link").click()); await settle();
    expect(api.setRelayLink).toHaveBeenCalledWith({ enabled: true, rotate: true });
    expect(root.textContent).toContain("#/k/BBBB");
    await act(() => button("Persistent link").click()); await settle();
    expect(api.setRelayLink).toHaveBeenLastCalledWith({ enabled: false });
    expect(root.textContent).not.toContain("#/k/");
  });

  it("surfaces a registry error without hiding the link", async () => {
    link = { enabled: true, link: LINK, state: "error", error: "The registry refused the update (401 Unauthorized)." };
    await mount();
    expect(root.textContent).toContain("refused the update");
    expect(root.textContent).toContain("Not reachable");
    expect(root.textContent).toContain(LINK);
  });
});
