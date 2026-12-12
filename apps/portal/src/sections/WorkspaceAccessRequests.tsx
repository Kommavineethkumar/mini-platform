// Pending requests to join a workspace, for the people who run it. Shown in Approvals beside the other things an admin
// decides; nothing is rendered when nothing is waiting.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, LinkButton, ListRow, Section, ago } from "@mini/kit";
import { confirmDialog, run, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { bare } from "../util";
import { toPortalError } from "../host";
import { decideWorkspaceAccess, workspaceAccess, type AccessRequest } from "../workspaceAccess";

export function WorkspaceAccessRequests({ org, onDecided }: { org: string; onDecided?: () => void }) {
  const s = useSession();
  return <AccessQueue key={JSON.stringify([s.account, s.me.user.id, org, s.role])} account={s.account} org={org} onDecided={onDecided} />;
}

function AccessQueue({ account, org, onDecided }: { account: string; org: string; onDecided?: () => void }) {
  const res = useResource(() => workspaceAccess(account, org), [account, org], false, ["members"]);
  // Keep a confirmed decision out of stale queue reads, but leave other requests visible.
  const [settled, setSettled] = useState(() => new Set<string>());
  const requestKey = (r: AccessRequest) => JSON.stringify([bare(r.workspaceId), r.id]);
  if (res.error?.status === 404) return null; // Older Portals lack this route.
  if (res.error) return (
    <Section title="Workspace access">
      <Banner tone="warn">Could not check workspace access requests. <LinkButton onClick={res.reload}>Retry workspace requests</LinkButton></Banner>
    </Section>
  );
  const waiting = (res.data?.toDecide ?? []).filter(r => !settled.has(requestKey(r)));
  if (!waiting.length) return null;
  return (
    <Section title="Workspace access">
      <ul class="portal-list gap" role="list">
        {waiting.map((r) => (
          <li key={JSON.stringify([r.id, r.workspaceId, r.workspaceName, r.requesterId, r.requester, r.createdAt])}>
            <AccessRow r={r} account={account} org={org} onDecided={() => {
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

function AccessRow({ r, account, org, onDecided }: { r: AccessRequest; account: string; org: string; onDecided: () => void }) {
  const [busy, wrap] = useBusy();
  const review = useRef<AbortController | null>(null);
  const available = useRef(false);
  const needsCheck = useRef(false);
  const [notice, setNotice] = useState("");
  const [blocked, setBlocked] = useState(false);
  const markUnknown = () => {
    needsCheck.current = true;
    setBlocked(true);
    setNotice("Portal did not confirm this decision. Check whether the request is still pending before deciding again.");
  };
  useLayoutEffect(() => {
    available.current = true;
    return () => { available.current = false; review.current?.abort(); };
  }, []);
  const decide = async (decision: "approve" | "deny") => {
    if (!available.current || review.current || needsCheck.current) return;
    const scope = new AbortController();
    review.current = scope;
    const approve = decision === "approve";
    const ok = await confirmDialog({
      title: approve ? `Add ${r.requester} to ${r.workspaceName}?` : `Deny ${r.requester}'s request?`,
      body: approve ? `${r.requester} will join ${r.workspaceName} as a member.` : `${r.requester} will not be added to ${r.workspaceName}. They can ask again.`,
      confirmLabel: approve ? "Approve" : "Deny", danger: !approve, signal: scope.signal,
    });
    if (!ok || scope.signal.aborted) { review.current = null; return; }
    try {
      await wrap(() => run({ signal: scope.signal, done: approve ? `${r.requester} added to ${r.workspaceName}` : `Request from ${r.requester} denied` },
        async () => {
          try { await decideWorkspaceAccess(account, bare(r.workspaceId), r.id, decision); }
          catch (e) {
            const status = toPortalError(e).status;
            if (!scope.signal.aborted && (status === 0 || status === 408 || status >= 500)) markUnknown();
            throw e;
          }
        }, () => {
          available.current = false;
          if (!scope.signal.aborted) onDecided();
        }));
    } finally {
      review.current = null;
    }
  };
  const checkPending = async () => {
    if (!available.current || review.current || !needsCheck.current) return;
    const scope = new AbortController();
    review.current = scope;
    try {
      await wrap(async () => {
        const latest = await workspaceAccess(account, org);
        if (scope.signal.aborted) return;
        const same = latest.toDecide.some(next => next.id === r.id && next.workspaceId === r.workspaceId &&
          next.requesterId === r.requesterId && next.workspaceName === r.workspaceName &&
          next.requester === r.requester && next.createdAt === r.createdAt);
        if (!same) {
          setNotice("The original request is not in the pending list as reviewed. This does not confirm how it was decided.");
          return;
        }
        needsCheck.current = false;
        setBlocked(false);
        setNotice("This exact request is still pending. Review it before deciding again.");
      });
    } catch {
      if (!scope.signal.aborted) setNotice("Could not check whether the original request is still pending. Try the check again.");
    } finally { review.current = null; }
  };
  return (
    <ListRow class="decide-row" icon="layers" title={`${r.requester} wants to join ${r.workspaceName}`} sub={notice ? <span role="status">{notice}</span> : r.createdAt ? `Asked ${ago(r.createdAt)}` : undefined}
      actions={<>
        {blocked && <Button disabled={busy} onClick={() => void checkPending()}>Check pending request</Button>}
        <Button disabled={busy || blocked} onClick={() => void decide("deny")}>Deny</Button>
        <Button kind="primary" disabled={busy || blocked} onClick={() => void decide("approve")}>Approve</Button>
      </>} />
  );
}
