import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { Failed } from "../kitx";
import { mini } from "../host";
import { getAccount, readAssignmentOfferReceipt, sendAssignmentOffer, type AssignmentOfferReceipt } from "../portal";

type Pending = { nomineeId: string; requestId: string; reviewBinding: string };
type Cleanup = { address: string; record: Pending; turn: number };
type Props = { account: string; lead: string; order: string; workspace: string;
  proposal?: { nomineeId: string; name: string; binding: string } };

export function AssignmentOffer({ account, lead, order, workspace, proposal }: Props) {
  const generation = useRef(0);
  const writing = useRef(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>();
  const [receipt, setReceipt] = useState<AssignmentOfferReceipt>();
  const [cleanup, paintCleanup] = useState<Cleanup>();
  const activeCleanup = useRef<Cleanup>();
  const setCleanup = (next?: Cleanup) => { activeCleanup.current = next; paintCleanup(next); };
  const [error, setError] = useState("");
  const [failedMarkerRead, setFailedMarkerRead] = useState<number>();
  const [retryingMarker, setRetryingMarker] = useState(false);
  const [attestation, paintAttestation] = useState("");
  const currentAttestation = useRef("");
  const attest = (basis: string) => { currentAttestation.current = basis; paintAttestation(basis); };
  const active = () => getAccount() === account && mini.context?.workspace === workspace;
  const current = (turn: number) => active() && generation.current === turn;
  const key = async () => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([account, lead, workspace, order])));
    return `work-order-offer:${Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("")}`;
  };
  const read = async (address: string) => {
    const record = await mini.kv.get<Pending>(address, workspace);
    if (record == null) return undefined;
    if (typeof record.nomineeId !== "string" || !record.nomineeId || typeof record.requestId !== "string" ||
        !/^[a-f0-9-]{36}$/.test(record.requestId) || !/^[a-f0-9]{64}$/.test(record.reviewBinding)) {
      throw new Error("Invalid saved offer check.");
    }
    return record;
  };
  const exchange = async (address: string, before: Pending | undefined, after: Pending | undefined) => {
    const ok = await mini.kv.compareExchange?.(address, before, after, workspace);
    if (typeof ok !== "boolean") throw new Error("This Mini cannot save private offer checks.");
    return ok;
  };
  const load = async (retry = false) => {
    const turn = ++generation.current;
    setFailedMarkerRead(undefined);
    setRetryingMarker(retry);
    setCleanup();
    setReady(false); setBusy(false); setPending(undefined); setReceipt(undefined); setError(""); attest("");
    if (!active()) return;
    try {
      const address = await key();
      if (!current(turn)) return;
      const record = await read(address);
      if (current(turn)) { setPending(record); setReady(true); }
    } catch {
      if (current(turn)) {
        setFailedMarkerRead(turn);
        setError("Mini couldn’t read the saved offer check on this device.");
      }
    } finally {
      if (current(turn)) setRetryingMarker(false);
    }
  };
  useEffect(() => {
    void load();
    const stop = mini.on?.("context", () => { void load(); });
    return () => { generation.current++; stop?.(); };
  }, []);
  const retryMarker = (turn: number) => {
    if (current(turn) && !writing.current) void load(true);
  };
  const basis = proposal ? JSON.stringify([proposal.nomineeId, proposal.binding]) : "";
  useLayoutEffect(() => { attest(""); }, [basis]);

  const clearConfirmedCheck = async (check: Cleanup) => {
    const { address, record, turn } = check;
    const stillCurrent = () => current(turn) && activeCleanup.current === check;
    if (!stillCurrent()) return;
    try {
      const cleared = await exchange(address, record, undefined);
      if (!stillCurrent()) return;
      const newer = cleared ? undefined : await read(address);
      if (!stillCurrent()) return;
      if (newer?.requestId === record.requestId && newer.nomineeId === record.nomineeId && newer.reviewBinding === record.reviewBinding) {
        setError("Portal confirmed the offer. Mini couldn’t clear this device’s check.");
        return;
      }
      setCleanup(); setPending(newer);
      setError(newer ? "Another saved check remains. Check it separately." : "");
    } catch {
      if (stillCurrent()) setError("Portal confirmed the offer. Mini couldn’t clear this device’s check.");
    }
  };
  const retryCleanup = async (check: Cleanup) => {
    if (!current(check.turn) || activeCleanup.current !== check || writing.current) return;
    writing.current = true;
    setBusy(true); setError("");
    try { await clearConfirmedCheck(check); }
    finally { writing.current = false; if (current(check.turn)) setBusy(false); }
  };

  const action = async (send: boolean) => {
    if (!active() || !ready || writing.current || activeCleanup.current || (send && (!proposal || currentAttestation.current !== basis || pending || receipt)) || (!send && !pending)) return;
    writing.current = true;
    const turn = generation.current;
    setBusy(true); setError("");
    try {
      const address = await key();
      if (!current(turn)) return;
      let record = pending;
      if (send && proposal) {
        record = { nomineeId: proposal.nomineeId, reviewBinding: proposal.binding, requestId: crypto.randomUUID() };
        if (!(await exchange(address, undefined, record))) {
          const other = await read(address);
          if (current(turn)) { setPending(other); setError("Another view saved an offer check. Check it before sending."); }
          return;
        }
        if (!current(turn)) return;
        setPending(record);
      }
      if (!record || !current(turn)) return;
      const outcome = send ? await sendAssignmentOffer(account, order, lead, record)
        : await readAssignmentOfferReceipt(account, order, lead, record);
      if (!current(turn)) return;
      if (!outcome) { setError("Portal has no receipt for this offer yet. The original request could still arrive."); return; }
      const check = { address, record, turn };
      setReceipt(outcome); setCleanup(check); attest("");
      await clearConfirmedCheck(check);
    } catch {
      if (current(turn)) setError("Mini couldn’t confirm this offer. Check the saved receipt before sending again.");
    } finally {
      writing.current = false;
      if (current(turn)) setBusy(false);
    }
  };

  if (!active() || (!pending && !receipt && !error && !proposal && !retryingMarker)) return null;
  return <section aria-label="Work-order handoff offer">
    <Failed error={error} />
    {failedMarkerRead !== undefined && <Button size="sm" onClick={() => retryMarker(failedMarkerRead)}>Retry saved offer check</Button>}
    {retryingMarker && <p role="status">Checking the saved offer on this device…</p>}
    {cleanup && <Button size="sm" disabled={busy} onClick={() => void retryCleanup(cleanup)}>Retry local cleanup</Button>}
    {pending && !cleanup && <><p>There’s a saved check for this order. Checking won’t resend the offer.</p>
      <Button size="sm" disabled={!ready || busy} onClick={() => void action(false)}>Check that the offer was sent</Button></>}
    {receipt && <p role="status">{receipt.state === "offered" ? "Offer saved. The order hasn’t moved."
      : `Portal recorded this offer as ${receipt.state}.`}</p>}
    {ready && !pending && !receipt && proposal && <>
      <p>Offer this exact order to {proposal.name}. Only this teammate can accept it.</p>
      <label><input type="checkbox" checked={attestation === basis} disabled={busy}
        onChange={event => attest(event.currentTarget.checked ? basis : "")} /> I reviewed any known active work for this order.</label>
      <Button size="sm" disabled={busy || attestation !== basis} onClick={() => void action(true)}>Confirm handoff offer</Button>
    </>}
  </section>;
}
