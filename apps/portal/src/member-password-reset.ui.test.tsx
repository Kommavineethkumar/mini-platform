// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { MemberPasswordResetDialog, canResetPasswords } from "./sections/MemberPasswordReset";
import { PortalError } from "./host";
import type { Member } from "./types";

const { issue } = vi.hoisted(() => ({ issue: vi.fn() }));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), issueMemberPasswordReset: issue }));

const member = { userId: "usr_bob", name: "Bob", email: "bob@acme.test", role: "member", status: "active" } as Member;
let mounted: HTMLElement | undefined;
const view = (): HTMLElement => {
  if (!mounted) throw new Error("Dialog is not mounted");
  return mounted;
};
const click = (text: string) => {
  const found = [...view().querySelectorAll("button")].find(b => b.textContent?.trim() === text);
  if (!found) throw new Error(`No "${text}" button`);
  found.click();
};
const input = (name: string) => view().querySelector<HTMLInputElement>(`input[name=${name}]`);
const type = async (name: string, value: string) => {
  const el = input(name);
  if (!el) throw new Error(`No "${name}" field`);
  await act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const alertText = () => [...view().querySelectorAll("[role=alert]")].map(a => a.textContent).join(" ");
const mount = async (onClose = vi.fn()) => {
  const el = document.body.appendChild(document.createElement("div"));
  mounted = el;
  await act(() => render(h(MemberPasswordResetDialog, { org: "org_a", member, onClose }), el));
  return onClose;
};
afterEach(() => { if (mounted) { render(null, mounted); mounted.remove(); mounted = undefined; } issue.mockReset(); });

it("only owners and the portal operator see the action", () => {
  expect(canResetPasswords("owner", false)).toBe(true);
  expect(canResetPasswords("admin", true)).toBe(true);
  expect(canResetPasswords("admin", false)).toBe(false);
  expect(canResetPasswords("member", false)).toBe(false);
});

it("asks for the owner's own password, then shows the one-time code once", async () => {
  issue.mockResolvedValue({ code: "ABCD-EFGH", expiresAt: Date.now() + 86_400_000, email: "bob@acme.test" });
  await mount();
  expect(view().textContent).toContain("Reset the password for Bob?");
  expect(input("password")?.type).toBe("password");
  expect(input("code"), "the code field is not shown until the portal asks for it").toBeNull();
  await act(async () => { click("Make reset code"); });
  expect(issue, "nothing is sent without a password").not.toHaveBeenCalled();
  expect(alertText()).toContain("Enter your password.");
  await type("password", "correct horse");
  await act(async () => { click("Make reset code"); });
  await vi.waitFor(() => expect(view().querySelector("[data-testid=reset-code]")?.textContent).toBe("ABCD-EFGH"));
  expect(issue).toHaveBeenCalledWith("org_a", "usr_bob", { password: "correct horse" });
  expect(view().textContent).toContain("Forgot password");
  expect(view().textContent).toContain("bob@acme.test");
  expect(view().textContent).not.toContain("correct horse");
  expect(input("password"), "the password field is gone with the code on screen").toBeNull();
});

it("says a wrong password is wrong and that no code was made", async () => {
  issue.mockRejectedValue(new PortalError("forbidden", "The password is not right.", 403, { code: "wrong_password", field: "password" }));
  const onClose = await mount();
  await type("password", "not it");
  await act(async () => { click("Make reset code"); });
  await vi.waitFor(() => expect(alertText()).toBe("That password is not right. No code was made."));
  expect(input("password")?.getAttribute("aria-invalid")).toBe("true");
  expect(view().querySelector("[data-testid=reset-code]")).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

it("asks an owner with two-step sign-in for their code as a second step", async () => {
  issue.mockRejectedValueOnce(new PortalError("forbidden", "Enter the 6-digit code from your authenticator app.", 403, { code: "two_step_required", field: "code" }));
  await mount();
  await type("password", "correct horse");
  await act(async () => { click("Make reset code"); });
  await vi.waitFor(() => expect(input("code")).not.toBeNull());
  expect(alertText()).toContain("6-digit code from your authenticator app");
  await act(async () => { click("Make reset code"); });
  expect(issue, "nothing is sent without the code").toHaveBeenCalledTimes(1);
  issue.mockRejectedValueOnce(new PortalError("forbidden", "That code is not right.", 403, { code: "two_step_invalid", field: "code" }));
  await type("code", "111 111");
  await act(async () => { click("Make reset code"); });
  await vi.waitFor(() => expect(alertText()).toContain("That code is not right."));
  expect(issue).toHaveBeenLastCalledWith("org_a", "usr_bob", { password: "correct horse", code: "111 111" });
  issue.mockResolvedValueOnce({ code: "ABCD-EFGH", expiresAt: Date.now() + 86_400_000, email: "bob@acme.test" });
  await type("code", "123456");
  await act(async () => { click("Make reset code"); });
  await vi.waitFor(() => expect(view().querySelector("[data-testid=reset-code]")?.textContent).toBe("ABCD-EFGH"));
  expect(issue).toHaveBeenLastCalledWith("org_a", "usr_bob", { password: "correct horse", code: "123456" });
});

it("says to wait when there were too many tries", async () => {
  issue.mockRejectedValue(new PortalError("rate_limited", "Too many requests.", 429));
  await mount();
  await type("password", "correct horse");
  await act(async () => { click("Make reset code"); });
  await vi.waitFor(() => expect(alertText()).toContain("Too many tries. Wait a minute"));
});

it("shows the portal's refusal in plain words and keeps the dialog open", async () => {
  issue.mockRejectedValue(new PortalError("forbidden", "This person also belongs to another organization. Ask the portal operator to reset their password.", 403));
  const onClose = await mount();
  await type("password", "correct horse");
  await act(async () => { click("Make reset code"); });
  await vi.waitFor(() => expect(alertText()).toContain("another organization"));
  expect(view().querySelector("[data-testid=reset-code]")).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

it("says a gone member is gone", async () => {
  issue.mockRejectedValue(new PortalError("not_found", "Member not found.", 404));
  await mount();
  await type("password", "correct horse");
  await act(async () => { click("Make reset code"); });
  await vi.waitFor(() => expect(alertText()).toBe("This person is no longer an active member."));
});
