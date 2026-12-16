import { useState } from "preact/hooks";
import { BusyButton, Button, Dialog, ErrorNote, Field } from "@mini/kit";
import * as api from "../portal";
import { CopyButton } from "../kitx";
import { toPortalError } from "../host";
import { fmtTime } from "../util";
import type { Member } from "../types";

/** Who may issue a reset code: an owner of this organisation or the portal operator (the portal checks again). */
export const canResetPasswords = (role: string, isOperator: boolean) => role === "owner" || isOperator;

/** What the portal refused, in plain words, and the field to fix (`detail.code` from the portal). */
export interface ResetRefusal { message: string; field?: "password" | "code"; needsCode?: boolean }

/** Plain words for the portal's refusals; the portal's own message is already plain, so it is the fallback. */
export function resetRefusal(e: unknown): ResetRefusal {
  const pe = toPortalError(e);
  const code = (pe.detail as { code?: unknown } | undefined)?.code;
  if (code === "wrong_password") return { message: "That password is not right. No code was made.", field: "password" };
  if (code === "two_step_required") return { message: "Now enter the 6-digit code from your authenticator app.", field: "code", needsCode: true };
  if (code === "two_step_invalid") return { message: "That code is not right. Use the newest code from your authenticator app. No reset code was made.", field: "code", needsCode: true };
  if (code === "no_local_password") return { message: "Your account signs in through your organisation, so you cannot confirm with a password here. Ask the person who runs the portal to reset this password." };
  if (pe.status === 429 || pe.code === "rate_limited") return { message: "Too many tries. Wait a minute, then try again. No code was made." };
  if (pe.status === 404) return { message: "This person is no longer an active member." };
  return { message: pe.message || "Could not make a reset code. Try again." };
}

const ERROR_ID = "member-reset-error";

/**
 * Confirm with your own password, then show a one-time reset code once. The member enters it under "Forgot password"
 * when they sign in. Their password does not change and they stay signed in until they use it. The code field appears
 * only when the portal says this owner has two-step sign-in on. Nothing typed here is kept after the request.
 */
export function MemberPasswordResetDialog({ org, member, onClose }: { org: string; member: Member; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<api.PasswordResetCode | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [refusal, setRefusal] = useState<ResetRefusal | null>(null);
  const who = member.name || member.email;

  const issue = async () => {
    if (busy) return;
    if (!password) { setRefusal({ message: "Enter your password.", field: "password" }); return; }
    if (needsCode && !code.trim()) { setRefusal({ message: "Enter the 6-digit code from your authenticator app.", field: "code" }); return; }
    setBusy(true);
    setRefusal(null);
    try {
      const done = await api.issueMemberPasswordReset(org, member.userId, needsCode ? { password, code: code.trim() } : { password });
      setPassword("");
      setCode("");
      setIssued(done);
    } catch (e) {
      const r = resetRefusal(e);
      if (r.needsCode) setNeedsCode(true);
      if (r.field === "code") setCode("");
      setRefusal(r);
    } finally { setBusy(false); }
  };

  if (issued) return (
    <Dialog title={`Reset code for ${who}`} sub="This code is shown once. Close this window and it is gone." width={480} onClose={onClose}
      footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <p>Give this code to {who} yourself, for example in person or on a call. Anyone who has it can set a new password for this account.</p>
      <p style={{ fontFamily: "var(--mono)", fontSize: "var(--fs-lg)", userSelect: "all" }} data-testid="reset-code">{issued.code}</p>
      <CopyButton text={issued.code} label="Copy code" />
      <p class="muted">They choose Forgot password when they sign in, then enter {issued.email} and this code. It works once and runs out {fmtTime(issued.expiresAt)}. Using it signs them out everywhere and turns off two-step sign-in, if they use it.</p>
    </Dialog>
  );

  return (
    <Dialog title={`Reset the password for ${who}?`} width={480} onClose={busy ? undefined : onClose}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Checking…" onClick={() => void issue()}>Make reset code</BusyButton></>}>
      <p>You get a one-time code to give them. Their password does not change until they use it, and they stay signed in until then.</p>
      <Field label="Your password" name="password" type="password" value={password} autoFocus={!needsCode} disabled={busy}
        onInput={(v) => { setPassword(v); setRefusal(null); }} invalid={refusal?.field === "password"} describedBy={ERROR_ID}
        hint="Type your own password to show it is you." onEnter={() => void issue()} />
      {needsCode && <Field label="Your code" name="code" mono value={code} autoFocus disabled={busy}
        onInput={(v) => { setCode(v); setRefusal(null); }} invalid={refusal?.field === "code"} describedBy={ERROR_ID}
        hint="The 6-digit code from your authenticator app, or one of your recovery codes." onEnter={() => void issue()} />}
      <ErrorNote id={ERROR_ID} error={refusal?.message} />
      <p class="muted">Making a new code cancels any earlier one. This is recorded in the activity log.</p>
    </Dialog>
  );
}
