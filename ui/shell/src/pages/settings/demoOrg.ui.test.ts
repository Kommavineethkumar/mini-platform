// @vitest-environment happy-dom
// Try the demo org (FLOWS.md SET-42, settings.html#flow=SET-42): Settings › Accounts shows the command that starts the Acme demo
// portal and opens the usual sign-in with the demo address and admin filled in. Mini never starts the demo or fills a password.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { ConnectDialog, DemoOrg } from "./Accounts";
import { DEMO_ADMIN_EMAIL, DEMO_COMMAND, DEMO_PORTAL_URL, connectedToDemo, demoConnectInitial, normalisePortalUrl } from "./accountsLogic";
import { ROW_IDS, SECTION_KEYWORDS } from "./search";
import { focusSetting } from "./SettingsUi";

let root: HTMLDivElement | undefined;
afterEach(() => { if (root) render(null, root); root?.remove(); root = undefined; document.body.innerHTML = ""; vi.restoreAllMocks(); });

async function mount(node: ComponentChild) {
  root = document.createElement("div");
  document.body.appendChild(root);
  const r = root;
  await act(() => { render(node, r); });
}

describe("the demo organisation's words", () => {
  it("starts the seeded portal in its own folder, on the port the sign-in uses", () => {
    expect(DEMO_COMMAND).toBe("mini portal --data ~/mini-demo-portal --listen 127.0.0.1:7421 --seed-demo");
    expect(DEMO_COMMAND).toContain(new URL(DEMO_PORTAL_URL).host);
    expect(normalisePortalUrl(DEMO_PORTAL_URL)).toBe(DEMO_PORTAL_URL);
  });

  it("fills the address and the admin, never a password", () => {
    expect(demoConnectInitial()).toEqual({ mode: "signin", portal: DEMO_PORTAL_URL, email: DEMO_ADMIN_EMAIL, password: "" });
  });

  it("knows an account on the demo portal, however its address was written", () => {
    expect(connectedToDemo([])).toBe(false);
    expect(connectedToDemo([{ portalUrl: "https://acme.mini.host" }])).toBe(false);
    expect(connectedToDemo([{ portalUrl: "http://127.0.0.1:7421/" }])).toBe(true);
    expect(connectedToDemo([{ portalUrl: "127.0.0.1:7421" }])).toBe(true);
    expect(connectedToDemo([{ portalUrl: "http://127.0.0.1:7420" }])).toBe(false);
  });

  it("is found by Settings search", () => {
    expect(SECTION_KEYWORDS.accounts).toContain("Try the demo");
    expect(ROW_IDS.accounts?.["try the demo"]).toBe("demo-org");
    expect(ROW_IDS.accounts?.["demo portal"]).toBe("demo-org");
  });
});

describe("the demo row in Settings › Accounts", () => {
  it("shows the command with a copy button and asks to sign in", async () => {
    const onConnect = vi.fn();
    await mount(h(DemoOrg, { connected: false, onConnect }));
    expect(document.querySelector('[data-setting="demo-org"]')?.textContent).toContain("prints a password for each demo account once");
    const cmd = document.querySelector('[data-testid="demo-org-command"]');
    expect(cmd?.textContent).toContain(DEMO_COMMAND);
    expect([...(cmd?.querySelectorAll("button") ?? [])].some((b) => b.textContent?.includes("Copy"))).toBe(true);
    const go = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Sign in to the demo");
    await act(() => { go?.click(); });
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it("waits in a closed fold that a search jump opens, and stands open once signed in", async () => {
    await mount(h(DemoOrg, { connected: false, onConnect: vi.fn() }));
    const fold = () => document.querySelector<HTMLDetailsElement>('details[data-more="demo-org"]');
    expect(fold()?.open).toBe(false);
    await act(() => { expect(focusSetting("demo-org")).toBe(true); });
    expect(fold()?.open).toBe(true);
    await act(() => { if (root) render(null, root); });
    await mount(h(DemoOrg, { connected: true, onConnect: vi.fn() }));
    expect(fold()?.open).toBe(true);
  });

  it("once signed in, points at the workspace switcher instead", async () => {
    await mount(h(DemoOrg, { connected: true, onConnect: vi.fn() }));
    const row = document.querySelector('[data-setting="demo-org"]');
    expect(row?.textContent).toContain("Acme › Engineering › Mini 1.4");
    expect(row?.textContent).toContain("Connected");
    expect(document.querySelector('[data-testid="demo-org-command"]')).toBeNull();
    expect([...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Sign in to the demo")).toBe(false);
  });

  it("opens the usual sign-in filled in for the demo admin, with the password left to the person", async () => {
    await mount(h(ConnectDialog, { onClose: vi.fn(), onDone: vi.fn(), initial: demoConnectInitial() }));
    expect(document.querySelector<HTMLInputElement>('input[name="portal"]')?.value).toBe(DEMO_PORTAL_URL);
    expect(document.querySelector<HTMLInputElement>('input[name="email"]')?.value).toBe(DEMO_ADMIN_EMAIL);
    expect(document.querySelector<HTMLInputElement>('input[name="password"]')?.value).toBe("");
    expect([...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Sign in")).toBe(true);
  });
});
