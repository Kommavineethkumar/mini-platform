// Prompt 34: the owner's view of a recurring project check. Preview what it gathers and who reads it, schedule or pause
// it, and inspect each run: when it ran, what it gathered, what failed, whether it waits for approval, and who saw it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, Field, Pill, Select } from "@mini/kit";
import { explain, personal, type Context } from "./core";
import type { CheckRun, Digest, GatheredInputs, Member, ProjectCheck } from "./projectcheck";

import type { RunResult } from "./projectcheck-service";

interface When { rule: string; next: string | null }
interface Listed { check: ProjectCheck; when: When; runs: CheckRun[]; seen: Record<string, { count: number; names: string[] | null }> }
interface Preview { check: ProjectCheck; gathered: GatheredInputs; digest: Digest; audience: Member[]; scopeHash: string; when: When; definitions: Record<string, string> }

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const STATUS: Record<CheckRun["status"], [string, "ok" | "warn" | "danger" | undefined]> = {
  published: ["Published", "ok"], awaiting_approval: ["Waiting for your approval", "warn"], held_scope: ["Held: audience grew", "warn"],
  failed: ["Failed", "danger"], blocked_access: ["Stopped: access lost", "danger"], missed: ["Missed", undefined], skipped_paused: ["Skipped (paused)", undefined],
  running: ["Running", undefined], publishing: ["Publishing", "warn"],
};
const PAUSED: Record<string, string> = { owner: "Paused by you", owner_access_lost: "Paused: you lost access to the project", scope_widened: "Paused: new people would read it" };
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };
const call = <T,>(action: string, input: unknown) => mini.call(action, input) as Promise<T>;

function runMessage(result: RunResult | undefined, retryPeriod?: string): string {
  if (result?.retryUnavailable) return "This run is no longer eligible for retry. Nothing was started.";
  if (result?.unknown) return "This check no longer exists.";
  if (retryPeriod !== undefined && result?.run?.period !== retryPeriod) return `Could not confirm the retry for ${retryPeriod}.`;
  if (result?.duplicate) return retryPeriod
    ? `${retryPeriod} already has a run. No new run was started.`
    : "This week already has a run. No new run was started.";
  const run = result?.run;
  switch (run?.status) {
    case "published": if (run.publication?.updateId) return "Published to the project."; break;
    case "awaiting_approval": return "Digest ready. Waiting for approval before publishing.";
    case "held_scope": return "Not published: the audience changed and needs approval.";
    case "blocked_access": return "Not published: project access was lost.";
    case "publishing": return "Publication is not confirmed yet.";
    case "failed": return "The check failed. See the run for details.";
    case "running": return "The check is still running.";
    case "missed": return "The scheduled window passed without a run.";
    case "skipped_paused": return "The check was skipped while paused.";
  }
  return "Could not confirm the check outcome.";
}

function Items({ label, items }: { label: string; items: { id: string; title: string; detail: string }[] }) {
  return <div class="stack"><h4>{label} <span class="muted">({items.length})</span></h4>{items.length ? <ul>{items.map(i => <li key={i.id}>{i.title} <span class="muted">· {i.detail}</span></li>)}</ul> : <p class="muted">None.</p>}</div>;
}
function Gathered({ g }: { g: GatheredInputs }) {
  return <div class="stack" aria-label="What was gathered"><Items label="Overdue test tasks" items={g.overdueTests} /><Items label="Stale reviews" items={g.staleReviews} /><p class="muted">{g.tasksRead} tasks read on {g.today}.</p></div>;
}

export function CheckPanel({ ctx }: { ctx: Context }) {
  if (personal(ctx) || !ctx.project) return <section class="stack"><p class="muted">A recurring check needs a project in an organisation workspace. Open a project first.</p></section>;
  return <ScopedCheckPanel key={JSON.stringify([ctx.account, ctx.org, ctx.workspace, ctx.project])} project={ctx.project} />;
}

function ScopedCheckPanel({ project }: { project: string }) {
  const [schedules, setSchedules] = useState<{ state: "loading" } | { state: "ready"; checks: Listed[] } | { state: "error"; message: string }>({ state: "loading" });
  const readingSchedules = useRef(false);
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const [weekday, setWeekday] = useState("1"), [time, setTime] = useState("09:00"), [tz, setTz] = useState(zone()), [review, setReview] = useState<{ preview: Preview; revision: number; input: { weekday: number; time: string; timeZone: string } } | null>(null);
  const edits = useRef(0);
  const invalidateReview = () => { edits.current++; setReview(null); };
  const preview = review?.preview;
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const reload = useCallback(async () => {
    if (!active.current || readingSchedules.current) return;
    readingSchedules.current = true;
    setSchedules({ state: "loading" });
    try {
      const { checks } = await call<{ checks: Listed[] }>("checkin.check.list.v1", {});
      if (active.current) setSchedules({ state: "ready", checks });
    } catch (e) { if (active.current) setSchedules({ state: "error", message: explain(e) }); }
    finally { readingSchedules.current = false; }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  const inFlight = useRef(false);
  const [removal, setRemoval] = useState<{ checkId: string } | null>(null);
  const removalRef = useRef(removal);
  const reviewRemoval = (review: typeof removal) => {
    removalRef.current = review;
    setRemoval(review);
  };
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    if (!active.current || inFlight.current || readingSchedules.current || schedules.state !== "ready") return;
    inFlight.current = true;
    reviewRemoval(null);
    setBusy(true); setError(null); setNotice("");
    try {
      const said = await fn();
      if (!active.current) return;
      const text = typeof said === "string" ? said : done;
      if (text) setNotice(text);
      await reload();
    } catch (e) { if (active.current) setError(explain(e)); }
    finally { inFlight.current = false; if (active.current) setBusy(false); }
  };
  const startRun = (checkId: string, retryPeriod?: string) => run(async () => {
    try {
      const result = await call<RunResult>("checkin.check.run.v1", {
        checkId, ...(retryPeriod === undefined ? { trigger: "manual" } : { trigger: "retry", retryPeriod }),
      });
      return runMessage(result, retryPeriod);
    } catch (e) {
      await reload();
      throw new Error(`Could not confirm the run from the reply. ${explain(e)}`);
    }
  });
  const renderedRevision = edits.current;
  const input = { weekday: Number(weekday), time, timeZone: tz.trim() };
  const mine = schedules.state === "ready" ? schedules.checks.filter(l => l.check.scope.project === project.split("/").pop()) : [];
  return <section class="stack" aria-label="Recurring project check">
    <ErrorNote error={error} /><p aria-live="polite" class="muted">{notice}</p>
    {mine.map(({ check: c, when, runs, seen }) => <article class="entry stack" key={c.id} aria-label={c.title}>
      <div class="entry-head"><strong>{c.title}</strong><Pill kind={c.status === "active" ? "ok" : "warn"}>{c.status === "active" ? "Active" : PAUSED[c.pausedReason ?? "owner"]}</Pill></div>
      <p>{when.rule}. {when.next ? <>Next run: <span class="num">{when.next}</span>.</> : "Not scheduled while paused."}</p>
      <p class="muted">Owner: {c.owner.name}. Publishes to the project's updates for {c.scope.audience.length} members ({c.scope.audience.map(m => m.name).join(", ")}). {c.approval ? "" : "The first digest waits for your approval."}</p>
      <div class="actions">
        <Button disabled={busy} onClick={() => void run(async () => {
          const paused = c.status === "active";
          try {
            const result = await call<{ note?: string }>("checkin.check.pause.v1", { checkId: c.id, paused });
            if (result?.note) return (paused ? "Pause saved. " : "Resume saved. ") + result.note;
            return paused ? "Check paused." : "Check resumed.";
          } catch (e) {
            await reload();
            throw new Error(`Could not confirm ${paused ? "pausing" : "resuming"} the check. ${explain(e)}`);
          }
        })}>{c.status === "active" ? "Pause" : "Resume"}</Button>
        <Button disabled={busy} onClick={() => void startRun(c.id)}>Run this week now</Button>
        <Button disabled={busy} onClick={() => {
          if (active.current && !inFlight.current) reviewRemoval({ checkId: c.id });
        }}>Remove</Button>
      </div>
      {removal?.checkId === c.id && <section class="stack" aria-label="Confirm check removal">
        <p>Remove “{c.title}”? This stops its schedule and deletes its run history.</p>
        <div class="actions">
          <Button onClick={() => { if (removalRef.current === removal) reviewRemoval(null); }}>Keep check</Button>
          <Button disabled={busy} onClick={() => {
            if (removalRef.current !== removal) return;
            void run(async () => {
              let detail = "";
              try {
                const result = await call<{ removed: boolean }>("checkin.check.remove.v1", { checkId: removal.checkId });
                if (result?.removed === true) return "Check removed.";
              } catch (e) { detail = ` ${explain(e)}`; }
              await reload();
              throw new Error(`Could not confirm check removal.${detail}`);
            });
          }}>Remove check</Button>
        </div>
      </section>}
      <h3>Runs</h3>{!runs.length && <p class="muted">No runs yet.</p>}
      {runs.map(r => { const [label, kind] = STATUS[r.status]; const s = seen[r.period]; return <details class="entry" key={r.period} open={r.status === "awaiting_approval" || r.status === "held_scope"}>
        <summary><span class="num">{r.period}</span> · {new Date(r.scheduledFor).toLocaleString()} · <Pill kind={kind}>{label}</Pill>
          {r.publication ? <> · {s ? (s.count ? `Seen by ${s.count}${s.names ? `: ${s.names.join(", ")}` : ""}` : "Not seen yet") : "Seen: unknown (portal unreachable)"}</> : null}
          {r.duplicateWakes ? <span class="muted"> · {r.duplicateWakes} duplicate wake{r.duplicateWakes === 1 ? "" : "s"} ignored</span> : null}</summary>
        {r.failure ? <p role="status">Failed while {({ access: "checking access", gather: "gathering", provider: "writing the digest", publish: "publishing" } as const)[r.failure.stage]}: {r.failure.message} {r.failure.retryable ? "" : "This will not be retried."}</p> : null}
        {r.note ? <p class="muted">{r.note}</p> : null}
        {r.gathered ? <Gathered g={r.gathered} /> : null}
        {r.widenedBy?.length ? <p>New readers since your approval: <strong>{r.widenedBy.map(m => m.name).join(", ")}</strong>.</p> : null}
        {(r.status === "awaiting_approval" || r.status === "held_scope") && r.digest ? <div class="stack">
          <p>Would be published to the project for: {(r.audience ?? []).map(m => m.name).join(", ")}.</p>
          <pre class="body">{r.digest.title}{"\n\n"}{r.digest.body}</pre>
          <Button kind="primary" disabled={busy || !r.scopeHash} onClick={() => void run(async () => {
            let result: { run?: CheckRun };
            try {
              result = await call("checkin.check.approve.v1", { checkId: c.id, period: r.period, reviewedScopeHash: r.scopeHash });
            } catch (error) {
              const code = (error as { code?: string } | null)?.code;
              await reload();
              if (code === "approval_stale" || code === "scope_changed") throw error;
              throw new Error(`Could not confirm publication from the approval reply. ${explain(error)}`);
            }
            const saved = result?.run;
            if (saved?.period === r.period) {
              if (saved.status === "published" && saved.publication?.updateId) return "Published to the project.";
              if (saved.status === "publishing") return "Publication is not confirmed yet.";
              if (saved.status === "blocked_access") return "Not published: project access was lost.";
              if (saved.status === "failed") return "The check was not published.";
            }
            return "Could not confirm publication for this run.";
          })}>Approve and publish</Button>
        </div> : null}
        {(r.status === "failed" || r.status === "publishing") && r.failure?.retryable ? <Button disabled={busy} onClick={() => void startRun(c.id, r.period)}>Retry</Button> : null}
        {r.publication ? <p class="muted">Published {new Date(r.publication.publishedAt).toLocaleString()}{r.publication.created ? "" : " (already published; not posted again)"}.</p> : null}
      </details>; })}
    </article>)}
    {schedules.state === "loading" && <p role="status">Checking recurring schedules…</p>}
    {schedules.state === "error" && <><ErrorNote error={schedules.message} /><Button onClick={() => void reload()}>Retry loading checks</Button></>}
    {schedules.state === "ready" && !mine.length && <div class="composer stack" aria-label="New recurring check">
      <h3>Weekly test and review check</h3>
      <p class="muted">Once a week, gathers this project's overdue test tasks and stale reviews into a digest for you. It is published only as a project update inside Mini, and the first one waits for your approval.</p>
      <Select label="Day" value={weekday} onChange={v => { setWeekday(v); invalidateReview(); }} options={DAYS.map((d, i) => ({ value: String(i), label: d }))} />
      <Field label="Time (24-hour)" value={time} onInput={v => { setTime(v); invalidateReview(); }} placeholder="09:00" />
      <Field label="Time zone" value={tz} onInput={v => { setTz(v); invalidateReview(); }} placeholder="Europe/Berlin" />
      <div class="actions"><Button disabled={busy} onClick={() => {
        const revision = renderedRevision;
        if (edits.current !== revision) return;
        void run(async () => {
          try {
            const result = await call<Preview>("checkin.check.preview.v1", input);
            if (active.current && edits.current === revision) setReview({ preview: result, revision, input });
          } catch (e) { if (edits.current === revision) throw e; }
        });
      }}>Preview</Button></div>
      {preview ? <section class="stack" aria-label="Preview">
        <p><strong>When:</strong> {preview.when.rule}. First run: <span class="num">{preview.when.next}</span>.</p>
        <p><strong>Who reads it:</strong> {preview.audience.map(m => m.name).join(", ")}. <span class="muted">{preview.definitions.audience}</span></p>
        <p class="muted">{preview.definitions.testTask} {preview.definitions.staleReview} {preview.definitions.delivery}</p>
        <Gathered g={preview.gathered} />
        <pre class="body">{preview.digest.title}{"\n\n"}{preview.digest.body}</pre>
        <Button kind="primary" disabled={busy} onClick={() => {
          if (!review || review.revision !== edits.current) return;
          void run(async () => {
            invalidateReview();
            try {
              const result = await call<{ note?: string }>("checkin.check.save.v1", { ...review.input, previewHash: review.preview.scopeHash });
              return result?.note ? `Check saved. ${result.note}` : "Scheduled. The first digest will wait for your approval.";
            } catch (e) {
              await reload();
              throw new Error(`Could not confirm scheduling. ${explain(e)}`);
            }
          });
        }}>Schedule</Button>
      </section> : null}
    </div>}
  </section>;
}
