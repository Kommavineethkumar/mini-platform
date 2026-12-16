// @vitest-environment happy-dom
// Change password (Settings › Accounts): the person changes their portal password through the host; the portal signs out
// their other sessions and this computer stays signed in. Wrong current passwords are named as such, not as a lost session.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { HostError, api } from "../../api/client";
import { ChangePasswordDialog } from "./Accounts";
import { passwordChangedText, validatePasswordChange } from "./accountsLogic";
import { changePasswordError } from "../common/errors";
import { ROW_IDS, SECTION_KEYWORDS } from "./search";

let root: HTMLDivElement | undefined;
afterEach(() => { if (root) render(null, root); root?.remove(); root = undefined; document.body.innerHTML = ""; vi.restoreAllMocks(); });

async function mount(node: ComponentChild) {
  root = document.createElement("div");
  document.body.appendChild(root);
  const r = root;
  await act(() => { render(node, r); });
}

function input(name: string): HTMLInputElement {
  const el = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  if (!el) throw new Error(`no input named ${name}`);
  return el;
}
async function type(name: string, value: string) {
  await act(() => { const el = input(name); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
}
function button(text: string): HTMLButtonElement {
  const el = [...document.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!el) throw new Error(`no button "${text}"`);
  return el;
}
async function click(text: string) { await act(async () => { button(text).click(); await Promise.resolve(); }); }

describe("checking a password change before it is sent", () => {
  it("asks for the current password and a long enough new one", () => {
    expect(validatePasswordChange({ current: "", next: "short", confirm: "short" })).toEqual({ current: "Enter your current password.", next: "Use at least 8 characters." });
  });
  it("refuses a too-long password, the same password, and a mismatch", () => {
    expect(validatePasswordChange({ current: "a", next: "x".repeat(257), confirm: "" }).next).toBe("Use at most 256 characters.");
    expect(validatePasswordChange({ current: "correct horse", next: "correct horse", confirm: "correct horse" }).next).toMatch(/different/);
    expect(validatePasswordChange({ current: "a", next: "battery staple", confirm: "battery stapl" })).toEqual({ confirm: "The two new passwords do not match." });
  });
  it("lets a good change through", () => {
    expect(validatePasswordChange({ current: "correct horse", next: "battery staple", confirm: "battery staple" })).toEqual({});
  });
});

describe("the words after and around a change", () => {
  it("says how many other sessions were signed out", () => {
    expect(passwordChangedText(0)).toBe("Password changed.");
    expect(passwordChangedText(1)).toBe("Password changed. Signed out 1 other session.");
    expect(passwordChangedText(3)).toBe("Password changed. Signed out 3 other sessions.");
  });
  it("names a portal 401 as a wrong current password", () => {
    const e = new HostError(401, { code: "unauthenticated", message: "Your current password is incorrect.", detail: { portalStatus: 401 } } as never);
    expect(changePasswordError(e)).toBe("Your current password is not right. Check it and try again.");
  });
  it("passes the portal's own reason for a refused new password", () => {
    const e = new HostError(400, { code: "invalid", message: "Password must be at least 8 characters.", detail: { portalStatus: 400 } } as never);
    expect(changePasswordError(e)).toBe("Password must be at least 8 characters.");
  });
  it("is found by Settings search", () => {
    expect(SECTION_KEYWORDS.accounts).toContain("Change password");
    expect(ROW_IDS.accounts?.["change password"]).toBe("account-password");
  });
});

describe("the change password dialog", () => {
  it("sends nothing until the form is right, then changes and reports", async () => {
    const call = vi.spyOn(api, "changeAccountPassword").mockResolvedValue({ ok: true, otherSessionsRevoked: 2 });
    const onDone = vi.fn();
    await mount(h(ChangePasswordDialog, { accountId: "acct 1", onClose: () => {}, onDone }));
    await click("Change password");
    expect(call).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Enter your current password.");
    await type("currentPassword", "correct horse");
    await type("newPassword", "battery staple");
    await type("confirmPassword", "battery staple");
    await click("Change password");
    await act(async () => { await Promise.resolve(); });
    expect(call).toHaveBeenCalledWith("acct 1", "correct horse", "battery staple");
    expect(onDone).toHaveBeenCalledWith("Password changed. Signed out 2 other sessions.");
  });

  it("keeps the dialog open and says the current password is wrong", async () => {
    vi.spyOn(api, "changeAccountPassword").mockRejectedValue(new HostError(401, { code: "unauthenticated", message: "x", detail: { portalStatus: 401 } } as never));
    const onDone = vi.fn();
    await mount(h(ChangePasswordDialog, { accountId: "a", onClose: () => {}, onDone }));
    await type("currentPassword", "wrong one");
    await type("newPassword", "battery staple");
    await type("confirmPassword", "battery staple");
    await click("Change password");
    await act(async () => { await Promise.resolve(); });
    expect(onDone).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Your current password is not right.");
  });
});
