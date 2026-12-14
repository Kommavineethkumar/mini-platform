import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mini } from "../host";
import { checkAssignmentOffer, getAccount, type AssignmentOfferDecision, type AssignmentOfferReceipt } from "../portal";

const LABEL = { accept: "acceptance", decline: "decline", withdraw: "withdrawal" };

export function AssignmentIncoming({ account, offer, outgoing = false, allowDismiss = false, onSettled }: {
  account: string; offer: AssignmentOfferReceipt; outgoing?: boolean; allowDismiss?: boolean; onSettled?: () => void;
}) {
  const workspace = useRef(mini.context?.workspace).current;
  const generation = useRef(0);
  const writing = useRef(false);
  const [hidden, hide] = useState(false);
  const retired = useRef(false);
  const [reviewing, paintReview] = useState<{ decision: AssignmentOfferDecision }>();
  const review = useRef<typeof reviewing>();
  const setReviewing = (decision?: AssignmentOfferDecision) => {
    const next = decision ? { decision } : undefined;
    review.current = next;
    paintReview(next);
  };
  const [busy, setBusy] = useState(false);
  const [endedAt, setEndedAt] = useState<number>();
  const [verified, setVerified] = useState<AssignmentOfferReceipt>();
  const [uncertain, setUncertain] = useState<AssignmentOfferDecision>();
  const active = () => !retired.current && getAccount() === account && mini.context?.workspace === workspace;
  useLayoutEffect(() => {
    const retire = () => { retired.current = true; generation.current++; review.current = undefined; };
    const stop = mini.on?.("context", () => { retire(); hide(true); });
    return () => { retire(); stop?.(); };
  }, []);
  const value = offer.state === "offered" ? verified ?? offer : offer;
  const windowEnded = value.state === "offered" && endedAt === value.expiresAt;
  const endReview = (expiresAt: number) => { setReviewing(undefined); setEndedAt(expiresAt); };
  useLayoutEffect(() => {
    if (hidden || value.state !== "offered" || !Number.isFinite(value.expiresAt)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const checkDeadline = () => {
      if (!active()) return;
      const remaining = value.expiresAt - Date.now();
      if (remaining <= 0) endReview(value.expiresAt);
      else timer = setTimeout(checkDeadline, Math.min(remaining, 2_147_483_647));
    };
    checkDeadline();
    return () => { if (timer !== undefined) clearTimeout(timer); };
  }, [hidden, value.state, value.expiresAt]);
  const act = async (request?: typeof reviewing) => {
    const decision = request?.decision;
    const allowed = decision === "accept" && !outgoing ||
      allowDismiss && (decision === "withdraw" && outgoing || decision === "decline" && !outgoing);
    if (!active() || hidden || writing.current || (decision
      ? !allowed || review.current !== request || value.state !== "offered" || !!uncertain : !uncertain)) return;
    if (decision && value.expiresAt <= Date.now()) {
      endReview(value.expiresAt);
      return;
    }
    writing.current = true;
    const turn = ++generation.current;
    setBusy(true);
    const current = () => active() && generation.current === turn;
    try {
      const result = await checkAssignmentOffer(account, value, decision);
      if (current()) {
        setVerified(result); setUncertain(result.state === "offered" ? decision ?? uncertain : undefined); setReviewing(undefined);
        if (result.state !== "offered") onSettled?.();
      }
    } catch {
      if (current()) { setUncertain(decision ?? uncertain); setReviewing(undefined); }
    } finally {
      writing.current = false;
      if (current()) setBusy(false);
    }
  };
  if (hidden || !active()) return null;
  const title = outgoing ? "Outgoing work-order handoff" : "Incoming work-order handoff";
  return <section aria-label={title}>
    <h4>{title}</h4>
    {windowEnded ? <p role="status">The response window ended. Refresh the timeline to see what Portal recorded.</p>
      : value.state === "offered"
      ? <p>{outgoing ? "The offer is open. The current assignment hasn’t changed."
        : "This offer names you. Accepting would make you responsible for this order without transferring an Agent, access or approvals."}</p>
      : <p role="status">{value.state === "accepted" && !outgoing ? "Your handoff acceptance was recorded." : `This handoff offer is ${value.state}.`}</p>}
    {value.state === "offered" && !windowEnded && !uncertain && (!reviewing
      ? <>{!outgoing && <Button size="sm" onClick={() => setReviewing("accept")}>Review incoming handoff</Button>}
        {allowDismiss && <Button size="sm" onClick={() => setReviewing(outgoing ? "withdraw" : "decline")}>
          {outgoing ? "Review withdrawal" : "Review decline"}
        </Button>}</>
      : <><p>{reviewing.decision === "accept" ? "Accept responsibility for this exact order?" : "Close this exact offer without changing the order?"}</p>
        <Button kind="primary" size="sm" disabled={busy} onClick={() => void act(reviewing)}>Confirm handoff {LABEL[reviewing.decision]}</Button>
        <Button size="sm" disabled={busy} onClick={() => { if (!writing.current && review.current === reviewing) setReviewing(undefined); }}>Cancel review</Button></>)}
    {uncertain && <>
      <p role="status">{verified?.state === "offered"
        ? "The last check still showed an open offer. The original decision may still arrive."
        : `Mini couldn’t confirm ${LABEL[uncertain]}. Check Portal for this exact offer before trying again.`}</p>
      <Button size="sm" disabled={busy} onClick={() => void act()}>Check handoff {LABEL[uncertain]}</Button>
    </>}
  </section>;
}
