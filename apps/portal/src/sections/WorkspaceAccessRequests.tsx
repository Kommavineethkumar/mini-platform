// Pending requests to join a workspace, for the people who run it. Shown in Approvals beside the other things an admin
// decides; nothing is rendered when nothing is waiting.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, LinkButton, ListRow, Section, ago } from "@mini/kit";
import { confirmDialog, run, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { bare } from "../util";
import { toPortalError } from "../host";
import { getAccount } from "../portal";
import { decideWorkspaceAccess, workspaceAccessToDecide, type AccessRequest } from "../workspaceAccess";

export function WorkspaceAccessRequests({ org, onDecided }: { org: string; onDecided?: () => void }) {
  const s = useSession();
  return <AccessQueue key={JSON.stringify([s.account, s.me.user.id, org, s.role, s.portalOrigin ?? s.portalHost])} account={s.account} org={org} onDecided={onDecided} />;
}

type DecisionCheck = "sending" | "check";
const UNCONFIRMED = "Portal did not confirm this decision. Check whether the request is still pending before deciding again.";

function AccessQueue({ account, org, onDecided }: { account: string; org: string; onDecided?: () => void }) {
  const res = useResource(() => workspaceAccessToDecide(account, org), [account, org], false, ["members"]);
  // Keep a confirmed decision out of stale queue reads, but leave other requests visible.
  const [settled, setSettled] = useState(() => new Set<string>());
  const requestKey = (r: AccessRequest) => JSON.stringify([bare(r.workspaceId), r.id, r.createdAt]);
  const decisionChecks = useRef(new Map<string, DecisionCheck>());
  const [, paintChecks] = useState(0);
  const live = useRef(true);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const currentScope = () => live.current && !!account && getAccount() === account;
  const updateCheck = (key: string, next?: DecisionCheck) => {
    if (!currentScope()) return;
    if (next) decisionChecks.current.set(key, next); else decisionChecks.current.delete(key);
    paintChecks(n => n + 1);
  };
  const retrying = useRef(false);
  const retry = async () => {
    if (!live.current || retrying.current || res.loading) return;
    retrying.current = true;
    try { await res.reload(); }
    finally { retrying.current = false; }
  };
  if (res.error?.status === 404) return null; // Older Portals lack this route.
  if (res.error) return (
    <Section title="Workspace access">
      <Banner tone="warn">Could not check workspace access requests. <LinkButton onClick={retry}>Retry workspace requests</LinkButton></Banner>
    </Section>
  );
  const waiting = (res.data ?? []).filter(r => !settled.has(requestKey(r)));
  if (!waiting.length) return res.loading ? (
    <Section title="Workspace access"><p role="status">Checking workspace access requests…</p></Section>
  ) : null;
  return (
    <Section title="Workspace access">
      <ul class="portal-list gap" role="list">
        {waiting.map((r) => (
          <li key={JSON.stringify([r.id, r.workspaceId, r.workspaceName, r.requesterId, r.requester, r.createdAt])}>
            <AccessRow r={r} account={account} org={org} currentScope={currentScope} check={decisionChecks.current.get(requestKey(r))}
              getCheck={() => decisionChecks.current.get(requestKey(r))} setCheck={next => updateCheck(requestKey(r), next)} onDecided={() => {
              if (!currentScope()) return;
              updateCheck(requestKey(r));
              setSettled(previous => new Set(previous).add(requestKey(r)));
              void res.reload();
              onDecided?.();
            }} />
          </li>
        ))}
      </ul>
    </Section>
  );
}

function AccessRow({ r, account, org, currentScope, onDecided, check, getCheck, setCheck }: {
  r: AccessRequest; account: string; org: string; currentScope: () => boolean; onDecided: () => void;
  check?: DecisionCheck; getCheck: () => DecisionCheck | undefined; setCheck: (next?: DecisionCheck) => void;
}) {
  const [busy, wrap] = useBusy();
  const review = useRef<AbortController | null>(null);
  const available = useRef(false);
  const [notice, setNotice] = useState("");
  const message = notice || (check === "check" ? UNCONFIRMED : check === "sending" ? "Waiting for Portal to confirm this decision." : "");
  useLayoutEffect(() => {
    available.current = true;
    return () => { available.current = false; review.current?.abort(); };
  }, []);
  const decide = async (decision: "approve" | "deny") => {
    if (!currentScope() || !available.current || review.current || getCheck()) return;
    const scope = new AbortController();
    review.current = scope;
    const approve = decision === "approve";
    const ok = await confirmDialog({
      title: approve ? `Add ${r.requester} to ${r.workspaceName}?` : `Deny ${r.requester}'s request?`,
      body: approve ? `${r.requester} will join ${r.workspaceName} as a member.` : `${r.requester} will not be added to ${r.workspaceName}. They can ask again.`,
      confirmLabel: approve ? "Approve" : "Deny", danger: !approve, signal: scope.signal,
    });
    if (!ok || !currentScope() || scope.signal.aborted) { review.current = null; return; }
    setNotice("");
    setCheck("sending");
    try {
      let confirmed = false;
      await wrap(() => run({ signal: scope.signal,
        done: approve ? `${r.requester} added to ${r.workspaceName}` : `Request from ${r.requester} denied` },
        async () => {
          try {
            confirmed = await decideWorkspaceAccess(account, bare(r.workspaceId), r.id, r.createdAt, decision);
            if (!confirmed) setCheck("check");
            // The request already returned; silence its toast when only a read-only check is warranted.
            if (!confirmed || !currentScope()) scope.abort();
          } catch (e) {
            const status = toPortalError(e).status;
            setCheck(status === 0 || status === 408 || status >= 500 ? "check" : undefined);
            if (!currentScope()) scope.abort();
            throw e;
          }
        }));
      if (confirmed && currentScope()) {
        available.current = false;
        onDecided();
      }
    } finally {
      review.current = null;
    }
  };
  const checkPending = async () => {
    if (!currentScope() || !available.current || review.current || getCheck() !== "check") return;
    const scope = new AbortController();
    review.current = scope;
    try {
      await wrap(async () => {
        const latest = await workspaceAccessToDecide(account, org);
        if (scope.signal.aborted || !currentScope()) return;
        const same = latest.some(next => next.id === r.id && next.workspaceId === r.workspaceId &&
          next.requesterId === r.requesterId && next.workspaceName === r.workspaceName &&
          next.requester === r.requester && next.createdAt === r.createdAt);
        if (!same) {
          setNotice("The original request is not in the pending list as reviewed. This does not confirm how it was decided.");
          return;
        }
        setCheck();
        setNotice("This exact request is still pending. Review it before deciding again.");
      });
    } catch {
      if (!scope.signal.aborted && currentScope()) setNotice("Could not check whether the original request is still pending. Try the check again.");
    } finally { review.current = null; }
  };
  return (
    <ListRow class="decide-row" icon="layers" title={`${r.requester} wants to join ${r.workspaceName}`} sub={message ? <span role="status">{message}</span> : r.createdAt ? `Asked ${ago(r.createdAt)}` : undefined}
      actions={<>
        {check === "check" && <Button disabled={busy} onClick={() => void checkPending()}>Check pending request</Button>}
        <Button disabled={busy || !!check} onClick={() => void decide("deny")}>Deny</Button>
        <Button kind="primary" disabled={busy || !!check} onClick={() => void decide("approve")}>Approve</Button>
      </>} />
  );
}
