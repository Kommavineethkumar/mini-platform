// @vitest-environment happy-dom
// Settings › Accounts › More: sign out everywhere else. Changing the password is the Password row (changePassword.ui.test.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { AccountNode } from "@mini/types";
import { AccountMore } from "../settings/Accounts";
import { canChangeSessions, signedOutElsewhereText } from "../settings/accountsLogic";
import { ROW_IDS } from "../settings/search";
import { HostError, api } from "../../api/client";

let root: HTMLDivElement | undefined;
afterEach(() => { if (root) render(null, root); root?.remove(); root = undefined; document.body.innerHTML = ""; vi.restoreAllMocks(); });

const acct = (over: Partial<AccountNode> = {}): AccountNode => ({ id: "acct_a", portalUrl: "https://portal.example.test", user: { id: "u1", name: "Ann", email: "ann@example.test" }, status: "online", orgs: [], ...over } as AccountNode);
const toast = vi.fn();

async function open(a: AccountNode = acct()) {
  toast.mockClear();
  root = document.createElement("div");
  document.body.appendChild(root);
  const r = root;
  await act(() => { render(h(AccountMore, { acct: a, first: true, toast }), r); });
}
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLElement | undefined;
const click = async (label: string) => { const b = button(label); if (!b) throw new Error(`No button "${label}"`); await act(async () => { b.click(); await Promise.resolve(); await Promise.resolve(); }); };
const refusal = (status: number, code: string, message: string, detail?: unknown) => new HostError(status, { code, message, detail } as never);

describe("Accounts › More", () => {
  it("keeps the action behind a closed More, in plain words, and search opens it", async () => {
    await open();
    const more = document.querySelector("details.set-disc") as HTMLDetailsElement;
    expect(more.open).toBe(false);
    expect(more.querySelector("summary")?.textContent).toBe("More");
    // Changing the password is main's Password row on the card, not a second entry in here.
    expect(more.querySelector('[data-setting="account-password"]')).toBeNull();
    expect(more.querySelector('[data-setting="account-sessions"]')?.textContent).toContain("Sign out everywhere else");
    expect(ROW_IDS.accounts?.["change password"]).toBe("account-password");
    expect(ROW_IDS.accounts?.["sign out everywhere else"]).toBe("account-sessions");
  });

  it("is not offered for the account Mini manages itself, or one that is signed out or waiting", () => {
    expect(canChangeSessions(acct())).toBe(true);
    expect(canChangeSessions(acct({ status: "connected" }))).toBe(true);
    expect(canChangeSessions(acct({ id: "acct_personal" }))).toBe(false);
    expect(canChangeSessions(acct({ status: "signed_out" }))).toBe(false);
    expect(canChangeSessions(acct({ status: "pending_approval" }))).toBe(false);
  });

  it("renders nothing when it is not offered", async () => {
    await open(acct({ status: "signed_out" }));
    expect(document.querySelector("details")).toBeNull();
  });
});

describe("sign out everywhere else", () => {
  it("asks first, then signs out the other sessions of this account and says how many", async () => {
    const portal = vi.spyOn(api, "portal").mockResolvedValue({ ok: true, sessionsRevoked: 1 });
    await open();
    await click("Sign out everywhere else…");
    expect(portal).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("This computer stays signed in");
    await click("Sign out everywhere else");
    expect(portal).toHaveBeenCalledWith("acct_a", "POST", "me/sessions/revoke-others", {});
    expect(toast).toHaveBeenCalledWith("Signed out in 1 other place.");
    expect(button("Sign out everywhere else")).toBeUndefined();
  });

  it("Cancel sends nothing", async () => {
    const portal = vi.spyOn(api, "portal").mockResolvedValue({ ok: true, sessionsRevoked: 1 });
    await open();
    await click("Sign out everywhere else…");
    await click("Cancel");
    expect(portal).not.toHaveBeenCalled();
    expect(button("Sign out everywhere else")).toBeUndefined();
  });

  it("a refusal stays in the dialog in plain words", async () => {
    vi.spyOn(api, "portal").mockRejectedValue(refusal(401, "unauthenticated", "Sign in again: your session is missing or expired."));
    await open();
    await click("Sign out everywhere else…");
    await click("Sign out everywhere else");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("This computer is signed out of the portal. Nothing was changed. Sign in to the portal again, then try again.");
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("the words", () => {
  it("counts the other places", () => {
    expect(signedOutElsewhereText(0)).toBe("You were not signed in anywhere else.");
    expect(signedOutElsewhereText(1)).toBe("Signed out in 1 other place.");
    expect(signedOutElsewhereText(3)).toBe("Signed out in 3 other places.");
    expect(signedOutElsewhereText(undefined)).toBe("Signed out everywhere else.");
  });
});
