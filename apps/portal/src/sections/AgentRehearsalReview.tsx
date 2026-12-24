import type { ComponentChildren } from "preact";
import type { FollowUpPreparation } from "./PrepareRehearsalShare";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Pill } from "@mini/kit";
import { mini, toPortalError } from "../host";
import { agentRehearsals, agentServices, getAccount, withFreshPortalReads, type OpenRehearsal, type RehearsalPublication, type PilotReadiness, type PilotReadinessBlocker, type PilotPlanPreview, type PilotStopCondition, type PilotPlanRole, type PilotPlanChoice, type SharedPilotPlan,
  type AgentServiceDirectory, type PreviousRehearsal, type RehearsalPreview, type RehearsalAction, type RehearsalDirection, type RehearsalPage, type RehearsalSummary } from "../portal";
import { checkLabels, profileLabels, suite } from "../strategyRehearsal";
import { bare, fmtTime } from "../util";
import { rehearsalDecisionReceipt, type PendingRehearsalDecision } from "../rehearsalDecisionReceipt";

const choices: Record<RehearsalAction, string> = { acknowledge: "Acknowledge", request_changes: "Request changes" };
const feedbackText = (value: string) => value.replace(/\r\n/g, "\n").trim();
const feedbackLength = (value: string) => [...value].length;
const validFeedback = (value: string) => feedbackLength(value) <= 500 && !/\p{Cc}/u.test(value.replace(/[\n\t]/g, ""));
const usableDigestHint = (hint: unknown): hint is string => typeof hint === "string" && /^[a-f0-9]{12}$/.test(hint);
const outcome = (action: RehearsalAction | null) => action === "acknowledge"
  ? "Acknowledged" : action === "request_changes" ? "Changes requested" : "No decision yet";

function previousReview(value: PreviousRehearsal | undefined): PreviousRehearsal | undefined {
  return value && /^asr_[A-Za-z0-9_-]{8,100}$/.test(value.publicationId) &&
    /^[a-f0-9]{64}$/.test(value.comparisonDigest) && Number.isSafeInteger(value.serviceRevision) &&
    value.serviceRevision > 0 && value.decision === "request_changes" &&
    Number.isSafeInteger(value.decisionRecordedAt) && value.decisionRecordedAt > 0 ? value : undefined;
}

const pilotBlockerLabels: Record<PilotReadinessBlocker, string> = {
  required_check_failed: "Required check failed",
  case_not_run: "Case did not run",
  candidate_unchanged: "Candidate settings are unchanged",
  review_changes_requested: "The named reviewer requested changes",
  review_pending: "Waiting for the named reviewer",
  reviewer_unavailable: "The named reviewer is no longer eligible",
};
function pilotMatches(value: PilotReadiness, p: RehearsalPublication): boolean {
  const expected = p.comparison.configs.candidate;
  const config = value?.candidateConfig;
  return value?.publicationId === p.id && value.serviceId === p.service.id && value.serviceRevision === p.service.revision
    && value.comparisonDigest === p.comparisonDigest && value.fixtureDigest === p.comparison.fixtureDigest
    && !!config && Object.keys(config).length === Object.keys(expected).length
    && Object.entries(expected).every(([k, v]) => config[k as keyof typeof config] === v)
    && value.portalVerifiedReplay === false && Array.isArray(value.blockers)
    && value.blockers.every(b => typeof b === "string" && Object.hasOwn(pilotBlockerLabels, b))
    && Array.isArray(value.evidenceIssues) && value.evidenceIssues.every(issue => {
      if (!issue || (issue.lane !== "current" && issue.lane !== "candidate")) return false;
      const row = p.comparison.rows.find(r => r.id === issue.case && r.team === issue.team);
      return !!row && value.blockers.includes(issue.reason) &&
        (issue.reason === "case_not_run" ? row[issue.lane] == null :
          issue.reason === "required_check_failed" && row[issue.lane]?.passed === false);
    })
    && (value.state === "blocked" ? value.blockers.length > 0 :
      value.state === "ready_for_pilot_review" && !value.blockers.length && !value.evidenceIssues.length && !p.failed && !p.incomplete);
}

const pilotStops: Record<PilotStopCondition, string> = {
  service_or_participant_changed: "The service revision or either participant changes.",
  required_check_failed: "A required synthetic check fails.",
  unexpected_unconfirmed_usage: "Usage is unexpectedly unconfirmed.",
  fixture_limits_exceeded: "The fixture limits are exceeded.",
  live_access_required: "Continuing would need live data or a live provider.",
};

function pilotPlanMatches(value: PilotPlanPreview, p: RehearsalPublication): boolean {
  const limits = value?.limits;
  return value?.kind === "mini.agent.synthetic-pilot-plan.v1" && value.state === "draft_only"
    && value.publicationId === p.id && value.serviceId === p.service.id && value.serviceRevision === p.service.revision
    && value.comparisonDigest === p.comparisonDigest && value.fixtureDigest === p.comparison.fixtureDigest
    && value.reviewBinding === p.reviewBinding && /^[a-f0-9]{64}$/.test(value.planDigest)
    && Number.isSafeInteger(value.acknowledgmentRecordedAt) && value.acknowledgmentRecordedAt >= p.publishedAt
    && value.people?.owner?.userId === p.author.id && value.people?.owner?.workspaceId === p.providerWorkspace.id
    && value.people?.independentReviewer?.userId === p.reviewer.id && value.people?.independentReviewer?.workspaceId === p.reviewerWorkspace.id
    && Array.isArray(value.cases) && value.cases.length === p.comparison.rows.length
    && p.comparison.rows.every(row => value.cases.filter(c => c?.id === row.id && c.fixtureTeam === row.team).length === 1)
    && (["current", "candidate"] as const).every(lane => {
      const actual = value.lanes?.[lane], expected = p.comparison.configs[lane];
      return actual && Object.keys(actual).length === Object.keys(expected).length
        && Object.entries(expected).every(([k, v]) => actual[k as keyof typeof actual] === v);
    })
    && limits?.mode === "offline_fixtures_only" && limits.attemptsPerCasePerLane === 1
    && limits.maxFixtureAttempts === p.comparison.rows.length * 2
    && limits.liveProviderCalls === 0 && limits.productionTraffic === 0 && limits.workspaceWrites === 0
    && Array.isArray(value.stopWhen) && value.stopWhen.length === Object.keys(pilotStops).length
    && Object.keys(pilotStops).every(key => value.stopWhen.includes(key as PilotStopCondition))
    && value.onStop === "leave_current_configuration_unchanged"
    && Array.isArray(value.requiresSeparateDecisions) && value.requiresSeparateDecisions.join("/") === "owner/independentReviewer"
    && value.portalVerifiedReplay === false;
}

function sharedPilotMatches(value: SharedPilotPlan, publication: RehearsalPublication, role: PilotPlanRole, digest?: string) {
  if (!value?.plan || !pilotPlanMatches(value.plan, publication) || (digest && value.plan.planDigest !== digest)
    || value.executionAuthorized !== false || value.yourRole !== role || typeof value.current !== "boolean"
    || !Number.isSafeInteger(value.sharedAt) || value.sharedAt < value.plan.acknowledgmentRecordedAt
    || !Array.isArray(value.decisions) || value.decisions.length > 2
    || value.decisions.some(d => !d || (d.role !== "owner" && d.role !== "independentReviewer") ||
      (d.choice !== "hold" && d.choice !== "recommend") || !Number.isSafeInteger(d.recordedAt) || d.recordedAt < value.sharedAt)
    || new Set(value.decisions.map(d => d.role)).size !== value.decisions.length) return false;
  const state = value.decisions.some(d => d.choice === "hold") ? "hold" :
    value.decisions.length === 2 ? "both_recommend" : "awaiting_decisions";
  return value.state === state && value.canDecide === (value.current && !value.decisions.some(d => d.role === role));
}

const planChoiceLabel = (choice: PilotPlanChoice) => choice === "hold" ? "Hold" : "Recommend";
function PilotPlanTerms({ plan, publication }: { plan: PilotPlanPreview; publication: RehearsalPublication }) {
  return <>
    <p>{publication.author.name} ({publication.providerWorkspace.name}) and {publication.reviewer.name} ({publication.reviewerWorkspace.name}) decide separately. The rehearsal acknowledgment is not that decision.</p>
    <p>{plan.cases.length} cases, one attempt per case in each lane, up to {plan.limits.maxFixtureAttempts} total. No live provider calls, production traffic or workspace writes.</p>
    <ul>{plan.cases.map(c => <li key={c.id}>{suite.find(s => s.id === c.id)?.title ?? c.id} · {c.fixtureTeam}</li>)}</ul>
    <p>Stop and leave the current configuration unchanged if:</p>
    <ul>{plan.stopWhen.map(reason => <li key={reason}>{pilotStops[reason]}</li>)}</ul>
    <p class="muted">Plan fingerprint: <code>{plan.planDigest}</code></p>
  </>;
}

function SharedPilotReview({ account, publication, pilotRole: role, draft }: {
  account: string; publication: RehearsalPublication; pilotRole: PilotPlanRole; draft?: PilotPlanPreview;
}) {
  const [saved, setSaved] = useState<SharedPilotPlan>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [choice, paintChoice] = useState<{ action: "share" | PilotPlanChoice; digest: string }>();
  const activeChoice = useRef<typeof choice>();
  const setChoice = (next?: typeof choice) => { activeChoice.current = next; paintChoice(next); };
  useLayoutEffect(() => () => { activeChoice.current = undefined; }, []);
  const [uncertain, setUncertain] = useState<{ digest: string; action: "share" | PilotPlanChoice }>();
  const running = useRef(false);
  const live = useRef(true);
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const current = () => live.current && getAccount() === account && mini.context?.workspace === hostWorkspace;
  useEffect(() => {
    live.current = true;
    const off = mini.on?.("context", () => {
      if (!current()) {
        setSaved(undefined); setError(""); setChoice(undefined); setUncertain(undefined); setBusy(false);
      }
    });
    return () => { live.current = false; off?.(); };
  }, []);

  const act = async (action: "read" | "share" | PilotPlanChoice, reviewed?: typeof choice) => {
    if (running.current || !current()) return;
    const digest = action === "share" ? draft?.planDigest
      : action === "read" ? uncertain?.digest ?? saved?.plan.planDigest
      : saved?.plan.planDigest;
    if (action !== "read" && (!digest || activeChoice.current !== reviewed || reviewed?.action !== action || reviewed.digest !== digest || uncertain ||
      (action === "share" ? role !== "owner" || !!saved : !saved?.canDecide))) return;
    running.current = true; setBusy(true); setError(""); setChoice(undefined);
    const previous = uncertain;
    try {
      const next = action === "read" ? await agentRehearsals.readPilotPlan(account, publication.id)
        : action === "share" ? await agentRehearsals.sharePilotPlan(account, publication.id, digest!)
        : await agentRehearsals.decidePilotPlan(account, publication.id, digest!, action);
      if (!current()) return;
      if (!sharedPilotMatches(next, publication, role, digest) ||
        (action !== "read" && action !== "share" && !next.decisions.some(d => d.role === role && d.choice === action))) {
        throw new Error("Portal returned a different plan or decision.");
      }
      setSaved(next);
      setUncertain(undefined);
      if (action === "read" && previous && previous.action !== "share" && !next.decisions.some(d => d.role === role)) {
        setError("No decision from you is recorded on this plan. Review it before choosing again.");
      }
    } catch (e) {
      if (!current()) return;
      if (action === "read") {
        setSaved(undefined);
        if (toPortalError(e).status === 404) {
          setError("Portal shows no shared plan for this rehearsal.");
          setUncertain(undefined);
        } else setError("Mini could not confirm the saved pilot plan.");
      } else {
        setUncertain({digest: digest!, action});
        setSaved(undefined);
        setError("Mini did not get a confirmation. Check the saved pilot plan before trying again.");
      }
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  };

  return <section aria-label="Shared pilot plan">
    <h3>Shared pilot plan</h3>
    <Button size="sm" disabled={busy} onClick={() => void act("read")}>Check saved pilot plan</Button>
    {error && <p role="alert">{error}</p>}
    {role === "owner" && draft && !saved && !uncertain &&
      <Button size="sm" disabled={busy} onClick={() => setChoice({action:"share", digest:draft.planDigest})}>Share this pilot plan</Button>}
    {saved && <>
      <p role="status">{saved.state === "hold" ? "Hold" : saved.state === "both_recommend" ? "Both leads recommend" : "Waiting for separate decisions"}</p>
      <p>Recommendations do not authorize or start a pilot.</p>
      {!saved.current && <p>This plan is historical. No new decisions can be recorded.</p>}
      <PilotPlanTerms plan={saved.plan} publication={publication} />
      {saved.decisions.length > 0 && <ul aria-label="Pilot plan decisions">
        {saved.decisions.map(d => <li key={d.role}>{d.role === "owner" ? publication.author.name : publication.reviewer.name}: {planChoiceLabel(d.choice)}</li>)}
      </ul>}
      {saved.canDecide && !uncertain && <>
        <Button size="sm" disabled={busy} onClick={() => setChoice({action:"recommend", digest:saved.plan.planDigest})}>Recommend this pilot plan</Button>
        <Button size="sm" disabled={busy} onClick={() => setChoice({action:"hold", digest:saved.plan.planDigest})}>Hold this pilot plan</Button>
      </>}
    </>}
    {choice && choice.digest === (choice.action === "share" ? draft?.planDigest : saved?.plan.planDigest) && <fieldset class="portal-fieldset" aria-label="Confirm pilot plan action">
      <p>{choice.action === "share" ? `Share this exact draft with ${publication.reviewer.name}?` :
        `Record ${planChoiceLabel(choice.action)} on this exact plan? You cannot change the recorded decision.`}</p>
      <Button size="sm" disabled={busy} onClick={() => void act(choice.action, choice)}>
        {choice.action === "share" ? "Confirm pilot plan share" : `Confirm pilot ${planChoiceLabel(choice.action)}`}
      </Button>
      <Button size="sm" kind="ghost" disabled={busy} onClick={() => { if (!running.current && activeChoice.current === choice) setChoice(undefined); }}>Cancel</Button>
    </fieldset>}
  </section>;
}

function PilotReviewCheck({ account, publication, canShare }: { account: string; publication: RehearsalPublication; canShare: boolean }) {
  const [result, setResult] = useState<PilotReadiness>();
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<PilotPlanPreview>();
  const [planError, setPlanError] = useState("");
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  const running = useRef(false);
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const current = () => live.current && getAccount() === account && mini.context?.workspace === hostWorkspace;
  useEffect(() => {
    live.current = true;
    const off = mini.on?.("context", () => {
      if (!current()) { setResult(undefined); setError(""); setPlan(undefined); setPlanError(""); setBusy(false); }
    });
    return () => { live.current = false; off?.(); };
  }, []);
  const check = async () => {
    if (running.current || !current()) return;
    running.current = true; setBusy(true); setResult(undefined); setError(""); setPlan(undefined); setPlanError("");
    try {
      const next = await agentRehearsals.pilotReadiness(account, publication.id);
      if (!current()) return;
      if (!pilotMatches(next, publication)) setError("Portal did not confirm readiness for this comparison.");
      else setResult(next);
    } catch (e) {
      if (current()) setError(toPortalError(e).status === 409
        ? "The service changed. Open a rehearsal for the current service revision."
        : "Portal did not confirm readiness for this comparison.");
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  };
  const preview = async () => {
    if (running.current || !current() || result?.state !== "ready_for_pilot_review") return;
    running.current = true; setBusy(true); setPlan(undefined); setPlanError("");
    try {
      const draft = await agentRehearsals.pilotPlanPreview(account, publication.id);
      if (!current()) return;
      if (pilotPlanMatches(draft, publication)) setPlan(draft);
      else setPlanError("Portal did not confirm a plan for this comparison.");
    } catch (e) {
      if (current()) {
        if (toPortalError(e).status === 409) {
          setResult(undefined);
          setPlanError("This plan is no longer current. Check rehearsal readiness again.");
        } else setPlanError("Portal did not confirm a plan for this comparison.");
      }
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  };
  return <section aria-label="Pilot-review readiness">
    <h3>Pilot-review readiness</h3>
    <Button size="sm" disabled={busy} onClick={() => void check()}>Check pilot-review readiness</Button>
    {busy && <p role="status">Checking the exact comparison…</p>}
    {error && <p role="alert">{error}</p>}
    {planError && <p role="alert">{planError}</p>}
    {result && <>
      <p role="status">{result.state === "ready_for_pilot_review" ? "Ready for pilot review" : "Not ready for pilot review"}</p>
      <p class="muted">This is synthetic rehearsal evidence. Portal did not verify the replay. This does not approve or start a pilot.</p>
      {result.state === "ready_for_pilot_review" &&
        <Button size="sm" kind="ghost" disabled={busy} onClick={() => void preview()}>Preview pilot plan</Button>}
      {result.blockers.length > 0 && <ul>
        {result.blockers.filter(b => !result.evidenceIssues.some(i => i.reason === b)).map(b => <li key={b}>{pilotBlockerLabels[b]}</li>)}
        {result.evidenceIssues.map(i => <li key={`${i.case}/${i.lane}`}>{i.team} · {suite.find(s => s.id === i.case)?.title} · {i.lane === "candidate" ? "Candidate" : "Current"}: {pilotBlockerLabels[i.reason]}</li>)}
      </ul>}
    </>}
    {plan && <section aria-label="Pilot plan draft">
      <h4>Pilot plan draft</h4>
      <p>Offline fixtures only. No approval, schedule, or work was created.</p>
      <PilotPlanTerms plan={plan} publication={publication} />
    </section>}
    {canShare && <SharedPilotReview account={account} publication={publication} pilotRole="owner" draft={plan} />}
  </section>;
}

type ServiceRevisionState = "checking" | "current" | "historical" | "unavailable";
const serviceRevisionWords: Record<ServiceRevisionState, string> = {
  checking: "Checking service listing…",
  current: "Current in your directory at this check.",
  historical: "Historical: your directory lists a newer service revision.",
  unavailable: "Service revision could not be verified.",
};

function serviceRevisionStatus(directory: AgentServiceDirectory | undefined, direction: RehearsalDirection, p: RehearsalPublication): ServiceRevisionState {
  const rows = direction === "received" ? directory?.offered : directory?.canManage === true ? directory.managed : undefined;
  if (!Array.isArray(rows) || !Number.isSafeInteger(p.service.revision) || p.service.revision < 1) return "unavailable";
  // Only the one current listing this viewer could already read. Absence can also mean a limited listing or no access.
  const same = rows.filter(row => row?.id === p.service.id);
  const row = same[0];
  if (same.length !== 1 || row.team?.id !== p.providerWorkspace.id || row.retired !== false ||
      !Number.isSafeInteger(row.revision) || row.revision < p.service.revision) return "unavailable";
  return row.revision === p.service.revision ? "current" : "historical";
}

function sameReviewForServiceCheck(current: RehearsalPublication | undefined, p: RehearsalPublication): boolean {
  return current?.published === true && current.id === p.id &&
    /^[a-f0-9]{64}$/.test(p.comparisonDigest) && current.comparisonDigest === p.comparisonDigest &&
    /^[a-f0-9]{64}$/.test(p.reviewBinding) && current.reviewBinding === p.reviewBinding &&
    current.service?.id === p.service.id && current.service?.revision === p.service.revision &&
    current.author?.id === p.author.id && current.reviewer?.id === p.reviewer.id &&
    current.providerWorkspace?.id === p.providerWorkspace.id && current.reviewerWorkspace?.id === p.reviewerWorkspace.id;
}

function RehearsalServiceRevision({ account, workspace, direction, publication, current, disabled, onUnavailable }: {
  account: string; workspace: string; direction: RehearsalDirection; publication: RehearsalPublication;
  current: () => boolean; disabled: boolean; onUnavailable: () => void;
}) {
  const [status, setStatus] = useState<ServiceRevisionState>();
  const live = useRef(false);
  const checking = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const active = () => live.current && current();
  const check = async () => {
    if (!active() || disabled || checking.current) return;
    checking.current = true;
    setStatus("checking");
    try {
      const directory = await agentServices.listForRevisionCheck(account, workspace).catch(() => undefined);
      if (!active()) return;
      // Directory access is not access to this named review. Recheck it before showing the directory result.
      const review = await agentRehearsals.openForRevisionCheck(account, publication.id);
      if (!active()) return;
      setStatus(sameReviewForServiceCheck(review?.publication, publication)
        ? serviceRevisionStatus(directory, direction, publication) : "unavailable");
    } catch (error) {
      if (!active()) return;
      const refusal = toPortalError(error);
      if ([403, 404].includes(refusal.status) || refusal.code === "not_found" || refusal.code === "forbidden") onUnavailable();
      else setStatus("unavailable");
    } finally { checking.current = false; }
  };
  return <section aria-label="Service revision">
    <Button size="sm" disabled={disabled || status === "checking"} onClick={() => void check()}>Check service revision</Button>
    {status && <p class="muted" role="status">{serviceRevisionWords[status]}</p>}
  </section>;
}

export function AgentRehearsalReview({ account, person, workspace, workspaceName, canReceive, renderFollowUp, onClose }: {
  account: string; person: string; workspace: string; workspaceName: string; canReceive: boolean; renderFollowUp?: (selection: FollowUpPreparation, onBack: () => void) => ComponentChildren; onClose: () => void;
}) {
  const [direction, setDirection] = useState<RehearsalDirection>(canReceive ? "received" : "sent");
  const [page, setPage] = useState<RehearsalPage>();
  const [opened, setOpened] = useState<OpenRehearsal>();
  const [prior, setPrior] = useState<OpenRehearsal>();
  const [followUp, setFollowUp] = useState<FollowUpPreparation>();
  const priorSection = useRef<HTMLElement>(null);
  const link = opened?.followUpVersion === 1 ? previousReview(opened.publication.previousReview) : undefined;
  const [choice, setChoice] = useState<RehearsalAction>();
  const [feedback, setFeedback] = useState("");
  const [feedbackComposing, setFeedbackComposing] = useState(false);
  const feedbackComposition = useRef<HTMLTextAreaElement>();
  const decisionDraft = useRef<{ choice?: RehearsalAction; feedback: string }>({ feedback: "" });
  const [feedbackNavigationBlocked, setFeedbackNavigationBlocked] = useState(false);
  const editChoice = (value?: RehearsalAction) => {
    setFeedbackNavigationBlocked(false);
    feedbackComposition.current = undefined;
    setFeedbackComposing(false);
    decisionDraft.current = { choice: value, feedback: "" };
    setFeedback(""); setChoice(value);
  };
  const [pending, setPending] = useState<PendingRehearsalDecision>();
  const [receiptReady, setReceiptReady] = useState(false);
  const [checkUnknown, setCheckUnknown] = useState(false);
  const [canDismiss, setCanDismiss] = useState(false);
  const unknown = !!pending || checkUnknown;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const openedSection = useRef<HTMLElement>(null);
  const running = useRef(false);
  const live = useRef(false);
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const current = () => live.current && getAccount() === account && mini.context?.workspace === hostWorkspace;
  const run = async (work: () => Promise<void>) => {
    if (running.current || !current()) return;
    running.current = true; setBusy(true); setError("");
    try { await work(); } catch (e) { if (current()) setError(toPortalError(e).message); }
    finally { running.current = false; if (current()) setBusy(false); }
  };
  const openedGeneration = useRef(0);
  const selectedGeneration = openedGeneration.current;
  const receiptsFor = (target: RehearsalPublication) =>
    rehearsalDecisionReceipt(account, bare(person), bare(workspace), target.id, target.reviewBinding, hostWorkspace);
  const clear = () => {
    openedGeneration.current++;
    setOpened(undefined); setPrior(undefined); setFollowUp(undefined); editChoice(); setPending(undefined); setCheckUnknown(false); setCanDismiss(false); setReceiptReady(false);
  };
  const load = (target: RehearsalDirection, before?: string) => run(async () => {
    setDirection(target); clear();
    if (!before || target !== direction) setPage(undefined);
    const next = await agentRehearsals.list(account, workspace, target, before);
    if (current()) setPage(next);
  });
  useEffect(() => { live.current = true; void load(direction); return () => { live.current = false; }; }, []);
  useEffect(() => { if (opened) openedSection.current?.focus(); }, [opened?.publication.id]);
  useEffect(() => { if (prior) priorSection.current?.focus(); }, [prior?.publication.id]);
  const matches = (value: OpenRehearsal, summary: RehearsalSummary) => {
    const p = value.publication;
    return p.id === summary.id && p.service.id === summary.service.id && p.service.revision === summary.service.revision &&
      (summary.digestHint == null || (usableDigestHint(summary.digestHint) && p.comparisonDigest?.slice(0, 12) === summary.digestHint)) &&
      (direction === "sent" ? bare(p.author.id) === bare(person) && bare(p.providerWorkspace.id) === bare(workspace)
        : bare(p.reviewer.id) === bare(person) && bare(p.reviewerWorkspace.id) === bare(workspace)) &&
      (value.decision === null || (value.decision.publicationId === p.id && value.decision.reviewBinding === p.reviewBinding &&
        value.decision.reviewer?.id === p.reviewer.id && Object.hasOwn(choices, value.decision.decision) &&
        (value.decision.feedback === undefined || (value.decision.decision === "request_changes" &&
          typeof value.decision.feedback === "string" && validFeedback(value.decision.feedback)))));
  };
  const open = (summary: RehearsalSummary) => run(async () => {
    clear();
    const next = await agentRehearsals.open(account, summary.id);
    if (!current()) return;
    if (!matches(next, summary)) throw new Error("Portal did not return the selected rehearsal.");
    setOpened(next);
    if (direction === "received" && canReceive) {
      const receipts = receiptsFor(next.publication);
      const saved = await receipts.read();
      if (!current()) return;
      setReceiptReady(true);
      if (next.decision && saved) await receipts.clear(saved).catch(() => undefined);
      else setPending(saved);
    }
  });
  const navigateReviews = (navigate: () => void) => {
    if (!current() || running.current) return;
    const draft = decisionDraft.current;
    if (draft.choice === "request_changes" && (draft.feedback !== "" || feedbackComposition.current)) {
      setFeedbackNavigationBlocked(true);
      return;
    }
    navigate();
  };
  const openPrior = () => {
    if (!link || !opened || link.publicationId === opened.publication.id) return;
    const child = opened.publication;
    return run(async () => {
      setPrior(undefined);
      const earlier = await agentRehearsals.open(account, link.publicationId).catch(e => {
        if (direction === "received" && current() && [403, 404].includes(toPortalError(e).status)) {
          clear(); setPage(undefined);
        }
        throw e;
      });
      if (!current()) return;
      const p = earlier.publication;
      const d = earlier.decision;
      if (p.id !== link.publicationId || p.comparisonDigest !== link.comparisonDigest ||
          p.service.id !== child.service.id || p.service.revision !== link.serviceRevision ||
          p.author.id !== child.author.id || p.reviewer.id !== child.reviewer.id ||
          p.providerWorkspace.id !== child.providerWorkspace.id || p.reviewerWorkspace.id !== child.reviewerWorkspace.id ||
          !d || d.publicationId !== p.id || d.reviewBinding !== p.reviewBinding || d.reviewer?.id !== p.reviewer.id ||
          d.decision !== link.decision || d.recordedAt !== link.decisionRecordedAt ||
          (d.feedback !== undefined && (typeof d.feedback !== "string" || !validFeedback(d.feedback)))) {
        throw new Error("Portal did not return the exact earlier review.");
      }
      // A previously authorized history reply can arrive after the receiving team's membership changed.
      // Check the still-open follow-up before showing the note. Authors keep their own history.
      if (direction === "received") {
        const latest = await agentRehearsals.open(account, child.id).catch(e => {
          if (current() && [403, 404].includes(toPortalError(e).status)) { clear(); setPage(undefined); }
          throw e;
        });
        if (!current()) return;
        const row = page?.rehearsals.find(r => r.id === child.id);
        if (!row || !matches(latest, row) || latest.publication.reviewBinding !== child.reviewBinding) {
          clear(); setPage(undefined);
          throw new Error("Portal did not return the same follow-up review.");
        }
        updateDecision(latest);
      }
      setPrior(earlier);
    });
  };
  const updateDecision = (next: OpenRehearsal) => {
    setOpened(next);
    const action = next.decision?.decision ?? null;
    setPage(prior => prior && ({ ...prior, rehearsals: prior.rehearsals.map(row =>
      row.id === next.publication.id ? { ...row, decision: action } : row) }));
  };
  const submit = () => {
    const { choice, feedback } = decisionDraft.current;
    if (feedbackComposition.current || !choice || !opened || opened.decision || direction !== "received" || !canReceive || !receiptReady || unknown) return;
    const target = opened.publication;
    const note = opened.feedbackVersion === 1 && choice === "request_changes" ? feedbackText(feedback) || undefined : undefined;
    if (note && !validFeedback(note)) return;
    if (bare(target.reviewer.id) !== bare(person) || bare(target.reviewerWorkspace.id) !== bare(workspace)) return;
    return run(async () => {
      editChoice();
      const receipts = receiptsFor(target);
      const marker = await receipts.reserve();
      if (!current()) return;
      if (!marker) {
        setCheckUnknown(true);
        const prior = await receipts.read();
        if (current()) {
          setPending(prior);
          setError("Another window may have sent a decision. Check this exact rehearsal before deciding again.");
        }
        return;
      }
      setPending(marker);
      try {
        const decision = await agentRehearsals.decide(account, target, choice, note);
        if (!current()) return;
        updateDecision({ ...opened, decision });
        setPending(undefined);
        await receipts.clear(marker).catch(() => undefined);
      } catch (e) {
        if (!current()) return;
        const {code} = toPortalError(e);
        if (code === "not_found" || code === "forbidden") { clear(); setPage(undefined); throw e; }
        setError("Portal did not confirm the decision. Check this exact rehearsal before deciding again.");
      }
    });
  };
  const check = (dismiss = false) => {
    if (!opened || !unknown || (dismiss && (!canDismiss || !pending))) return;
    const target = opened.publication;
    const row = page?.rehearsals.find(r => r.id === target.id);
    if (!row) return;
    return run(async () => {
      setCanDismiss(false);
      try {
        const next = await withFreshPortalReads(() => agentRehearsals.open(account, target.id));
        if (!current()) return;
        if (!matches(next, row) || next.publication.reviewBinding !== target.reviewBinding) throw new Error("Portal did not return the same rehearsal.");
        const receipts = receiptsFor(target);
        if (next.decision) {
          updateDecision(next);
          setPending(undefined); setCheckUnknown(false);
          const marker = await receipts.read().catch(() => undefined);
          if (current() && marker) await receipts.clear(marker).catch(() => undefined);
        } else if (dismiss && pending) {
          if (!await receipts.clear(pending)) throw new Error("The saved decision check changed. Reopen the rehearsal before deciding again.");
          if (current()) { setPending(undefined); setCheckUnknown(false); }
        } else {
          const marker = await receipts.read();
          if (!current()) return;
          // The local marker can disappear in another window while the original decision is still in flight.
          setPending(marker); setCheckUnknown(!marker); setCanDismiss(!!marker);
          setError("Portal has not recorded a decision for this rehearsal yet. The original request might still arrive.");
        }
      } catch (e) {
        const {code} = toPortalError(e);
        if (current() && (code === "not_found" || code === "forbidden")) { clear(); setPage(undefined); }
        throw e;
      }
    });
  };

  const target = opened?.publication;
  const predecessor = opened?.decision;
  const allowedFollowUp = renderFollowUp && direction === "sent" && target && opened.followUpVersion === 1 &&
    predecessor?.decision === "request_changes" && bare(target.author.id) === bare(person) &&
    bare(target.providerWorkspace.id) === bare(workspace);
  const prepareFollowUp = () => {
    if (!allowedFollowUp || !target || !predecessor) return;
    return run(async () => {
      const directory = await agentServices.list(account, workspace);
      if (!current()) return;
      const service = directory.canManage && directory.managed?.find(row => row.id === target.service.id &&
        row.canRevise && !row.retired && bare(row.owner.id) === bare(person) && bare(row.team.id) === bare(workspace));
      const previous = previousReview({ publicationId: target.id, comparisonDigest: target.comparisonDigest,
        serviceRevision: target.service.revision, decision: "request_changes", decisionRecordedAt: predecessor.recordedAt });
      const teams = directory.requesterTeams ?? [];
      if (!service || !previous || !teams.some(team => team.id === target.reviewerWorkspace.id) ||
          !service.requesterWorkspaceIds.includes(target.reviewerWorkspace.id)) {
        throw new Error("The original service owner or receiving team is no longer eligible for this follow-up.");
      }
      openedGeneration.current++;
      setFollowUp({ service, teams, followUp: { previous, earlierComparison: target.comparison, receiver: target.reviewerWorkspace, reviewer: target.reviewer } });
    });
  };

  const closeReview = () => {
    live.current = false;
    onClose();
  };

  return <Dialog title="Rehearsal reviews" sub={`${workspaceName} · Decisions do not run models, change Gateway, or deploy a service.`} width={740}
    onClose={closeReview} footer={<Button onClick={closeReview}>Close</Button>}>
    {followUp && renderFollowUp ? renderFollowUp(followUp, () => setFollowUp(undefined)) : <>
    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)" }}>
      <Button size="sm" disabled={busy} onClick={() => navigateReviews(() => void load("sent"))}>Sent rehearsals</Button>
      {canReceive && <Button size="sm" disabled={busy} onClick={() => navigateReviews(() => void load("received"))}>Received rehearsals</Button>}
    </div>
    <h3>{direction === "sent" ? "Sent" : "Received"} by you</h3>
    {busy && <p role="status">Checking Portal…</p>}
    {error && <p role="alert">{error}</p>}
    {feedbackNavigationBlocked && <p role="status">Finish or cancel this feedback draft before leaving this review.</p>}
    {page?.rehearsals.length === 0 && <p>No rehearsals in this list.</p>}
    {page && page.rehearsals.length > 0 && <ul class="portal-list gap" aria-label="Saved rehearsals">
      {page.rehearsals.map(row => <li key={row.id}>
        <Button size="sm" disabled={busy} onClick={() => navigateReviews(() => void open(row))}>Open {row.service.name} · revision {row.service.revision} · {row.id.slice(-8)}</Button>
        <span class="muted"> {row.otherWorkspaceName} · {fmtTime(row.publishedAt)} · {outcome(row.decision)}
          {usableDigestHint(row.digestHint) && <> · Comparison <code>{row.digestHint}</code></>}</span>
      </li>)}
    </ul>}
    {page?.nextBefore && <Button size="sm" disabled={busy} onClick={() => navigateReviews(() => void load(direction, page.nextBefore ?? undefined))}>Older rehearsals</Button>}
    {opened && <section aria-label="Opened rehearsal" ref={openedSection} tabIndex={-1}>
      <RehearsalEvidence publication={opened.publication} />
      <RehearsalServiceRevision key={JSON.stringify([account, person, workspace, direction, selectedGeneration, opened.publication.id,
          opened.publication.comparisonDigest, opened.publication.reviewBinding])}
        account={account} workspace={workspace} direction={direction} publication={opened.publication} disabled={busy}
        current={() => current() && openedGeneration.current === selectedGeneration}
        onUnavailable={() => { clear(); setPage(undefined); setError("Rehearsal unavailable."); }} />
      {direction === "sent" && bare(opened.publication.author.id) === bare(person) &&
        bare(opened.publication.providerWorkspace.id) === bare(workspace) &&
        <PilotReviewCheck key={JSON.stringify([account,person,workspace,opened.publication.id,opened.publication.comparisonDigest])}
          account={account} publication={opened.publication} canShare={opened.pilotPlanVersion === 1} />}
      {direction === "received" && opened.pilotPlanVersion === 1 && bare(opened.publication.reviewer.id) === bare(person) &&
        bare(opened.publication.reviewerWorkspace.id) === bare(workspace) &&
        <SharedPilotReview key={JSON.stringify([account,person,workspace,opened.publication.id,opened.publication.comparisonDigest])}
          account={account} publication={opened.publication} pilotRole="independentReviewer" />}
      {link && !prior && <Button size="sm" disabled={busy} onClick={openPrior}>Read earlier review</Button>}
      {prior && <section aria-label="Earlier rehearsal" ref={priorSection} tabIndex={-1}>
        <h3>Earlier review · Changes requested</h3>
        <p class="muted">{prior.decision?.reviewer.name} · {fmtTime(prior.decision?.recordedAt ?? 0)}</p>
        {prior.decision?.feedback && <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{prior.decision.feedback}</p>}
        <details><summary>Earlier comparison evidence</summary><RehearsalEvidence publication={prior.publication} /></details>
        <Button size="sm" disabled={busy} onClick={() => { setPrior(undefined); openedSection.current?.focus(); }}>Hide earlier review</Button>
      </section>}
      <h3>Reviewer decision</h3>
      <p role="status">{unknown ? "Decision not confirmed" : outcome(opened.decision?.decision ?? null)}{opened.decision &&
        ` · ${opened.decision.reviewer.name} · ${fmtTime(opened.decision.recordedAt)}`}</p>
      {allowedFollowUp && <Button size="sm" disabled={busy} onClick={prepareFollowUp}>Prepare follow-up rehearsal</Button>}
      {opened.decision?.decision === "request_changes" && opened.feedbackVersion !== 1 && !opened.decision.feedback &&
        <p class="muted">This Portal does not support feedback notes for rehearsals.</p>}
      {direction === "sent" && opened.decision?.decision === "request_changes" && opened.followUpVersion !== 1 &&
        <p class="muted">Upgrade Portal to prepare a linked follow-up for this review.</p>}
      {opened.decision?.feedback && <section aria-label="Reviewer feedback">
        <h4>Reviewer feedback</h4>
        <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{opened.decision.feedback}</p>
      </section>}
      {direction === "received" && canReceive && !opened.decision && receiptReady && (unknown
        ? <div>
          <Button disabled={busy} onClick={() => check()}>Check exact rehearsal</Button>
          {canDismiss && <p>Dismissing only removes this device’s check. It does not withdraw the original decision.</p>}
          {canDismiss && <Button disabled={busy} onClick={() => check(true)}>Dismiss local decision check</Button>}
        </div>
        : choice ? <fieldset class="portal-fieldset" aria-label="Confirm reviewer decision">
          <p>{choices[choice]} for comparison <code>{opened.publication.comparisonDigest.slice(0, 12)}</code>
            {" "}in saved review {opened.publication.id.slice(-8)}? You cannot change the recorded decision.</p>
          {choice === "request_changes" && opened.feedbackVersion !== 1 &&
            <p class="muted">This Portal supports a decision without a feedback note.</p>}
          {choice === "request_changes" && opened.feedbackVersion === 1 && <label style={{ display: "grid", gap: "var(--sp-1)", marginBlock: "var(--sp-2)" }}>
            <span>Feedback (optional)</span>
            <textarea rows={3} maxLength={1000} value={feedbackComposition.current?.value ?? feedback} disabled={busy}
              onCompositionStart={e => {
                if (running.current || decisionDraft.current.choice !== "request_changes") return;
                feedbackComposition.current = e.currentTarget;
                setFeedbackComposing(true);
              }}
              onCompositionEnd={e => {
                if (running.current || feedbackComposition.current !== e.currentTarget) return;
                feedbackComposition.current = undefined;
                setFeedbackComposing(false);
                decisionDraft.current.feedback = e.currentTarget.value;
                setFeedback(decisionDraft.current.feedback);
              }}
              onInput={e => {
                if (!running.current && !feedbackComposition.current) {
                  decisionDraft.current.feedback = e.currentTarget.value; setFeedback(decisionDraft.current.feedback);
                }
              }} />
            <span class="muted">Only the author and named reviewer can read this note. Don’t include secrets. {feedbackLength(feedbackText(feedback))}/500 characters.</span>
          </label>}
          <Button kind="primary" disabled={busy || feedbackComposing || !validFeedback(feedbackText(feedback))} onClick={submit}>Confirm decision</Button>{" "}
          <Button disabled={busy} onClick={() => editChoice()}>Cancel decision</Button>
        </fieldset> : <div style={{ display: "flex", gap: "var(--sp-2)" }}>
          <Button disabled={busy} onClick={() => editChoice("acknowledge")}>Acknowledge</Button>
          <Button disabled={busy} onClick={() => editChoice("request_changes")}>Request changes</Button>
        </div>)}
    </section>}
    </>}
  </Dialog>;
}

export function RehearsalEvidence({ publication: p }: { publication: RehearsalPublication | RehearsalPreview }) {
  const linked = previousReview(p.previousReview);
  return <>
    <h3>{p.service.name} · revision {p.service.revision}</h3>
    <p>{p.published ? `${p.author.name} (${p.providerWorkspace.name})` : p.providerWorkspace.name} → {p.reviewer.name} ({p.reviewerWorkspace.name})</p>
    <p><strong>Offline synthetic replay.</strong> {p.published ? "Portal saved this comparison but did not verify the replay." : "Not shared. Portal checked the preview but did not verify the replay."}</p>
    <p><Pill kind={p.failed ? "danger" : p.incomplete ? "warn" : "neutral"}>
      {p.failed ? "Required checks failed" : p.incomplete ? "Comparison incomplete" : "Fixture checks passed"}
    </Pill>{p.failed && p.incomplete && " Some checks were not run."}</p>
    <p class="muted">Comparison digest: <code title={p.comparisonDigest}>{p.comparisonDigest.slice(0, 16)}</code></p>
    {linked && <p class="muted">In response to comparison <code title={linked.comparisonDigest}>{linked.comparisonDigest.slice(0, 12)}</code>
      {" "}· service revision {linked.serviceRevision} · Changes requested</p>}
    <p class="muted">Fixture digest: <code title={p.comparison.fixtureDigest}>{p.comparison.fixtureDigest.slice(0, 16)}</code></p>
    {(["current", "candidate"] as const).map(lane => {
      const cfg = p.comparison.configs[lane];
      const name = lane === "current" ? "Current" : "Candidate";
      return <section key={lane} aria-label={`${name} replay settings`}>
        <h4>{name}: {profileLabels[p.comparison.names[lane]]}</h4>
        <p>{cfg.backend === "anthropic" ? "Anthropic wire replay" : "Codex wire replay"} ·{" "}
          {cfg.strategy === "full-replay" ? "Full replay" : "Release answer without evidence"} ·{" "}
          {cfg.maxSteps} maximum steps · {cfg.tokenBudget.toLocaleString("en")} token budget · {cfg.maxTokens.toLocaleString("en")} maximum output tokens</p>
      </section>;
    })}
    <dl>{p.comparison.rows.map(row => <div key={row.id}>
      <dt>{row.team}: {suite.find(f => f.id === row.id)?.title ?? row.id}</dt>
      {(["current", "candidate"] as const).map(lane => {
        const score = row[lane];
        return <dd key={lane}>{lane === "current" ? "Current" : "Candidate"}: {score ? (score.passed ? "Passed" : "Failed") : "Not run"}
          {score && !score.passed && <ul>{score.failedChecks.map(check => <li key={check}>{checkLabels[check]}</li>)}</ul>}
        </dd>;
      })}
    </div>)}</dl>
  </>;
}
