// @vitest-environment happy-dom
// Settings > Tools for the agent: a service that wants the person to sign in on its own page. What it asks for is shown before
// anything opens, the list follows, and signing out says plainly what happened.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../../api/client";
import { vaultLocked } from "../../state";
import { confirmDlg } from "../../state/store";
import { McpServers } from "../settings/McpServers";

const navigate = vi.fn(), toast = vi.fn(), opened = vi.fn();
const props = { navigate, openApp: () => {}, toast };
const server = (o: Record<string, unknown> = {}) => ({ name: "tracker", transport: "http", url: "https://mcp.tracker.test/mcp", env: {}, headers: {}, enabled: true, consented: true, status: "needs_sign_in", sideEffect: "external", tools: [], signIn: { state: "needed", ended: false }, ...o });
const ready = (o: Record<string, unknown> = {}) => ({ id: "f1", page: "https://tracker.test/authorize?x=1", host: "tracker.test", server: "mcp.tracker.test", scopes: ["issues:read", "offline_access"], new: ["issues:read", "offline_access"], endsAt: 9e15, ...o });
const no = (reason: string, message: string, more = {}) => new HostError(409, { code: "conflict", message, detail: { reason, ...more } });
let root: HTMLDivElement, list: { servers: unknown[]; path: string };
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  vaultLocked.value = false;
  list = { servers: [server()], path: "/x/mcp.json" };
  vi.spyOn(api, "mcpServers").mockImplementation((async () => list) as never);
  vi.spyOn(api, "mcpSignInCancel").mockResolvedValue(undefined as never);
  vi.spyOn(window, "open").mockImplementation(opened);
});
afterEach(() => { vi.useRealTimers(); render(null, root); root.remove(); confirmDlg.value = null; navigate.mockReset(); toast.mockReset(); opened.mockReset(); vi.restoreAllMocks(); });
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const text = () => document.body.textContent ?? "";
const mount = async () => { await act(() => { render(h(McpServers as never, props as never), root); }); await settle(); };
const click = async (label: string) => {
  const b = [...document.body.querySelectorAll("button, [role=menuitem]")].filter((x) => x.textContent?.trim() === label || x.getAttribute("aria-label") === label).pop() as HTMLElement | undefined;
  if (!b) throw new Error(`no button ${label} in ${text()}`);
  await act(() => { b.click(); }); await settle();
};
const type = async (label: string, value: string) => {
  const l = [...document.body.querySelectorAll("label")].find((x) => x.textContent === label);
  const f = document.getElementById(l?.getAttribute("for") ?? "") as HTMLInputElement;
  await act(() => { f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
};

describe("signing in to a service on its own page", () => {
  it("shows where and for what first, opens its page on a press, and starts it when the person is back", async () => {
    vi.spyOn(api, "mcpSignIn").mockResolvedValue(ready() as never);
    const step = vi.spyOn(api, "mcpSignInStep").mockResolvedValue({ state: "waiting" });
    const start = vi.spyOn(api, "mcpAction").mockResolvedValue(server({ status: "running" }) as never);
    await mount();
    expect(text()).toContain("Needs sign-in");
    await click("Sign in");
    expect(text()).toContain("You sign in on tracker.test, in your browser. Mini never sees your password.");
    expect(text()).toContain("Read issuesissues:readStay signed in until you sign out");
    expect(text()).not.toContain("another site");
    expect(opened).not.toHaveBeenCalled();
    await click("Open sign-in page");
    expect(opened).toHaveBeenCalledWith("https://tracker.test/authorize?x=1", "_blank", "noopener,noreferrer");
    expect(text()).toContain("Finish on tracker.test in your browser.");
    expect(start).not.toHaveBeenCalled();
    step.mockResolvedValue({ state: "done" });
    list = { ...list, servers: [server({ status: "running", signIn: { state: "in", host: "tracker.test", scopes: ["issues:read"], at: 1, more: [] } })] };
    await settle(1600);
    expect(start).toHaveBeenCalledWith("tracker", "start");
    // The first time, what it can do is the next thing to see, with what was given.
    expect(text()).toContain("What tracker can do");
    expect(text()).toContain("Signed in at tracker.test. Access given: Read issues.");
  });

  it("a service just allowed that wants a sign-in goes on to it", async () => {
    list.servers = [server({ consented: false, status: "needs_consent", signIn: null })];
    vi.spyOn(api, "mcpAction").mockRejectedValue(no("needs_sign_in", "Sign in to tracker first."));
    vi.spyOn(api, "mcpSignIn").mockResolvedValue(ready({ host: "login.other.test" }) as never);
    await mount(); await click("Allow and start"); await click("Allow and start");
    expect(text()).toContain("Sign in to tracker");
    expect(text()).toContain("This is another site than mcp.tracker.test. Go on only if you know it.");
  });

  it("closing it stops the sign-in", async () => {
    vi.spyOn(api, "mcpSignIn").mockResolvedValue(ready() as never);
    await mount(); await click("Sign in"); await click("Cancel");
    expect(api.mcpSignInCancel).toHaveBeenCalledWith("tracker", "f1");
    expect(text()).not.toContain("Open sign-in page");
  });

  it("says why it did not work, and offers another try", async () => {
    const begin = vi.spyOn(api, "mcpSignIn").mockResolvedValue(ready() as never);
    vi.spyOn(api, "mcpSignInStep").mockResolvedValue({ state: "failed", message: "You said no on its page.", reason: "sign_in_denied" });
    await mount(); await click("Sign in"); await click("Open sign-in page"); await settle(1600);
    expect(text()).toContain("You said no on its page.");
    await click("Try again");
    expect(begin).toHaveBeenCalledTimes(2);
  });

  it("the address the browser ended on finishes it by hand", async () => {
    vi.spyOn(api, "mcpSignIn").mockResolvedValue(ready() as never);
    vi.spyOn(api, "mcpSignInStep").mockResolvedValue({ state: "waiting" });
    vi.spyOn(api, "mcpAction").mockResolvedValue(server({ status: "running" }) as never);
    const send = vi.spyOn(api, "mcpSignInAddress").mockResolvedValue({ state: "done" });
    list.servers = [server({ tools: [{ name: "a", action: "mcp.tracker.a", sideEffect: "external", on: true }] })];
    await mount(); await click("Sign in"); await click("Open sign-in page");
    await type("Address it ended on", "http://127.0.0.1:47823/callback?code=1"); await click("Finish");
    expect(send).toHaveBeenCalledWith("tracker", "f1", "http://127.0.0.1:47823/callback?code=1");
    expect(toast).toHaveBeenCalledWith("Signed in to tracker");
  });

  it("a service that must know Mini first asks for what it gives, and a locked Vault shows the way there", async () => {
    const begin = vi.spyOn(api, "mcpSignIn").mockRejectedValue(no("client_needed", "…", { back: "http://127.0.0.1:47823/callback", host: "tracker.test" }));
    await mount(); await click("Sign in");
    expect(text()).toContain("tracker.test has to know Mini before you can sign in.");
    expect(text()).toContain("http://127.0.0.1:47823/callback");
    await type("App ID", "abc"); await type("App secret (if it gave you one)", "hush");
    begin.mockRejectedValue(no("vault_locked", "Unlock your Vault first. Mini keeps the sign-in there."));
    await click("Continue");
    expect(begin).toHaveBeenLastCalledWith("tracker", { clientId: "abc", clientSecret: "hush", for: "tracker.test" });
    expect(text()).toContain("Unlock your Vault first.");
    await click("Open Vault");
    expect(navigate).toHaveBeenCalledWith("settings", { section: "vault" });
  });

  it("a tool that wants more names only what is new", async () => {
    list.servers = [server({ status: "running", signIn: { state: "in", host: "tracker.test", scopes: ["issues:read"], at: 1, more: ["issues:write"], wants: true } })];
    vi.spyOn(api, "mcpSignIn").mockResolvedValue(ready({ scopes: ["issues:read", "issues:write"], new: ["issues:write"] }) as never);
    await mount(); await click("Give more access");
    const rows = [...document.body.querySelectorAll(".mcp-asks li")].map((l) => l.textContent);
    expect(rows).toEqual(["Read issuesissues:read", "Change issuesissues:writeNew"]);
  });

  it("signing out asks once, and says so when the service could not be told", async () => {
    list.servers = [server({ status: "idle", signIn: { state: "in", host: "tracker.test", scopes: [], at: 1, more: [] } })];
    const out = vi.spyOn(api, "mcpSignOut").mockResolvedValue({ ...server(), told: false } as never);
    await mount(); await click("Server tracker"); await click("Sign out…");
    expect(out).not.toHaveBeenCalled();
    expect(confirmDlg.value?.title).toBe("Sign out of tracker?");
    await act(async () => { await confirmDlg.value!.run(); }); await settle();
    expect(out).toHaveBeenCalledWith("tracker");
    expect(toast).toHaveBeenCalledWith("Signed out here, but tracker could not be told. Remove Mini on its own page too.");
  });
});
