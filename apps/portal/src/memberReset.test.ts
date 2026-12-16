import { describe, expect, it } from "vitest";
import { RESET_BEFORE, expiresText, normResetCode, resetAfter, resetRefusal } from "./memberReset";
import { PortalError } from "./host";

describe("member reset code", () => {
  it("reads the portal's answer and never invents a code", () => {
    expect(normResetCode({ code: "ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2", expiresAt: 5, email: "mia@acme.test", twoStepOn: true }))
      .toEqual({ code: "ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2", expiresAt: 5, email: "mia@acme.test", twoStepOn: true });
    expect(normResetCode({ code: "X" })).toEqual({ code: "X", expiresAt: 0, email: "", twoStepOn: false });
    for (const bad of [undefined, null, {}, { code: "" }, { code: 7 }, "code"]) expect(normResetCode(bad)).toBeUndefined();
  });

  it("says before anything is made what the code does, and that nothing changes until it is used", () => {
    const text = RESET_BEFORE.join(" ");
    expect(text).toContain("Nothing changes until they use the code.");
    expect(text).toContain("two-step sign-in is turned off");
    expect(text).toContain("Check that it is really them asking");
    expect(text).not.toMatch(/!|TOTP|2FA|token/);
  });

  it("words the expiry from the portal's own time", () => {
    const now = 1_000_000;
    expect(expiresText(now + 15 * 60_000, now)).toBe("It works once and expires in 15 minutes.");
    expect(expiresText(now + 14 * 60_000 + 1, now)).toBe("It works once and expires in 15 minutes.");
    expect(expiresText(now + 30_000, now)).toBe("It works once and expires in under a minute.");
    expect(expiresText(now - 1, now)).toBe("It has expired. Make a new one.");
    expect(expiresText(0, now)).toBe("It works once and expires soon.");
  });

  it("tells the admin to hand it over privately, and when it also turns two-step sign-in off", () => {
    const c = { code: "X", expiresAt: 0, email: "mia@acme.test", twoStepOn: false };
    expect(resetAfter(c, "Mia")).toBe("Give this code to Mia privately, not in a channel others can read. It is shown only now.");
    expect(resetAfter({ ...c, twoStepOn: true }, "Mia")).toBe("Give this code to Mia privately, not in a channel others can read. It is shown only now. Using it also turns off their two-step sign-in.");
  });

  it("explains each refusal in plain words", () => {
    const refusal = (code: string, status: number, detail?: unknown, message = "x") => new PortalError(code, message, status, detail);
    expect(resetRefusal(refusal("forbidden", 403, { code: "other_org_member" }), "Mia")).toBe("Mia also belongs to another organisation, so only the person who runs the portal can reset their sign-in. No code was made.");
    expect(resetRefusal(refusal("forbidden", 403, { code: "operator_account" }), "Olga")).toBe("Olga runs this portal and resets their sign-in at the server. No code was made.");
    expect(resetRefusal(refusal("forbidden", 403, { code: "owner_account" }), "Otto")).toBe("Only an owner can reset an owner's sign-in. No code was made.");
    expect(resetRefusal(refusal("invalid_input", 400, { code: "no_local_password" }), "Sam")).toBe("Sam signs in through your organisation's identity provider, so there is no password to reset here.");
    expect(resetRefusal(refusal("invalid_input", 400, { code: "own_account" }), "Ada")).toBe("This is your own account. Change your password in Settings, under Accounts.");
    expect(resetRefusal(refusal("not_found", 404, undefined, "Member not found."), "Mia")).toBe("Mia is no longer a member of this organisation. No code was made.");
    expect(resetRefusal(refusal("not_found", 404, undefined, "Not found"), "Mia")).toBe("This portal cannot make reset codes from here yet. Ask the person who runs it.");
    expect(resetRefusal(refusal("forbidden", 403), "Mia")).toBe("Only an organisation admin can reset a member's sign-in. No code was made.");
    expect(resetRefusal(new Error("Failed to fetch"), "Mia")).toBe("Mini could not reach the portal, so it cannot tell whether a code was made. If you try again, any earlier code stops working.");
  });
});
