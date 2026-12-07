// Publish (L4, UF8): pick a connected portal account and a scope; says who must approve; shows the result.
import { useState } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { Button, Dialog, Empty, ErrorNote, Field, Icon, Pill, Select, textPx } from "@mini/kit";
import { api } from "../../api/client";
import { useAction } from "../common/hooks";
import { approverFor, canSelfApprove, publishScopes } from "../common/scopes";
import { validatePackagePath } from "./paths";
import { publishOutcome, type PublishOutcome } from "./publish";

export function PublishDialog(props: { tree: ContextsTree | undefined; initialPath?: string; onClose: () => void; goAccounts: () => void }) {
  const accounts = props.tree?.accounts ?? [];
  const [path, setPath] = useState(props.initialPath ?? "");
  const [pathErr, setPathErr] = useState<string | undefined>();
  const [account, setAccount] = useState(accounts[0]?.id ?? "");
  const acct = accounts.find((a) => a.id === account);
  const scopes = publishScopes(acct);
  const [scopeKey, setScopeKey] = useState("user");
  const scope = scopes.find((s) => s.value === scopeKey) ?? scopes[0]!;
  const [outcome, setOutcome] = useState<PublishOutcome | undefined>();
  const act = useAction();

  if (!accounts.length) {
    return (
      <Dialog title="Publish" width={460} onClose={props.onClose} footer={<Button onClick={props.onClose}>Close</Button>}>
        <Empty icon="cloud" title="Connect a portal first" sub="Publishing sends your package to a portal account. Add one in Settings under Accounts and organisations."
          action={<Button kind="primary" onClick={() => { props.onClose(); props.goAccounts(); }}>Open Accounts</Button>} />
      </Dialog>
    );
  }

  const approver = approverFor(scope.scope.kind);
  const self = canSelfApprove(acct, scope);

  const go = async () => {
    const e = validatePackagePath(path);
    if (e) return setPathErr(e);
    const res = await act.run(() => api.publish({ path: path.trim(), account, scope: scope.scope }));
    if (res !== undefined) setOutcome(publishOutcome(res));
  };

  if (outcome) {
    const kind = outcome.status === "approved" ? "ok" : outcome.status === "rejected" ? "danger" : "warn";
    return (
      <Dialog title="Publish" width={480} onClose={props.onClose} footer={<Button kind="primary" onClick={props.onClose}>Done</Button>}>
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
          <div><Pill kind={kind} dot>{outcome.status === "unknown" ? "Published" : outcome.status[0]!.toUpperCase() + outcome.status.slice(1)}</Pill></div>
          <div style={{ fontSize: "var(--fs-body)" }}>{outcome.text}</div>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Scope: {scope.label}. {outcome.status === "pending" && `Who decides: ${approver.who}`}</div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title="Publish" sub="Send a package to a portal so others can install it." width={520} onClose={props.onClose}
      footer={<><Button onClick={props.onClose} disabled={act.busy}>Cancel</Button><Button kind="primary" icon="upload" onClick={go} disabled={act.busy}>{act.busy ? "Publishing..." : self ? "Publish" : "Submit for approval"}</Button></>}>
      <Field label="Package path" value={path} onInput={(v) => { setPath(v); setPathErr(undefined); }} placeholder="/Users/you/builds/notes-1.1.0.minipkg" mono error={pathErr} autoFocus
        hint="Build one with `mini app pack <folder>`." />
      <Select label="Portal account" value={account} onChange={(v) => { setAccount(v); setScopeKey("user"); }}
        options={accounts.map((a) => ({ value: a.id, label: `${a.user.email} · ${a.portalUrl.replace(/^https?:\/\//, "")}` }))} />
      <Select label="Who can install it" value={scope.value} onChange={setScopeKey} options={scopes.map((s) => ({ value: s.value, label: s.label }))} hint={scope.hint} />
      <div style={{ display: "flex", gap: "var(--sp-2)", padding: "var(--sp-25) var(--sp-3)", borderRadius: "var(--r-lg)", background: "var(--fill)", fontSize: textPx(12.5) }}>
        <span style={{ color: "var(--muted)", paddingTop: 1 }}><Icon name={approver.needsApproval && !self ? "clock" : "check"} size={14} /></span>
        <div>
          <b style={{ fontWeight: "var(--fw-semibold)" }}>{!approver.needsApproval ? "No approval needed." : self ? "You can approve this yourself." : "Needs approval."}</b>{" "}
          <span class="muted">{!approver.needsApproval ? "It is private to you and available at once." : self ? `It goes live at once. Normally: ${approver.who}` : `Who decides: ${approver.who} It shows as pending until then.`}</span>
        </div>
      </div>
      <ErrorNote error={act.error} />
    </Dialog>
  );
}
