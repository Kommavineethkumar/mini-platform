// Prompt 23: the chat's task graph in the Plan tab. Each node with its durable status and its dependencies in plain
// words, a glance line for what is running, blocked, verified and waiting on the person, and the person's actions: run,
// stop, approve or reject a review node, retry a failed/stopped/interrupted node. Presentational: the callbacks come
// from the controller; without them the card only shows.
//
// AGT-07: the nodes are drawn as boxes in dependency layers, left to right (`layoutGraph`), each with its status, a
// "Waits on …" line and its own actions; arrow keys move between boxes. "List" shows the same nodes as one column, for
// narrow panes and screen readers. Both views offer the same actions through the same callbacks.
import { Button, Icon, Pill, Segmented } from "@mini/kit";
import type { Mini } from "@mini/sdk";
import { Fragment, type ComponentChildren, type JSX } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { canInspectGraphRecovery, canRetryNode, describeNode, earlierReadOutcomes, handoffReview, readyNodes, statusWord, summarizeGraph, waitsOn, type GraphNode, type GraphRecovery, type NodeStatus, type TaskGraph } from "../core/task-graph";
import { layoutGraph, stepLayout } from "./taskGraphLayout";

type PillKind = "ok" | "agent" | "warn" | "danger" | "progress" | "neutral";

const card: JSX.CSSProperties = { border: "1px solid transparent", borderRadius: "var(--r-xl)", background: "var(--raised)", boxShadow: "var(--c-card-sh, var(--card-shadow))", padding: "var(--sp-3) var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-25)", minWidth: 0 };
const titleStyle: JSX.CSSProperties = { flex: 1, minWidth: 0, fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)", overflowWrap: "anywhere" };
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
  recoveryScope?: Pick<Mini, "context" | "on">;
  onDecide?: (nodeId: string, decision: "approve" | "reject") => void;
  onRetry?: (nodeId: string) => void;
  onPark?: (nodeId: string) => void;
  onReturnToReview?: (draftId: string) => void;
  handoffOffer?: ComponentChildren;
}

/** A status on its own, in a pill, starts with a capital like every other pill; inside a sentence it does not. */
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const names = (nodes: GraphNode[]) => nodes.map((n) => n.title).join(", ");
const quoted = (nodes: GraphNode[]) => nodes.map((n) => `“${n.title}”`).join(", ");

type View = "graph" | "list";
const VIEWS: { value: View; label: string }[] = [{ value: "graph", label: "Graph" }, { value: "list", label: "List" }];

/** What a node's own buttons need: the callbacks, and whether actions are locked right now. */
interface NodeActions {
  locked: boolean;
  reviewId?: string;
  onDecide?: (nodeId: string, decision: "approve" | "reject") => void;
  onRetry?: (nodeId: string) => void;
  onPark?: (nodeId: string) => void;
}

export function TaskGraphCard({ graph, running, busy, onRun, onStop, onInspect, recoveryScope, onDecide, onRetry, onPark, onReturnToReview, handoffOffer }: TaskGraphCardProps) {
  const sum = summarizeGraph(graph);
  const otherOwns = !!graph.owner && !running;
  const recoveryAvailable = canInspectGraphRecovery(graph);
  const staleOwner = !!graph.owner && recoveryAvailable;
  const inspectable = !running && !busy && recoveryAvailable;
  const parked = graph.handoffDraft;
  const review = handoffReview(graph);
  const locked = running || busy || otherOwns || !!parked;
  const canRun = !locked && readyNodes(graph).length > 0;
  const [view, setView] = useState<View>("graph");
  const actions: NodeActions = { locked, reviewId: review?.id, onDecide, onRetry, onPark };
  const glance: [string, GraphNode[]][] = [
    ["Running", sum.running], ["Needs your decision", sum.needsDecision], ["Needs a retry", sum.needsRetry],
    ["Outcome unknown", graph.nodes.filter(n => n.status === "outcome_unknown")], ["Blocked", sum.blocked], ["Verified", sum.verified],
  ];
  return (
    <section style={card} aria-label={`Task graph: ${graph.title}`} data-mini-region="task-graph">
      <div class="tg-head">
        <div style={{ ...titleStyle, flex: "1 1 14rem" }}>{graph.title}</div>
        <Pill kind={running ? "progress" : "neutral"} dot={running}>{running ? "Running" : "Task graph"}</Pill>
        <Segmented label="Show the steps as" items={VIEWS} value={view} onChange={setView} />
      </div>
      {parked && <div class="ag-doc" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        <p role="status" style={meta}>Parked for handoff at “{graph.nodes.find((n) => n.id === parked.reviewId)?.title ?? "review"}”. {parked.offering ? "Check the recorded offer in Portal." : "Nothing has been sent."} No steps can run while this plan is parked.</p>
        {!parked.offering && onReturnToReview && <Button size="sm" disabled={busy} onClick={() => onReturnToReview(parked.id)}>Return to local review</Button>}
        {handoffOffer}
      </div>}
      {otherOwns && <p role="status" style={meta}>{staleOwner
        ? "The previous pane stopped reporting. Check what it did before starting any new work."
        : "Running in another pane. You can follow its progress here."}</p>}
      {inspectable && onInspect && <RecoveryCheck key={JSON.stringify([graph.id, graph.owner?.token, graph.updatedAt])} inspect={onInspect} mini={recoveryScope} />}
      <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "auto 1fr", gap: "var(--sp-05) var(--sp-25)", fontSize: "var(--fs-meta)" }}>
        {glance.filter(([, nodes]) => nodes.length > 0).map(([label, nodes]) => (
          <Fragment key={label}>
            <dt style={{ color: "var(--muted)" }}>{label}</dt>
            <dd style={{ margin: 0, overflowWrap: "anywhere" }}>{names(nodes)}</dd>
          </Fragment>
        ))}
      </dl>
      {view === "graph"
        ? <NodeGraph graph={graph} actions={actions} />
        : <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {graph.nodes.map((n) => (
            <li key={n.id} style={row} aria-label={`${n.title}: ${statusWord(n.status)}`}>
              <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)", minWidth: 0 }}>
                <span style={{ flex: 1, minWidth: 0, fontWeight: "var(--fw-semibold)", overflowWrap: "anywhere" }}>{n.title}</span>
                <Pill kind="neutral">{KIND_WORD[n.kind]}</Pill>
                <Pill kind={STATUS_KIND[n.status]} dot={n.status === "running"}>{capital(statusWord(n.status))}</Pill>
              </div>
              <div style={meta}>{describeNode(graph, n)}</div>
              <NodeBody node={n} actions={actions} />
            </li>
          ))}
        </ol>}
      {(onRun || onStop) && (
        <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
          {onRun && !running && <Button size="sm" kind="primary" icon="play" disabled={!canRun} onClick={() => onRun()}>Run ready steps</Button>}
          {onStop && running && <Button size="sm" kind="danger" onClick={() => onStop()}>Stop</Button>}
        </div>
      )}
    </section>
  );
}

/** A node's result, and its own buttons: approve, reject or park a review; retry a step that failed or stopped. */
function NodeBody({ node: n, actions: a }: { node: GraphNode; actions: NodeActions }) {
  const earlier = earlierReadOutcomes(n);
  return (
    <>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
      {/* biome-ignore lint/a11y/useSemanticElements: a named box to scroll, not a section of the page */}
      {n.result && n.status === "done" && <div role="group" aria-label={`Result of ${n.title}`} tabIndex={0} style={{ ...meta, whiteSpace: "pre-wrap", maxHeight: 120, overflow: "auto" }}>{n.result}</div>}
      {earlier.length > 0 && (
        <details class="ag-fold" style={meta}>
          <summary>Attempt history</summary>
          <p>Saved plan statuses, not worker receipts.</p>
          <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {earlier.map((status, index) => <li key={index}>Attempt {index + 1}: {status ? statusWord(status) : "history unavailable"}</li>)}
            {n.status !== "pending" && <li>Attempt {n.attempts} (current): {statusWord(n.status)}</li>}
          </ol>
        </details>
      )}
      {n.status === "awaiting_decision" && a.onDecide && (
        <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
          <Button size="sm" kind="primary" disabled={a.locked} onClick={() => a.onDecide?.(n.id, "approve")}>Approve</Button>
          <Button size="sm" kind="ghost" disabled={a.locked} onClick={() => a.onDecide?.(n.id, "reject")}>Don’t allow</Button>
          {a.onPark && a.reviewId === n.id && <Button size="sm" kind="ghost" disabled={a.locked} onClick={() => a.onPark?.(n.id)}>Park for handoff</Button>}
        </div>
      )}
      {canRetryNode(n) && a.onRetry && (
        <div><Button size="sm" disabled={a.locked} onClick={() => a.onRetry?.(n.id)}>Retry</Button></div>
      )}
    </>
  );
}

/** The nodes as boxes in dependency layers, left to right, with a connector between layers. One tab stop: the arrow
 *  keys (and Home / End) move between boxes, Tab goes on into the focused box's result and buttons. */
function NodeGraph({ graph, actions }: { graph: TaskGraph; actions: NodeActions }) {
  const layout = useMemo(() => layoutGraph(graph.nodes), [graph.nodes]);
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
  const box = useRef<HTMLOListElement>(null);
  const [current, setCurrent] = useState<string>();
  const stop = current && byId.has(current) ? current : layout.layers[0]?.[0];
  const onKey = (e: KeyboardEvent, id: string) => {
    if (e.target !== e.currentTarget) return;
    const next = stepLayout(layout, id, e.key);
    if (!next) return;
    e.preventDefault();
    setCurrent(next);
    [...box.current?.querySelectorAll<HTMLElement>("[data-node]") ?? []].find((el) => el.dataset.node === next)?.focus();
  };
  return (
    <ol ref={box} class="tg-graph" aria-label={`Steps in ${layout.layers.length} ${layout.layers.length === 1 ? "layer" : "layers"}, in the order they run`}>
      {layout.layers.map((ids, i) => (
        <li key={ids.join(" ")} class="tg-layer">
          {i > 0 && <span class="tg-link" aria-hidden="true"><span class="tg-link-line" /><Icon name="right" size={14} color="var(--muted)" /></span>}
          <ol class="tg-col">
            {ids.map((id) => {
              const n = byId.get(id);
              if (!n) return null;
              const waits = waitsOn(graph, n);
              const why = describeNode(graph, n);
              // The plain "Waiting on …" sentence says what the Waits line already says.
              const sayWhy = !(waits.length && why === `Waiting on ${quoted(waits)}.`);
              return (
                <li key={id} class="tg-node" data-node={id} data-tone={STATUS_KIND[n.status]} tabIndex={id === stop ? 0 : -1}
                  aria-label={`${n.title}: ${statusWord(n.status)}`} onKeyDown={(e) => onKey(e, id)} onFocus={(e) => { if (e.target === e.currentTarget) setCurrent(id); }}>
                  <div class="tg-node-title">{n.title}</div>
                  <div class="tg-node-pills">
                    <Pill kind={STATUS_KIND[n.status]} dot={n.status === "running"}>{capital(statusWord(n.status))}</Pill>
                    <Pill kind="neutral">{KIND_WORD[n.kind]}</Pill>
                  </div>
                  {waits.length > 0 && <div class="tg-node-waits">Waits on {quoted(waits)}</div>}
                  {sayWhy && <div style={meta}>{why}</div>}
                  <NodeBody node={n} actions={actions} />
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ol>
  );
}

const EVIDENCE: Record<GraphRecovery["steps"][number]["evidence"], string> = {
  done: "Worker reported completion",
  error: "Worker reported an error",
  stopped: "Worker reported it stopped",
  unknown: "Outcome unknown",
  no_start_record: "No start was recorded",
};

function recoveryScopeKey(mini: TaskGraphCardProps["recoveryScope"]): string {
  const context = mini?.context;
  return JSON.stringify([context?.account, context?.org, context?.workspace, context?.project]);
}

function RecoveryCheck({ inspect, mini }: { inspect: () => Promise<GraphRecovery>; mini?: TaskGraphCardProps["recoveryScope"] }) {
  const scope = recoveryScopeKey(mini);
  const [saved, setSaved] = useState<{ scope: string; report?: GraphRecovery }>();
  const report = saved?.scope === scope ? saved.report : undefined;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const reading = useRef<symbol>();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    let currentScope = recoveryScopeKey(mini);
    const reset = () => { reading.current = undefined; setSaved({ scope: currentScope }); setError(""); setBusy(false); };
    reset();
    const off = mini?.on?.("context", () => {
      const next = recoveryScopeKey(mini);
      if (next !== currentScope) { currentScope = next; reset(); }
    });
    return () => { mounted.current = false; reading.current = undefined; off?.(); };
  }, [mini]);
  const check = async () => {
    if (!mounted.current || reading.current || recoveryScopeKey(mini) !== scope) return;
    const token = Symbol();
    reading.current = token;
    setBusy(true); setError("");
    const current = () => reading.current === token && recoveryScopeKey(mini) === scope;
    try {
      const result = await inspect();
      if (current()) setSaved({ scope, report: result });
    } catch (e) {
      if (current()) setError((e instanceof Error ? e.message : String(e)) || "Could not read the worker records.");
    } finally {
      if (reading.current === token) { reading.current = undefined; setBusy(false); }
    }
  };
  return (
    <div class="ag-doc" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      <Button size="sm" disabled={busy} onClick={() => void check()}>{report ? "Check again" : "Check what ran"}</Button>
      {busy && <p role="status">Checking the worker records…</p>}
      {error && <p role="alert">{error}</p>}
      {report && (
        <section aria-label="Recorded worker outcomes">
          <p style={meta}>{busy || error ? "Showing the last records Mini could read. " : "These are saved worker records. "}
            Looking at them does not restart or unlock this plan.</p>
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
