import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { Controller } from "./controller";

/** Confirmation for an exactly identified receipt the Host has bound to this sender. */
export function RevokeAgentProgressAccess({ c, checkpointId, current, children }: {
  c: Controller; checkpointId: string; current: () => boolean; children: ComponentChildren;
}) {
  const [phase, setPhase] = useState<"ready" | "review" | "revoking" | "revoked" | "unknown" |
    "checking" | "not-recorded" | "check-unavailable">("ready");
  const mounted = useRef(false);
  const review = useRef<object>();
  const presentedReview = review.current;
  const started = useRef(false);
  const checking = useRef(false);
  const revokedStatus = useRef<HTMLParagraphElement>(null);
  const terminalFocus = useRef<HTMLButtonElement>();
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const active = () => mounted.current && current() && c.canPreviewTaskGraphProgress();
  useLayoutEffect(() => {
    if (phase !== "revoked") return;
    const trigger = terminalFocus.current;
    terminalFocus.current = undefined;
    if (!trigger || !active()) return;
    const doc = trigger.ownerDocument;
    if (doc.activeElement === trigger || (!trigger.isConnected && doc.activeElement === doc.body)) {
      revokedStatus.current?.focus({ preventScroll: true });
    }
  }, [phase]);
  const confirm = () => {
    if (phase !== "review" || !presentedReview || review.current !== presentedReview || started.current || !active()) return;
    review.current = undefined;
    started.current = true;
    setPhase("revoking");
    void c.revokeAgentProgress(checkpointId, active).then(
      () => { if (active()) setPhase("revoked"); },
      () => { if (active()) setPhase("unknown"); },
    );
  };
  const uncertain = phase === "unknown" || phase === "check-unavailable";
  const canCheck = uncertain || phase === "not-recorded";
  const check = (trigger: EventTarget | null) => {
    if (checking.current || !active() || !canCheck) return;
    checking.current = true;
    setPhase("checking");
    void c.checkAgentProgressRevocation(checkpointId, active).then(
      revoked => {
        if (!active()) return;
        if (revoked && trigger instanceof HTMLButtonElement && trigger.ownerDocument.activeElement === trigger) {
          terminalFocus.current = trigger;
        }
        setPhase(revoked ? "revoked" : "not-recorded");
      },
      () => { if (active()) setPhase("check-unavailable"); },
    ).finally(() => { checking.current = false; });
  };
  if (phase === "ready") return <>
    {children}
    <Button size="sm" onClick={() => {
      if (review.current || started.current || !active()) return;
      review.current = {};
      setPhase("review");
    }}>Revoke checkpoint access</Button>
  </>;
  if (phase === "review") return <>
    <p>Revoke future access to this checkpoint? This won’t remove anything the teammate already copied.</p>
    <Button size="sm" onClick={() => {
      if (review.current !== presentedReview) return;
      review.current = undefined;
      setPhase("ready");
    }}>Keep access</Button>
    <Button size="sm" onClick={confirm}>Confirm revoke access</Button>
  </>;
  return <>
    <p ref={revokedStatus} tabIndex={phase === "revoked" ? -1 : undefined} role={uncertain ? "alert" : "status"}>{
      phase === "revoking" ? "Waiting for Portal to confirm revocation…" :
      phase === "revoked" ? "Access revoked. Your teammate can no longer reopen this checkpoint." :
      phase === "checking" ? "Checking whether Portal recorded revocation…" :
      phase === "not-recorded" ? "Portal has not recorded revocation for this checkpoint." :
      phase === "check-unavailable" ? "Revocation status is unavailable or could not be verified here." :
      "Portal didn’t confirm revocation. Mini didn’t retry."
    }</p>
    {(canCheck || phase === "checking") && <Button size="sm" busy={phase === "checking"}
      onClick={event => check(event.currentTarget)}>Check revocation</Button>}
  </>;
}
