import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { api } from "../../api/client";
import { contexts, relaySessionId } from "../../state/store";
import { readinessLoader, type ReadinessState, type Workspace } from "./requiredReadiness";

const labels = { matched:"Installed version matches", missing:"Not installed", disabled:"Unavailable in this Mini",
  "version-mismatched":"Installed version does not match", unverified:"Could not verify requirement" } as const;
const nextSteps = {
  matched: null,
  missing: "Ask an admin for the required release.",
  disabled: "Ask an admin how to make it available in this Mini.",
  "version-mismatched": "Ask an admin for the required version.",
  unverified: "Ask an admin to confirm the required release.",
} as const;

export function RequiredAppsReadiness({account, orgId, workspaceId, memberId, remote}: Workspace & {memberId:string; remote:boolean}) {
  const [snapshot, setSnapshot] = useState<{memberId:string; state:ReadinessState} | null>(null);
  const state = snapshot?.memberId === memberId ? snapshot.state : null;
  const current = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (remote) return;
    const scope = {account, orgId, workspaceId};
    let live = true;
    // The active signal changes before a pending read's component necessarily repaints.
    const stillCurrent = () => {
      const tree = contexts.peek(), active = tree?.active;
      const member = tree?.accounts.find(row => row.id === account);
      return live && !relaySessionId.peek() && member?.status === "online" && member.user.id === memberId &&
        active?.account === account && active.org === orgId &&
        (active.workspace === `${account}/${workspaceId}` || active.workspace === workspaceId);
    };
    const loader = readinessLoader({
      template: async exact => {
        const query = new URLSearchParams({workspace:exact.workspaceId});
        return {scope:exact, payload:await api.portal<unknown>(encodeURIComponent(exact.account), "GET",
          `orgs/${encodeURIComponent(exact.orgId)}/templates/effective?${query}`)};
      },
      inventory: async exact => {
        if (!stillCurrent()) return null;
        return {
          scope:exact, payload:await api.shellApps(new URLSearchParams({
            account:exact.account, org:exact.orgId, workspace:`${exact.account}/${exact.workspaceId}`,
          })),
        };
      },
    }, result => { if (stillCurrent()) setSnapshot({memberId, state:result}); });
    let reading = false;
    const check = () => {
      if (!stillCurrent() || reading) return;
      reading = true;
      void loader.check(scope).finally(() => { reading = false; });
    };
    current.current = check;
    check();
    return () => { live = false; current.current = null; loader.retire(); };
  }, [account, orgId, workspaceId, memberId, remote]);
  const here = state && state.kind !== "retired" && state.scope.account === account && state.scope.orgId === orgId && state.scope.workspaceId === workspaceId
    ? state : null;
  const retry = current.current;
  return <section aria-label="Required apps">
    <h3>Required apps</h3>
    {remote ? <p>Check required apps on the workspace’s own Mini.</p>
      : !here || here.kind === "checking" ? <p role="status">Checking required apps…</p>
      : here.kind === "unverified" ? <><p role="status">Could not verify required apps.</p>
        <Button size="sm" onClick={() => { if (retry === current.current) retry?.(); }}>Retry required apps</Button></>
      : here.rows.length === 0 ? <p>No apps required by this workspace.</p>
      : <ul>{here.rows.map(row => <li key={row.packageId}>
          <strong>{row.packageId}</strong> · {labels[row.state]}
          {row.requiredVersion && <span> · Required {row.requiredVersion}</span>}
          {row.installedVersion && <span> · Installed {row.installedVersion}</span>}
          {nextSteps[row.state] && <span> · {nextSteps[row.state]}</span>}
        </li>)}</ul>}
    {!remote && here?.kind === "checked" &&
      <Button size="sm" onClick={() => { if (retry === current.current) retry?.(); }}>Recheck required apps</Button>}
  </section>;
}
