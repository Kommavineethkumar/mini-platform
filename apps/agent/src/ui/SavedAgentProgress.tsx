import { Button } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { GraphProgressObservation } from "../core/task-graph";
import { progressStatusLabel } from "./GraphProgressPreview";
import type { Controller } from "./controller";
import { RevokeAgentProgressAccess } from "./RevokeAgentProgressAccess";

export type SavedProgress = GraphProgressObservation & { sharedAt: number; expiresAt: number; canRevoke: boolean };

function Stamp({ ms }: { ms: number }) {
  const at = new Date(ms);
  return <time dateTime={at.toISOString()}>{at.toLocaleString()}</time>;
}

/** Checking a supplied receipt is read only. No state is saved or rechecked for the person. */
export function SavedAgentProgress({ c }: { c: Controller }) {
  const sequence = useRef(0);
  const pending = useRef(false);
  const [input, paintInput] = useState("");
  const inputNow = useRef("");
  const setInput = (value: string) => { inputNow.current = value; paintInput(value); };
  const [receipt, setReceipt] = useState<SavedProgress & {id:string; sequence:number}>();
  const [phase, setPhase] = useState<"idle" | "reading" | "unavailable" |
    "checking-revocation" | "revoked" | "not-recorded" | "revocation-unavailable">("idle");
  const revokedStatus = useRef<HTMLParagraphElement>(null);
  const terminalFocus = useRef<{ trigger: HTMLButtonElement; seq: number }>();
  const clear = () => { sequence.current++; pending.current = false; terminalFocus.current = undefined; setReceipt(undefined); setPhase("idle"); };
  useLayoutEffect(() => {
    if (phase !== "revoked") return;
    const handoff = terminalFocus.current;
    terminalFocus.current = undefined;
    if (!handoff || handoff.seq !== sequence.current) return;
    const doc = handoff.trigger.ownerDocument;
    if (doc.activeElement === handoff.trigger || (!handoff.trigger.isConnected && doc.activeElement === doc.body)) {
      revokedStatus.current?.focus({ preventScroll: true });
    }
  }, [phase]);
  useEffect(() => {
    const context = () => { clear(); setInput(""); };
    const visibility = () => { if (document.visibilityState === "hidden") clear(); };
    const off = c.mini.on("context", context);
    window.addEventListener("focus", clear);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      sequence.current++;
      off();
      window.removeEventListener("focus", clear);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [c]);
  useEffect(() => {
    if (!receipt) return;
    // Only local visibility changes at expiry; this does not call Portal.
    const timeout = setTimeout(clear, Math.max(0, Math.min(2_147_483_647, receipt.expiresAt - Date.now())));
    return () => clearTimeout(timeout);
  }, [receipt]);
  if (!c.canPreviewTaskGraphProgress()) return null;
  const id = input.trim();
  const checkpointId = /^agp_[a-f0-9]{32}$/;
  const valid = checkpointId.test(id);
  const open = async () => {
    const id = inputNow.current.trim();
    if (!checkpointId.test(id) || pending.current) return;
    const seq = ++sequence.current;
    pending.current = true;
    setReceipt(undefined); setPhase("reading");
    try {
      const saved = await c.readSavedAgentProgress(id);
      if (seq === sequence.current && c.canPreviewTaskGraphProgress()) { setReceipt({...saved,id,sequence:seq}); setPhase("idle"); }
    } catch {
      if (seq === sequence.current && c.canPreviewTaskGraphProgress()) setPhase("unavailable");
    } finally {
      if (seq === sequence.current) pending.current = false;
    }
  };
  const reviewedSequence = sequence.current;
  const canCheckRevocation = phase === "unavailable" || phase === "revocation-unavailable" || phase === "not-recorded";
  const checkRevocation = async (trigger: EventTarget | null) => {
    if (!valid || reviewedSequence !== sequence.current || pending.current || !canCheckRevocation) return;
    const seq = ++sequence.current;
    const active = () => seq === sequence.current && c.canPreviewTaskGraphProgress();
    pending.current = true;
    setPhase("checking-revocation");
    try {
      const revoked = await c.checkAgentProgressRevocation(id,active);
      if (active()) {
        if (revoked && trigger instanceof HTMLButtonElement && trigger.ownerDocument.activeElement === trigger) {
          terminalFocus.current = { trigger, seq };
        }
        setPhase(revoked ? "revoked" : "not-recorded");
      }
    } catch {
      if (active()) setPhase("revocation-unavailable");
    } finally {
      if (seq === sequence.current) pending.current = false;
    }
  };
  const display = receipt && <div role="status">
    <p>{progressStatusLabel[receipt.status]} · Sender-reported status, not live progress.</p>
    <p>Observed <Stamp ms={receipt.observedAt} /> · Shared <Stamp ms={receipt.sharedAt} /> · Expires <Stamp ms={receipt.expiresAt} /></p>
  </div>;
  return <section class="ag-doc" aria-label="Saved Agent progress" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
    <form style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }} onSubmit={event => { event.preventDefault(); void open(); }}>
      <label class="lbl">Progress checkpoint ID <input class="inp" type="text" value={input} maxLength={48} autoComplete="off"
        onInput={event => { clear(); setInput(event.currentTarget.value); }} /></label>
      <Button type="submit" disabled={!valid || phase === "reading" || phase === "checking-revocation"} size="sm">Check saved status</Button>
    </form>
    {phase === "reading" && <p role="status">Checking the saved status…</p>}
    {phase === "unavailable" && <p role="status">This checkpoint is unavailable or could not be verified here.</p>}
    {phase === "checking-revocation" && <p role="status">Checking whether Portal recorded revocation…</p>}
    {phase === "revoked" && <p ref={revokedStatus} tabIndex={-1} role="status">Portal recorded revocation for this checkpoint.</p>}
    {phase === "not-recorded" && <p role="status">Portal has not recorded revocation for this checkpoint.</p>}
    {phase === "revocation-unavailable" && <p role="status">Revocation status is unavailable or could not be verified here.</p>}
    {(canCheckRevocation || phase === "checking-revocation") && <Button size="sm" busy={phase === "checking-revocation"}
      onClick={event => void checkRevocation(event.currentTarget)}>If you shared it, check revocation</Button>}
    {receipt?.canRevoke ? <RevokeAgentProgressAccess key={receipt.id} c={c} checkpointId={receipt.id}
      current={() => receipt.sequence === sequence.current}>
      {display}
      <p>You shared this checkpoint.</p>
    </RevokeAgentProgressAccess> : display}
  </section>;
}
