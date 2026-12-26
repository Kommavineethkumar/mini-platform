// @vitest-environment happy-dom
// Settings › Apps: what each app may use, by app and by permission, the space it takes, and taking one access back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CapabilityRequest, Grant, InstalledApp } from "@mini/types";
import { resetPutBacksForTest } from "../common/touchPutBack";
import { resetTakenForTest } from "../common/touchTaken";
import { AppsUse } from "./AppsUse";

const app = (id: string, name: string, caps: string[], enabled = true) => ({
  id, version: "1.0.0", enabled, required: false, scope: { kind: "user" }, source: "local", installedAt: 1,
  manifest: { id, name, version: "1.0.0", views: [], actions: [], settings: [], capabilities: caps.map((c) => ({ id: c }) as CapabilityRequest) },
}) as unknown as InstalledApp;
const grant = (id: string, appId: string, capability: string, grantedBy = "request") => ({ id, appId, capability, constraints: {}, scope: { kind: "user" }, decision: "allow", grantedBy, createdAt: 1 }) as Grant;
const APPS = [app("dev.t.notes", "Notes", ["storage.kv"]), app("dev.t.term", "Shell buddy", ["host.pty", "net.fetch", "storage.kv"]), app("dev.t.off", "Quiet one", ["net.fetch"], false)];
const GRANTS = [grant("g1", "dev.t.term", "host.pty"), grant("g2", "dev.t.term", "net.fetch", "user"), grant("g3", "dev.t.off", "net.fetch", "user")];
const zero = { savedItems: 0, savedBytes: 0, filesBytes: 0, serverBytes: 0, copiesBytes: 0 };
const SPACE = { apps: [{ ...zero, id: "dev.t.notes", savedItems: 12, savedBytes: 3 * 1024 * 1024, filesBytes: 1024 * 1024 }, { ...zero, id: "dev.t.term", filesBytes: 2 * 1024 * 1024 }, { ...zero, id: "dev.t.off" }], removed: { apps: 1, bytes: 1024 * 1024 } };

let root: HTMLElement, live: Grant[];
const navigate = vi.fn(), notify = vi.fn();
const client = {
  apps: vi.fn(async () => APPS), grants: vi.fn(async () => live), appsStorage: vi.fn(async () => SPACE),
  activity: vi.fn(async () => [{ kind: "capability.call", action: "cap:host.pty.open", at: Date.now() - 1000, result: "ok", appId: "dev.t.term" }]),
  revokeGrant: vi.fn(), revokeTrust: vi.fn(async (line: string) => { live = live.filter((g) => `grant:${g.id}` !== line); }), restoreTrust: vi.fn(async () => { live = GRANTS; }),
};
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { act(() => render(h(AppsUse, { navigate, client, notify, toast: () => {}, openApp: () => {} } as never), root)); await flush(); };
const click = async (name: string) => { await act(async () => { const b = [...root.querySelectorAll<HTMLElement>("button, [role=tab]")].find((x) => x.getAttribute("aria-label") === name || x.textContent === name); if (!b) throw new Error(`no ${name}`); b.click(); }); await flush(); };
const names = () => [...root.querySelectorAll<HTMLElement>(".au-row")].map((r) => r.dataset.app ?? r.dataset.cap);
const text = (sel: string) => root.querySelector(sel)?.textContent ?? "";

beforeEach(() => { live = GRANTS; vi.clearAllMocks(); resetPutBacksForTest(); resetTakenForTest(); vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 }))); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); });

describe("Settings › Apps", () => {
  it("adds up the space, what removed apps left too, and puts the biggest app first", async () => {
    await mount();
    expect(text(".au-total")).toBe("7.0 MBused by your 3 apps");
    expect(text('[data-setting="apps-space"] .au-parts')).toContain("Left from removed apps1 app1.0 MB");
    expect(names()).toEqual(["dev.t.notes", "dev.t.term", "dev.t.off"]);
    expect(text('[data-app="dev.t.notes"] .au-size')).toBe("4.0 MB");
  });

  it("says what each may use, how it was given and when an agent used it", async () => {
    await mount();
    expect(text('[data-app="dev.t.notes"] summary')).toContain("Uses nothing outside itself");
    expect(text('[data-app="dev.t.off"] summary')).toContain("Turned off · Can use Network");
    const term = text('[data-app="dev.t.term"] .au-in');
    expect(term).toContain("Allowed when it asked");
    expect(term).toContain("Last used by an agent: Today");
    expect(term).toContain("No agent used it in 30 days.");
    expect(term).toContain("Mini allows its own storage without asking.");
  });

  it("revokes only what can be put back, and puts it back", async () => {
    await mount();
    expect(root.querySelector('[aria-label="Revoke Network for Shell buddy"]')).toBeNull();
    await click("Revoke Terminal for Shell buddy");
    expect(client.revokeTrust).toHaveBeenCalledWith("grant:g1");
    expect(text('[data-app="dev.t.term"] summary')).toContain("Can use Network");
    await click("Undo: allow Terminal for Shell buddy again");
    expect(client.restoreTrust).toHaveBeenCalledWith("grant:g1");
    expect(text('[data-app="dev.t.term"] summary')).toContain("Terminal");
  });

  it("lists the same by permission", async () => {
    await mount();
    await click("By permission");
    expect(names()).toEqual(["host.pty", "net.fetch"]);
    expect(text('[data-cap="net.fetch"] summary')).toContain("Quiet one and Shell buddy");
    await click("Open Quiet one in the Library");
    expect(navigate).toHaveBeenCalledWith("library", { appId: "dev.t.off" });
  });

  it("shows access without figures when the space cannot be measured", async () => {
    client.appsStorage.mockRejectedValueOnce(new Error("no"));
    client.activity.mockRejectedValueOnce(new Error("no"));
    await mount();
    expect(root.querySelector('[data-setting="apps-space"]')).toBeNull();
    expect(root.textContent).toContain("Mini could not measure the space.");
    expect(root.querySelector(".au-size")).toBeNull();
    expect(root.textContent).not.toContain("No agent used it");
  });
});
