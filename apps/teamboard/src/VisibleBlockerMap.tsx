import { MiniApiError, mini } from "@mini/sdk";
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { readVisibleBlockerMap, type BlockerMapNode, type BlockerMapRequest } from "./blockerMapApi";

type MapData = NonNullable<Awaited<ReturnType<typeof readVisibleBlockerMap>>>;
type View =
  | { phase: "closed" | "unavailable" | "unconfirmed" }
  | { phase: "checking" | "failed"; last?: MapData }
  | { phase: "ready"; last: MapData };

const denied = (error: unknown) => error instanceof MiniApiError &&
  ([401, 403, 404].includes(error.status) || error.code === "unauthenticated" || error.code === "forbidden" ||
   error.code === "not_found" || error.code === "capability_not_granted" || error.code === "capability_not_declared");

function MapNode({ node }: { node: BlockerMapNode }) {
  return <div style={{ padding: "var(--sp-2)", border: "1px solid var(--hair)", borderRadius: "var(--r-sm)", overflowWrap: "anywhere" }}>
    <strong>{node.title}</strong>
    <div class="muted">{node.columnLabel ?? "Unknown column"} · {node.state === "done" ? "Done" : node.state === "notDone" ? "Not done" : "Completion unknown"}</div>
  </div>;
}

/** One in-memory read-only diagram. TaskSheet keys each mount to the exact checked card, Portal actor and context. */
export function VisibleBlockerMap({ scope, sheetOpen }: { scope: BlockerMapRequest; sheetOpen: () => boolean }) {
  const panelId = useId();
  const headingId = useId();
  const live = useRef(false);
  const retired = useRef(false);
  const flight = useRef<symbol>();
  const viewRef = useRef<View>({ phase: "closed" });
  const [view, paint] = useState<View>(viewRef.current);
  const show = (next: View) => { viewRef.current = next; paint(next); };
  const contextMatches = () => {
    const active = mini.context;
    return active?.account === scope.account && active?.org === scope.org &&
      active?.workspace === scope.workspace && active?.project === scope.project;
  };
  const current = () => live.current && !retired.current && sheetOpen() && contextMatches();
  const close = () => { flight.current = undefined; show({ phase: "closed" }); };
  useLayoutEffect(() => {
    live.current = true;
    const retire = () => { retired.current = true; close(); };
    const off = [
      mini.on("context", () => { if (!contextMatches()) retire(); }),
      mini.on("access", change => { if (change.lost.includes("portal.api")) retire(); }),
    ];
    try {
      off.push(mini.on("portal.status", event => {
        if (event.account === scope.account && (event.status === "removed" || event.status === "signed_out" ||
            event.status === "pending_approval")) retire();
      }));
    } catch {
      retire();
    }
    return () => { live.current = false; flight.current = undefined; off.forEach(stop => stop()); };
  }, [scope.account, scope.org, scope.workspace, scope.project, scope.boardId, scope.taskId]);

  const check = async () => {
    if (!current() || flight.current) return;
    const prior = viewRef.current;
    const last = "last" in prior ? prior.last : undefined;
    const checkId = Symbol();
    flight.current = checkId;
    show({ phase: "checking", last });
    const canSettle = () => current() && flight.current === checkId;
    try {
      const result = await readVisibleBlockerMap(scope);
      if (canSettle()) show(result ? { phase: "ready", last: result } : { phase: "unconfirmed" });
    } catch (error) {
      if (canSettle()) show(denied(error) ? { phase: "unavailable" } : { phase: "failed", last });
    } finally {
      if (flight.current === checkId) flight.current = undefined;
    }
  };

  if (retired.current || !sheetOpen() || !contextMatches()) return null;
  const open = view.phase !== "closed";
  const last = "last" in view ? view.last : undefined;
  const checking = view.phase === "checking";
  const retry = view.phase === "failed" || view.phase === "unavailable" || view.phase === "unconfirmed";
  const status = checking
    ? last ? "Checking visible blockers. Showing the last confirmed map." : "Checking visible blockers…"
    : view.phase === "failed" ? last ? "Couldn’t refresh. Showing the last confirmed map." : "Couldn’t check the blocker map."
    : view.phase === "unavailable" ? "The blocker map is unavailable here."
    : view.phase === "unconfirmed" ? "Portal couldn’t confirm this blocker map."
    : "Map from the last successful check.";
  return <div style={{ marginBottom: "var(--sp-3)" }}>
    <button type="button" class="btn sm" aria-expanded={open} aria-controls={open ? panelId : undefined}
      onClick={() => { if (current()) { if (viewRef.current.phase === "closed") void check(); else close(); } }}>
      {open ? "Hide blocker map" : "Map visible blockers"}
    </button>
    {open && <section id={panelId} aria-labelledby={headingId} style={{ marginTop: "var(--sp-2)" }}>
      <h3 id={headingId}>Visible direct blockers</h3>
      <p class="muted" role="status">{status}</p>
      <button type="button" class="btn ghost sm" aria-disabled={checking || undefined}
        onClick={() => { if (viewRef.current.phase !== "closed") void check(); }}>{retry ? "Retry" : "Refresh"}</button>
      {last && <div style={{ marginTop: "var(--sp-2)" }}>
        <p class="muted">Selected task</p>
        <MapNode node={last.source} />
        {last.blockers.length > 0 ? <>
          <p class="muted">Blocked by <span aria-hidden="true">↓</span></p>
          <ul role="list" aria-label="Blocking tasks" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(10rem, 100%), 1fr))", gap: "var(--sp-1)" }}>
            {last.blockers.map(blocker => <li key={blocker.id}><MapNode node={blocker} /></li>)}
          </ul>
        </> : <p class="muted">No direct blockers are visible in this view.</p>}
      </div>}
    </section>}
  </div>;
}
