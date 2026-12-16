// Members: "Reset sign-in" for one member. The admin reads what the code does, makes it, and sees it once.
import { useRef, useState } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";
import * as api from "../portal";
import { CopyButton } from "../kitx";
import { RESET_BEFORE, expiresText, resetAfter, resetRefusal, type ResetCode } from "../memberReset";
import type { Member } from "../types";

export function MemberResetDialog({ org, member, onClose }: { org: string; member: Member; onClose: () => void }) {
  const name = member.name || member.email;
  const [code, setCode] = useState<ResetCode | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const sending = useRef(false);
  const make = async () => {
    if (sending.current) return;
    sending.current = true;
    setError(undefined);
    setBusy(true);
    try {
      const made = await api.memberResetCode(org, member.userId);
      if (made) setCode(made); else setError("The portal answered without a code. Nothing was changed. Try again.");
    } catch (e) {
      setError(resetRefusal(e, name));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  // The code is shown once: only the button closes it, so a stray Escape cannot lose it.
  return (
    <Dialog title={code ? `Reset code for ${name}` : `Reset sign-in for ${name}?`} sub={member.email !== name ? member.email : undefined} width={500} onClose={busy || code ? undefined : onClose}
      footer={code ? <Button kind="primary" onClick={onClose}>Done</Button>
        : <><Button onClick={onClose} disabled={busy}>Cancel</Button><Button kind="primary" onClick={() => void make()} disabled={busy}>{busy ? "Making a code…" : "Make a reset code"}</Button></>}>
      <div style={{ display: "grid", gap: "var(--sp-2)", fontSize: "var(--fs-body)" }}>
        {code ? (
          <>
            <div data-testid="member-reset-code" style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", background: "var(--field)", borderRadius: "var(--r-md)", padding: "var(--sp-2) var(--sp-25)" }}>
              <span class="mono" style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{code.code}</span>
              <CopyButton text={code.code} />
            </div>
            <div role="status">{resetAfter(code, name)}</div>
            <div class="muted">{expiresText(code.expiresAt, Date.now())} This is recorded in the audit log, without the code.</div>
          </>
        ) : RESET_BEFORE.map((line) => <div key={line}>{line}</div>)}
        {error && <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}
      </div>
    </Dialog>
  );
}
