import { useState } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";
import * as api from "../portal";
import { CopyButton } from "../kitx";
import { toPortalError } from "../host";
import { fmtTime } from "../util";
import type { Member } from "../types";

/** Who may issue a reset code: an owner of this organisation or the portal operator (the portal checks again). */
export const canResetPasswords = (role: string, isOperator: boolean) => role === "owner" || isOperator;

/** Plain words for the portal's refusals; the portal's own message is already plain, so it is the fallback. */
export function resetRefusal(e: unknown): string {
  const pe = toPortalError(e);
  if (pe.status === 404) return "This person is no longer an active member.";
  return pe.message || "Could not make a reset code. Try again.";
}

/**
 * Confirm, then show a one-time reset code once. The member enters it under "Forgot password" when they
 * sign in. Their password does not change and they stay signed in until they use it.
 */
export function MemberPasswordResetDialog({ org, member, onClose }: { org: string; member: Member; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<api.PasswordResetCode | null>(null);
  const [error, setError] = useState("");
  const who = member.name || member.email;

  const issue = async () => {
    setBusy(true);
    setError("");
    try { setIssued(await api.issueMemberPasswordReset(org, member.userId)); }
    catch (e) { setError(resetRefusal(e)); }
    finally { setBusy(false); }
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
    <Dialog title={`Reset the password for ${who}?`} width={480} onClose={onClose}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy} onClick={() => void issue()}>Make reset code</Button></>}>
      <p>You get a one-time code to give them. Their password does not change until they use it, and they stay signed in until then.</p>
      <p class="muted">Making a new code cancels any earlier one. This is recorded in the activity log.</p>
      {error && <p role="alert">{error}</p>}
    </Dialog>
  );
}
