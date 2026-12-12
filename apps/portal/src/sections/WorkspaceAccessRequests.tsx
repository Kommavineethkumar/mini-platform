// Pending requests to join a workspace, for the people who run it. Shown in Approvals beside the other things an admin
// decides; nothing is rendered when nothing is waiting.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Banner, Button, LinkButton, ListRow, Section, ago } from "@mini/kit";
import { confirmDialog, run, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { bare } from "../util";
import { decideWorkspaceAccess, workspaceAccess, type AccessRequest } from "../workspaceAccess";

export function WorkspaceAccessRequests({ org, onDecided }: { org: string; onDecided?: () => void }) {
  const s = useSession();
  return <AccessQueue key={JSON.stringify([s.account, s.me.user.id, org, s.role])} account={s.account} org={org} onDecided={onDecided} />;
}

function AccessQueue({ account, org, onDecided }: { account: string; org: string; onDecided?: () => void }) {
  const res = useResource(() => workspaceAccess(account, org), [account, org], false, ["members"]);
  if (res.error?.status === 404) return null; // Older Portals lack this route.
  if (res.error) return (
    <Section title="Workspace access">
      <Banner tone="warn">Could not check workspace access requests. <LinkButton onClick={res.reload}>Retry workspace requests</LinkButton></Banner>
    </Section>
  );
  const waiting = res.data?.toDecide ?? [];
  if (!waiting.length) return null;
  return (
    <Section title="Workspace access">
      <ul class="portal-list gap" role="list">
        {waiting.map((r) => (
          <li key={JSON.stringify([r.id, r.workspaceId, r.workspaceName, r.requesterId, r.requester, r.createdAt])}>
            <AccessRow r={r} account={account} onDecided={() => { void res.reload(); onDecided?.(); }} />
          </li>
        ))}
      </ul>
    </Section>
  );
}

function AccessRow({ r, account, onDecided }: { r: AccessRequest; account: string; onDecided: () => void }) {
  const [busy, wrap] = useBusy();
  const review = useRef<AbortController | null>(null);
  const available = useRef(false);
  useLayoutEffect(() => {
    available.current = true;
    return () => { available.current = false; review.current?.abort(); };
  }, []);
  const decide = async (decision: "approve" | "deny") => {
    if (!available.current || review.current) return;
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
        () => decideWorkspaceAccess(account, bare(r.workspaceId), r.id, decision), () => {
          available.current = false;
          if (!scope.signal.aborted) onDecided();
        }));
    } finally {
      review.current = null;
    }
  };
  return (
    <ListRow class="decide-row" icon="layers" title={`${r.requester} wants to join ${r.workspaceName}`} sub={r.createdAt ? `Asked ${ago(r.createdAt)}` : undefined}
      actions={<>
        <Button disabled={busy} onClick={() => void decide("deny")}>Deny</Button>
        <Button kind="primary" disabled={busy} onClick={() => void decide("approve")}>Approve</Button>
      </>} />
  );
}
