// Pending requests to join a workspace, for the people who run it. Shown in Approvals beside the other things an admin
// decides, and on Home for somebody who runs a workspace and has no Approvals page; nothing is rendered when nothing is waiting.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, LinkButton, ListRow, Section, agoInline } from "@mini/kit";
import { confirmDialog, run, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { bare } from "../util";
import { toPortalError } from "../host";
import { decideWorkspaceAccess, workspaceAccess, type AccessRequest } from "../workspaceAccess";
import { Rows } from "../moves";

type Around = { onDecided?: () => void; /** How many wait. */ onCount?: (n: number) => void; /** Says nothing until somebody asks: not that it is looking, nor that it could not. */ quiet?: boolean };
export function WorkspaceAccessRequests({ org, ...around }: { org: string } & Around) {
  const s = useSession();
  return <AccessQueue key={JSON.stringify([s.account, s.me.user.id, org, s.role])} account={s.account} org={org} {...around} />;
}

type DecisionCheck = "sending" | "check";
const UNCONFIRMED = "Portal did not confirm this decision. Check whether the request is still pending before deciding again.";

function AccessQueue({ account, org, onDecided, onCount, quiet }: { account: string; org: string } & Around) {
  const res = useResource(() => workspaceAccess(account, org), [account, org], false, ["members"]);
  // Keep a confirmed decision out of stale queue reads, but leave other requests visible.
  const [settled, setSettled] = useState(() => new Set<string>());
  const [receipt, setReceipt] = useState<{ message: string; returnFocus: boolean }>();
  const receiptLine = useRef<HTMLParagraphElement>(null);
  const receiptUnavailable = res.error?.status === 401 || res.error?.status === 403 || res.error?.status === 404;
  useLayoutEffect(() => {
    if (receiptUnavailable) {
      if (receipt) setReceipt(undefined);
    } else if (receipt?.returnFocus && document.hasFocus() && document.activeElement === document.body) receiptLine.current?.focus();
  }, [receipt, receiptUnavailable]);
  const requestKey = (r: AccessRequest) => JSON.stringify([bare(r.workspaceId), r.id]);
  const decisionChecks = useRef(new Map<string, DecisionCheck>());
  const [, paintChecks] = useState(0);
  const live = useRef(true);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const updateCheck = (key: string, next?: DecisionCheck) => {
    if (!live.current) return;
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
  const waiting = (res.data?.toDecide ?? []).filter(r => !settled.has(requestKey(r)));
  const count = res.error ? 0 : waiting.length;
  useEffect(() => { onCount?.(count); return () => onCount?.(0); }, [count]);
  if (res.error?.status === 404) return null; // Older Portals lack this route.
  const confirmed = receiptUnavailable ? undefined : receipt;
  if (!confirmed && (quiet ? res.error || !waiting.length : !waiting.length && !res.loading && !res.error)) return null;
  return (
    <Section title="Workspace access">
      {confirmed && <p class="muted" role="note" aria-label="Last confirmed workspace decision" tabIndex={-1} ref={receiptLine}>{confirmed.message}</p>}
      {res.error ? <Banner tone="warn">Could not check workspace access requests. <LinkButton onClick={retry}>Retry workspace requests</LinkButton></Banner>
        : !waiting.length ? (res.loading ? <p role="status">Checking workspace access requests…</p> : null)
        : <Rows keys={waiting.map(requestKey)} class="portal-list gap" role="list">
        {waiting.map((r) => (
          <li key={JSON.stringify([r.id, r.workspaceId, r.workspaceName, r.requesterId, r.requester, r.createdAt])}>
            <AccessRow r={r} account={account} org={org} check={decisionChecks.current.get(requestKey(r))}
              getCheck={() => decisionChecks.current.get(requestKey(r))} setCheck={next => updateCheck(requestKey(r), next)} onDecided={(message, returnFocus) => {
              if (!live.current) return;
              setReceipt({ message, returnFocus });
              updateCheck(requestKey(r));
              setSettled(previous => new Set(previous).add(requestKey(r)));
              void res.reload();
              onDecided?.();
            }} />
          </li>
        ))}
      </Rows>}
    </Section>
  );
}

function AccessRow({ r, account, org, onDecided, check, getCheck, setCheck }: {
  r: AccessRequest; account: string; org: string; onDecided: (message: string, returnFocus: boolean) => void;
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
  const decide = async (decision: "approve" | "deny", trigger: HTMLElement) => {
    if (!available.current || review.current || getCheck()) return;
    const ownedFocus = document.activeElement === trigger;
    const scope = new AbortController();
    review.current = scope;
    const approve = decision === "approve";
    const ok = await confirmDialog({
      title: approve ? `Add ${r.requester} to ${r.workspaceName}?` : `Deny ${r.requester}'s request?`,
      body: approve ? `${r.requester} will join ${r.workspaceName} as a member.` : `${r.requester} will not be added to ${r.workspaceName}. They can ask again.`,
      confirmLabel: approve ? "Approve" : "Deny", danger: !approve, signal: scope.signal,
    });
    if (!ok || scope.signal.aborted) { review.current = null; return; }
    setNotice("");
    setCheck("sending");
    try {
      const recorded = await wrap(() => run({ signal: scope.signal,
        done: approve ? `${r.requester} added to ${r.workspaceName}` : `Request from ${r.requester} denied` },
        async () => {
          try { await decideWorkspaceAccess(account, bare(r.workspaceId), r.id, decision); }
          catch (e) {
            const status = toPortalError(e).status;
            setCheck(status === 0 || status === 408 || status >= 500 ? "check" : undefined);
            throw e;
          }
        }));
      if (recorded && !scope.signal.aborted) {
        available.current = false;
        const message = approve ? `Approved ${r.requester}’s request to join ${r.workspaceName}` : `Request from ${r.requester} to join ${r.workspaceName} denied`;
        const active = document.activeElement;
        onDecided(message, ownedFocus && (active === trigger || active === document.body));
      }
    } finally {
      review.current = null;
    }
  };
  const checkPending = async () => {
    if (!available.current || review.current || getCheck() !== "check") return;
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
        setCheck();
        setNotice("This exact request is still pending. Review it before deciding again.");
      });
    } catch {
      if (!scope.signal.aborted) setNotice("Could not check whether the original request is still pending. Try the check again.");
    } finally { review.current = null; }
  };
  return (
    <ListRow class="decide-row" icon="layers" title={`${r.requester} wants to join ${r.workspaceName}`} sub={message ? <span role="status">{message}</span> : r.createdAt ? `Asked ${agoInline(r.createdAt)}` : undefined}
      actions={<>
        {check === "check" && <Button disabled={busy} onClick={() => void checkPending()}>Check pending request</Button>}
        <Button disabled={busy || !!check} onClick={e => void decide("deny", e.currentTarget as HTMLElement)}>Deny</Button>
        <Button kind="primary" disabled={busy || !!check} onClick={e => void decide("approve", e.currentTarget as HTMLElement)}>Approve</Button>
      </>} />
  );
}
