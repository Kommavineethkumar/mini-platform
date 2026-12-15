import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, KV, Section, Select } from "@mini/kit";
import { toPortalError } from "../host";
import { confirmDialog } from "../kitx";
import * as api from "../portal";
import { fmtTime } from "../util";

const digest = (v: unknown) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const exactAgreement = (a?: api.PartnerResultAgreement) =>
  !!a && (a.revision === 1 || a.revision === 2) && digest(a.digest);
type Artifact = NonNullable<NonNullable<api.PartnerResultReceipt["result"]>["artifact"]>;
type Choice = { id: string; label: string };

export function PartnerResultAttachment({ account, org, author, requestId, recipient, close, readOnly = false }: {
  account: string; org: string; author: string; requestId: string; recipient: string; close: () => void; readOnly?: boolean;
}) {
  const [choices, setChoices] = useState<Choice[] | null>();
  const [selected, setSelected] = useState("");
  const selectedNow = useRef("");
  const [preview, setPreview] = useState<api.PartnerResultPreview>();
  const [pending, setPending] = useState<api.PartnerResultPreview>();
  const [result, setResult] = useState<api.PartnerResultReceipt["result"]>();
  const [decision, setDecision] = useState<api.PartnerAuthorResultDecision>();
  const [decisionRead, paintDecisionRead] = useState<"unchecked" | "checking" | "unverified" | "verified">("unchecked");
  const decisionFresh = useRef(false);
  const setDecisionRead = (next: typeof decisionRead) => {
    decisionFresh.current = next === "verified";
    paintDecisionRead(next);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const live = useRef(false);
  const locked = useRef(false);
  const canRecheckShares = useRef(false);
  canRecheckShares.current = !readOnly && result === null && (choices === null || choices?.length === 0);

  function validArtifact(v: Artifact | null): v is Artifact {
    return !!v && v.recipient === recipient && typeof v.title === "string" && typeof v.kind === "string" &&
      Number.isSafeInteger(v.expiresAt) && v.expiresAt > 0;
  }
  function receipt(v: api.PartnerResultReceipt) {
    const r = v?.result;
    if (v?.requestId !== requestId || (r !== null && (!r || !exactAgreement(r.agreement) || !digest(r.resultDigest) ||
        typeof r.shareId !== "string" || !r.shareId || !Number.isSafeInteger(r.attachedAt) || r.attachedAt <= 0 ||
        typeof r.accepted !== "boolean" || r.workStarted !== false || typeof r.available !== "boolean" ||
        (r.available ? !validArtifact(r.artifact) : r.artifact !== null)))) {
      throw new Error("Portal did not return the exact result receipt for this proposal.");
    }
    return r;
  }
  async function action(fn: () => Promise<void>) {
    if (!live.current || locked.current) return;
    locked.current = true; setBusy(true); setError("");
    try { await fn(); }
    catch (e) { if (live.current) setError(toPortalError(e).message); }
    finally { locked.current = false; if (live.current) setBusy(false); }
  }
  async function open(explicitCheck = false) {
    selectedNow.current = "";
    canRecheckShares.current = false;
    setResult(undefined); setChoices(undefined); setPreview(undefined); setSelected("");
    const saved = receipt(await (readOnly || explicitCheck ? api.checkAttachedPartnerResult(account, org, requestId)
      : api.attachedPartnerResult(account, org, requestId)));
    if (!live.current) return;
    if (saved || readOnly) { setResult(saved); return; }
    setResult(null);
    try {
      const read = () => api.partnerShares(org, account);
      const list = await (explicitCheck ? api.withFreshPortalReads(read) : read());
      if (!live.current) return;
      setChoices(list ? list.shares.filter(s => s.createdBy.id === author && s.recipient === recipient &&
        s.state === "live" && s.id).map(s => ({ id: s.id, label: `${s.title} · ${fmtTime(s.createdAt)} · ${s.id}` })) : null);
    } catch (error) {
      if (live.current) setChoices(null);
      throw error;
    }
  }
  useLayoutEffect(() => {
    live.current = true;
    void action(open);
    return () => { live.current = false; };
  }, []);

  async function review() {
    const share = selectedNow.current;
    if (!choices?.some(c => c.id === share)) return;
    setPreview(undefined);
    const r = await api.previewPartnerResult(account, org, requestId, share);
    if (!live.current) return;
    if (r?.state !== "resultPreviewOnly" || r.requestId !== requestId || r.shareId !== share ||
        !validArtifact(r) || !exactAgreement(r.agreement) || !digest(r.resultDigest) || r.workStarted !== false) {
      throw new Error("Portal did not confirm the exact share and agreement.");
    }
    setPreview(r);
  }
  function finish(saved: ReturnType<typeof receipt>, expected: api.PartnerResultPreview) {
    if (!saved || saved.shareId !== expected.shareId || saved.resultDigest !== expected.resultDigest ||
        saved.agreement.digest !== expected.agreement.digest || saved.agreement.revision !== expected.agreement.revision) {
      throw new Error("Portal has not confirmed this exact attachment. Nothing was repeated.");
    }
    setResult(saved); setPending(undefined); setPreview(undefined);
  }
  async function confirm(expected: api.PartnerResultPreview) {
    if (expected.shareId !== selectedNow.current) return;
    const ok = await confirmDialog({ title: "Attach this reviewed result?", body: "This links the existing share to this agreement. It does not send another message, change access or accept the result.",
      confirmLabel: "Confirm result attachment", danger: false });
    if (!ok || !live.current) return;
    setPending(expected);
    try {
      const reply = await api.attachPartnerResult(account, org, requestId, expected.shareId, expected.resultDigest);
      if (live.current) finish(receipt(reply), expected);
    } catch (error) {
      if (!live.current) return;
      const e = toPortalError(error);
      if (e.status >= 400 && e.status < 500 && e.status !== 408) {
        setPending(undefined); setPreview(undefined);
        throw e;
      }
      setError("Portal did not confirm attachment. Check the exact receipt without submitting again.");
    }
  }
  async function check(expected: api.PartnerResultPreview) {
    const reply = await api.withFreshPortalReads(() => api.attachedPartnerResult(account, org, requestId));
    if (live.current) finish(receipt(reply), expected);
  }

  async function readDecision(expected: NonNullable<api.PartnerResultReceipt["result"]>) {
    setDecisionRead("checking");
    let reply: api.PartnerAuthorResultDecision;
    try {
      reply = await api.withFreshPortalReads(() => api.partnerAuthorResultDecision(account, org, requestId));
    } catch (e) {
      if (live.current) {
        const { status, code } = toPortalError(e);
        if (["forbidden", "unauthenticated", "not_found"].includes(code) ||
            (status >= 400 && status < 500 && status !== 408 && status !== 429)) setDecision(undefined);
        setDecisionRead("unverified");
      }
      throw e;
    }
    if (!live.current) return;
    const mismatch = (message = "Portal did not return the exact result decision.") => {
      setDecision(undefined);
      setDecisionRead("unverified");
      return new Error(message);
    };
    if (reply?.requestId !== requestId) throw mismatch();
    if (reply.changeRequest === undefined || reply.binding === undefined) {
      throw mismatch("This Portal can’t check change requests.");
    }
    const matches = (value: typeof reply.binding) => !!value && exactAgreement(value.agreement) &&
      value.agreement.revision === expected.agreement.revision && value.agreement.digest === expected.agreement.digest &&
      value.resultDigest === expected.resultDigest;
    if (!matches(reply.binding) || reply.decision === undefined || (reply.decision && reply.changeRequest)) throw mismatch();
    const approved = reply.decision, changes = reply.changeRequest;
    if (approved !== null && (!matches(approved) || approved.accepted !== true || approved.workStarted !== false ||
        !Number.isSafeInteger(approved.acceptedAt) || approved.acceptedAt <= 0)) throw mismatch();
    if (changes !== null && (!matches(changes) || changes.workStarted !== false || !Number.isSafeInteger(changes.requestedAt) ||
        changes.requestedAt <= 0 || typeof changes.note !== "string" || !changes.note ||
        changes.note !== changes.note.trim() || [...changes.note].length > 500 ||
        [...changes.note].some(ch => ch !== "\n" && /\p{Cc}/u.test(ch)))) throw mismatch();
    setDecision(reply);
    setDecisionRead("verified");
  }

  return <Section title="Partner result attachment" sub={readOnly ? "This review does not open or change the attached result." : "Only an existing share addressed to this partner can be attached."}>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">Checking result…</p>}
    {result && <>
      <p role="status">Result attached to agreement revision {result.agreement.revision}. {decisionRead === "checking" ? "Checking the current result decision."
        : decisionRead === "unverified" ? "The current result decision could not be verified."
        : decision?.changeRequest ? "The recipient requested changes." : decision
          ? (decision.decision ? `The recipient accepted the result · ${fmtTime(decision.decision.acceptedAt)}.` : "No result decision has been recorded.")
          : (result.accepted ? "The recipient accepted the result." : "It has not been accepted.")}</p>
      {result.artifact ? <ArtifactDetails artifact={result.artifact} /> : <p role="status">The attached result is no longer available.</p>}
      {decision?.changeRequest && <Section title={decisionRead === "verified" ? "Requested changes" : "Last verified change request"} sub={fmtTime(decision.changeRequest.requestedAt)}>
        <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{decision.changeRequest.note}</p>
      </Section>}
      {!readOnly && <Button disabled={busy} onClick={() => void action(() => readDecision(result))}>Check result decision</Button>}
      {decision?.changeRequest && <PartnerResultReplacement
        key={JSON.stringify([account, org, author, requestId, result.resultDigest, decision.changeRequest.requestedAt, decision.changeRequest.note])}
        account={account} org={org} author={author} requestId={requestId} recipient={recipient}
        original={result} changedAt={decision.changeRequest.requestedAt} isAttachmentOpen={() => live.current}
        decisionReady={decisionRead === "verified"} canUseDecision={() => decisionFresh.current} />}

    </>}
    {readOnly && result === null && <p role="status">No result has been attached to this agreement.</p>}
    {!readOnly && result === null && choices !== undefined && !pending && (choices?.length ? <>
      <Select label="Existing partner share" value={selected} disabled={busy}
        options={[{ value: "", label: "Choose a share" }, ...choices.map(c => ({ value: c.id, label: c.label }))]}
        onChange={value => { if (!locked.current) { selectedNow.current = value; setSelected(value); setPreview(undefined); setError(""); } }} />
      <Button disabled={busy || !selected} onClick={() => void action(review)}>Preview result attachment</Button>
      {preview && <Section title={`Reviewed result · Agreement revision ${preview.agreement.revision}`}>
        <ArtifactDetails artifact={preview} />
        <Button kind="primary" disabled={busy} onClick={() => void action(() => confirm(preview))}>Attach reviewed result</Button>
      </Section>}
    </> : <>
      <p role="status">{choices === null ? "Could not check live shares for this partner." : "No live shares you created for this partner are available."}</p>
      <Button disabled={busy} onClick={() => { if (canRecheckShares.current) void action(() => open(true)); }}>Check available shares</Button>
    </>)}
    {pending && <Button disabled={busy} onClick={() => void action(() => check(pending))}>Check that the result was attached</Button>}
    {result === undefined && !pending && !busy && <Button onClick={() => void action(() => open(true))}>Retry attachment lookup</Button>}
    <Button onClick={() => { live.current = false; close(); }}>Close result attachment</Button>
  </Section>;
}

function PartnerResultReplacement({ account, org, author, requestId, recipient, original, changedAt, isAttachmentOpen, decisionReady, canUseDecision }: {
  account: string; org: string; author: string; requestId: string; recipient: string;
  original: NonNullable<api.PartnerResultReceipt["result"]>; changedAt: number;
  isAttachmentOpen: () => boolean; decisionReady: boolean; canUseDecision: () => boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [choices, setChoices] = useState<Choice[] | null>();
  const [selected, setSelected] = useState("");
  const selectedNow = useRef("");
  const [preview, setPreview] = useState<api.PartnerReplacementPreview>();
  const [pending, setPending] = useState<api.PartnerReplacementPreview>();
  const [saved, setSaved] = useState<api.PartnerReplacement>();
  const [pendingPublish, setPendingPublish] = useState<api.PartnerReplacement>();
  const [revisionDecision, setRevisionDecision] = useState<api.PartnerRevisionDecision>();
  const live = useRef(false), locked = useRef(false);
  const active = () => live.current && isAttachmentOpen();
  const blocked = busy || !decisionReady;
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const sameAgreement = (a?: api.PartnerResultAgreement) =>
    exactAgreement(a) && a?.revision === original.agreement.revision && a.digest === original.agreement.digest;
  const notExact = () => new Error("Portal did not confirm the exact revised result.");
  function receipt(reply: api.PartnerReplacementReceipt, expected?: api.PartnerReplacementPreview) {
    const r = reply?.replacement;
    if (reply?.requestId !== requestId || reply.previousResultDigest !== original.resultDigest) throw notExact();
    if (r === null) return null;
    if (r?.state !== "privateReplacement" || !sameAgreement(r.agreement) || r.previousResultDigest !== original.resultDigest ||
        typeof r.shareId !== "string" || !r.shareId || r.shareId === original.shareId || !digest(r.resultDigest) ||
        r.resultDigest === original.resultDigest || !digest(r.reviewDigest) || r.workStarted !== false ||
        typeof r.available !== "boolean" || !Number.isSafeInteger(r.savedAt) || r.savedAt <= 0 ||
        (r.publishedAt != null && (!Number.isSafeInteger(r.publishedAt) || r.publishedAt < r.savedAt)) ||
        (expected && (r.shareId !== expected.candidate.shareId || r.resultDigest !== expected.candidate.resultDigest ||
          r.reviewDigest !== expected.reviewDigest))) throw notExact();
    return r;
  }
  function exactPublishedTarget(current: api.PartnerReplacement | null, expected: api.PartnerReplacement) {
    if (!current || current.shareId !== expected.shareId || current.resultDigest !== expected.resultDigest ||
        current.reviewDigest !== expected.reviewDigest || current.savedAt !== expected.savedAt) throw notExact();
    return current;
  }
  async function action(fn: () => Promise<void>) {
    if (!active() || !canUseDecision() || locked.current) return;
    locked.current = true; setBusy(true); setError("");
    try { await fn(); }
    catch (e) { if (active()) setError(toPortalError(e).message); }
    finally { locked.current = false; if (active()) setBusy(false); }
  }
  async function check() {
    const recheckChoices = choices === null || choices?.length === 0;
    if (recheckChoices) setChoices(null);
    setRevisionDecision(undefined);
    const reply = await api.withFreshPortalReads(() => api.readPartnerReplacement(account, org, requestId, original.resultDigest));
    if (!active()) return;
    const current = receipt(reply, pending);
    if (pendingPublish) {
      const exact = exactPublishedTarget(current, pendingPublish);
      setSaved(exact);
      if (exact.publishedAt || !exact.available) setPendingPublish(undefined);
      else setError("Portal has not confirmed sharing. Nothing was submitted again.");
      return;
    }
    if (current) {
      setSaved(current); setChoices(undefined); setPreview(undefined); setPending(undefined);
    } else if (pending) {
      setError("Portal could not confirm this save. Nothing was submitted again.");
    } else {
      selectedNow.current = "";
      setSaved(undefined); setChoices(recheckChoices ? null : undefined); setSelected(""); setPreview(undefined);
      const read = () => api.partnerShares(org, account);
      const list = await (recheckChoices ? api.withFreshPortalReads(read) : read());
      if (!active()) return;
      if (!Array.isArray(list?.shares)) {
        setChoices(null);
        throw new Error("Could not check live shares for this revised result.");
      }
      setChoices(list.shares.filter(s => s.createdBy.id === author && s.recipient === recipient &&
        s.state === "live" && s.id && s.id !== original.shareId).map(s => ({ id: s.id, label: `${s.title} · ${fmtTime(s.createdAt)} · ${s.id}` })));
    }
  }
  async function review() {
    const share = selectedNow.current;
    if (!share || !choices?.some(c => c.id === share)) return;
    setPreview(undefined);
    const p = await api.previewPartnerReplacement(account, org, requestId, original.resultDigest, share);
    if (!active()) return;
    const c = p?.candidate;
    if (p?.state !== "resultReplacementPreviewOnly" || p.requestId !== requestId || !sameAgreement(p.agreement) ||
        p.previousResultDigest !== original.resultDigest || p.changesRequestedAt !== changedAt ||
        !digest(p.reviewDigest) || p.workStarted !== false || c?.state !== "resultPreviewOnly" || c.requestId !== requestId ||
        c.shareId !== share || !sameAgreement(c.agreement) || c.recipient !== recipient || !digest(c.resultDigest) ||
        c.resultDigest === original.resultDigest || typeof c.title !== "string" || !c.title.trim() || typeof c.kind !== "string" ||
        !Number.isSafeInteger(c.expiresAt) || c.expiresAt <= Date.now() || c.workStarted !== false) throw notExact();
    setPreview(p);
  }
  async function confirm(p: api.PartnerReplacementPreview) {
    if (p.candidate.shareId !== selectedNow.current) return;
    const ok = await confirmDialog({ title: "Save this revised result privately?", confirmLabel: "Confirm private revision save",
      body: "This saves the reviewed revision for you. It does not replace the result the partner sees or send another message.", danger: false });
    if (!ok || !active() || !canUseDecision()) return;
    setPending(p);
    try {
      const reply = await api.savePartnerReplacement(account, org, requestId, original.resultDigest, p.candidate.shareId, p.reviewDigest);
      if (!active()) return;
      const current = receipt(reply, p);
      if (!current) throw notExact();
      setSaved(current); setChoices(undefined); setPending(undefined); setPreview(undefined);
    } catch (e) {
      if (!active()) return;
      const failure = toPortalError(e);
      if (failure.status >= 400 && failure.status < 500 && failure.status !== 408) {
        setPending(undefined); setPreview(undefined); setChoices(undefined);
        throw failure;
      }
      setError("Portal did not confirm the private save. Check the saved revision without submitting again.");
    }
  }

  async function publish(expected: api.PartnerReplacement) {
    if (!expected.available || expected.publishedAt || pendingPublish) return;
    const ok = await confirmDialog({ title: "Share this revision for review?", confirmLabel: "Confirm sharing this revision",
      body: `Share ${expected.shareId} will become the current result on this agreement. This does not send a message, grant access or approve the result.`,
      danger: false });
    if (!ok || !active() || !canUseDecision()) return;
    setPendingPublish(expected);
    try {
      const reply = await api.publishPartnerReplacement(account, org, requestId, original.resultDigest, expected.reviewDigest);
      if (!active()) return;
      const exact = exactPublishedTarget(receipt(reply), expected);
      if (!exact.publishedAt) throw notExact();
      setSaved(exact);
      setPendingPublish(undefined);
    } catch (e) {
      if (!active()) return;
      const failure = toPortalError(e);
      const refused = failure.status >= 400 && failure.status < 500 && failure.status !== 408;
      setError(refused ? `${failure.message} Check whether the exact revision was shared.`
        : "Portal did not confirm sharing. Check the exact revision without submitting again.");
    }
  }

  async function checkRevisionDecision(expected: api.PartnerReplacement) {
    if (!expected.publishedAt || pendingPublish) return;
    setRevisionDecision(undefined);
    try {
      const r = await api.withFreshPortalReads(() => api.readPartnerRevisionDecision(account, org, requestId, original.resultDigest, expected.resultDigest));
      if (!active()) return;
      if (r?.requestId !== requestId || r.previousResultDigest !== original.resultDigest ||
          r.version !== 2 || r.resultDigest !== expected.resultDigest || !sameAgreement(r.agreement) ||
          r.publishedAt !== expected.publishedAt || r.workStarted !== false ||
          (r.reviewState === "awaitingReview" ? r.approval !== null :
            r.reviewState !== "approved" || !r.approval || r.approval.workStarted !== false ||
            !Number.isSafeInteger(r.approval.acceptedAt) || r.approval.acceptedAt < expected.publishedAt)) {
        throw new Error("Unverified revised decision");
      }
      setRevisionDecision(r);
    } catch {
      if (active()) setError("Portal could not verify the decision for this exact revised result.");
    }
  }

  return <Section title="Revised partner result" sub="A private save does not change the result shown on the agreement.">
    {error && <p role="alert">{error}</p>}
    {saved && <p role="status">{saved.publishedAt ? `Revision shared on this agreement · ${fmtTime(saved.publishedAt)}.`
        : `Revision saved privately · ${fmtTime(saved.savedAt)}. ${pendingPublish ? "Sharing has not been confirmed." : "Not shared on this agreement."}`}
      {!saved.available && " The saved share is no longer available."}</p>}
    {saved?.publishedAt && !pendingPublish && <Button disabled={blocked} onClick={() => void action(() => checkRevisionDecision(saved))}>
      Check revised result decision
    </Button>}
    {revisionDecision && <p role="status">{revisionDecision.approval
      ? `Version 2 approved · ${fmtTime(revisionDecision.approval.acceptedAt)}. No work started.`
      : "Version 2 is awaiting review."}</p>}
    {saved && !saved.publishedAt && saved.available && !pendingPublish && <>
      <KV rows={[[ "Saved share", saved.shareId ]]} />
      <Button kind="primary" disabled={blocked} onClick={() => void action(() => publish(saved))}>Share revision for review</Button>
    </>}
    {(!choices?.length || pending) && <Button disabled={blocked} onClick={() => void action(check)}>
      {pendingPublish ? "Check whether revision was shared" : pending || saved ? "Check saved revision" : choices !== undefined ? "Check revised result again" : "Prepare or check a revised result"}
    </Button>}
    {choices && !pending && !saved && (choices.length ? <>
      <Select label="Existing share for the revised result" value={selected} disabled={blocked}
        options={[{ value: "", label: "Choose a share" }, ...choices.map(c => ({ value: c.id, label: c.label }))]}
        onChange={value => { if (canUseDecision() && !locked.current) { selectedNow.current = value; setSelected(value); setPreview(undefined); setError(""); } }} />
      <Button disabled={blocked || !selected} onClick={() => void action(review)}>Preview revised result</Button>
      {preview && <Section title="Reviewed revised result">
        <ArtifactDetails artifact={preview.candidate} />
        <Button kind="primary" disabled={blocked} onClick={() => void action(() => confirm(preview))}>Save revised result privately</Button>
      </Section>}
    </> : <p role="status">No other live shares you created for this partner are available.</p>)}
  </Section>;
}

function ArtifactDetails({ artifact }: { artifact: Artifact }) {
  return <KV rows={[[ "Title", artifact.title ], [ "Kind", artifact.kind ], [ "Recipient", artifact.recipient ], [ "Expires", fmtTime(artifact.expiresAt) ]]} />;
}
