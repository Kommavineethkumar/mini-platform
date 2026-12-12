import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Section } from "@mini/kit";
import { enteredCost, enteredTokens, exactUsd } from "../gateway";
import { mini, toPortalError } from "../host";
import { Async, useResource } from "../kitx";
import { gatewayEstimateCorrection, gatewayEstimateReview, getAccount, type GatewayEstimateAmounts,
  type GatewayEstimateCorrectionInput, type GatewayEstimateCorrectionReceipt } from "../portal";
import { validHoldCase } from "../useGatewayHoldRelease";
import type { GatewayRequest } from "../types";

type Pending = { witness: string };
const asTuple = (x: GatewayEstimateAmounts) => [x.inputTokens,x.outputTokens,x.costMicros];
const amounts = (x: GatewayEstimateAmounts) => `${exactUsd(x.costMicros)} · ${x.inputTokens} input / ${x.outputTokens} output tokens`;
async function digest(value: unknown) {
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,"0")).join("");
}
const witnessFor = (input: Omit<GatewayEstimateCorrectionInput,"confirmedUsageAndCost">) =>
  digest([input.settledAt,input.providerReference,input.evidenceReference,asTuple(input.before),asTuple(input.after)]);

export function GatewayEstimateReview({ account, person, org, request, close, onRefresh }: {
  account: string; person: string; org: string; request: GatewayRequest; close: () => void; onRefresh: () => void;
}) {
  const workspace = useRef(mini.context?.workspace).current;
  const scope = useRef(0);
  const lock = useRef(false);
  const [ready,setReady] = useState(false);
  const [failedRead,setFailedRead] = useState<number>();
  const [busy,setBusy] = useState(false);
  const [pending,setPending] = useState<Pending>();
  const [receipt,setReceipt] = useState<GatewayEstimateCorrectionReceipt>();
  const [missing,setMissing] = useState(false);
  const [error,setError] = useState("");
  const [draft,paintDraft] = useState<{ key:string; caseId:string; cost:string; input:string; output:string; confirmed:boolean }>();
  const currentDraft = useRef<typeof draft>();
  const setDraft = (next?: typeof draft) => { currentDraft.current = next; paintDraft(next); };
  const correct = request.reason === "usage_attested_correction";
  const active = () => !!person && !!workspace && mini.context?.workspace === workspace && getAccount() === account;
  const current = (turn: number) => scope.current === turn && active();
  const address = async () => `gateway-estimate-correction:${await digest([account,person,org,workspace,request.id])}`;
  const read = async (key:string) => {
    const saved = await mini.kv.get<Pending>(key,workspace);
    if (saved != null && !/^[a-f0-9]{64}$/.test(saved.witness)) throw new Error("Invalid saved correction check.");
    return saved ?? undefined;
  };
  const load = async () => {
    const turn = ++scope.current;
    setReady(false); setBusy(false); setFailedRead(undefined); setPending(undefined); setReceipt(undefined); setMissing(false); setDraft(undefined); setError("");
    if (!active()) return;
    try {
      const saved = await read(await address());
      if (current(turn)) { setPending(saved); setReady(true); }
    } catch {
      if (current(turn)) { setFailedRead(turn); setError("Mini couldn’t read the saved correction check."); }
    }
  };
  useEffect(() => {
    void load();
    const stop = mini.on?.("context",() => void load());
    return () => { scope.current++; stop?.(); };
  }, []);
  const readReview = async () => {
    const review = await gatewayEstimateReview(account,org,request.id);
    if (review && (review.workspaceId !== request.workspaceId || review.settledAt !== request.updatedAt || review.before.costMicros !== request.costMicros ||
      review.before.inputTokens !== request.inputTokens || review.before.outputTokens !== request.outputTokens))
      throw new Error("The booked estimate changed. Refresh the request list before reviewing.");
    return review;
  };
  const res = useResource(readReview,[account,org,request.id,request.workspaceId,request.updatedAt,request.costMicros,request.inputTokens,request.outputTokens], !active() || correct || (!!pending && !missing));
  const run = async (input?: GatewayEstimateCorrectionInput) => {
    if (!active() || !ready || lock.current || (input && ((pending && (!missing || correct)) || !validHoldCase(input.evidenceReference)))) return;
    lock.current = true;
    const turn = scope.current;
    setBusy(true); setError("");
    if (!input) { setMissing(false); setDraft(undefined); }
    try {
      const key = await address();
      let saved = pending;
      if (input) {
        const witness = await witnessFor(input);
        if (!current(turn)) return;
        if (pending) {
          if (pending.witness !== witness) {
            setError("These details do not match the saved correction. Nothing was sent.");
            return;
          }
          const review = await readReview();
          if (!current(turn)) return;
          if (!review?.supportsEstimateCorrection || review.settledAt !== input.settledAt ||
            review.providerReference !== input.providerReference ||
            JSON.stringify(asTuple(review.before)) !== JSON.stringify(asTuple(input.before))) {
            setMissing(false);
            setError("The estimate changed or is no longer open. Check for the recorded correction.");
            return;
          }
        }
        saved = pending ?? {witness};
        if (await mini.kv.compareExchange?.(key,pending,saved,workspace) !== true) {
          const other = await read(key);
          if (current(turn)) { setPending(other); setMissing(false); setError("Mini couldn’t start a new correction check. Check any saved receipt first."); }
          return;
        }
        if (!current(turn)) return;
        setPending(saved);
        setMissing(false);
      }
      if (!current(turn)) return;
      const result = await gatewayEstimateCorrection(account,org,request.id,input);
      if (!current(turn)) return;
      if ((result.workspaceId || null) !== request.workspaceId || result.settledAt !== request.updatedAt ||
        (correct && JSON.stringify(asTuple(result.after)) !== JSON.stringify(asTuple(request))))
        throw new Error("The receipt does not match the selected request.");
      if (saved) {
        if (result.recordedBy !== person || await witnessFor(result) !== saved.witness)
          throw new Error("Portal did not return the exact recorded correction.");
        if (!current(turn)) return;
        if (await mini.kv.compareExchange?.(key,saved,undefined,workspace) !== true) {
          const other = await read(key);
          if (current(turn)) setPending(other);
          return;
        }
        if (!current(turn)) return;
        setPending(undefined);
      }
      if (current(turn)) { setReceipt(result); onRefresh(); }
    } catch (cause) {
      if (current(turn)) {
        const notRecorded = !input && !!pending && !correct && toPortalError(cause).status === 404;
        setMissing(notRecorded);
        setError(notRecorded ? "No correction receipt was found. Nothing was resent."
          : "Mini couldn’t verify the correction. Checking the receipt won’t submit it again.");
      }
    } finally {
      lock.current = false;
      if (current(turn)) setBusy(false);
    }
  };

  return <Section title={correct ? "Gateway correction receipt" : "Booked Gateway estimate"}
    right={<Button size="sm" kind="ghost" onClick={close}>Close estimate review</Button>}>
    {active() && <>
      {error && <p role="alert">{error}</p>}
      {failedRead !== undefined && <Button size="sm" onClick={() => { if (current(failedRead)) void load(); }}>
        Retry saved correction check
      </Button>}
      {receipt && <p role="status">Recorded correction for <code>{receipt.requestId}</code> · {receipt.billingDay} (UTC).
        <br />Was {amounts(receipt.before)}. Now {amounts(receipt.after)}. No payment was sent.</p>}
      {!receipt && (correct || pending) && <>
        <p>{pending ? "A correction check is saved. Checking does not resend it." : "Open the recorded correction without changing it."}</p>
        <Button disabled={busy || !ready} onClick={() => void run()}>Check that the correction was saved</Button>
      </>}
      {!correct && (!pending || missing) && !receipt && <Async res={res} rows={2}>{review => {
        if (!review) return <p>This Portal does not offer a review for this booked estimate.</p>;
        const key = JSON.stringify(review);
        const fields = draft?.key === key ? draft : {key,caseId:"",cost:"",input:"",output:"",confirmed:false};
        const costMicros = enteredCost(fields.cost,true), inputTokens = enteredTokens(fields.input), outputTokens = enteredTokens(fields.output);
        const exact = costMicros !== undefined && inputTokens !== undefined && outputTokens !== undefined
          ? {costMicros,inputTokens,outputTokens} : undefined;
        const latestFields = () => currentDraft.current?.key === key ? currentDraft.current : fields;
        const enter = (field:"caseId"|"cost"|"input"|"output") => (event: Event) =>
          setDraft({...latestFields(),[field]:(event.currentTarget as HTMLInputElement).value,confirmed:false});
        const { providerReference, settledAt, before } = review;
        const caseId = fields.caseId.trim();
        return <>
          <p>Mini request <code>{request.id}</code> · {review.billingDay} (UTC). Booked estimate: {amounts(before)}.</p>
          {providerReference ? <p>Provider reference <code>{providerReference}</code>. This identifies the request, not its final usage.</p>
            : <p>No provider reference was recorded. This estimate cannot be corrected here.</p>}
          {review.supportsEstimateCorrection && providerReference && <div key={key}>
            {pending && <p>To send the same correction again, re-enter the exact evidence and amounts you submitted. Mini does not keep those details here.</p>}
            <label>Provider case reference <input class="inp" aria-label="Correction provider case" value={fields.caseId} autoComplete="off" onInput={enter("caseId")} /></label>
            <label>Actual cost (USD) <input class="inp" inputMode="decimal" value={fields.cost} onInput={enter("cost")} /></label>
            <label>Actual input tokens <input class="inp" inputMode="numeric" value={fields.input} onInput={enter("input")} /></label>
            <label>Actual output tokens <input class="inp" inputMode="numeric" value={fields.output} onInput={enter("output")} /></label>
            <p>Enter 0 only if the evidence says zero. This changes Mini’s ledger, not what you pay the provider.</p>
            {exact && <p>Replace {amounts(before)} with {amounts(exact)} in the original billing period.</p>}
            <label><input type="checkbox" aria-label="Confirm exact correction" checked={fields.confirmed} onChange={e => {
              const latest = latestFields();
              setDraft({...latest,confirmed:latest === fields && e.currentTarget.checked});
            }} /> I reviewed separate evidence confirming this exact amount and both token counts.</label>
            <Button kind="primary" disabled={!ready || busy || res.loading || !!res.error || !exact || !fields.confirmed || !validHoldCase(caseId)}
              onClick={() => {
                if (currentDraft.current !== fields || !exact || !fields.confirmed || !validHoldCase(caseId) || res.loading || res.error) return;
                void run({settledAt,providerReference,evidenceReference:caseId,before,after:exact,confirmedUsageAndCost:true});
              }}>{pending ? "Send the same correction again" : "Record correction"}</Button>
          </div>}
        </>;
      }}</Async>}
    </>}
  </Section>;
}
