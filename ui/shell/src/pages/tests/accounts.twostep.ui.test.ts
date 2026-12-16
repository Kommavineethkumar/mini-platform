// @vitest-environment happy-dom
// Settings › Accounts: two-step sign-in (set up, sign in, turn off, recovery codes) and signing one device out.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import type { AccountNode } from "@mini/types";
import { AccountMore, ConnectDialog } from "../settings/Accounts";
import { codeProblem, connectBody, deviceRows, deviceSignOutError, groupKey, recoveryCodesText, twoStepAsk, twoStepError, twoStepStatus, validateSignIn, type ConnectForm } from "../settings/accountsLogic";
import { ROW_IDS } from "../settings/search";
import { HostError, api } from "../../api/client";

let root: HTMLDivElement | undefined;
afterEach(() => { if (root) render(null, root); root?.remove(); root = undefined; document.body.innerHTML = ""; vi.restoreAllMocks(); });

const acct = (over: Partial<AccountNode> = {}): AccountNode => ({ id: "acct_a", portalUrl: "https://portal.example.test", user: { id: "u1", name: "Ann", email: "ann@example.test" }, status: "online", orgs: [], ...over } as AccountNode);
const toast = vi.fn();
const refusal = (status: number, code: string, message: string, detail?: unknown) => new HostError(status, { code, message, detail } as never);
const settle = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };

async function mount(node: ComponentChild) {
  toast.mockClear();
  root = document.createElement("div");
  document.body.appendChild(root);
  const r = root;
  await act(() => { render(node, r); });
  await settle();
}
const openMore = () => mount(h(AccountMore, { acct: acct(), first: true, toast }));
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLElement | undefined;
const click = async (label: string) => { const b = button(label); if (!b) throw new Error(`No button "${label}"`); await act(async () => { b.click(); }); await settle(); };
const input = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
const fill = async (name: string, value: string) => {
  const el = input(name);
  if (!el) throw new Error(`Missing ${name}`);
  await act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
};
/** The dialog's main button ("Sign in" is also the name of a way to connect, so the label alone is not enough). */
const submit = async () => { const b = document.querySelector("button.btn.primary") as HTMLElement | null; if (!b) throw new Error("No main button"); await act(async () => { b.click(); }); await settle(); };
const alertText = () => document.querySelector('[role="alert"]')?.textContent;
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const CODES = ["ABCD-EFGH-JKLM-NPQR", "STUV-WXYZ-2345-6789"];

/** A portal that answers by path. */
function portal(routes: Record<string, unknown>) {
  return vi.spyOn(api, "portal").mockImplementation(async (_a: string, method: string, path: string) => {
    const hit = routes[`${method} ${path}`];
    if (hit === undefined) throw new Error(`unexpected ${method} ${path}`);
    if (hit instanceof Error) throw hit;
    return hit as never;
  });
}

describe("Accounts › More: sign-in safety rows", () => {
  it("keeps two-step sign-in and devices behind More, in plain words, inside the card budget, and search opens them", async () => {
    await openMore();
    const more = document.querySelector("details.set-disc") as HTMLDetailsElement;
    expect(more.open).toBe(false);
    expect(more.querySelector('[data-setting="account-two-step"]')?.textContent).toContain("Two-step sign-in");
    expect(more.querySelector('[data-setting="account-devices"]')?.textContent).toContain("Your devices");
    expect(more.querySelectorAll("[data-setting]").length).toBeLessThanOrEqual(6);
    expect(more.textContent).not.toMatch(/TOTP|2FA|MFA|token|revoke/i);
    expect(ROW_IDS.accounts?.["two-step sign-in"]).toBe("account-two-step");
    expect(ROW_IDS.accounts?.["2fa"]).toBe("account-two-step");
    expect(ROW_IDS.accounts?.["your devices"]).toBe("account-devices");
  });
});

describe("turning two-step sign-in on", () => {
  it("asks for the password, shows the setup key once, confirms a code, then shows the recovery codes once", async () => {
    const calls = portal({
      "GET me/two-step": { enabled: false, pending: false, recoveryCodesLeft: 0, available: true },
      "POST me/two-step/setup": { secret: SECRET, otpauthUri: "otpauth://totp/x" },
      "POST me/two-step/confirm": { ok: true, recoveryCodes: CODES },
    });
    await openMore();
    await click("Two-step sign-in…");
    expect(input("password")?.type).toBe("password");
    expect(document.body.textContent).toContain("Mini does not show a QR code yet.");
    await click("Continue");
    expect(document.body.textContent).toContain("Enter your password.");
    expect(calls).toHaveBeenCalledTimes(1);
    await fill("password", "correct horse");
    await click("Continue");
    expect(calls).toHaveBeenLastCalledWith("acct_a", "POST", "me/two-step/setup", { password: "correct horse" });
    expect(document.querySelector('[data-testid="two-step-key"]')?.textContent).toContain("GEZD GNBV GY3T QOJQ");
    expect(input("password")).toBeNull();
    expect(document.body.textContent, "said before it happens").toContain("Turning it on signs you out on your other devices.");

    await fill("code", "12345");
    await click("Turn on");
    expect(document.body.textContent).toContain("The code is 6 digits.");
    await fill("code", "123 456");
    await click("Turn on");
    expect(calls).toHaveBeenLastCalledWith("acct_a", "POST", "me/two-step/confirm", { code: "123 456" });
    const shown = document.querySelector('[data-testid="recovery-codes"]')?.textContent ?? "";
    for (const c of CODES) expect(shown).toContain(c);
    expect(document.body.textContent).toContain("They are shown only now.");
    expect(document.body.textContent, "and after").toContain("Two-step sign-in is on. Your other devices were signed out and have to sign in again.");
    expect(document.body.textContent).not.toContain("GEZD");
    await click("I saved them");
    expect(toast).toHaveBeenCalledWith("Two-step sign-in is on.");
    expect(document.querySelector('[data-testid="recovery-codes"]')).toBeNull();
  });

  it("a wrong password or a wrong code keeps the step open and says nothing changed", async () => {
    const routes: Record<string, unknown> = {
      "GET me/two-step": { enabled: false, pending: false, recoveryCodesLeft: 0, available: true },
      "POST me/two-step/setup": refusal(403, "forbidden", "The password is not right.", { code: "wrong_password", field: "password" }),
    };
    portal(routes);
    await openMore();
    await click("Two-step sign-in…");
    await fill("password", "not my password");
    await click("Continue");
    expect(alertText()).toBe("The password is not right. Two-step sign-in is still off.");
    expect(input("password")?.getAttribute("aria-invalid")).toBe("true");
    routes["POST me/two-step/setup"] = { secret: SECRET };
    routes["POST me/two-step/confirm"] = refusal(403, "forbidden", "That code is not right.", { code: "two_step_invalid", field: "code" });
    await click("Continue");
    await fill("code", "000000");
    await click("Turn on");
    expect(alertText()).toBe("That code is not right. Use the newest code from your authenticator app. Two-step sign-in is still off.");
    expect(document.querySelector('[data-testid="two-step-key"]')).not.toBeNull();
    expect(toast).not.toHaveBeenCalled();
  });

  it("says plainly when the account signs in through the organisation, or the portal has no two-step sign-in", async () => {
    portal({ "GET me/two-step": { enabled: false, available: false } });
    await openMore();
    await click("Two-step sign-in…");
    expect(document.body.textContent).toContain("This account signs in through your organisation, so two-step sign-in is set up there.");
    expect(input("password")).toBeNull();
    expect(twoStepError(refusal(404, "not_found", "Not found"), "Nothing was changed.").message).toBe("This portal does not have two-step sign-in yet. Nothing was changed.");
    expect(twoStepError(new TypeError("Failed to fetch"), "x").message).toBe("Mini could not reach the portal, so it cannot tell whether this went through. Close this and open it again to see.");
    expect(twoStepError(refusal(429, "rate_limited", "x", { retryAfterSec: 40 }), "Two-step sign-in is still on.").message).toBe("Too many attempts. Wait 40 seconds, then try again. Two-step sign-in is still on.");
  });
});

describe("two-step sign-in that is on", () => {
  const on = { enabled: true, pending: false, recoveryCodesLeft: 2, available: true };

  it("shows how many recovery codes are left and turns off with the password and a code", async () => {
    const calls = portal({ "GET me/two-step": on, "POST me/two-step/disable": { ok: true } });
    await openMore();
    await click("Two-step sign-in…");
    expect(document.querySelector('[data-testid="recovery-left"]')?.textContent).toBe("2 recovery codes left. Make new ones soon.");
    await click("Turn off…");
    await click("Turn off two-step sign-in");
    expect(document.body.textContent).toContain("Enter your password.");
    expect(calls).toHaveBeenCalledTimes(1);
    await fill("password", "correct horse");
    await fill("code", "abcd-efgh-jklm-npqr");
    await click("Turn off two-step sign-in");
    expect(calls).toHaveBeenLastCalledWith("acct_a", "POST", "me/two-step/disable", { password: "correct horse", code: "abcd-efgh-jklm-npqr" });
    expect(toast).toHaveBeenCalledWith("Two-step sign-in is off. Your password alone signs in.");
  });

  it("a wrong code leaves it on and says so", async () => {
    portal({ "GET me/two-step": on, "POST me/two-step/disable": refusal(403, "forbidden", "x", { code: "two_step_invalid" }) });
    await openMore();
    await click("Two-step sign-in…");
    await click("Turn off…");
    await fill("password", "correct horse");
    await fill("code", "123456");
    await click("Turn off two-step sign-in");
    expect(alertText()).toBe("That code is not right. Use the newest code from your authenticator app. Two-step sign-in is still on.");
    expect(input("code")?.getAttribute("aria-invalid")).toBe("true");
    expect(toast).not.toHaveBeenCalled();
  });

  it("makes new recovery codes and shows them once", async () => {
    const calls = portal({ "GET me/two-step": on, "POST me/two-step/recovery-codes": { ok: true, recoveryCodes: CODES } });
    await openMore();
    await click("Two-step sign-in…");
    await click("New recovery codes…");
    await fill("password", "correct horse");
    await fill("code", "123456");
    await click("Make new codes");
    expect(calls).toHaveBeenLastCalledWith("acct_a", "POST", "me/two-step/recovery-codes", { password: "correct horse", code: "123456" });
    expect(document.body.textContent).toContain("These are your new recovery codes. The old ones no longer work.");
    expect(document.querySelector('[data-testid="recovery-codes"]')?.textContent).toContain(CODES[0]);
    await click("I saved them");
    expect(toast).toHaveBeenCalledWith("New recovery codes made.");
  });
});

describe("two-step logic", () => {
  it("reads the portal's status defensively and words the recovery codes left", () => {
    expect(twoStepStatus(undefined)).toEqual({ enabled: false, pending: false, recoveryCodesLeft: 0, available: true });
    expect(twoStepStatus({ enabled: true, recoveryCodesLeft: 7, available: true })).toEqual({ enabled: true, pending: false, recoveryCodesLeft: 7, available: true });
    expect(recoveryCodesText(10)).toBe("10 recovery codes left.");
    expect(recoveryCodesText(1)).toBe("1 recovery code left. Make new ones soon.");
    expect(recoveryCodesText(0)).toBe("You have no recovery codes left. Make new ones, so you can still sign in if you lose your authenticator app.");
    expect(groupKey(SECRET)).toBe("GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ");
  });

  it("knows a code from a recovery code before anything is sent", () => {
    expect(codeProblem("123456", false)).toBeUndefined();
    expect(codeProblem("123 456", false)).toBeUndefined();
    expect(codeProblem("", false)).toBe("Enter the 6-digit code from your authenticator app.");
    expect(codeProblem("12345", false)).toBe("The code is 6 digits.");
    expect(codeProblem("ABCD-EFGH-JKLM-NPQR", false)).toBe("The code is 6 digits.");
    expect(codeProblem("abcd efgh jklm npqr", true)).toBeUndefined();
    expect(codeProblem("abcd", true)).toBe("A code is 6 digits. A recovery code is 16 letters and digits.");
    expect(codeProblem(" ", true)).toBe("Enter a code from your authenticator app, or a recovery code.");
  });
});

describe("signing in to an account with two-step sign-in", () => {
  const form = (over: Partial<ConnectForm> = {}): ConnectForm => ({ mode: "signin", portal: "portal.example.test", email: "ann@example.test", password: "correct horse", name: "", invite: "", ...over });

  it("sends the code only for a sign-in, and only once there is one", () => {
    expect(connectBody(form())).toEqual({ portalUrl: "https://portal.example.test", email: "ann@example.test", password: "correct horse" });
    expect(connectBody(form({ twoStepCode: " 123456 " }))).toEqual({ portalUrl: "https://portal.example.test", email: "ann@example.test", password: "correct horse", twoStepCode: "123456" });
    expect(connectBody(form({ mode: "create", name: "Ann", twoStepCode: "123456" }))).not.toHaveProperty("twoStepCode");
    expect(connectBody(form({ mode: "recover", recoveryCode: "X", twoStepCode: "123456" }))).not.toHaveProperty("twoStepCode");
    expect(validateSignIn(form(), false)).toEqual({});
    expect(validateSignIn(form(), true).twoStepCode).toBe("Enter a code from your authenticator app, or a recovery code.");
    expect(validateSignIn(form({ twoStepCode: "123456" }), true)).toEqual({});
    expect(twoStepAsk(refusal(401, "unauthenticated", "x", { code: "two_step_required", portalStatus: 401 }))).toBe("required");
    expect(twoStepAsk(refusal(401, "unauthenticated", "x", { code: "two_step_invalid", portalStatus: 401 }))).toBe("invalid");
    expect(twoStepAsk(refusal(401, "unauthenticated", "Email or password is incorrect.", { portalStatus: 401 }))).toBeUndefined();
    expect(twoStepAsk(new TypeError("Failed to fetch"))).toBeUndefined();
  });

  it("asks for the code as a second step, keeps what was typed, and signs in with it", async () => {
    const done = vi.fn();
    const connect = vi.spyOn(api, "connectAccount")
      .mockRejectedValueOnce(refusal(401, "unauthenticated", "Enter the 6-digit code from your authenticator app.", { code: "two_step_required", portalStatus: 401 }))
      .mockRejectedValueOnce(refusal(401, "unauthenticated", "That code is not right.", { code: "two_step_invalid", portalStatus: 401 }))
      .mockResolvedValueOnce({ id: "acct_a" });
    await mount(h(ConnectDialog, { onClose: vi.fn(), onDone: done }));
    expect(input("twoStepCode")).toBeNull();
    await fill("portal", "https://portal.example.test");
    await fill("email", "ann@example.test");
    await fill("password", "correct horse");
    await submit();
    // Not an error: the password was right. The form now asks for the code and keeps the rest.
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect.mock.calls[0]?.[0]).toEqual({ portalUrl: "https://portal.example.test", email: "ann@example.test", password: "correct horse" });
    expect(alertText()).toBeUndefined();
    expect(input("twoStepCode")).not.toBeNull();
    expect(document.body.textContent).toContain("This account uses two-step sign-in.");
    expect(input("password")?.value).toBe("correct horse");
    // Nothing is sent without a code.
    await submit();
    expect(connect).toHaveBeenCalledTimes(1);
    await fill("twoStepCode", "111111");
    await submit();
    expect(connect.mock.calls[1]?.[0]).toEqual({ portalUrl: "https://portal.example.test", email: "ann@example.test", password: "correct horse", twoStepCode: "111111" });
    expect(alertText()).toBe("That code is not right. Enter the newest code from your authenticator app, or one of your recovery codes.");
    expect(input("twoStepCode")?.value).toBe("");
    await fill("twoStepCode", "222222");
    await submit();
    expect(connect.mock.calls[2]?.[0]).toMatchObject({ twoStepCode: "222222" });
    expect(done).toHaveBeenCalledWith("Signed in", { id: "acct_a" });
  });

  it("starts over when the email changes: the code was for another account", async () => {
    vi.spyOn(api, "connectAccount").mockRejectedValue(refusal(401, "unauthenticated", "x", { code: "two_step_required", portalStatus: 401 }));
    await mount(h(ConnectDialog, { onClose: vi.fn(), onDone: vi.fn() }));
    await fill("portal", "https://portal.example.test");
    await fill("email", "ann@example.test");
    await fill("password", "correct horse");
    await submit();
    expect(input("twoStepCode")).not.toBeNull();
    await fill("email", "bea@example.test");
    expect(input("twoStepCode")).toBeNull();
  });
});

describe("your devices", () => {
  const now = 1_800_000_000_000;
  const list = {
    current: "dev_here",
    devices: [
      { id: "dev_old", name: "Old phone", os: "android", status: "approved", lastSeenAt: now - 3 * 86_400_000 },
      { id: "dev_gone", name: "Sold laptop", os: "macos", status: "revoked", lastSeenAt: now - 1000 },
      { id: "dev_here", name: "Desk", os: "linux", status: "approved", lastSeenAt: now - 60_000 },
      { id: "dev_wait", name: "", os: "windows", status: "pending", lastSeenAt: now - 2 * 3_600_000 },
    ],
  };

  it("lists the devices still signed in, this computer first, by the portal's word and not by name", () => {
    expect(deviceRows(list, now)).toEqual([
      { id: "dev_here", name: "Desk", detail: "Linux · This computer", current: true, waiting: false },
      { id: "dev_wait", name: "Unnamed device", detail: "Windows · Active 2 hours ago · Waiting for approval", current: false, waiting: true },
      { id: "dev_old", name: "Old phone", detail: "Android · Active 3 days ago", current: false, waiting: false },
    ]);
    expect(deviceRows({ devices: [{ id: "d", name: "Desk", os: "linux", status: "approved", lastSeenAt: now }] }, now)[0]?.current).toBe(false);
    expect(deviceRows(undefined, now)).toEqual([]);
  });

  it("signs out one device after a second press, and never offers it for this computer", async () => {
    const routes: Record<string, unknown> = { "GET me/devices": list, "POST me/devices/dev_old/revoke": { ok: true } };
    const calls = portal(routes);
    await openMore();
    await click("Show devices…");
    const here = document.querySelector('[data-device="dev_here"]');
    expect(here?.textContent).toContain("This computer");
    expect(here?.querySelector("button")).toBeNull();
    expect(document.querySelector('[data-device="dev_gone"]')).toBeNull();
    const row = () => document.querySelector('[data-device="dev_old"]') as HTMLElement;
    await act(async () => { (row().querySelector("button") as HTMLElement).click(); });
    expect(calls).toHaveBeenCalledTimes(1);
    routes["GET me/devices"] = { ...list, devices: list.devices.filter((d) => d.id !== "dev_old") };
    await click("Sign out Old phone");
    expect(calls).toHaveBeenCalledWith("acct_a", "POST", "me/devices/dev_old/revoke", {});
    expect(toast).toHaveBeenCalledWith("Old phone was signed out.");
    expect(document.querySelector('[data-device="dev_old"]')).toBeNull();
  });

  it("says the device is still signed in when the portal refuses", async () => {
    portal({ "GET me/devices": list, "POST me/devices/dev_old/revoke": refusal(401, "unauthenticated", "Sign in again.") });
    await openMore();
    await click("Show devices…");
    await act(async () => { (document.querySelector('[data-device="dev_old"] button') as HTMLElement).click(); });
    await click("Sign out Old phone");
    expect(alertText()).toBe("This computer is signed out of the portal. Old phone is still signed in. Sign in to the portal again first.");
    expect(document.querySelector('[data-device="dev_old"]')).not.toBeNull();
    expect(deviceSignOutError(refusal(400, "invalid_input", "x", { code: "current_device" }), "Desk")).toBe("This is the computer you are using. To sign it out, use Leave on this account.");
    expect(deviceSignOutError(refusal(404, "not_found", "Not found", { portalStatus: 404 }), "Desk")).toBe("This portal cannot sign out one device from here yet. Desk is still signed in.");
    expect(deviceSignOutError(new TypeError("Failed to fetch"), "Desk")).toMatch(/could not reach the portal/);
  });
});
