// Prompt 34: the owner's view of a recurring project check. Preview what it gathers and who reads it, schedule or pause
// it, and inspect each run: when it ran, what it gathered, what failed, whether it waits for approval, and who saw it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { resolveZone } from "@mini/types/zones";
import { Button, Disclosure, Empty, ErrorNote, Field, IconButton, MenuItem, MenuSep, Pill, Popover, Select, TimeField, textPx, useListMotion } from "@mini/kit";
import { useKeepFocus } from "./keepFocus";
import { explain, personal, type Context } from "./core";
import type { CheckRun, Digest, GatheredInputs, Member, ProjectCheck } from "./projectcheck";

import type { RunResult } from "./projectcheck-service";

interface When { rule: string; next: string | null }
interface Listed { check: ProjectCheck; when: When; runs: CheckRun[]; seen: Record<string, { count: number; names: string[] | null }> }
interface Preview { check: ProjectCheck; gathered: GatheredInputs; digest: Digest; audience: Member[]; scopeHash: string; when: When; definitions: Record<string, string> }

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const STATUS: Record<CheckRun["status"], [string, "ok" | "warn" | "danger" | undefined]> = {
  published: ["Published", "ok"], awaiting_approval: ["Waiting for your approval", "warn"], held_scope: ["Waiting: more people would read it", "warn"],
  failed: ["Failed", "danger"], blocked_access: ["Stopped: no access to the project", "danger"], missed: ["Missed", undefined], skipped_paused: ["Skipped while paused", undefined],
  running: ["Running", undefined], publishing: ["Publishing", "warn"],
};
const PAUSED: Record<string, string> = { owner: "Paused by you", owner_access_lost: "Paused: you lost access to the project", scope_widened: "Paused: new people would read it" };
/** "2026-W48" → "Week of 23 Nov" (the ISO week's Monday, in UTC so the device zone never shifts it). */
function weekLabel(period: string): string {
  const m = /^(\d{4})-W(\d{2})$/.exec(period);
  if (!m) return period;
  const jan4 = new Date(Date.UTC(Number(m[1]), 0, 4));
  const monday = new Date(jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * 86_400_000 + (Number(m[2]) - 1) * 7 * 86_400_000);
  return `Week of ${monday.toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" })}`;
}
/** A run listed before "Show older runs": the newest 6, plus any older one that still waits on you or can be retried. */
const shownAtRest = (r: CheckRun, i: number) => i < 6 || r.status === "awaiting_approval" || r.status === "held_scope" || ((r.status === "failed" || r.status === "publishing") && !!r.failure?.retryable);
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };
const call = <T,>(action: string, input: unknown) => mini.call(action, input) as Promise<T>;

function runMessage(result: RunResult | undefined, retryPeriod?: string): string {
  if (result?.retryUnavailable) return "This run is no longer eligible for retry. Nothing was started.";
  if (result?.unknown) return "This check no longer exists.";
  if (retryPeriod !== undefined && result?.run?.period !== retryPeriod) return `Could not confirm the retry for ${weekLabel(retryPeriod)}.`;
  if (result?.duplicate) return retryPeriod
    ? `${weekLabel(retryPeriod)} already has a run. No new run was started.`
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
  return <section class="stack" aria-label="What was gathered"><Items label="Overdue test tasks" items={g.overdueTests} /><Items label="Stale reviews" items={g.staleReviews} /><p class="muted">{g.tasksRead} tasks read on {g.today}.</p></section>;
}

export function CheckPanel({ ctx }: { ctx: Context }) {
  if (personal(ctx) || !ctx.project) return <section class="stack"><Empty icon="cal" title="A weekly check is for a shared project" sub="Once a week it gathers what needs attention in the project and posts it for the team. Open a project in a team workspace to set one up." /></section>;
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
  // The question takes focus on the answer that changes nothing; Escape gives it.
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (removal) panel.current?.querySelector<HTMLElement>(".confirm-removal button")?.focus(); }, [removal]);
  useKeepFocus(panel, busy || schedules.state === "loading");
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
  const pauseToggle = (c: ProjectCheck) => void run(async () => {
    const paused = c.status === "active";
    try {
      const result = await call<{ note?: string }>("checkin.check.pause.v1", { checkId: c.id, paused });
      if (result?.note) return (paused ? "Pause saved. " : "Resume saved. ") + result.note;
      return paused ? "Check paused." : "Check resumed.";
    } catch (e) {
      await reload();
      throw new Error(`Could not confirm ${paused ? "pausing" : "resuming"} the check. ${explain(e)}`);
    }
  });
  const [menuFor, setMenuFor] = useState<{ id: string; x: number; y: number } | null>(null);
  // Checks whose older runs are shown; by default a card lists the newest 6 plus any run that still needs something.
  const [allRuns, setAllRuns] = useState<ReadonlySet<string>>(new Set());
  const renderedRevision = edits.current;
  // "Berlin" is as good as "Europe/Berlin"; the zone it stands for shows under the box.
  const named = resolveZone(tz)?.zone;
  const input = { weekday: Number(weekday), time, timeZone: named ?? tz.trim() };
  const mine = schedules.state === "ready" ? schedules.checks.filter(l => l.check.scope.project === project.split("/").pop()) : [];
  useListMotion(panel, mine.map((l) => l.check.id), { view: project });
  return <section ref={panel} class="stack" aria-label="Recurring project check">
    <ErrorNote error={error} /><p aria-live="polite" class="muted">{notice}</p>
    {mine.map(({ check: c, when, runs, seen }) => <article class="entry stack" key={c.id} data-flip-key={c.id} aria-label={c.title}>
      <div class="entry-head"><strong>{c.title}</strong>{c.status !== "active" && <Pill kind="warn">{PAUSED[c.pausedReason ?? "owner"]}</Pill>}</div>
      <p>{when.rule}. {when.next ? <>Next run: <span class="num" title={when.next.split(" · ").slice(1).join(" · ") || undefined}>{when.next.split(" · ")[0]}</span>.</> : "Not scheduled while paused."}</p>
      <p class="muted">Owner: {c.owner.name}. Publishes to the project's updates for <span title={c.scope.audience.map(m => m.name).join(", ")}>{c.scope.audience.length} members</span>. {c.approval ? "" : "The first digest waits for your approval."}</p>
      <div class="actions">
        {c.status === "active"
          ? <Button disabled={busy} onClick={() => void startRun(c.id)}>Run this week now</Button>
          : <Button disabled={busy} onClick={() => pauseToggle(c)}>Resume</Button>}
        <IconButton icon="more" label="More" haspopup="menu" expanded={menuFor?.id === c.id} onClick={e => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setMenuFor(menuFor?.id === c.id ? null : { id: c.id, x: r.right - 220, y: r.bottom + 4 });
        }} />
        {menuFor?.id === c.id && <Popover x={menuFor.x} y={menuFor.y} width={220} label={`More for ${c.title}`} onClose={() => setMenuFor(null)}>
          {c.status === "active"
            ? <MenuItem icon="pause" disabled={busy} onClick={() => { setMenuFor(null); pauseToggle(c); }}>Pause</MenuItem>
            : <MenuItem icon="play" disabled={busy} onClick={() => { setMenuFor(null); void startRun(c.id); }}>Run this week now</MenuItem>}
          <MenuSep />
          <MenuItem icon="trash" danger disabled={busy} onClick={() => {
            setMenuFor(null);
            if (active.current && !inFlight.current) reviewRemoval({ checkId: c.id });
          }}>Remove</MenuItem>
        </Popover>}
      </div>
      {removal?.checkId === c.id && <section class="stack confirm-removal" aria-label="Confirm check removal" onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); reviewRemoval(null); } }}>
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
      {(allRuns.has(c.id) ? runs : runs.filter(shownAtRest)).map(r => { const [label, kind] = STATUS[r.status]; const s = seen[r.period]; return <details class="entry" key={r.period} open={r.status === "awaiting_approval" || r.status === "held_scope"}>
        <summary><span class="num" title={r.period}>{weekLabel(r.period)}</span> · {new Date(r.scheduledFor).toLocaleString()} {r.status === "published" ? <span class="muted">· {label}</span> : <Pill kind={kind}>{label}</Pill>}
          {r.publication ? <> · {s ? (s.count ? `Seen by ${s.count}${s.names ? `: ${s.names.join(", ")}` : ""}` : "Not seen yet") : "Seen by: not known yet"}</> : null}</summary>
        {r.duplicateWakes ? <p class="muted">Started {r.duplicateWakes} extra time{r.duplicateWakes === 1 ? "" : "s"}; the extras were ignored.</p> : null}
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
      {(() => {
        const hidden = allRuns.has(c.id) ? 0 : runs.filter((r, i) => !shownAtRest(r, i)).length;
        return hidden > 0 ? <div class="actions"><Button onClick={() => setAllRuns(prev => new Set(prev).add(c.id))}>Show older runs ({hidden})</Button></div> : null;
      })()}
    </article>)}
    {schedules.state === "loading" && <p role="status">Checking recurring schedules…</p>}
    {schedules.state === "error" && <><ErrorNote error={schedules.message} /><Button onClick={() => void reload()}>Retry loading checks</Button></>}
    {schedules.state === "ready" && !mine.length && <div class="composer stack" aria-label="New recurring check">
      <h3>Weekly test and review check</h3>
      <p class="muted">Once a week, collects this project's overdue test tasks and stale reviews into a project update. You approve the first one.</p>
      <div class="actions">
        <Select label="Day" value={weekday} onChange={v => { setWeekday(v); invalidateReview(); }} options={DAYS.map((d, i) => ({ value: String(i), label: d }))} />
        <TimeField label="Time" value={time} onInput={v => { setTime(v); invalidateReview(); }} width={textPx(130)} />
        <Field label="City or time zone" value={tz} onInput={v => { setTz(v); invalidateReview(); }} placeholder="Berlin" hint={named && named !== tz.trim() ? named.replace(/_/g, " ") : undefined} />
      </div>
      <div class="actions"><Button kind={preview ? undefined : "primary"} disabled={busy} onClick={() => {
        const revision = renderedRevision;
        if (edits.current !== revision) return;
        void run(async () => {
          try {
            const result = await call<Preview>("checkin.check.preview.v1", input);
            if (active.current && edits.current === revision) setReview({ preview: result, revision, input });
          } catch (e) { if (edits.current === revision) throw e; }
        });
      }}>Preview</Button></div>
      {/* The preview opens under a button that keeps the keyboard, and nothing said that it came. */}
      <p class="sr-only" role="status">{preview ? "The preview is below." : ""}</p>
      {preview ? <section class="stack" aria-label="Preview">
        <p><strong>When:</strong> {preview.when.rule}. First run: <span class="num">{preview.when.next}</span>.</p>
        <p><strong>Who reads it:</strong> {preview.audience.map(m => m.name).join(", ")}. <span class="muted">{preview.definitions.audience}</span></p>
        <Disclosure title="What it gathers">
          <p class="muted">{preview.definitions.testTask} {preview.definitions.staleReview} {preview.definitions.delivery}</p>
          <Gathered g={preview.gathered} />
        </Disclosure>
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
