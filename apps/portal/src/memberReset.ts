// An org admin gives a member a one-time reset code (`POST /orgs/{org}/members/{user}/reset-code`,
// docs/PORTAL_API.md § Two-step sign-in). Words and rules only; `sections/MemberReset.tsx` draws them.

export interface ResetCode { code: string; expiresAt: number; email: string; twoStepOn: boolean }

/** The portal's answer, or `undefined` when it carries no code (never a guess, never a partial code). */
export function normResetCode(raw: unknown): ResetCode | undefined {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof r.code !== "string" || !r.code.trim()) return undefined;
  return { code: r.code, expiresAt: typeof r.expiresAt === "number" ? r.expiresAt : 0, email: typeof r.email === "string" ? r.email : "", twoStepOn: r.twoStepOn === true };
}

/** What the admin reads before a code is made: what it does, and that nothing changes until the member uses it. */
export const RESET_BEFORE = [
  "You get a one-time code to give to them. With it they choose a new password in Mini: Settings, Accounts, Connect a portal, Recover account.",
  "Check that it is really them asking, for example by a call or in person. Whoever has the code can take over the account.",
  "Nothing changes until they use the code. When they do, their old password stops working, all their devices are signed out, and two-step sign-in is turned off so they can set it up again.",
] as const;

/** "Expires in 15 minutes", from the portal's own time, never less than "in under a minute". */
export function expiresText(expiresAt: number, now: number): string {
  const mins = Math.ceil((expiresAt - now) / 60_000);
  if (!expiresAt || mins > 60) return "It works once and expires soon.";
  if (mins <= 0) return "It has expired. Make a new one.";
  return mins === 1 ? "It works once and expires in under a minute." : `It works once and expires in ${mins} minutes.`;
}

/** The line under the code. */
export const resetAfter = (c: ResetCode, name: string): string =>
  `Give this code to ${name} privately, not in a channel others can read. It is shown only now.${c.twoStepOn ? " Using it also turns off their two-step sign-in." : ""}`;

/** Why no code was made, in plain words. Nothing about the member's account changed in any of these. */
export function resetRefusal(e: unknown, name: string): string {
  const err = (e && typeof e === "object" ? e : {}) as { code?: unknown; message?: unknown; status?: unknown; detail?: unknown };
  const detail = (err.detail && typeof err.detail === "object" ? err.detail : {}) as { code?: unknown };
  switch (detail.code) {
    case "other_org_member": return `${name} also belongs to another organisation, so only the person who runs the portal can reset their sign-in. No code was made.`;
    case "operator_account": return `${name} runs this portal and resets their sign-in at the server. No code was made.`;
    case "owner_account": return "Only an owner can reset an owner's sign-in. No code was made.";
    case "own_account": return "This is your own account. Change your password in Settings, under Accounts.";
    case "no_local_password": return `${name} signs in through your organisation's identity provider, so there is no password to reset here.`;
  }
  switch (err.code) {
    case "not_found": return err.status === 404 && typeof err.message === "string" && /member/i.test(err.message)
      ? `${name} is no longer a member of this organisation. No code was made.`
      : "This portal cannot make reset codes from here yet. Ask the person who runs it.";
    case "forbidden": return "Only an organisation admin can reset a member's sign-in. No code was made.";
    case "rate_limited": return "Too many attempts. Wait a minute, then try again. No code was made.";
    case "unauthenticated": return "Your sign-in to the portal has ended. Sign in again, then try again. No code was made.";
    default: return "Mini could not reach the portal, so it cannot tell whether a code was made. If you try again, any earlier code stops working.";
  }
}
