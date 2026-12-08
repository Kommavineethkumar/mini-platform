// Prompt 23: the chat's task graph in the Plan tab. One row per node with its durable status and its dependencies in
// plain words, a glance line for what is running, blocked, verified and waiting on the person, and the person's
// actions: run, stop, approve or reject a review node, retry a failed/stopped/interrupted node. Presentational: the
// callbacks come from the controller; without them the card only shows.
import { Button, Pill } from "@mini/kit";
import { Fragment, type ComponentChildren, type JSX } from "preact";
import { useState } from "preact/hooks";
import { canInspectGraphRecovery, canRetryNode, describeNode, handoffReview, readyNodes, statusWord, summarizeGraph, type GraphNode, type GraphRecovery, type NodeStatus, type TaskGraph } from "../core/task-graph";

type PillKind = "ok" | "agent" | "warn" | "danger" | "progress" | "neutral";

const card: JSX.CSSProperties = { border: "1px solid var(--agent-line)", borderRadius: "var(--r-xl)", background: "var(--raised)", padding: "var(--sp-3) var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-25)", minWidth: 0 };
const titleStyle: JSX.CSSProperties = { flex: 1, minWidth: 0, fontWeight: 650, fontSize: "var(--fs-body)", overflowWrap: "anywhere" };
const meta: JSX.CSSProperties = { fontSize: "var(--fs-meta)", color: "var(--muted)", overflowWrap: "anywhere" };
const row: JSX.CSSProperties = { display: "flex", flexDirection: "column", gap: "var(--sp-1)", padding: "var(--sp-2) 0", borderTop: "1px solid var(--hair)", minWidth: 0 };

const STATUS_KIND: Record<NodeStatus, PillKind> = {
  pending: "neutral", running: "progress", done: "ok", error: "danger", stopped: "warn", interrupted: "warn", outcome_unknown: "warn",
  awaiting_decision: "agent", approved: "ok", rejected: "danger", skipped: "neutral",
};
const KIND_WORD: Record<GraphNode["kind"], string> = { read: "Read-only", review: "Your review", apply: "Applies a change" };

export interface TaskGraphCardProps {
  graph: TaskGraph;
  /** This window is running the graph. */
  running?: boolean;
  /** Something else is running in the chat (the graph waits for the chat turn to finish). */
  busy?: boolean;
  onRun?: () => void;
  onStop?: () => void;
  onInspect?: () => Promise<GraphRecovery>;
  onDecide?: (nodeId: string, decision: "approve" | "reject") => void;
  onRetry?: (nodeId: string) => void;
  onPark?: (nodeId: string) => void;
  onReturnToReview?: (draftId: string) => void;
  handoffOffer?: ComponentChildren;
}

const names = (nodes: GraphNode[]) => nodes.map((n) => n.title).join(", ");

export function TaskGraphCard({ graph, running, busy, onRun, onStop, onInspect, onDecide, onRetry, onPark, onReturnToReview, handoffOffer }: TaskGraphCardProps) {
  const sum = summarizeGraph(graph);
  const otherOwns = !!graph.owner && !running;
  const recoveryAvailable = canInspectGraphRecovery(graph);
  const staleOwner = !!graph.owner && recoveryAvailable;
  const inspectable = !running && !busy && recoveryAvailable;
  const parked = graph.handoffDraft;
  const review = handoffReview(graph);
  const locked = running || busy || otherOwns || !!parked;
  const canRun = !locked && readyNodes(graph).length > 0;
  const glance: [string, GraphNode[]][] = [
    ["Running", sum.running], ["Needs your decision", sum.needsDecision], ["Needs a retry", sum.needsRetry],
    ["Outcome unknown", graph.nodes.filter(n => n.status === "outcome_unknown")], ["Blocked", sum.blocked], ["Verified", sum.verified],
  ];
  return (
    <section style={card} aria-label={`Task graph: ${graph.title}`} data-mini-region="task-graph">
      <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--sp-2)", minWidth: 0 }}>
        <div style={titleStyle}>{graph.title}</div>
        <Pill kind={running ? "progress" : "neutral"} dot={running}>{running ? "Running" : "Task graph"}</Pill>
      </div>
      {parked && <div>
        <p role="status" style={meta}>Parked for handoff at “{graph.nodes.find((n) => n.id === parked.reviewId)?.title ?? "review"}”. {parked.offering ? "Check the recorded offer in Portal." : "Nothing has been sent."} No steps can run while this plan is parked.</p>
        {!parked.offering && onReturnToReview && <Button size="sm" disabled={busy} onClick={() => onReturnToReview(parked.id)}>Return to local review</Button>}
        {handoffOffer}
      </div>}
      {otherOwns && <p role="status" style={meta}>{staleOwner
        ? "The previous pane stopped reporting. Check what it did before starting any new work."
        : "Running in another pane. You can follow its progress here."}</p>}
      {inspectable && onInspect && <RecoveryCheck key={JSON.stringify([graph.id, graph.owner?.token, graph.updatedAt])} inspect={onInspect} />}
      <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "auto 1fr", gap: "var(--sp-05) var(--sp-25)", fontSize: "var(--fs-meta)" }}>
        {glance.filter(([, nodes]) => nodes.length > 0).map(([label, nodes]) => (
          <Fragment key={label}>
            <dt style={{ color: "var(--muted)" }}>{label}</dt>
            <dd style={{ margin: 0, overflowWrap: "anywhere" }}>{names(nodes)}</dd>
          </Fragment>
        ))}
      </dl>
      <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {graph.nodes.map((n) => (
          <li key={n.id} style={row} aria-label={`${n.title}: ${statusWord(n.status)}`}>
            <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)", minWidth: 0 }}>
              <span style={{ flex: 1, minWidth: 0, fontWeight: "var(--fw-semibold)", overflowWrap: "anywhere" }}>{n.title}</span>
              <Pill kind="neutral">{KIND_WORD[n.kind]}</Pill>
              <Pill kind={STATUS_KIND[n.status]} dot={n.status === "running"}>{statusWord(n.status)}</Pill>
            </div>
            <div style={meta}>{describeNode(graph, n)}</div>
            {n.result && n.status === "done" && <div style={{ ...meta, whiteSpace: "pre-wrap", maxHeight: 120, overflow: "auto" }}>{n.result}</div>}
            {n.status === "awaiting_decision" && onDecide && (
              <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
                <Button size="sm" kind="primary" disabled={locked} onClick={() => onDecide(n.id, "approve")}>Approve</Button>
                <Button size="sm" kind="ghost" disabled={locked} onClick={() => onDecide(n.id, "reject")}>Reject</Button>
                {onPark && review?.id === n.id && <Button size="sm" kind="ghost" disabled={locked} onClick={() => onPark(n.id)}>Park for handoff</Button>}
              </div>
            )}
            {canRetryNode(n) && onRetry && (
              <div><Button size="sm" disabled={locked} onClick={() => onRetry(n.id)}>Retry</Button></div>
            )}
          </li>
        ))}
      </ol>
      {(onRun || onStop) && (
        <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
          {onRun && !running && <Button size="sm" kind="primary" icon="play" disabled={!canRun} onClick={() => onRun()}>Run ready steps</Button>}
          {onStop && running && <Button size="sm" kind="danger" onClick={() => onStop()}>Stop</Button>}
        </div>
      )}
    </section>
  );
}

const EVIDENCE: Record<GraphRecovery["steps"][number]["evidence"], string> = {
  done: "Worker reported completion",
  error: "Worker reported an error",
  stopped: "Worker reported it stopped",
  unknown: "Outcome unknown",
  no_start_record: "No start was recorded",
};

function RecoveryCheck({ inspect }: { inspect: () => Promise<GraphRecovery> }) {
  const [report, setReport] = useState<GraphRecovery>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true); setReport(undefined); setError("");
    try { setReport(await inspect()); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return (
    <div>
      <Button size="sm" disabled={busy} onClick={() => void check()}>{report ? "Check again" : "Check what ran"}</Button>
      {error && <p role="alert">{error}</p>}
      {report && (
        <section aria-label="Recorded worker outcomes">
          <p style={meta}>These are saved worker records. Looking at them does not restart or unlock this plan.</p>
          <ul>{report.steps.map((step) => (
            <li key={step.id}>{step.title}: {EVIDENCE[step.evidence]}.
              {step.kind === "apply" && " Check the affected files. Worker status does not confirm what changed."}
            </li>
          ))}</ul>
        </section>
      )}
    </div>
  );
}
