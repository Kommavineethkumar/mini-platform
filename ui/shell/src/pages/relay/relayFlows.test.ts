// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { relayFollowHostApps, status } from "../../state/store";
import { lastConnectedNote } from "../../state/environments";
import { RelayFollowHostApps } from "./FollowHostApps";
import { deviceOnline, tunnelReadout } from "./model";

describe("deviceOnline (SYN-04)", () => {
  const iphone = { id: "a", label: "iPhone" }, ipad = { id: "b", label: "iPad" };
  const devices = [iphone, ipad];
  it("is true only while a remembered session carries the device's label", () => {
    expect(deviceOnline(iphone, devices, [{ label: "iPhone", remembered: true }])).toBe(true);
    expect(deviceOnline(ipad, devices, [{ label: "iPhone", remembered: true }])).toBe(false);
    // A session paired with a fresh code is not the remembered device, even with the same name.
    expect(deviceOnline(iphone, devices, [{ label: "iPhone" }])).toBe(false);
  });
  it("gives no answer when the label does not name one device", () => {
    const twins = [iphone, { id: "b", label: "iPhone" }];
    expect(deviceOnline(iphone, twins, [{ label: "iPhone", remembered: true }])).toBeUndefined();
    expect(deviceOnline({ id: "c", label: "" }, [{ id: "c", label: "" }], [])).toBeUndefined();
  });
});

describe("tunnelReadout (SYN-05)", () => {
  it("lists what the status holds and leaves out what it does not", () => {
    expect(tunnelReadout({ mode: "quick", tunnelProtocol: "quic", publicHostname: "" }, {})).toEqual([
      { label: "Kind", value: "Quick tunnel" }, { label: "Transport", value: "QUIC" },
    ]);
    expect(tunnelReadout({ mode: "named", tunnelProtocol: "auto", publicHostname: " mini.example.com " }, { supportsSse: true, originPort: 7431 })).toEqual([
      { label: "Kind", value: "Named tunnel" }, { label: "Transport", value: "Automatic" }, { label: "Hostname", value: "mini.example.com" },
      { label: "Live streaming", value: "Supported" }, { label: "Gateway", value: "127.0.0.1:7431" },
    ]);
  });
});

describe("lastConnectedNote (SYN-10)", () => {
  const now = new Date(2026, 11, 11, 16, 0).getTime();
  const at = new Date(2026, 11, 11, 15, 10).getTime();
  it("says when the other computer was last reached while the link is down", () => {
    const note = lastConnectedNote({ state: "offline" }, at, now) ?? "";
    expect(note).toMatch(/^Last connected .*3:10/);
    expect(note).toContain("out of date");
    expect(lastConnectedNote({ state: "offline" }, new Date(2026, 11, 9, 15, 10).getTime(), now)).toMatch(/Dec 9/);
    expect(lastConnectedNote({ state: "revoked" }, at, now)).toBeDefined();
  });
  it("says nothing while connected or connecting, or without a time", () => {
    expect(lastConnectedNote({ state: "connected" }, at, now)).toBeUndefined();
    expect(lastConnectedNote({ state: "connecting" }, at, now)).toBeUndefined();
    expect(lastConnectedNote({ state: "offline" }, null, now)).toBeUndefined();
    expect(lastConnectedNote({ state: "offline" }, undefined, now)).toBeUndefined();
  });
});

describe("Follow host apps (SYN-11)", () => {
  let root: HTMLDivElement;
  const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
  const toggle = () => root.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Follow host apps"]');
  const asSession = (sid: string | null) => { status.value = { version: "1", role: "host", profile: "p", uptimeMs: 0, portals: [], relaySession: sid }; };
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); relayFollowHostApps.value = false; });
  afterEach(() => { render(null, root); root.remove(); status.value = null; relayFollowHostApps.value = false; vi.restoreAllMocks(); });

  it("shows nothing outside a Relay session", async () => {
    asSession(null);
    await act(() => render(h(RelayFollowHostApps, {}), root));
    expect(root.textContent).toBe("");
  });

  it("sends the session's own set_relay_follow and shows the new choice", async () => {
    asSession("mrs_1");
    const set = vi.spyOn(api, "setRelayFollow").mockResolvedValue({ ok: true, followHostApps: true, relaySession: "mrs_1" });
    await act(() => render(h(RelayFollowHostApps, {}), root));
    expect(toggle()?.getAttribute("aria-checked")).toBe("false");
    await act(() => toggle()?.click()); await settle();
    expect(set).toHaveBeenCalledWith(true);
    expect(relayFollowHostApps.value).toBe(true);
    expect(toggle()?.getAttribute("aria-checked")).toBe("true");
  });

  it("puts the choice back and says so when the host refuses", async () => {
    asSession("mrs_1");
    vi.spyOn(api, "setRelayFollow").mockRejectedValue(new Error("No active Relay session."));
    await act(() => render(h(RelayFollowHostApps, {}), root));
    await act(() => toggle()?.click()); await settle();
    expect(relayFollowHostApps.value).toBe(false);
    expect(toggle()?.getAttribute("aria-checked")).toBe("false");
    expect(root.textContent).toContain("Follow host apps was not changed");
  });
});
