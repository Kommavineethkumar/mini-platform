// @vitest-environment happy-dom
// Settings › Accounts › More: change the portal password while signed in, and sign out everywhere else.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { AccountNode } from "@mini/types";
import { AccountMore } from "../settings/Accounts";
import { canChangeSessions, passwordChangeError, passwordDoneText, signedOutElsewhereText, validatePasswordChange } from "../settings/accountsLogic";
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
const input = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
const fill = async (name: string, value: string) => {
  const el = input(name);
  if (!el) throw new Error(`Missing ${name}`);
  await act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const fillAll = async (current: string, next: string, again = next) => { await fill("currentPassword", current); await fill("newPassword", next); await fill("newPasswordAgain", again); };
const refusal = (status: number, code: string, message: string, detail?: unknown) => new HostError(status, { code, message, detail } as never);

describe("Accounts › More", () => {
  it("keeps both actions behind a closed More, in plain words, and search opens them", async () => {
    await open();
    const more = document.querySelector("details.set-disc") as HTMLDetailsElement;
    expect(more.open).toBe(false);
    expect(more.querySelector("summary")?.textContent).toBe("More");
    expect(more.querySelector('[data-setting="account-password"]')?.textContent).toContain("Change password");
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

describe("change password", () => {
  it("asks for the current password and the new one twice, all hidden as typed", async () => {
    await open();
    await click("Change password…");
    for (const name of ["currentPassword", "newPassword", "newPasswordAgain"]) expect(input(name)?.type).toBe("password");
    expect(document.body.textContent).toContain("This computer stays signed in");
  });

  it("sends nothing until the form is right", async () => {
    const portal = vi.spyOn(api, "portal").mockResolvedValue({ ok: true, sessionsRevoked: 0 });
    await open();
    await click("Change password…");
    await click("Change password");
    expect(document.body.textContent).toContain("Enter your current password.");
    await fillAll("correct horse", "short");
    await click("Change password");
    expect(document.body.textContent).toContain("Use at least 8 characters.");
    await fillAll("correct horse", "battery staple", "battery stapel");
    await click("Change password");
    expect(document.body.textContent).toContain("The two new passwords do not match.");
    await fillAll("correct horse", "correct horse");
    await click("Change password");
    expect(document.body.textContent).toContain("Choose a new password that is different from the current one.");
    expect(portal).not.toHaveBeenCalled();
  });

  it("sends both passwords to this account's portal, then closes and says what happened", async () => {
    const portal = vi.spyOn(api, "portal").mockResolvedValue({ ok: true, sessionsRevoked: 2 });
    await open();
    await click("Change password…");
    await fillAll("correct horse", "battery staple");
    await click("Change password");
    expect(portal).toHaveBeenCalledTimes(1);
    expect(portal).toHaveBeenCalledWith("acct_a", "POST", "me/password", { currentPassword: "correct horse", newPassword: "battery staple" });
    expect(input("currentPassword")).toBeNull();
    expect(toast).toHaveBeenCalledWith("Password changed. Signed out in 2 other places.");
  });

  it("a wrong current password keeps the form open, points at the field and says nothing changed", async () => {
    vi.spyOn(api, "portal").mockRejectedValue(refusal(403, "forbidden", "The current password is not right.", { code: "wrong_password", field: "currentPassword" }));
    await open();
    await click("Change password…");
    await fillAll("not my password", "battery staple");
    await click("Change password");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("The current password is not right. Your password was not changed.");
    expect(input("currentPassword")?.getAttribute("aria-invalid")).toBe("true");
    expect(input("newPassword")?.value).toBe("battery staple");
    expect(toast).not.toHaveBeenCalled();
  });

  it("a new password the portal finds too weak points at the new password", async () => {
    vi.spyOn(api, "portal").mockRejectedValue(refusal(400, "invalid_input", "Password must be at least 8 characters."));
    await open();
    await click("Change password…");
    await fillAll("correct horse", "battery staple");
    await click("Change password");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Password must be at least 8 characters. Your password was not changed.");
    expect(input("newPassword")?.getAttribute("aria-invalid")).toBe("true");
  });

  it("an ended session says to sign in again, not that Mini lost its host", async () => {
    vi.spyOn(api, "portal").mockRejectedValue(refusal(401, "unauthenticated", "Sign in again: your session is missing or expired."));
    await open();
    await click("Change password…");
    await fillAll("correct horse", "battery staple");
    await click("Change password");
    const said = document.querySelector('[role="alert"]')?.textContent ?? "";
    expect(said).toBe("This computer is signed out of the portal. Your password was not changed. Sign in to the portal again, then change it.");
    expect(said).not.toMatch(/host|Reload/);
  });

  it("is honest when the answer never arrived", () => {
    expect(passwordChangeError(new TypeError("Failed to fetch")).message).toBe("Mini could not reach the portal, so it cannot tell whether the password changed. Try again. If your current password is then refused, the new one is already in place.");
    expect(passwordChangeError(refusal(429, "rate_limited", "Too many attempts. Try again in 12 seconds.", { retryAfterSec: 12 })).message).toBe("Too many attempts. Wait 12 seconds, then try again. Your password was not changed.");
    expect(passwordChangeError(refusal(400, "invalid_input", "x", { code: "no_local_password" }))).toEqual({ message: "This account signs in through your organisation, so it has no password to change here." });
  });

  it("does not send twice while the first try is still out", async () => {
    let finish!: (v: unknown) => void;
    const portal = vi.spyOn(api, "portal").mockReturnValue(new Promise((r) => { finish = r; }));
    await open();
    await click("Change password…");
    await fillAll("correct horse", "battery staple");
    await click("Change password");
    await act(() => { input("newPasswordAgain")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(portal).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ ok: true, sessionsRevoked: 0 }); await Promise.resolve(); });
    expect(toast).toHaveBeenCalledWith("Password changed.");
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
    expect(passwordDoneText(0)).toBe("Password changed.");
    expect(passwordDoneText(undefined)).toBe("Password changed.");
  });

  it("validates like the portal: eight characters, counted as characters", () => {
    expect(validatePasswordChange({ current: "old password", next: "ñandúes8", again: "ñandúes8" })).toEqual({});
    expect(validatePasswordChange({ current: "old password", next: "1234567", again: "1234567" }).next).toBe("Use at least 8 characters.");
    expect(validatePasswordChange({ current: "old password", next: "x".repeat(257), again: "x".repeat(257) }).next).toBe("Use 256 characters or fewer.");
  });
});
