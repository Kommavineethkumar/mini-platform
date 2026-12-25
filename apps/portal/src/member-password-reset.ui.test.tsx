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

it("asks first, then shows the one-time code once", async () => {
  issue.mockResolvedValue({ code: "ABCD-EFGH", expiresAt: Date.now() + 86_400_000, email: "bob@acme.test" });
  await mount();
  expect(issue).not.toHaveBeenCalled();
  expect(view().textContent).toContain("Reset the password for Bob?");
  await act(async () => { click("Make reset code"); });
  await vi.waitFor(() => expect(view().querySelector("[data-testid=reset-code]")?.textContent).toBe("ABCD-EFGH"));
  expect(issue).toHaveBeenCalledWith("org_a", "usr_bob");
  expect(view().textContent).toContain("Forgot password");
  expect(view().textContent).toContain("bob@acme.test");
});

it("shows the portal's refusal in plain words and keeps the dialog open", async () => {
  issue.mockRejectedValue(new PortalError("forbidden", "This person also belongs to another organisation. Ask the portal operator to reset their password.", 403));
  const onClose = await mount();
  await act(async () => { click("Make reset code"); });
  await vi.waitFor(() => expect(view().querySelector("[role=alert]")?.textContent).toContain("another organisation"));
  expect(view().querySelector("[data-testid=reset-code]")).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

it("says a gone member is gone", async () => {
  issue.mockRejectedValue(new PortalError("not_found", "Member not found.", 404));
  await mount();
  await act(async () => { click("Make reset code"); });
  await vi.waitFor(() => expect(view().querySelector("[role=alert]")?.textContent).toBe("This person is no longer an active member."));
});
