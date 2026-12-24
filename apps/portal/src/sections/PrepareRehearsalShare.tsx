import { useEffect, useRef, useState } from "preact/hooks";
import { Button, FilePicker } from "@mini/kit";
import { layoutBundle } from "@mini/types";
import { mini, toPortalError } from "../host";
import { agentRehearsals, getAccount, type ManagedAgentService, type RehearsalPreview,
  type PreviousRehearsal, type RehearsalPreviewInput, type RehearsalReviewers, type RehearsalPublication } from "../portal";
import { checkLabels, maxRehearsalBytes, parseRehearsal, profileLabels, rehearsalReviewProjection, suite } from "../strategyRehearsal";
import { bare } from "../util";
import { RehearsalEvidence } from "./AgentRehearsalReview";
import { matchesRehearsalShare, rehearsalShareReceipt, type PendingRehearsalShare } from "../rehearsalShareReceipt";

const digest = /^[a-f0-9]{64}$/;
function normalizedComparison(value: RehearsalPreviewInput["comparison"]) {
  const score = (s: typeof value.rows[number]["current"]) => s && { ...s, failedChecks: [...s.failedChecks].sort() };
  return layoutBundle.canonicalJson({ ...value, rows: value.rows.map(row => ({
    ...row, current: score(row.current), candidate: score(row.candidate),
  })).sort((a,b) => a.id.localeCompare(b.id)) });
}

type Comparison = RehearsalPreviewInput["comparison"];
export type FollowUpRehearsal = { previous: PreviousRehearsal; earlierComparison: Comparison;
  receiver: RehearsalPublication["reviewerWorkspace"]; reviewer: RehearsalPublication["reviewer"] };
export type FollowUpPreparation = { service: ManagedAgentService; teams: { id: string; name: string }[]; followUp: FollowUpRehearsal };

function FollowUpChanges({ earlier, revised }: { earlier: Comparison; revised: Comparison }) {
  const sameFixture = earlier.fixtureDigest === revised.fixtureDigest;
  const state = (score?: Comparison["rows"][number]["candidate"]) =>
    score === undefined ? "Not run" : score.passed ? "Passed" : "Failed";
  return <section aria-label="Changed candidate checks">
    <h4>Changed candidate checks</h4>
    {!sameFixture ? <p>The two comparisons use different fixtures. Their results are not directly comparable.</p>
      : <dl>{suite.map(fixture => {
        const prior = earlier.rows.find(row => row.id === fixture.id)?.candidate;
        const next = revised.rows.find(row => row.id === fixture.id)?.candidate;
        const removed = prior && next ? prior.failedChecks.filter(check => !next.failedChecks.includes(check)) : [];
        const added = prior && next ? next.failedChecks.filter(check => !prior.failedChecks.includes(check)) : [];
        return <div key={fixture.id}>
          <dt>{fixture.team}: {fixture.title}</dt>
          <dd>{state(prior)} → {state(next)}{!prior || !next ? " (comparison incomplete)" :
            prior.passed === next.passed && !removed.length && !added.length ? " (unchanged)" : ""}
            {(removed.length > 0 || added.length > 0) && <ul>
              {removed.map(check => <li key={check}>No longer failed: {checkLabels[check]}</li>)}
              {added.map(check => <li key={check}>Newly failed: {checkLabels[check]}</li>)}
            </ul>}
          </dd>
        </div>;
      })}</dl>}
  </section>;
}

export function PrepareRehearsalShare({ account, person, workspace, service, teams, followUp, onClose }: {
  account: string; person: string; workspace: string; service: ManagedAgentService;
  teams: { id: string; name: string }[]; followUp?: FollowUpRehearsal; onClose: () => void;
}) {
  const [comparison, setComparison] = useState<RehearsalPreviewInput["comparison"]>();
  const [chosenTeam, setTeam] = useState("");
  const team = followUp?.receiver.id ?? chosenTeam;
  const [reviewer, setReviewer] = useState("");
  const [choices, setChoices] = useState<RehearsalReviewers>();
  const [preview, setPreview] = useState<RehearsalPreview>();
  const [readingFile, setReadingFile] = useState(false);
  const [fileError, setFileError] = useState("");
  const [audienceError, setAudienceError] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [loadingChoices, setLoadingChoices] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [receiptReady, setReceiptReady] = useState(false);
  const [pending, setPending] = useState<PendingRehearsalShare>();
  const [confirming, paintConfirming] = useState(false);
  const activeShareReview = useRef<RehearsalPreview>();
  const reviewShare = (reviewed?: RehearsalPreview) => {
    activeShareReview.current = reviewed;
    paintConfirming(!!reviewed);
  };
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState("");
  const [receiptReadError, setReceiptReadError] = useState("");
  const receiptRead = useRef<"idle" | "reading" | "failed" | "done">("idle");
  const [missing, setMissing] = useState(false);
  const [published, setPublished] = useState<RehearsalPublication>();
  const mutation = useRef(false);
  const live = useRef(false);
  const fileEpoch = useRef(0);
  const audienceEpoch = useRef(0);
  const previewEpoch = useRef(0);
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const receipts = rehearsalShareReceipt(account, bare(person), bare(workspace), service.id, hostWorkspace);
  const current = () => live.current && getAccount() === account && mini.context?.workspace === hostWorkspace;
  const allowed = teams.filter(t => service.requesterWorkspaceIds.includes(t.id));
  const selected = followUp?.reviewer ?? choices?.reviewers.find(p => p.id === reviewer);
  const validScope = service.canRevise && !service.retired && bare(service.owner.id) === bare(person) && bare(service.team.id) === bare(workspace);
  const serviceMatches = (result: RehearsalPreview["service"]) => result?.id === service.id && result.revision === service.revision;
  const prior = followUp?.previous;
  const respondingTo = prior?.publicationId;
  const audienceReady = followUp ? allowed.some(t => t.id === team) : choices?.reviewerWorkspace.id === team;
  const matchesPrevious = (value?: PreviousRehearsal) => prior ? value?.publicationId === prior.publicationId &&
    value.comparisonDigest === prior.comparisonDigest && value.serviceRevision === prior.serviceRevision &&
    value.decision === prior.decision && value.decisionRecordedAt === prior.decisionRecordedAt : value === undefined;
  const loadReceipt = async () => {
    if (!validScope || !current() || (receiptRead.current !== "idle" && receiptRead.current !== "failed")) return;
    receiptRead.current = "reading";
    setReceiptReadError("");
    try {
      const saved = await receipts.read();
      if (current()) { receiptRead.current = "done"; setPending(saved); setReceiptReady(true); }
    } catch {
      if (current()) {
        receiptRead.current = "failed";
        setReceiptReadError("Mini could not read the saved rehearsal share check.");
      }
    }
  };
  useEffect(() => {
    live.current = true;
    void loadReceipt();
    return () => { live.current = false; };
  }, []);
  const clearPreview = () => { previewEpoch.current++; reviewShare(); setPreview(undefined); setPreviewError(""); setPreviewing(false); };
  const read = async (file?: File) => {
    if (!current() || !validScope || mutation.current) return;
    const seq = ++fileEpoch.current;
    clearPreview(); setComparison(undefined); setFileError(""); setReadingFile(false);
    if (!file) return;
    if (file.size > maxRehearsalBytes) { setFileError("Choose a rehearsal file smaller than 32 KB."); return; }
    setReadingFile(true);
    try {
      const result = rehearsalReviewProjection(parseRehearsal(await file.text()));
      if (current() && seq === fileEpoch.current) setComparison(result);
    } catch (e) {
      if (current() && seq === fileEpoch.current) setFileError(toPortalError(e).message);
    } finally {
      if (current() && seq === fileEpoch.current) setReadingFile(false);
    }
  };
  const load = async (selectedTeam: string, after?: string) => {
    if (!current() || !validScope || mutation.current) return;
    if (!after) { clearPreview(); setTeam(selectedTeam); setReviewer(""); setChoices(undefined); }
    const seq = ++audienceEpoch.current;
    setAudienceError(""); setLoadingChoices(false);
    if (!allowed.some(t => t.id === selectedTeam)) return;
    setLoadingChoices(true);
    try {
      const page = await agentRehearsals.reviewers(account, workspace, service, selectedTeam, after);
      if (!current() || seq !== audienceEpoch.current) return;
      if (!serviceMatches(page.service) || page.reviewerWorkspace?.id !== selectedTeam || !Array.isArray(page.reviewers)) {
        throw new Error("Portal did not return reviewers for the selected service and team.");
      }
      setChoices(prior => ({ ...page, reviewers: after && prior?.reviewerWorkspace.id === selectedTeam
        ? [...prior.reviewers, ...page.reviewers.filter(r => !prior.reviewers.some(p => p.id === r.id))]
        : page.reviewers }));
    } catch (e) {
      if (current() && seq === audienceEpoch.current) setAudienceError(toPortalError(e).message);
    } finally {
      if (current() && seq === audienceEpoch.current) setLoadingChoices(false);
    }
  };
  const prepare = async () => {
    if (!current() || !validScope || !comparison || !selected || !audienceReady || previewing || mutation.current) return;
    const seq = ++previewEpoch.current;
    reviewShare(); setPreview(undefined); setPreviewError(""); setPreviewing(true);
    const input = { reviewerWorkspaceId: team, reviewerId: selected.id, comparison, ...(respondingTo ? { respondingTo } : {}) };
    try {
      if (prior) {
        const saved = await agentRehearsals.open(account, prior.publicationId);
        if (!current() || seq !== previewEpoch.current) return;
        const old = saved?.publication;
        if (old?.id !== prior.publicationId || old.comparisonDigest !== prior.comparisonDigest ||
            old.service.id !== service.id || old.service.revision !== prior.serviceRevision ||
            bare(old.author.id) !== bare(person) || old.providerWorkspace.id !== workspace ||
            old.reviewerWorkspace.id !== team || old.reviewer.id !== selected.id ||
            saved.decision?.publicationId !== prior.publicationId || saved.decision.reviewBinding !== old.reviewBinding ||
            saved.decision.reviewer?.id !== selected.id ||
            saved.decision.decision !== prior.decision || saved.decision.recordedAt !== prior.decisionRecordedAt) {
          throw new Error("Portal did not return the exact earlier review for this follow-up.");
        }
        if (saved.followUpVersion !== 1) {
          setPreviewError("This Portal does not support linked follow-up rehearsals. Upgrade Portal, then preview again. Your comparison is still loaded.");
          return;
        }
      }
      const result = await agentRehearsals.preview(account, workspace, service, input);
      if (!current() || seq !== previewEpoch.current) return;
      if (!serviceMatches(result.service) || result.providerWorkspace?.id !== workspace || result.reviewerWorkspace?.id !== team ||
          result.reviewer?.id !== selected.id || result.published !== false || result.portalVerifiedReplay !== false ||
          !digest.test(result.comparisonDigest) || !digest.test(result.reviewBinding) || !matchesPrevious(result.previousReview) ||
          normalizedComparison(result.comparison) !== normalizedComparison(comparison)) {
        throw new Error("Portal did not return the exact selected reviewer and comparison.");
      }
      setPreview(result);
    } catch (e) {
      if (current() && seq === previewEpoch.current) setPreviewError(toPortalError(e).message);
    } finally {
      if (current() && seq === previewEpoch.current) setPreviewing(false);
    }
  };

  const withShareLock = async (work: () => Promise<void>) => {
    if (mutation.current || !current()) return;
    mutation.current = true;
    setShareBusy(true); setShareError("");
    try { await work(); }
    catch (e) { if (current()) setShareError(toPortalError(e).message); }
    finally { mutation.current = false; if (current()) setShareBusy(false); }
  };
  const acceptSaved = async (attempt: PendingRehearsalShare, saved: RehearsalPublication) => {
    if (!matchesRehearsalShare(saved, attempt, bare(person), bare(workspace))) {
      throw new Error("Portal did not confirm this exact rehearsal. Check the original share.");
    }
    const cleared = await receipts.exchange(attempt, undefined);
    if (!current()) return;
    if (!cleared) {
      const newer = await receipts.read();
      if (!current()) return;
      setPending(newer);
    } else setPending(undefined);
    setPublished(saved);
  };
  const share = () => {
    if (!confirming || activeShareReview.current !== preview || !validScope || !receiptReady || !preview || !comparison || !selected || pending || published ||
        preview.reviewer.id !== selected.id || preview.reviewerWorkspace.id !== team || !matchesPrevious(preview.previousReview)) return;
    const seq = previewEpoch.current;
    const attempt: PendingRehearsalShare = { v:1, serviceId:service.id, revision:service.revision,
      requestId:crypto.randomUUID(), reviewerId:selected.id, reviewerWorkspaceId:team,
      comparisonDigest:preview.comparisonDigest, reviewBinding:preview.reviewBinding, ...(respondingTo ? { respondingTo } : {}) };
    return withShareLock(async () => {
      reviewShare(); setMissing(false);
      if (!(await receipts.exchange(undefined, attempt))) {
        const older = await receipts.read();
        if (current()) setPending(older);
        throw new Error("Another view is checking a share for this service. Open the exact receipt before sharing.");
      }
      if (!current() || seq !== previewEpoch.current) {
        await receipts.exchange(attempt, undefined);
        return;
      }
      setPending(attempt);
      try {
        const saved = await agentRehearsals.publish(account, workspace, service, attempt.requestId, attempt.reviewBinding,
          { reviewerWorkspaceId:attempt.reviewerWorkspaceId, reviewerId:attempt.reviewerId, comparison,
            ...(attempt.respondingTo ? { respondingTo: attempt.respondingTo } : {}) });
        await acceptSaved(attempt, saved.publication);
      } catch (e) {
        if (!current()) return;
        const failure = toPortalError(e);
        const detail = failure.detail as { code?: string } | undefined;
        if (failure.status === 400 && failure.code === "invalid_input" && detail?.code === "agent_rehearsal_reviewer_unavailable") {
          // This refusal happens before publication, after the origin has checked for any exact prior receipt.
          clearPreview();
          const cleared = await receipts.exchange(attempt, undefined).catch(() => false);
          if (!current()) return;
          if (cleared) {
            setPending(undefined);
            setShareError("The named reviewer is no longer eligible. Nothing was shared. Your comparison is still loaded.");
          } else {
            const newer = await receipts.read().catch(() => attempt);
            if (!current()) return;
            setPending(newer);
            setShareError("The named reviewer is no longer eligible. Check the local share receipt before sharing again.");
          }
          return;
        }
        setShareError("Portal did not confirm the share. Check the exact share without sending it again.");
      }
    });
  };
  const checkShare = (dismiss = false) => {
    if (!pending || (dismiss && !missing)) return;
    const attempt = pending;
    return withShareLock(async () => {
      setMissing(false);
      let receipt: Awaited<ReturnType<typeof agentRehearsals.receipt>>;
      try {
        receipt = await agentRehearsals.receipt(account, workspace, attempt.serviceId, attempt.requestId);
      } catch (e) {
        const failure = toPortalError(e);
        if (failure.status !== 404 || failure.code !== "not_found" ||
            failure.message !== "Rehearsal publication request not found.") throw e;
        if (!current()) return;
        if (dismiss) {
          const cleared = await receipts.exchange(attempt, undefined);
          if (!current()) return;
          const newer = cleared ? undefined : await receipts.read();
          if (!current()) return;
          setPending(newer); clearPreview();
          if (!cleared) setShareError("Another view changed the pending receipt. Check it before sharing.");
        } else {
          setMissing(true);
          setShareError("Portal has no receipt for this request yet. The original request might still arrive.");
        }
        return;
      }
      if (current()) {
        if (receipt.requestId !== attempt.requestId) throw new Error("Portal returned a different share receipt.");
        await acceptSaved(attempt, receipt.publication);
      }
    });
  };

  return <section aria-label="Prepare rehearsal review">
    <h4>{followUp ? "Prepare follow-up rehearsal" : "Prepare rehearsal"} · {service.name} · version {service.revision}</h4>
    {followUp && <p>In response to comparison <code>{followUp.previous.comparisonDigest.slice(0, 12)}</code>. The original review stays unchanged.</p>}
    {shareError && <p role="alert">{shareError}</p>}
    {receiptReadError && <div role="alert">{receiptReadError} <Button size="sm" onClick={() => void loadReceipt()}>Retry saved share check</Button></div>}
    {published && <p role="status">{published.previousReview?.publicationId !== respondingTo ? "Recovered a previous share; this preparation was not sent. " : ""}
      Shared with {published.reviewer.name} for version {published.service.revision}. Find it in Sent rehearsals.</p>}
    {pending && <section aria-label="Pending rehearsal share">
      <p>{pending.respondingTo !== respondingTo && "This pending share is for a different review. "}
        Mini could not tell whether your last share, for version {pending.revision}, went through. Checking does not send it again.</p>
      <Button disabled={shareBusy} onClick={() => checkShare()}>Check whether it was shared</Button>
      {missing && <>
        <p>This stops the check on this device. It does not cancel a request that is still on its way.</p>
        <Button disabled={shareBusy} onClick={() => checkShare(true)}>Stop checking this share</Button>
      </>}
    </section>}
    {!validScope ? <p>The service listing changed. Reopen the current listing.</p> : !pending && !published && <>
      <p>Opening a file stays on this device. Preview sends only the synthetic comparison to Portal to check, and does not share it with a teammate.</p>
      <div style={{ display: "grid", gap: "var(--sp-2)" }}>
        <FilePicker label="Rehearsal JSON file" hint="Up to 32 KB." disabled={shareBusy} accept=".json,application/json"
          emptyText={readingFile ? "Reading file on this device…" : fileError ? "File not loaded"
            : comparison ? "Offline rehearsal loaded. Nothing shared." : undefined}
          onFiles={fs => void read(fs[0])} />
        {fileError && <p role="alert">{fileError}</p>}
        {comparison && <section class="hint" aria-label="Local comparison summary">
          Current: {profileLabels[comparison.names.current]} · Candidate: {profileLabels[comparison.names.candidate]} · Scored in both: {comparison.rows.filter(row => row.current && row.candidate).length} of {comparison.rows.length} fixtures.
        </section>}
        {followUp ? <p>Same receiving team and reviewer: {followUp.receiver.name} · {followUp.reviewer.name}.</p> : <>
        <label>Receiving team <select disabled={shareBusy} value={team} onChange={e => void load(e.currentTarget.value)}>
          <option value="">Choose a team</option>
          {allowed.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select></label>
        {loadingChoices && <p role="status">Checking eligible reviewers…</p>}
        {audienceError && <p role="alert">{audienceError} {team && <Button size="sm" onClick={() => load(team)}>Reload reviewers</Button>}</p>}
        {choices && (choices.reviewers.length ? <label>Named reviewer
          <select disabled={shareBusy} value={reviewer} onChange={e => { clearPreview(); setReviewer(e.currentTarget.value); }}>
            <option value="">Choose a reviewer</option>
            {choices.reviewers.map(r => <option key={r.id} value={r.id}>{r.name} ({r.id.slice(-8)})</option>)}
          </select></label> : <p>No eligible reviewers in this team.</p>)}
        {choices?.nextAfter && <Button size="sm" disabled={loadingChoices} onClick={() => load(team, choices.nextAfter ?? undefined)}>More reviewers</Button>}
        </>}
        {followUp && !audienceReady && <p>The original team is no longer eligible for this service.</p>}
        <Button size="sm" disabled={!comparison || !selected || !audienceReady || previewing || shareBusy} onClick={prepare}>Preview for reviewer</Button>
        {previewing && <p role="status">Preparing exact preview…</p>}
        {previewError && <p role="alert">{previewError}</p>}
      </div>
      {preview && <section aria-label="Comparison preview">
        <RehearsalEvidence publication={preview} />
        {followUp && <FollowUpChanges earlier={followUp.earlierComparison} revised={preview.comparison} />}
        {confirming ? <fieldset class="portal-fieldset" aria-label="Confirm rehearsal share">
          <p>Share this exact offline comparison with {preview.reviewer.name} ({preview.reviewerWorkspace.name})?</p>
          <Button kind="primary" disabled={shareBusy || !receiptReady} onClick={share}>Confirm share</Button>
          <Button disabled={shareBusy} onClick={() => reviewShare()}>Cancel share</Button>
        </fieldset> : <Button kind="primary" disabled={shareBusy || !receiptReady} onClick={() => reviewShare(preview)}>Share with reviewer</Button>}
      </section>}
    </>}
    <Button disabled={shareBusy} onClick={onClose}>{followUp ? "Back to reviews" : "Back to listings"}</Button>
  </section>;
}
