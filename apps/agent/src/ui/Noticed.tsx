import { Icon, LinkButton } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { THRESHOLDS } from "../core/run-health";
import { REPORT_KIND_WORDS, reportsOf } from "../core/run-health-reports";
import type { RunNotice } from "../core/run-health-view";
import type { Run } from "../core/types";
import type { Controller } from "./controller";
import { DIAGNOSE_TITLE } from "./diagnoseWords";
import { runFailure } from "./runFailure";
import { noticeText } from "./runHealth";

const FINISHED: readonly string[] = ["done", "error", "stopped"];

/**
 * The notice for a finished run, or `undefined`. Asked only for a finished, top-level, real run, and only when the
 * controller has run health and it is on. A fresh run's stamp can land after the run shows as done (it is written at
 * settle, within `STAMP_BUDGET_MS`), so a "not there yet" answer is asked again on a short schedule, for a fresh run only.
 */
export function useRunNotice(c: Controller | undefined, run: Run): RunNotice | undefined {
  const on = typeof c?.healthOn === "function" && typeof c.runNotice === "function" && c.healthOn();
  const shown = on && FINISHED.includes(run.status) && !run.parentRunId && !run.dryRun && !run.ephemeral;
  const [notice, setNotice] = useState<RunNotice>();
  useEffect(() => {
    setNotice(undefined);
    if (!shown || !c) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fresh = Date.now() - (run.endedAt ?? run.startedAt) < THRESHOLDS.noticeFreshMs;
    const read = async (attempt: number): Promise<void> => {
      const out = await c.runNotice(run);
      if (!live) return;
      if (out.state === "notice") {
        setNotice(out.notice);
        return;
      }
      const wait = THRESHOLDS.noticeRetryMs[attempt];
      if (out.state === "pending" && fresh && wait !== undefined) timer = setTimeout(() => void read(attempt + 1).catch(() => undefined), wait);
    };
    void read(0).catch(() => undefined);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [c, shown, run.id, run.status]);
  return shown && notice?.runId === run.id ? notice : undefined;
}

/** Opens the sheet that says what it would send and cost, and asks only there (Diagnose.tsx). */
function AskWhy({ c, runId }: { c: Controller; runId: string }) {
  return <LinkButton tone="muted" onClick={() => void c.openDiagnose(runId)}>{DIAGNOSE_TITLE}</LinkButton>;
}

/**
 * One quiet line under a finished run that went wrong; Details says what happened and links to its Issue. A run that failed
 * keeps the way to ask why even when nothing is noticed about it (the person muted that problem, or its stamp is not in yet).
 */
export function Noticed({ run, c }: { run: Run; c: Controller | undefined }) {
  const notice = useRunNotice(c, run);
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [run.id]);
  const asks = typeof c?.openDiagnose === "function";
  // The card above already says the run stopped at a limit the person set, so it is not said again as something that went wrong.
  if (notice?.bad.every((b) => b.id === "stopped_by_limit") && (notice.limit === "cost_budget" || notice.limit === "budget")) return null;
  // The failure just above says that it failed, and why: a second line about it only repeats that. The way to ask why stays.
  const onlyFailed = run.status === "error" && !!notice && !notice.also.length && notice.bad.every((b) => b.id === "run_failed");
  if (!notice || onlyFailed) {
    const failed = asks && run.status === "error" && c.healthOn?.() && !run.parentRunId && !run.dryRun && !run.ephemeral;
    return failed ? <div class="noticed" role="note"><AskWhy c={c} runId={run.id} /></div> : null;
  }
  const text = noticeText(notice, c?.state.actions);
  const what = Array.from(new Set([...text.what, ...text.tools]));
  return (
    <div class="noticed" role="note">
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "baseline" }}>
        {/* The failure just above already says why in plain words: a second, shorter reason here only argued with it. */}
        {!(run.status === "error" && notice.bad[0]?.id === "run_failed" && runFailure(run)) && <span class="muted noticed-line">
          <Icon name="info" size={12} />
          <span>{text.line}</span>
        </span>}
        <LinkButton tone="muted" label="Details: what happened" expanded={open} onClick={() => setOpen(!open)}>
          Details
        </LinkButton>
        {asks && <AskWhy c={c} runId={run.id} />}
      </div>
      {open && (
        <div class="muted" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
          <b style={{ fontWeight: "var(--fw-semibold)" }}>What happened</b>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {what.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          {text.also.length > 0 && (
            <>
              <b style={{ fontWeight: "var(--fw-semibold)" }}>Also</b>
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {text.also.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </>
          )}
          {notice.issueFps.length > 0 && c && <LinkButton onClick={() => c.toggleInspector(true, "issues")}>See it in Issues</LinkButton>}
        </div>
      )}
    </div>
  );
}

/**
 * A separate quiet line for what the agent itself flagged (`report_issue`), independent of the Noticed marker. Only for a
 * finished, top-level run that holds reports, and only while run health is on. The notes are text nodes: Preact escapes them.
 */
export function AgentSaid({ run, c }: { run: Run; c: Pick<Controller, "healthOn"> | undefined }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [run.id]);
  if (c?.healthOn?.() === false || !FINISHED.includes(run.status) || run.parentRunId) return null;
  const reports = reportsOf(run);
  if (reports.length === 0) return null;
  return (
    <div class="agent-said" role="note">
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "baseline" }}>
        <span class="muted noticed-line">
          <Icon name="info" size={12} />
          <span>The agent flagged {reports.length} {reports.length === 1 ? "thing" : "things"} about this run.</span>
        </span>
        <LinkButton tone="muted" label="Details: what the agent flagged" expanded={open} onClick={() => setOpen(!open)}>
          Details
        </LinkButton>
      </div>
      {open && (
        <div class="muted" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
          <b style={{ fontWeight: "var(--fw-semibold)" }}>The agent said…</b>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {reports.map((r) => (
              <li key={r.stepId} style={{ overflowWrap: "anywhere" }}>
                "{r.note}" ({REPORT_KIND_WORDS[r.kind]})
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
