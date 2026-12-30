import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Card, Field, Pill, Section, Select, Stat, TextArea, ago } from "@mini/kit";
import * as api from "../portal";
import { FitTable } from "../fitTable";
import { Async, confirmDialog, CopyButton, EmptyState, Failed, Note, Page, PageHead, run, useBusy, useResource } from "../kitx";
import { can } from "../perms";
import { useSession } from "../session";
import { mini, toPortalError } from "../host";
import {
  computeSubmissionCanRetry, computeSubmissionFingerprint, computeSubmissionReceipt, computeSubmissionStore,
  newComputeSubmission, retryComputeSubmission, type PendingComputeSubmission,
} from "../computeReceipt";
import { bare, plural } from "../util";
import "./admin.css";
import {
  OP_NAME, SUMMARIZE_OPS, computeSummary, grantBody, jobBody, jobIsOpen, jobStateLine, kindName, resultWords, retryAfterSeconds, runnerState, shareFull, shareLine, unallocated,
  type ComputeJob, type ComputePools, type ComputeSummary, type GrantedPool, type JobDraft, type OwnedPool, type SummarizeOp,
} from "../compute";

/** How often jobs that wait or run are read again while they are on show. */
const JOBS_MS = 10_000;

export function Compute() {
  const s = useSession();
  const org = bare(s.org.id);
  const person = s.me.user.id, workspace = mini.context?.workspace;
  return <ScopedCompute key={JSON.stringify([s.account, person, org, s.role, workspace])}
    account={s.account} person={person} workspace={workspace} org={org} owner={can(s.role, "compute.manage")} teamName={s.org.name} />;
}

function ScopedCompute({ account, person, workspace, org, owner, teamName }: { account: string; person: string; workspace?: string; org: string; owner: boolean; teamName: string }) {
  const active = useRef(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const isCurrent = () => active.current && mini.context?.workspace === workspace;
  const pools = useResource(() => api.computePools(account, org), [], false, ["policy"]);
  const jobs = useResource(() => api.computeJobs(account, org), [], false, ["policy"]);
  const refreshJobs = () => { if (isCurrent()) void jobs.reload(); };
  useEffect(() => {
    let inactive = false;
    let queued: ReturnType<typeof setTimeout> | undefined;
    const onReturn = () => {
      if (queued !== undefined || !isCurrent()) return;
      queued = setTimeout(() => { queued = undefined; refreshJobs(); }, 0);
    };
    const off = mini.onActive?.(shown => {
      if (!shown) inactive = true;
      else if (inactive) { inactive = false; onReturn(); }
    });
    window.addEventListener("focus",onReturn);
    return () => {
      off?.(); window.removeEventListener("focus",onReturn);
      if (queued !== undefined) clearTimeout(queued);
    };
  }, [jobs.reload, workspace]);
  // Nothing tells when a job starts or ends, so while one waits or runs the list is read again now and then, without a word about it.
  const working = !!jobs.data?.some(jobIsOpen);
  const jobsNow = useRef(jobs);
  jobsNow.current = jobs;
  useEffect(() => {
    if (!working) return;
    return mini.activeInterval?.(() => {
      if (!isCurrent() || jobsNow.current.loading) return;
      const set = jobsNow.current.captureSet();
      void api.withFreshPortalReads(() => api.computeJobs(account, org)).then((now) => { if (isCurrent()) set(now); }, () => { /* the next one, or Refresh, says how it is */ });
    }, JOBS_MS);
  }, [working]);
  const jobStatus = jobs.data === undefined ? "unconfirmed" : jobs.error || jobs.loading ? "last-confirmed" : "current";
  const refresh = async () => { if (isCurrent()) await Promise.all([pools.reload(), jobs.reload()]); };
  const empty = (p: ComputePools) => p.owned.length === 0 && p.granted.length === 0 && !owner;
  return (
    <Page>
      <PageHead title="Shared compute" sub="Capacity another team runs for you, or that you run for others. Each job gets only its own input."
        right={<>{jobs.loading && <span role="status" class="muted" style={{ fontSize: "var(--fs-sm)" }}>{jobs.data === undefined ? "Checking job status…" : "Checking job status. Showing the last confirmed results."}</span>}
          <Button size="sm" icon="refresh" disabled={jobs.loading} onClick={refreshJobs}>Refresh job status</Button></>} />
      <Note icon="lock">
        Shared compute takes number summaries and test prompts only. It never takes remote shells, private repositories, private memories, credentials or personal hosts, and a job that cannot run here waits. It is never moved to another host.
      </Note>
      {jobs.error && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
        <span role="status">{jobs.data === undefined ? "Could not check job status." : "Could not refresh job status. Showing the last confirmed results."}</span>
      </div>}
      <Async res={pools} isEmpty={empty} empty={<EmptyState icon="cpu" title="No shared compute yet" sub="When another organisation gives yours a share of a pool, it appears here." />}>
        {(p) => (
          <div style={{ display: "flex", flexDirection: "column", gap: 22, marginTop: "var(--sp-35)" }}>
            {p.owned.length + p.granted.length > 0 && <ComputeStrip summary={computeSummary(p, jobs.data ?? [])} jobsKnown={jobs.data !== undefined} team={teamName} />}
            {p.granted.map((g) => <GrantedCard key={g.id} account={account} person={person} workspace={workspace} isCurrent={isCurrent} pool={g} org={org} jobs={(jobs.data ?? []).filter((j) => j.poolId === g.id)} jobStatus={jobStatus} onChange={refresh} />)}
            {p.owned.map((o) => <OwnedCard key={o.id} account={account} isCurrent={isCurrent} pool={o} onChange={refresh} />)}
            {owner && <NewPool account={account} org={org} onChange={refresh} />}
          </div>
        )}
      </Async>
    </Page>
  );
}

/** PTL-17: runners online, this team's jobs running and waiting, and whose they are, above the pools. */
export function ComputeStrip({ summary, jobsKnown, team }: { summary: ComputeSummary; jobsKnown: boolean; team: string }) {
  const jobsN = (n: number) => (jobsKnown ? n : "…");
  return (
    <section class="portal-stats" data-testid="compute-strip" aria-label="Shared compute summary">
      <Card><Stat size={20} n={`${summary.runnersOnline} / ${summary.runners}`} label="runners online" /></Card>
      <Card><Stat size={20} n={jobsN(summary.running)} label="jobs running" /></Card>
      <Card><Stat size={20} n={jobsN(summary.queued)} label="jobs queued" /></Card>
      <Card><Stat size={20} n={<span class="ell">{team}</span>} label="your team" /></Card>
    </section>
  );
}

// ---------------------------------------------------------------- a pool someone gave this team

type JobStatus = "unconfirmed" | "last-confirmed" | "current";

function GrantedCard({ account, person, workspace, isCurrent, pool, org, jobs, jobStatus, onChange }: { account: string; person: string; workspace?: string; isCurrent: () => boolean; pool: GrantedPool; org: string; jobs: ComputeJob[]; jobStatus: JobStatus; onChange: () => Promise<void> }) {
  const [busy, wrap] = useBusy();
  const jobStatusNow = useRef(jobStatus);
  jobStatusNow.current = jobStatus;
  const [draft, setDraft] = useState<JobDraft>({ kind: "data.summarize", values: "", op: "sum" });
  const [error, setError] = useState<string | null>(null);
  const receipts = computeSubmissionStore(account, person, org, pool.id, workspace);
  const pending = useResource(() => receipts.read(), [], false, []);
  const [receiptNote, setReceiptNote] = useState("");
  const [unconfirmedId, setUnconfirmedId] = useState("");
  const [closableId, setClosableId] = useState("");
  const [review, setReview] = useState<Extract<PendingComputeSubmission, { v: 2 }> | null>(null);
  const [legacy, setLegacy] = useState(false);
  const full = shareFull(pool.share);
  const draining = pool.status === "draining";
  const numeric = draft.kind === "data.summarize";
  const savedReceipt = async (marker: PendingComputeSubmission, value: unknown) => {
    const receipt = computeSubmissionReceipt(value, pool.id, marker.id);
    if (!isCurrent()) return false;
    setClosableId("");
    setUnconfirmedId("");
    if (receipt.state === "expired" || receipt.state === "unconfirmed") {
      if (receipt.state === "unconfirmed") {
        if (receipt.canClose) setClosableId(marker.id);
        else setUnconfirmedId(marker.id);
      }
      setReceiptNote(receipt.state === "expired"
        ? "The check expired. Portal cannot confirm whether this job was admitted."
        : receipt.canClose ? "The retry window ended. You can review closing this submission without sending it again."
        : "Portal has not confirmed this submission. Nothing was sent again.");
      return false;
    }
    setReceiptNote(receipt.state === "admitted" ? "Portal admitted this job. This does not mean it finished."
      : "Closed without queuing a job. No job was cancelled.");
    if (await receipts.exchange(marker, undefined)) pending.set(undefined);
    else await pending.reload();
    if (isCurrent()) await onChange();
    return receipt.state === "admitted";
  };
  const check = () => wrap(async () => {
    const marker = pending.data;
    if (!marker || !isCurrent()) return;
    setError(null);
    setReview(null);
    setUnconfirmedId("");
    setClosableId("");
    try { await savedReceipt(marker, await api.checkComputeSubmission(account, org, pool.id, marker.id)); }
    catch (e) { if (isCurrent()) setError(toPortalError(e).message); }
  });
  const reviewClose = () => wrap(async () => {
    const marker = pending.data;
    if (!marker || marker.id !== closableId || !isCurrent()) return;
    const confirmed = await confirmDialog({
      title: "Close this submission?",
      body: "Portal will close the original request only if it did not admit a job. This does not submit, cancel, or rerun any job.",
      confirmLabel: "Close submission",
    });
    if (!confirmed || !isCurrent()) return;
    setError(null);
    setClosableId("");
    setReview(null);
    try {
      const current = await api.checkComputeSubmission(account, org, pool.id, marker.id);
      if (!isCurrent()) return;
      const checked = computeSubmissionReceipt(current, pool.id, marker.id);
      if (checked.state !== "unconfirmed" || !checked.canClose) {
        await savedReceipt(marker, current);
        return;
      }
      if (!(await receipts.exchange(marker, marker))) { await pending.reload(); return; }
      if (!isCurrent()) return;
      try { await savedReceipt(marker, await api.closeComputeSubmission(account, org, pool.id, marker.id)); }
      catch { if (isCurrent()) setReceiptNote("No closure confirmation came back. Check the saved submission before closing it again."); }
    } catch (e) { if (isCurrent()) setError(toPortalError(e).message); }
  });
  const original = async (marker: Extract<PendingComputeSubmission, { v: 2 }>) => {
    if (!computeSubmissionCanRetry(marker.id)) throw new Error("The retry window ended. You can still check whether the original was admitted.");
    const b = jobBody(draft);
    if ("error" in b || draft.kind !== "data.summarize" || await computeSubmissionFingerprint(marker.id, b.body) !== marker.fingerprint) {
      throw new Error("This input does not match the original submission. Re-enter the original numbers and summary.");
    }
    return b.body;
  };
  const reviewOriginal = () => wrap(async () => {
    const marker = pending.data;
    if (marker?.v !== 2 || marker.id !== unconfirmedId || !isCurrent()) return;
    setError(null);
    setReview(null);
    try { await original(marker); if (isCurrent()) setReview(marker); }
    catch (e) { if (isCurrent()) setError(toPortalError(e).message); }
  });
  const retryOriginal = () => wrap(async () => {
    const marker = review;
    if (!marker || marker.id !== unconfirmedId || !isCurrent() || draining) return;
    setReview(null);
    setUnconfirmedId("");
    setError(null);
    try {
      const body = await original(marker);
      if (!isCurrent()) return;
      const value = await api.checkComputeSubmission(account, org, pool.id, marker.id);
      if (!isCurrent()) return;
      const fresh = computeSubmissionReceipt(value, pool.id, marker.id);
      if (fresh.state !== "unconfirmed") { await savedReceipt(marker, value); return; }
      if (!computeSubmissionCanRetry(marker.id)) throw new Error("The retry window ended. Nothing was sent again.");
      const claimed = retryComputeSubmission(marker);
      if (!(await receipts.exchange(marker, claimed))) { await pending.reload(); return; }
      if (!isCurrent()) return;
      pending.set(claimed);
      try {
        const ok = await savedReceipt(claimed, await api.putComputeSubmission(account, org, pool.id, claimed.id, body));
        if (ok && isCurrent()) setDraft({ kind: "data.summarize", values: "", op: "sum" });
      } catch { if (isCurrent()) setReceiptNote("No admission confirmation came back. Check the saved submission before sending again."); }
    } catch (e) { if (isCurrent()) setError(toPortalError(e).message); }
  });
  const submit = () => wrap(async () => {
    const b = jobBody(draft);
    if ("error" in b) { setError(b.error); return; }
    setError(null);
    setReceiptNote("");
    if (numeric && !legacy) {
      if (pending.loading || pending.error || pending.data || !isCurrent()) return;
      try {
        const marker = await newComputeSubmission(b.body);
        if (!isCurrent()) return;
        const probe = await api.checkComputeSubmission(account, org, pool.id, marker.id);
        if (!isCurrent()) return;
        if (computeSubmissionReceipt(probe, pool.id, marker.id).state !== "unconfirmed") throw new Error("Portal did not return a new submission check.");
        if (!(await receipts.exchange(undefined, marker))) { await pending.reload(); return; }
        if (!isCurrent()) return;
        pending.set(marker);
        try {
          const ok = await savedReceipt(marker, await api.putComputeSubmission(account, org, pool.id, marker.id, b.body));
          if (ok && isCurrent()) setDraft({ ...draft, values: "" });
        } catch { if (isCurrent()) setReceiptNote("No admission confirmation came back. Check the saved submission before sending again."); }
      } catch (e) {
        if (!isCurrent()) return;
        const pe = toPortalError(e);
        if (pe.code === "not_found" && pe.message === "No such endpoint.") {
          setLegacy(true);
          setReceiptNote("This Portal does not support submission receipts. You can choose to submit without a receipt.");
        } else setError(pe.message);
      }
      return;
    }
    try {
      if (!isCurrent()) return;
      await api.submitComputeJob(account, org, pool.id, b.body);
      if (draft.kind === "data.summarize") setDraft({ ...draft, values: "" }); else setDraft({ ...draft, prompt: "" });
      await onChange();
    } catch (e) {
      const pe = toPortalError(e);
      const wait = pe.status === 429 ? retryAfterSeconds(pe.detail) : null;
      setError(wait ? `${pe.message} Try again in ${plural(wait, "second")}.` : pe.message);
      await onChange();
    }
  });
  const cancel = async (j: ComputeJob) => {
    if (jobStatus !== "current" || !(await confirmDialog({ title: "Cancel this job?", body: "A job that is running is stopped and its scratch space is wiped.", confirmLabel: "Cancel job", danger: true })) || !isCurrent() || jobStatusNow.current !== "current") return;
    await run({ done: "Job cancelled" }, () => api.cancelComputeJob(account, org, j.id), onChange);
  };
  return (
    <Section title={pool.name} sub={`run by ${pool.owner}`} right={<Pill kind={draining ? "warn" : "ok"} dot>{draining ? "Finishing up: no new jobs" : "Open"}</Pill>}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
        <div data-testid="share" style={{ fontSize: "var(--fs-body)" }}>
          <b>Your team's share:</b> {shareLine(pool.share)}
          <span class="muted"> · {pool.queueDepth} waiting across all teams</span>
        </div>
        {full && <Note icon="clock">Your team's waiting share is full. This only depends on your team's own jobs, so another team's burst cannot cause it.</Note>}
        <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>
          Runners: {pool.runners.length === 0 ? "none yet. Jobs wait until one is added." : pool.runners.map((r) => `${r.name} (${runnerState({ status: r.status, online: r.online }).label.toLowerCase()})`).join(", ")}
        </div>
        <Card style={{ padding: "var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
          <Select label="Kind" value={draft.kind} onChange={(v) => setDraft(v === "mock.complete" ? { kind: "mock.complete", prompt: "" } : { kind: "data.summarize", values: "", op: "sum" })}
            options={pool.accepts.map((k) => ({ value: k.kind, label: k.does ? `${kindName(k.kind)}: ${k.does}` : kindName(k.kind) }))} />
          {draft.kind === "data.summarize" ? (
            <>
              <TextArea label="Numbers" rows={2} mono value={draft.values} placeholder="3, 5, 8.5" onInput={(v) => setDraft({ ...draft, values: v })} />
              <Select label="Summary" value={draft.op} onChange={(v) => setDraft({ ...draft, op: v as SummarizeOp })} options={SUMMARIZE_OPS.map((o) => ({ value: o, label: OP_NAME[o] }))} />
            </>
          ) : (
            <TextArea label="Test prompt" hint="A stand-in model answers, not a real one. Use it to check that jobs run." rows={3} value={draft.prompt} onInput={(v) => setDraft({ ...draft, prompt: v })} />
          )}
          <Failed error={error} />
          {receiptNote && <p role="status">{receiptNote}</p>}
          {pending.error && numeric && <Failed error={pending.error.message}><Button size="sm" onClick={() => void pending.reload()}>Check local storage again</Button></Failed>}
          {pending.data && <Button disabled={busy} onClick={check}>Check saved submission</Button>}
          {pending.data && pending.data.id === closableId && <Button disabled={busy} onClick={reviewClose}>Review closing submission</Button>}
          {pending.data?.v === 2 && pending.data.id === unconfirmedId && numeric && !review && (
            <Button disabled={busy || draining} onClick={reviewOriginal}>Review original submission</Button>
          )}
          {review && numeric && (
            <div>
              <p>The numbers and summary match the saved submission. Retry only queues this exact request if it was not already admitted.</p>
              <Button disabled={busy || draining} onClick={retryOriginal}>Retry exact submission</Button>
              <Button disabled={busy} onClick={() => setReview(null)}>Cancel review</Button>
            </div>
          )}
          <div><Button kind="primary" disabled={busy || draining || (numeric && (pending.loading || Boolean(pending.data) || Boolean(pending.error)))}
            onClick={submit}>{draining ? "Not taking new jobs" : numeric && legacy ? "Submit without receipt" : "Submit job"}</Button></div>
        </Card>
        {jobStatus !== "unconfirmed" && <JobTable jobs={jobs} stale={jobStatus === "last-confirmed"} onCancel={cancel} />}
      </div>
    </Section>
  );
}

function JobTable({ jobs, stale, onCancel }: { jobs: ComputeJob[]; stale: boolean; onCancel: (j: ComputeJob) => void }) {
  if (jobs.length === 0) return <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{stale ? "No jobs in the last confirmed check." : "No jobs from your team yet."}</div>;
  return (
    <FitTable label="Jobs" rows={jobs} columns={[
      { key: "k", title: "Kind", width: 130, render: (j) => <span title={j.kind}>{kindName(j.kind)}</span> },
      { key: "s", title: "State", narrow: "bare", render: (j) => <span>{stale && "Last confirmed: "}{jobStateLine(j)}</span> },
      { key: "r", title: "Result", blank: (j) => j.result === null || j.result === undefined, render: (j) => j.result === null || j.result === undefined ? <span class="muted">-</span> : <JobResult result={j.result} /> },
      { key: "t", title: "Submitted", width: 100, render: (j) => <span class="muted">{ago(j.createdAt)}</span> },
      { key: "a", narrow: "keep", title: <span class="sr-only">Actions</span>, width: 90, align: "right" as const, render: (j) => jobIsOpen(j) ? <Button size="sm" disabled={stale} onClick={() => onCancel(j)}>Cancel</Button> : null },
    ]} />
  );
}

/** The result in words, and the record itself for whoever needs it. */
function JobResult({ result }: { result: unknown }) {
  const words = resultWords(result);
  return <div style={{ minWidth: 0, whiteSpace: "normal", overflowWrap: "anywhere" }}>
    {words ?? <span class="muted">In a form Mini cannot show in words.</span>}
    <details class="adm-tech"><summary>Technical details</summary><div class="mono" style={{ fontSize: "var(--fs-sm)" }}>{JSON.stringify(result)}</div></details>
  </div>;
}

// ---------------------------------------------------------------- a pool this org runs

function OwnedCard({ account, isCurrent, pool, onChange }: { account: string; isCurrent: () => boolean; pool: OwnedPool; onChange: () => Promise<void> }) {
  const [busy, wrap] = useBusy();
  const [token, setToken] = useState<string | null>(null);
  const [runnerName, setRunnerName] = useState("");
  const [g, setG] = useState({ team: "", maxConcurrent: "2", maxQueued: "5" });
  const [error, setError] = useState<string | null>(null);
  const draining = pool.status === "draining";

  const addRunner = () => wrap(async () => {
    await run({ done: "Runner added" }, async () => { setToken(await api.registerComputeRunner(account, pool.id, { name: runnerName })); setRunnerName(""); }, onChange);
  });
  const grant = () => wrap(async () => {
    const b = grantBody(g, pool);
    if ("error" in b) { setError(b.error); return; }
    setError(null);
    await run({ done: "Share saved" }, () => api.putComputeGrant(account, pool.id, b.body), onChange);
  });
  const take = async (id: string, name: string) => {
    if (!(await confirmDialog({ title: `Remove ${name}'s share?`, body: "Its waiting jobs are cancelled. A job already running finishes.", confirmLabel: "Remove share", danger: true })) || !isCurrent()) return;
    await run({ done: "Share removed" }, () => api.removeComputeGrant(account, pool.id, id), onChange);
  };
  return (
    <Section title={pool.name} sub="you run this pool" right={
      <Button disabled={busy} onClick={() => wrap(() => run({ done: draining ? "Taking new jobs again" : "No new jobs are taken" }, () => api.setComputePoolStatus(account, pool.id, draining ? "open" : "draining"), onChange))}>{draining ? "Take new jobs again" : "Stop taking new jobs"}</Button>
    }>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
        <div style={{ fontSize: "var(--fs-body)" }}>
          Queue: <b>{pool.queued}</b> of {pool.maxQueue} · {plural(unallocated(pool), "place")} not yet promised to a team
          {draining && <> · <Pill kind="warn" dot>Finishing up: no new jobs, waiting jobs still run</Pill></>}
        </div>
        <Note icon="eye">You see counts for each team, never a team's inputs or results.</Note>
        {pool.teams.length === 0 ? <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>No team can use this pool yet. Give one a share below.</div> : <FitTable label="Teams" rows={pool.teams} columns={[
          { key: "n", title: "Team", render: (t) => <b style={{ fontWeight: "var(--fw-semibold)" }}>{t.name}</b> },
          { key: "c", title: "Running", width: 110, render: (t) => `${t.counts.running} of ${t.maxConcurrent}` },
          { key: "q", title: "Waiting", width: 110, render: (t) => `${t.counts.queued} of ${t.maxQueued}` },
          { key: "d", title: "Done / failed", width: 120, render: (t) => `${t.counts.done} / ${t.counts.failed}` },
          { key: "a", narrow: "keep", title: <span class="sr-only">Actions</span>, width: 90, align: "right" as const, render: (t) => <Button size="sm" onClick={() => take(t.id, t.name)}>Remove</Button> },
        ]} />}
        <AddTo what="Give a team a share" open={pool.teams.length === 0}>
          <Field label="Team" hint="The organisation's name in links (its slug)." value={g.team} onInput={(v) => setG({ ...g, team: v })} />
          <div style={{ display: "flex", gap: "var(--sp-25)" }}>
            <Field label="Running at once" value={g.maxConcurrent} onInput={(v) => setG({ ...g, maxConcurrent: v })} />
            <Field label="Waiting at most" value={g.maxQueued} onInput={(v) => setG({ ...g, maxQueued: v })} />
          </div>
          <Failed error={error} />
          <div><Button disabled={busy} onClick={grant}>Save share</Button></div>
        </AddTo>
        {pool.runners.length > 0 && <FitTable label="Runners" rows={pool.runners} columns={[
          { key: "n", title: "Runner", render: (r) => <b style={{ fontWeight: "var(--fw-semibold)" }}>{r.name}</b> },
          { key: "s", title: "State", width: 130, narrow: "bare", render: (r) => { const st = runnerState(r); return <Pill kind={st.tone} dot>{st.label}</Pill>; } },
          { key: "k", title: "Accepts", render: (r) => r.accepts.map((a) => a.kind).join(", ") || "nothing" },
          { key: "x", title: "Never accepts", render: (r) => <span class="muted">{r.refuses.join(", ")}</span> },
          { key: "l", title: "Seen", width: 90, render: (r) => <span class="muted">{r.lastSeen ? ago(r.lastSeen) : "never"}</span> },
          { key: "a", narrow: "keep", title: <span class="sr-only">Actions</span>, width: 170, align: "right" as const, render: (r) => r.status === "ready" ? <Button size="sm" label={`Stop taking new jobs on ${r.name}`} onClick={() => run({ done: `${r.name} finishes the job it has and takes no new ones` }, () => api.drainComputeRunner(account, pool.id, r.id), onChange)}>Stop taking new jobs</Button> : null },
        ]} />}
        {pool.runners.length === 0 && <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>No runners yet. Jobs wait until one is added.</div>}
        <AddTo what="Add a runner" open={pool.runners.length === 0 || token !== null}>
          <Field label="Name" value={runnerName} onInput={setRunnerName} />
          <div><Button disabled={busy || !runnerName.trim()} onClick={addRunner}>Add runner</Button></div>
          {token && (
            <Note icon="key">
              Runner token, shown once: <span class="mono">{token}</span> <CopyButton text={token} />
              <div>It opens only this pool's claim and clean-up calls. Keep it with the runner.</div>
            </Note>
          )}
        </AddTo>
      </div>
    </Section>
  );
}

/** A form under the list it adds to: open while that list is empty, one press away after. */
function AddTo({ what, open, children }: { what: string; open: boolean; children: ComponentChildren }) {
  return <details class="adm-addto" open={open}>
    <summary>{what}</summary>
    <Card style={{ padding: "var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>{children}</Card>
  </details>;
}

function NewPool({ account, org, onChange }: { account: string; org: string; onChange: () => Promise<void> }) {
  const [busy, wrap] = useBusy();
  const [name, setName] = useState("");
  const currentName = useRef("");
  const creating = useRef(false);
  const editName = (next: string) => { currentName.current = next; setName(next); };
  const create = async () => {
    const name = currentName.current;
    if (creating.current || !name.trim()) return;
    creating.current = true;
    try {
      await wrap(() => run({ done: "Pool created" }, async () => {
        await api.createComputePool(account, org, { name });
        editName("");
      }, onChange));
    } finally { creating.current = false; }
  };
  return (
    <Card style={{ padding: "var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
      <b style={{ fontSize: "var(--fs-body)" }}>Start a pool</b>
      <Field label="Pool name" value={name} disabled={busy} onInput={next => { if (!creating.current) editName(next); }} />
      <div><Button disabled={busy || !name.trim()} title={name.trim() ? undefined : "Name the pool first"} onClick={create}>Create pool</Button></div>
    </Card>
  );
}
