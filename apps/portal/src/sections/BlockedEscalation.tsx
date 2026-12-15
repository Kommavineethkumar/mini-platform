// "Waiting on a decision" (Prompt 59): why a job is held up, who the escalation went to, and the
// acknowledgement both teams see. Shown inside Home's "Needs you", Approvals and the Agent runs; not a feed of its own.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Pill } from "@mini/kit";
import { toPortalError } from "../host";
import { Async, useBusy, useNow, useResource } from "../kitx";
import { useSession } from "../session";
import { isAdminRole, isOrgRole } from "../perms";
import { bare, fmtTime } from "../util";
import { acknowledgeDecision, blockedDecisions, checkDecisionAccess, resolveDecision, type DecisionAccessIdentity } from "../escalationApi";
import {
  ESC_STATUS_LABEL, ackWords, actionsFor, blockedWhy, deadlineLabel, escStatus, rejectionWords, resolutionWords, routedWords, sortDecisions,
  type EscDecision, type EscStatus,
} from "../escalation";

const KIND: Record<EscStatus, "ok" | "warn" | "danger" | "neutral" | "progress"> = {
  waiting: "neutral", blocked: "danger", unrouted: "danger", routed: "warn", acknowledged: "progress", resolved: "ok",
};

export const WAITING_TITLE = "Waiting on a decision";

type AccessCheckScope = { opening: number; isCurrent: () => boolean };

/**
 * `hideEmpty` (Home): nothing at all is rendered while there is nothing to decide, and the heading sits one level lower,
 * inside the list that hosts it. `onCount` reports how many decisions are listed, so the host can count them and choose
 * its own empty state.
 */
export function BlockedEscalation({ org, routedToMe = false, workOrderId, hideEmpty = false, onCount, checkScope }: {
  org: string; routedToMe?: boolean; workOrderId?: string; hideEmpty?: boolean; onCount?: (count: number) => void; checkScope?: AccessCheckScope;
}) {
  const s = useSession();
  const account = s.account;
  const meId = s.me.user.id;
  // A scope change is not a refresh: never keep the previous scope's rows on screen.
  return <ScopedBlockedJobs key={JSON.stringify([account, meId, org, routedToMe, workOrderId])} {...{ account, meId, org, routedToMe, workOrderId, hideEmpty, onCount, checkScope }} />;
}

function ScopedBlockedJobs({ account, meId, org, routedToMe, workOrderId, hideEmpty, onCount, checkScope }: {
  account: string; meId: string; org: string; routedToMe: boolean; workOrderId?: string; hideEmpty: boolean; onCount?: (count: number) => void; checkScope?: AccessCheckScope;
}) {
  const now = useNow();
  const res = useResource(() => blockedDecisions(account, org, { routedToMe, workOrderId }), [], false, ["tasks"]);
  const count = res.data?.length ?? 0;
  useEffect(() => { onCount?.(count); }, [count]);
  useEffect(() => () => onCount?.(0), []);
  // On Home an empty list is not a panel: no heading, no "nothing here" line. A failed read still says so.
  if (hideEmpty && count === 0 && !res.error) return null;
  const Heading = hideEmpty ? "h4" : "h2";
  return (
    <section aria-label={WAITING_TITLE} style={{ marginBottom: "var(--sp-4)" }}>
      <Heading style={{ fontSize: hideEmpty ? "var(--fs-body)" : "var(--fs-lead)", margin: "0 0 var(--sp-2)" }}>{WAITING_TITLE}</Heading>
      <Async res={res} rows={2} isEmpty={(l) => l.length === 0} empty={<p class="muted">Nothing is waiting on a decision. A job that needs one before its deadline shows up here.</p>}>
        {(list) => (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
            {sortDecisions(list).map((d) => (
              <li key={JSON.stringify([d.workOrderId, d.id])}>
                <DecisionCard d={d} account={account} meId={meId} now={now} onChanged={res.reload}
                  check={checkScope && workOrderId === d.workOrderId && !res.loading && !res.error ? { scope: checkScope, org } : undefined} />
              </li>
            ))}
          </ul>
        )}
      </Async>
    </section>
  );
}

function routeOf(d: EscDecision) {
  const e = d.escalation;
  return d.status === "pending" && e?.routedTo?.id && e.at > 0 && Number.isSafeInteger(e.routeCount) && e.routeCount > 0
    ? JSON.stringify([d.id, d.workOrderId, e.at, e.routeCount, e.routedTo.id, e.role]) : undefined;
}

function DecisionCard({ d: listed, account, meId, now, onChanged, check }: {
  d: EscDecision; account: string; meId: string; now: number; onChanged: () => Promise<void>;
  check?: { scope: AccessCheckScope; org: string };
}) {
  const [busy, wrap] = useBusy();
  const [problem, setProblem] = useState<{ late: boolean; message: string } | null>(null);
  const [recorded, setRecorded] = useState<NonNullable<EscDecision["resolution"]>>();
  const writing = useRef(false);
  const route = routeOf(listed);
  const currentRoute = useRef<{ route: string | undefined }>();
  const acknowledgement = useRef<{ route: string; by: NonNullable<NonNullable<EscDecision["escalation"]>["acknowledgedBy"]>; at: number }>();
  const [, redraw] = useState(0);
  useLayoutEffect(() => {
    currentRoute.current = { route };
    if (acknowledgement.current?.route !== route) acknowledgement.current = undefined;
    return () => { currentRoute.current = undefined; };
  }, [route]);
  const ack = acknowledgement.current?.route === route && listed.escalation?.state === "routed" ? acknowledgement.current : undefined;
  const d: EscDecision = listed.status === "pending" && recorded
    ? { ...listed, status: "resolved", blocked: false, blockedReason: null, resolution: recorded }
    : ack && listed.escalation
      ? { ...listed, escalation: { ...listed.escalation, state: "acknowledged", acknowledgedBy: ack.by, acknowledgedAt: ack.at } }
      : listed;
  const status = escStatus(d);
  const can = actionsFor(d, meId);
  const act = async (fn: () => Promise<unknown>) => {
    if (writing.current) return;
    writing.current = true;
    try {
      await wrap(async () => {
        setProblem(null);
        try { await fn(); }
        catch (e) { setProblem(rejectionWords(e)); }
        await onChanged();
      });
    } finally { writing.current = false; }
  };
  const resolve = (outcome: "approved" | "rejected") => act(async () => {
    if (!can.resolve) return;
    const receipt = await resolveDecision(account, d.id, outcome);
    if (receipt.id !== d.id || receipt.workOrderId !== d.workOrderId || receipt.status !== "resolved" || receipt.resolution?.outcome !== outcome) {
      throw new Error("Portal did not confirm this exact decision.");
    }
    setRecorded(receipt.resolution);
  });
  const acknowledge = () => {
    const visit = currentRoute.current;
    if (!visit || visit.route !== route || (route !== undefined && acknowledgement.current?.route === route) || !can.acknowledge) return;
    void act(async () => {
      const receipt = await acknowledgeDecision(account, d.id);
      // Older rows without an exact route still use the existing acknowledgement and list readback.
      if (!route || currentRoute.current !== visit) return;
      const e = receipt.escalation;
      if (routeOf(receipt) !== route || e?.state !== "acknowledged" || e.acknowledgedBy?.id !== meId ||
          e.acknowledgedAt == null || !Number.isSafeInteger(e.acknowledgedAt) || e.acknowledgedAt < e.at) {
        throw new Error("Portal did not confirm this exact acknowledgement.");
      }
      acknowledgement.current = { route, by: e.acknowledgedBy, at: e.acknowledgedAt };
      redraw(n => n + 1);
    });
  };
  const owners = d.owners;
  return (
    <article aria-label={`${d.decisionRef}: ${ESC_STATUS_LABEL[status]}`} style={{ border: "1px solid var(--hair)", borderRadius: "var(--r-lg)", padding: "var(--sp-3)", display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        <b>{d.decisionRef}</b>
        <Pill kind={KIND[status]} dot>{ESC_STATUS_LABEL[status]}</Pill>
        <span class="muted" style={{ fontSize: 12.5 }}>{d.requesterTeam.name} → {d.deciderTeam.name}</span>
      </div>
      {blockedWhy(d) && <p style={{ margin: 0 }}>{blockedWhy(d)}</p>}
      {d.status === "pending" && (
        <p class="muted" style={{ margin: 0, fontSize: 12.5 }}>
          {deadlineLabel(d, now)} ({fmtTime(d.deadlineAt)}). Time passing is never approval.
        </p>
      )}
      <p class="muted" style={{ margin: 0, fontSize: 12.5 }}>
        Primary owner: {owners.primary?.name ?? "not named"}{owners.primaryAway ? " (away)" : ""}. Fallback: {owners.fallback?.name ?? "not named"}.
      </p>
      {routedWords(d) && <p style={{ margin: 0 }}>{routedWords(d)}</p>}
      {ackWords(d) && <p role="status" style={{ margin: 0 }}>{ackWords(d)}</p>}
      {check && <DecisionAccess account={account} meId={meId} d={d} org={check.org} scope={check.scope} />}
      {resolutionWords(d) && <p style={{ margin: 0 }}>{resolutionWords(d)}</p>}
      {problem && (
        <p role="alert" style={{ margin: 0, color: "var(--danger, #b3261e)" }}>
          {problem.late ? "Too late. " : ""}{problem.message}
        </p>
      )}
      {(can.acknowledge || can.resolve) && (
        <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          {can.acknowledge && (
            <Button size="sm" disabled={busy} onClick={acknowledge}>Acknowledge</Button>
          )}
          {can.resolve && (
            <>
              <Button size="sm" kind="primary" disabled={busy} onClick={() => void resolve("approved")}>Approve</Button>
              <Button size="sm" disabled={busy} onClick={() => void resolve("rejected")}>Reject</Button>
            </>
          )}
        </div>
      )}
    </article>
  );
}

function DecisionAccess({ account, meId, d, org, scope }: { account: string; meId: string; d: EscDecision; org: string; scope: AccessCheckScope }) {
  const s = useSession();
  const e = d.escalation;
  const workspaceId = d.deciderTeam.id;
  const workspace = s.org.workspaces?.find(w => bare(w.id) === workspaceId);
  // This is only a hint about whether to show the button. Portal rechecks the exact workspace in the read.
  const manager = workspace && (s.isOperator || (isOrgRole(s.role) && s.role !== "guest" &&
    (isAdminRole(s.role) || workspace.role === "admin")));
  if (!manager || !account || s.account !== account || !meId || s.me.user.id !== meId || !org || bare(s.org.id) !== org ||
      !d.id || !d.workOrderId || !workspaceId || d.status !== "pending" || e?.state !== "acknowledged" ||
      !e.acknowledgedBy?.id || e.acknowledgedBy.id !== e.routedTo?.id || e.acknowledgedAt == null ||
      !Number.isSafeInteger(e.routeCount) || e.routeCount <= 0 || !Number.isSafeInteger(e.at) || e.at <= 0 ||
      !Number.isSafeInteger(e.acknowledgedAt) || e.acknowledgedAt < e.at || e.acknowledgedAt > 8_640_000_000_000_000) return null;
  const exact = {
    orgId: org, workOrderId: d.workOrderId, decisionId: d.id, deciderWorkspaceId: workspaceId,
    escalatedAt: e.at, routeCount: e.routeCount, acknowledgedAt: e.acknowledgedAt,
  };
  const key = JSON.stringify([scope.opening, account, s.portalOrigin ?? s.portalHost, meId, s.role, s.isOperator,
    workspace.id, workspace.role, exact, e.acknowledgedBy.id]);
  return <ExactDecisionAccess key={key} account={account} exact={exact} isCurrent={scope.isCurrent} />;
}

type AccessResult = { kind: "checking" | "unknown" | "denied" | "unavailable" } |
  { kind: "checked"; status: "eligible" | "ineligible"; checkedAt: number };

const accessTime = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
function AccessTime({ at }: { at: number }) {
  return <time dateTime={new Date(at).toISOString()}>{accessTime.format(at)}</time>;
}

function ExactDecisionAccess({ account, exact, isCurrent }: { account: string; exact: DecisionAccessIdentity; isCurrent: () => boolean }) {
  const active = useRef(false);
  const checking = useRef(false);
  const [result, setResult] = useState<AccessResult>();
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const check = async () => {
    if (!active.current || !isCurrent() || checking.current || result?.kind === "denied" || result?.kind === "unavailable") return;
    checking.current = true;
    setResult({ kind: "checking" });
    try {
      const confirmed = await checkDecisionAccess(account, exact);
      if (active.current && isCurrent()) setResult({ kind: "checked", ...confirmed });
    } catch (failure) {
      if (!active.current || !isCurrent()) return;
      const { code, status } = toPortalError(failure);
      setResult({ kind: [401, 403].includes(status) || ["unauthenticated", "forbidden"].includes(code) ? "denied" :
        [404, 405].includes(status) || code === "not_found" ? "unavailable" : "unknown" });
    } finally {
      checking.current = false;
    }
  };
  return <div>
    <p class="muted" style={{ margin: "0 0 var(--sp-1)" }}>Acknowledged at <AccessTime at={exact.acknowledgedAt} />.</p>
    {result?.kind !== "denied" && result?.kind !== "unavailable" && (
      <Button size="sm" disabled={result?.kind === "checking"} onClick={() => void check()}>
        {result?.kind === "checking" ? "Checking decision access…" : "Check decision access"}
      </Button>
    )}
    {result && result.kind !== "checking" && <p role="status" style={{ margin: "var(--sp-1) 0 0" }}>
      {result.kind === "checked" ? <>
        At the time of this check, the acknowledged owner {result.status === "eligible" ? "had access" : "did not have access"} to decide.
        {" Checked "}<AccessTime at={result.checkedAt} />. This check does not record a decision.
      </> : result.kind === "denied" ? "Portal did not allow this check. Decision access is unknown." :
        result.kind === "unavailable" ? "This check is unavailable for this acknowledgment. Decision access is unknown." :
          "Could not confirm decision access. Try the check again."}
    </p>}
  </div>;
}
