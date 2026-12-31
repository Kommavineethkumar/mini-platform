// @vitest-environment happy-dom
// Settings › Accounts for someone new to it: one way in when there is no account; with one, who you are first, the organisation's
// own decisions on one line, and leaving behind More.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { AccountNode, ContextsTree } from "@mini/types";
import { api } from "../../api/client";
import { contexts, eventTaps } from "../../state/store";
import { must } from "../../testSupport";
import { Accounts } from "./Accounts";
import { focusSetting } from "./SettingsUi";

let root: HTMLElement;
const account = (over: Partial<AccountNode> = {}): AccountNode => ({
  id: "acct_a", status: "connected", portalUrl: "https://studio.example.test", user: { id: "u1", name: "Sam", email: "sam@studio.example.test" },
  orgs: [{ id: "acct_a/org_a", name: "Studio", role: "member", workspaces: [{ id: "acct_a/ws_a", name: "Planning", role: "member", projects: [] }] }], ...over,
});
const mount = async (accounts: AccountNode[]) => {
  const tree = { active: { account: "acct_personal", org: "org_personal", workspace: "ws_personal" }, local: [], accounts } as unknown as ContextsTree;
  contexts.value = tree;
  await act(async () => render(h(Accounts, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root));
  await vi.waitFor(() => expect(root.querySelector('[data-setting="connect-portal"]')).not.toBeNull());
};
const row = (id: string) => must(root.querySelector<HTMLElement>(`[data-setting="${id}"]`), id);
const cards = () => [...root.querySelectorAll(".set-group")].map((g) => g.getAttribute("data-setting"));

beforeEach(() => {
  vi.spyOn(api, "rules").mockResolvedValue([{ source: "org" }, { source: "org" }] as never);
  vi.spyOn(api, "portal").mockResolvedValue({} as never);
  vi.spyOn(api, "policyIn").mockResolvedValue({ org: "acct_a/org_a", role: "member", policy: {} } as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); contexts.value = null; vi.restoreAllMocks(); });

describe("Accounts and organisations", () => {
  it("with no account has one button to join, in the card that says it is just you", async () => {
    await mount([]);
    expect(row("no-accounts").textContent).toContain("Just you, on this computer");
    expect([...root.querySelectorAll("button.primary")].map((b) => b.textContent)).toEqual(["Join an organisation"]);
    expect([...root.querySelectorAll("button")].filter((b) => b.textContent === "Join an organisation")).toHaveLength(1);
  });

  it("says who you are first, and joining another comes after", async () => {
    await mount([account()]);
    expect(cards().slice(0, 2)).toEqual(["account", "connect-portal-group"]);
    expect(row("account-status").textContent).toContain("sam@studio.example.test");
    expect(row("account-status").querySelector("button")).toBeNull();
  });

  it("puts what the organisation decides on one line, with the number of rules", async () => {
    await mount([account()]);
    await vi.waitFor(() => expect(row("org-decides").textContent).toContain("Agent rules (2 now)"));
    expect(row("org-decides").textContent).toContain("Your organisation decides these");
    expect(row("org-decides").textContent).toContain("audit log");
    expect(root.textContent).not.toContain("Set by Studio");
  });

  it("says what the organisation lets the agent do, also with no rules, and again when that changes", async () => {
    vi.mocked(api.rules).mockResolvedValue([]);
    vi.mocked(api.policyIn).mockResolvedValue({ org: "acct_a/org_a", role: "member", policy: { agent: { allowFull: false, domains: ["shop.example"] } } } as never);
    await mount([account()]);
    await vi.waitFor(() => expect(row("org-decides").textContent).toContain("The agent asks before it changes anything. On websites it may act only on shop.example."));
    expect(api.policyIn).toHaveBeenCalledWith({ account: "acct_a", org: "acct_a/org_a", workspace: "acct_a/ws_a" });
    vi.mocked(api.policyIn).mockResolvedValue({ org: "acct_a/org_a", role: "member", policy: {} } as never);
    await act(async () => { for (const tap of [...eventTaps]) tap({ type: "policy.changed", at: 0 } as never); });
    await vi.waitFor(() => expect(row("org-decides").textContent).not.toContain("shop.example"));
  });

  it("names the organisation when there are several", async () => {
    const [studio] = account().orgs;
    vi.mocked(api.policyIn).mockImplementation(async (c) => ({ org: c.org, role: "member", policy: c.org === "acct_a/org_b" ? { agent: { allowFull: false, allowAsk: false } } : {} }) as never);
    await mount([account({ orgs: [must(studio), { ...must(studio), id: "acct_a/org_b", name: "Bakery" }] })]);
    await vi.waitFor(() => expect(row("org-decides").textContent).toContain("Bakery: The agent may only look, not change anything."));
    expect(row("org-decides").textContent).not.toContain("Studio:");
  });

  it("keeps leaving behind More, asks first, and a jump from search opens it", async () => {
    await mount([account()]);
    const more = must(row("account-leave").closest("details"), "More");
    expect(more.open).toBe(false);
    act(() => { focusSetting("account-leave", root); });
    expect(more.open).toBe(true);
    await act(async () => { must(row("account-leave").querySelector("button"), "Leave").click(); });
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]')?.textContent).toContain("Leave studio.example.test?");
  });

  it("gives a signed-out account one button, which asks only for the password", async () => {
    await mount([account({ status: "signed_out" })]);
    expect(row("account-status").textContent).toContain("Signed out");
    const inSight = [...row("account").querySelectorAll("button")].filter((b) => !b.closest("details") && !b.classList.contains("set-help-btn"));
    expect(inSight.map((b) => b.textContent)).toEqual(["Sign in again"]);
    expect(row("account-leave").closest("details")?.open).toBe(false);
    expect(root.querySelector('[data-setting="account-sessions"]')).toBeNull();
    await act(async () => { must(inSight[0]).click(); });
    const dialog = must(document.querySelector('[role="dialog"]'));
    const value = (name: string) => dialog.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value;
    expect(dialog.textContent).toContain("Sign in again");
    expect([value("portal"), value("email"), value("password")]).toEqual(["https://studio.example.test", "sam@studio.example.test", ""]);
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("name")).toBe("password"));
  });

  it("opens More by itself for an account waiting for approval, so the way out is in sight", async () => {
    await mount([account({ status: "pending_approval" })]);
    expect(row("account-leave").closest("details")?.open).toBe(true);
  });
});
