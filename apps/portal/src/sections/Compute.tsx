import { useState } from "preact/hooks";
import { Button, Card, Field, Pill, Section, Select, Table, TextArea, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, CopyButton, EmptyState, Note, Page, PageHead, confirmDialog, run, useBusy, useResource } from "../kitx";
import { can } from "../perms";
import { useSession } from "../session";
import { toPortalError } from "../host";
import { bare, plural } from "../util";
import {
  SUMMARIZE_OPS, grantBody, jobBody, jobIsOpen, jobStateLine, retryAfterSeconds, runnerState, shareFull, shareLine, unallocated,
  type ComputeJob, type ComputePools, type GrantedPool, type JobDraft, type OwnedPool, type SummarizeOp,
} from "../compute";

export function Compute() {
  const s = useSession();
  const org = bare(s.org.id);
  const pools = useResource(() => api.computePools(org), [org]);
  const jobs = useResource(() => api.computeJobs(org), [org]);
  const owner = can(s.role, "compute.manage");
  const refresh = async () => { await Promise.all([pools.reload(), jobs.reload()]); };
  const empty = (p: ComputePools) => p.owned.length === 0 && p.granted.length === 0 && !owner;
  return (
    <Page>
      <PageHead title="Shared compute" sub="Capacity another team runs for you, or that you run for others. Each job gets only its own input." />
      <Note icon="lock">
        Pools take structured data jobs and the mock provider only. They never take remote shells, private repositories, private memories, credentials or personal hosts, and a job that cannot run here waits. It is never moved to another host.
      </Note>
      <Async res={pools} isEmpty={empty} empty={<EmptyState icon="cpu" title="No shared compute yet" sub="When another organisation gives yours a share of a pool, it appears here." />}>
        {(p) => (
          <div style={{ display: "flex", flexDirection: "column", gap: 22, marginTop: 14 }}>
            {p.granted.map((g) => <GrantedCard key={g.id} pool={g} org={org} jobs={(jobs.data ?? []).filter((j) => j.poolId === g.id)} onChange={refresh} />)}
            {p.owned.map((o) => <OwnedCard key={o.id} pool={o} onChange={refresh} />)}
            {owner && <NewPool org={org} onChange={refresh} />}
          </div>
        )}
      </Async>
    </Page>
  );
}

// ---------------------------------------------------------------- a pool someone gave this team

function GrantedCard({ pool, org, jobs, onChange }: { pool: GrantedPool; org: string; jobs: ComputeJob[]; onChange: () => Promise<void> }) {
  const [busy, wrap] = useBusy();
  const [draft, setDraft] = useState<JobDraft>({ kind: "data.summarize", values: "", op: "sum" });
  const [error, setError] = useState<string | null>(null);
  const full = shareFull(pool.share);
  const draining = pool.status === "draining";
  const submit = () => wrap(async () => {
    const b = jobBody(draft);
    if ("error" in b) { setError(b.error); return; }
    setError(null);
    try {
      await api.submitComputeJob(org, pool.id, b.body);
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
    if (!(await confirmDialog({ title: "Cancel this job?", body: "A job that is running is stopped and its scratch space is wiped.", confirmLabel: "Cancel job", danger: true }))) return;
    await run({ done: "Job cancelled" }, () => api.cancelComputeJob(org, j.id), onChange);
  };
  return (
    <Section title={pool.name} sub={`run by ${pool.owner}`} right={<Pill kind={draining ? "warn" : "ok"} dot>{draining ? "Draining: no new jobs" : "Open"}</Pill>}>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div data-testid="share" style={{ fontSize: 13 }}>
          <b>Your team's share:</b> {shareLine(pool.share)}
          <span class="muted"> · {pool.queueDepth} waiting across all teams</span>
        </div>
        {full && <Note icon="clock">Your team's waiting share is full. This only depends on your team's own jobs, so another team's burst cannot cause it.</Note>}
        <div class="muted" style={{ fontSize: 12.5 }}>
          Runners: {pool.runners.length === 0 ? "none yet. Jobs wait until one is added." : pool.runners.map((r) => `${r.name} (${runnerState({ status: r.status, online: r.online }).label.toLowerCase()})`).join(", ")}
        </div>
        <Card style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <Select label="Kind" value={draft.kind} onChange={(v) => setDraft(v === "mock.complete" ? { kind: "mock.complete", prompt: "" } : { kind: "data.summarize", values: "", op: "sum" })}
            options={pool.accepts.map((k) => ({ value: k.kind, label: `${k.kind}: ${k.does}` }))} />
          {draft.kind === "data.summarize" ? (
            <>
              <TextArea label="Numbers" rows={2} mono value={draft.values} placeholder="3, 5, 8.5" onInput={(v) => setDraft({ ...draft, values: v })} />
              <Select label="Summary" value={draft.op} onChange={(v) => setDraft({ ...draft, op: v as SummarizeOp })} options={SUMMARIZE_OPS.map((o) => ({ value: o, label: o }))} />
            </>
          ) : (
            <TextArea label="Prompt for the mock provider" rows={3} value={draft.prompt} onInput={(v) => setDraft({ ...draft, prompt: v })} />
          )}
          {error && <div role="alert" class="hint" style={{ color: "var(--danger-ink)" }}>{error}</div>}
          <div><Button kind="primary" disabled={busy || draining} onClick={submit}>{draining ? "Pool is draining" : "Submit job"}</Button></div>
        </Card>
        <JobTable jobs={jobs} onCancel={cancel} />
      </div>
    </Section>
  );
}

function JobTable({ jobs, onCancel }: { jobs: ComputeJob[]; onCancel: (j: ComputeJob) => void }) {
  if (jobs.length === 0) return <div class="muted" style={{ fontSize: 12.5 }}>No jobs from your team yet.</div>;
  return (
    <Table rows={jobs} columns={[
      { key: "k", title: "Kind", width: 130, render: (j) => <span class="mono">{j.kind}</span> },
      { key: "s", title: "State", render: (j) => <span>{jobStateLine(j)}</span> },
      { key: "r", title: "Result", render: (j) => j.result === null || j.result === undefined ? <span class="muted">-</span> : <span class="mono">{JSON.stringify(j.result)}</span> },
      { key: "t", title: "Submitted", width: 100, render: (j) => <span class="muted">{ago(j.createdAt)}</span> },
      { key: "a", title: "", width: 90, align: "right" as const, render: (j) => jobIsOpen(j) ? <Button size="sm" onClick={() => onCancel(j)}>Cancel</Button> : null },
    ]} />
  );
}

// ---------------------------------------------------------------- a pool this org runs

function OwnedCard({ pool, onChange }: { pool: OwnedPool; onChange: () => Promise<void> }) {
  const [busy, wrap] = useBusy();
  const [token, setToken] = useState<string | null>(null);
  const [runnerName, setRunnerName] = useState("");
  const [g, setG] = useState({ team: "", maxConcurrent: "2", maxQueued: "5" });
  const [error, setError] = useState<string | null>(null);
  const draining = pool.status === "draining";

  const addRunner = () => wrap(async () => {
    await run({ done: "Runner added" }, async () => { setToken(await api.registerComputeRunner(pool.id, { name: runnerName })); setRunnerName(""); }, onChange);
  });
  const grant = () => wrap(async () => {
    const b = grantBody(g, pool);
    if ("error" in b) { setError(b.error); return; }
    setError(null);
    await run({ done: "Share saved" }, () => api.putComputeGrant(pool.id, b.body), onChange);
  });
  const take = async (id: string, name: string) => {
    if (!(await confirmDialog({ title: `Remove ${name}'s share?`, body: "Its waiting jobs are cancelled. A job already running finishes.", confirmLabel: "Remove share", danger: true }))) return;
    await run({ done: "Share removed" }, () => api.removeComputeGrant(pool.id, id), onChange);
  };
  return (
    <Section title={pool.name} sub="you run this pool" right={
      <Button disabled={busy} onClick={() => wrap(() => run({ done: draining ? "Pool open" : "Pool draining" }, () => api.setComputePoolStatus(pool.id, draining ? "open" : "draining"), onChange))}>{draining ? "Open the pool" : "Drain the pool"}</Button>
    }>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ fontSize: 13 }}>
          Queue: <b>{pool.queued}</b> of {pool.maxQueue} · {plural(unallocated(pool), "place")} not yet promised to a team
          {draining && <> · <Pill kind="warn" dot>Draining: no new jobs, what is queued is still served</Pill></>}
        </div>
        <Note icon="eye">You see counts for each team, never a team's inputs or results.</Note>
        <Table rows={pool.teams} columns={[
          { key: "n", title: "Team", render: (t) => <b style={{ fontWeight: 600 }}>{t.name}</b> },
          { key: "c", title: "Running", width: 110, render: (t) => `${t.counts.running} of ${t.maxConcurrent}` },
          { key: "q", title: "Waiting", width: 110, render: (t) => `${t.counts.queued} of ${t.maxQueued}` },
          { key: "d", title: "Done / failed", width: 120, render: (t) => `${t.counts.done} / ${t.counts.failed}` },
          { key: "a", title: "", width: 90, align: "right" as const, render: (t) => <Button size="sm" onClick={() => take(t.id, t.name)}>Remove</Button> },
        ]} />
        <Card style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <b style={{ fontSize: 13 }}>Give a team a share</b>
          <Field label="Team (organisation slug)" value={g.team} onInput={(v) => setG({ ...g, team: v })} />
          <div style={{ display: "flex", gap: 10 }}>
            <Field label="Running at once" value={g.maxConcurrent} onInput={(v) => setG({ ...g, maxConcurrent: v })} />
            <Field label="Waiting at most" value={g.maxQueued} onInput={(v) => setG({ ...g, maxQueued: v })} />
          </div>
          {error && <div role="alert" class="hint" style={{ color: "var(--danger-ink)" }}>{error}</div>}
          <div><Button kind="primary" disabled={busy} onClick={grant}>Save share</Button></div>
        </Card>
        <Table rows={pool.runners} columns={[
          { key: "n", title: "Runner", render: (r) => <b style={{ fontWeight: 600 }}>{r.name}</b> },
          { key: "s", title: "State", width: 130, render: (r) => { const st = runnerState(r); return <Pill kind={st.tone} dot>{st.label}</Pill>; } },
          { key: "k", title: "Accepts", render: (r) => r.accepts.map((a) => a.kind).join(", ") || "nothing" },
          { key: "x", title: "Never accepts", render: (r) => <span class="muted">{r.refuses.join(", ")}</span> },
          { key: "l", title: "Seen", width: 90, render: (r) => <span class="muted">{r.lastSeen ? ago(r.lastSeen) : "never"}</span> },
          { key: "a", title: "", width: 90, align: "right" as const, render: (r) => r.status === "ready" ? <Button size="sm" onClick={() => run({ done: "Runner draining" }, () => api.drainComputeRunner(pool.id, r.id), onChange)}>Drain</Button> : null },
        ]} />
        {pool.runners.length === 0 && <div class="muted" style={{ fontSize: 12.5 }}>No runners yet. Jobs wait until one is added.</div>}
        <Card style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <b style={{ fontSize: 13 }}>Add a runner</b>
          <Field label="Name" value={runnerName} onInput={setRunnerName} />
          <div><Button kind="primary" disabled={busy || !runnerName.trim()} onClick={addRunner}>Add runner</Button></div>
          {token && (
            <Note icon="key">
              Runner token, shown once: <span class="mono">{token}</span> <CopyButton text={token} />
              <div>It opens only this pool's claim and clean-up calls. Keep it with the runner.</div>
            </Note>
          )}
        </Card>
      </div>
    </Section>
  );
}

function NewPool({ org, onChange }: { org: string; onChange: () => Promise<void> }) {
  const [busy, wrap] = useBusy();
  const [name, setName] = useState("");
  return (
    <Card style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <b style={{ fontSize: 13 }}>Start a pool</b>
      <Field label="Pool name" value={name} onInput={setName} />
      <div><Button disabled={busy || !name.trim()} onClick={() => wrap(() => run({ done: "Pool created" }, async () => { await api.createComputePool(org, { name }); setName(""); }, onChange))}>Create pool</Button></div>
    </Card>
  );
}
