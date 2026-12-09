// @vitest-environment happy-dom
// The join step of setup with The door (labs.door): off, the step joins as before; on, Continue shows the door and only
// Accept runs the same join.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { labDoor } from "../../state/labSignals";
import { OnboardingPage } from "../onboarding";
import { PROGRESS_KEY } from "../onboarding/logic";

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  try { localStorage.removeItem(PROGRESS_KEY); } catch { /* none */ }
  // The shell's background loads (layout, requests, sessions) are not under test: they fail quietly instead of reaching a port.
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).includes("/portal/v1/invites/")) return new Response(JSON.stringify(PREVIEW), { status: 200 });
    throw new TypeError("Failed to fetch");
  }));
  vi.stubGlobal("WebSocket", class { onmessage?: unknown; onopen?: unknown; onclose?: unknown; onerror?: unknown; close() {} });
});
afterEach(() => {
  render(null, root); root.remove(); document.body.innerHTML = "";
  labDoor.value = false;
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  for (const k of ["clipboard", "onLine"]) delete (navigator as unknown as Record<string, unknown>)[k];
});

const text = () => document.body.textContent ?? "";
const button = (label: string | RegExp) => [...document.querySelectorAll("button")].find((b) => (typeof label === "string" ? b.textContent?.trim() === label : label.test(b.textContent ?? "")));
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(() => { (el as HTMLElement).click(); }); };
const settle = async (ms = 20) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const input = (name: string) => {
  const el = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  if (!el) throw new Error(`Missing field: ${name}`);
  return el;
};
const fill = async (name: string, value: string) => { await act(() => { const i = input(name); i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (el: Element, k: string) => { await act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const setNavigator = (k: "clipboard" | "onLine", value: unknown) => Object.defineProperty(navigator, k, { configurable: true, value });

function mockHost() {
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "local:ws_1", name: "My Workspace" }], accounts: [], active: { workspace: "local:ws_1" } } as never);
  vi.spyOn(api, "refreshAccount").mockImplementation(async id => {
    const account = (await api.contexts()).accounts.find(row => row.id === id);
    if (!account) throw new Error("Fixture account unavailable");
    return account;
  });
  vi.spyOn(api, "apps").mockResolvedValue([]);
  vi.spyOn(api, "status").mockResolvedValue({ version: "1", role: "x", profile: "p", uptimeMs: 1, portals: [] });
  vi.spyOn(api, "providers").mockResolvedValue([] as never);
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  vi.spyOn(api, "dpStatus").mockResolvedValue({ state: "ready", recoveryPending: false } as never);
  vi.spyOn(api, "dpRecoveryKey").mockResolvedValue({ pending: false });
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "updateLocalWorkspace").mockResolvedValue(undefined as never);
  vi.spyOn(api, "seedWorkspace").mockResolvedValue({ id: "local:ws_1", name: "Personal", folder: "/p" });
  vi.spyOn(api, "discoverProviders").mockResolvedValue({ envKeys: [], local: [] } as never);
  vi.spyOn(api, "autoConnectProvider").mockResolvedValue(undefined as never);
  vi.spyOn(api, "localPortal").mockResolvedValue({ running: false, dataDir: "", listenUrl: "" } as never);
  vi.spyOn(api, "createLocalWorkspace").mockResolvedValue({ id: "local:ws_2", name: "x" });
}

/** Welcome, Get started, the workspace name, then the team step: pick "Join my organisation" and Continue. */
async function openJoin() {
  await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn() }), root); });
  await click(button(/^Get started/));
  await click(button("Continue"));
  await settle();
  await click(root.querySelector('[data-mode="org"] button'));
  await click(button("Continue"));
  await settle();
}

const INVITE = "https://team.example.test/invite/abcdefghijklmnop1234";
const PREVIEW = { org: { id: "org_1", name: "Team Example" }, inviter: { name: "Dana Lee" }, role: "guest", workspaces: [], projects: [], status: "pending" };
const fillAll = async () => { await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2"); };
const previews = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(([u]) => String(u).includes("/portal/v1/invites/"));

describe("join step with The door", () => {
  it("off: Join and register joins at once and reads no preview", async () => {
    mockHost();
    const connect = vi.spyOn(api, "connectAccount").mockImplementation(() => new Promise(() => {}));
    await openJoin();
    await fillAll();
    await click(button("Join and register"));
    expect(connect).toHaveBeenCalledTimes(1);
    expect(previews()).toHaveLength(0);
  });

  it("on: Continue shows the door with Guest, Not now joins nothing, Accept runs the same join once", async () => {
    mockHost();
    labDoor.value = true;
    const connect = vi.spyOn(api, "connectAccount").mockImplementation(() => new Promise(() => {}));
    await openJoin();
    await fillAll();
    await click(button("Continue"));
    await settle();
    expect(connect).not.toHaveBeenCalled();
    expect(previews()).toHaveLength(1);
    expect(text()).toContain("Invited by Dana Lee");
    expect(text()).toMatch(/you will join as Guest/);
    await click(button("Not now"));
    expect(connect).not.toHaveBeenCalled();
    expect(input("email").value).toBe("sam@example.test");
    await click(button("Continue"));
    await settle();
    await click(button("Accept and step inside"));
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect.mock.calls[0]?.[0]).toMatchObject({ portalUrl: "https://team.example.test", inviteToken: "abcdefghijklmnop1234", email: "sam@example.test", name: "Sam" });
  });
});
