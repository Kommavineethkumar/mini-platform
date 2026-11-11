// Accounts and organisations (PM4): connected portals, connect / join, leave, what the org manages.
import { useState } from "preact/hooks";
import type { AccountNode, ContextsTree } from "@mini/types";
import { Avatar, Button, Dialog, Empty, ErrorNote, Field, Icon, Locked, Pill, Segmented, textPx } from "@mini/kit";
import { api } from "../../api/client";
import { apps as appsSignal, refreshApps, refreshContexts, rulesTick, switchContext } from "../../state";
import { useContexts } from "../common/data";
import { useAction, useLoad, useWatch } from "../common/hooks";
import { plural } from "../common/format";
import { ConfirmDialog, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { accountStatus, connectBody, connectDoneText, connectLabel, normalisePortalUrl, parseInvite, validateConnect, type ConnectForm } from "./accountsLogic";
import { SectionHead } from "./SettingsUi";

export function Accounts(props: PageProps) {
  const tree = useContexts();
  const [connect, setConnect] = useState(false);
  const [leaving, setLeaving] = useState<AccountNode | undefined>();
  const act = useAction();
  const rules = useLoad(() => api.rules(), []);
  useWatch(() => rulesTick.value, () => { void rules.reload(); });
  const t = tree.data;

  return (
    <>
      <SectionHead title="Accounts and organisations" sub="Portals this Mac is connected to" right={<Button icon="plus" onClick={() => setConnect(true)}>Connect a portal</Button>} />
      {!t ? <Loading rows={3} /> : t.accounts.length === 0 ? (
        <div class="card" style={{ padding: 28 }}>
          <Empty icon="org" title="Just you, on this Mac" sub="Connect a portal to join an organisation. You get its shared workspaces and apps, and it can manage settings like agent rules." action={<Button kind="primary" onClick={() => setConnect(true)}>Connect a portal</Button>} />
        </div>
      ) : t.accounts.map((a) => <AccountCard acct={a} tree={t} orgRules={(rules.data ?? []).filter((r) => r.source !== "local")} onLeave={() => { act.setError(undefined); setLeaving(a); }} onOpen={(ws) => void switchContext(ws)} />)}

      {connect && <ConnectDialog onClose={() => setConnect(false)} onDone={(label) => { setConnect(false); props.toast(label); void refreshContexts(); void refreshApps(); void rules.reload(); }} />}
      {leaving && (
        <ConfirmDialog title={`Leave ${leaving.portalUrl.replace(/^https?:\/\//, "")}?`} confirm="Sign out and leave" danger busy={act.busy} error={act.error} onClose={() => setLeaving(undefined)}
          onConfirm={async () => { const ok = await act.run(async () => { await api.removeAccount(leaving.id); await Promise.all([refreshContexts(), refreshApps()]); }); if (ok !== undefined) { setLeaving(undefined); props.toast("Signed out. Organisation data was removed from this Mac."); } }}>
          <div style={{ fontSize: "var(--fs-body)" }}>Its workspaces, organisation apps and org rules are removed from this Mac after you confirm. Your personal data and local workspaces stay.</div>
        </ConfirmDialog>
      )}
    </>
  );
}

function AccountCard({ acct, tree, orgRules, onLeave, onOpen }: { acct: AccountNode; tree: ContextsTree; orgRules: { source: string }[]; onLeave: () => void; onOpen: (c: { account: string; org: string; workspace: string }) => void }) {
  const required = appsSignal.value.filter((a) => a.required);
  const status = acct.status ?? "connected";
  const shown = accountStatus(status);
  return (
    <div class="card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <Avatar name={acct.user.name || acct.user.email} size={36} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: "var(--fs-title)" }}>{acct.user.name || acct.user.email}</div>
          <div class="muted" style={{ fontSize: textPx(12.5) }}>{acct.user.email} · {acct.portalUrl.replace(/^https?:\/\//, "")}</div>
        </div>
        <Pill kind={shown.kind} dot>{shown.label}</Pill>
        <Button kind="danger" onClick={onLeave}>Leave...</Button>
      </div>
      {shown.hint && <div class="muted" role="status" style={{ fontSize: textPx(12.5) }}>{shown.hint}</div>}
      {acct.orgs.length === 0 && !shown.hint && <div class="muted" style={{ fontSize: textPx(12.5) }}>This account is not in an organisation yet.</div>}
      {acct.orgs.map((o) => (
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
            <Avatar name={o.name} size={22} /><b style={{ fontWeight: 600 }}>{o.name}</b><span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{o.role} · {plural(o.workspaces.length, "workspace")}</span>
          </div>
          {o.workspaces.map((w) => (
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0 6px 30px", borderTop: "1px solid var(--hair)", fontSize: "var(--fs-body)" }}>
              <Icon name="layers" size={13} />
              <span style={{ flex: 1 }}>{w.name}{w.projects.length > 0 && <span class="muted"> · {w.projects.map((p) => p.name).join(", ")}</span>}</span>
              {tree.active.workspace === w.id ? <Pill kind="ok">Open</Pill> : <Button size="sm" onClick={() => onOpen({ account: acct.id, org: o.id, workspace: w.id })}>Switch</Button>}
            </div>
          ))}
        </div>
      ))}
      {acct.orgs.length > 0 && (
        <div>
          <div class="cap" style={{ marginBottom: 4 }}>What {acct.orgs.length === 1 ? acct.orgs[0]!.name : "your organisations"} manage{acct.orgs.length === 1 ? "s" : ""}</div>
          {[
            { icon: "shield", title: "Agent rules", sub: orgRules.length ? `${plural(orgRules.length, "rule")} set by your organisation` : "No organisation rules yet" },
            { icon: "grid", title: "Required apps", sub: required.length ? required.map((a) => a.manifest.name).join(", ") : "None required here" },
            { icon: "history", title: "Activity", sub: "Events in organisation workspaces are shared with its audit log" },
          ].map((r, i) => (
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 0", borderTop: "1px solid var(--hair)" }}>
              <span style={{ color: "var(--muted)", display: "flex" }}><Icon name={r.icon} size={14} /></span>
              <div style={{ flex: 1 }}><div style={{ fontSize: "var(--fs-body)", fontWeight: 550 }}>{r.title}</div><div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{r.sub}</div></div>
              <Locked text={`Set by ${acct.orgs.length === 1 ? acct.orgs[0]!.name : "your organisation"}`} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Form state and submit for connecting an account; shared by the dialog and onboarding. */
export function useConnect(initial: Partial<ConnectForm> | undefined, onDone: (message: string, res: unknown) => void) {
  const [f, setF] = useState<ConnectForm>({ mode: "signin", portal: "", email: "", password: "", name: "", invite: "", ...initial });
  const [errs, setErrs] = useState<ReturnType<typeof validateConnect>>({});
  const act = useAction();
  const set = (patch: Partial<ConnectForm>) => { setF((x) => ({ ...x, ...patch })); setErrs({}); };
  const go = async () => {
    const e = validateConnect(f);
    setErrs(e);
    if (Object.keys(e).length) return;
    const body = connectBody(f);
    const res = await act.run(() => api.connectAccount(body));
    setF((x) => ({ ...x, password: "" }));
    if (res !== undefined) onDone(connectDoneText(f.mode), res);
  };
  return { f, set, errs, go, busy: act.busy, error: act.error };
}

export function ConnectFields({ c }: { c: ReturnType<typeof useConnect> }) {
  const { f, set, errs, go } = c;
  const inv = parseInvite(f.invite);
  return (
    <>
      <Segmented<ConnectForm["mode"]> label="How to connect" value={f.mode} onChange={(m) => set({ mode: m })} items={[{ value: "signin", label: "Sign in" }, { value: "invite", label: "I have an invite" }, { value: "create", label: "Create an account" }]} />
      {f.mode === "invite" && <Field label="Invite link or token" value={f.invite} onInput={(v) => { const p = parseInvite(v); set({ invite: v, ...(p?.portalUrl ? { portal: p.portalUrl } : {}) }); }} placeholder="https://acme.mini.host/invite/..." error={errs.invite} mono autoFocus />}
      <Field label="Portal address" value={f.portal} onInput={(v) => set({ portal: v })} placeholder="acme.mini.host" error={errs.portal} mono autoFocus={f.mode === "signin"}
        hint={inv?.portalUrl ? "Taken from your invite link." : normalisePortalUrl(f.portal) ? `Mini connects to ${normalisePortalUrl(f.portal)}` : undefined} />
      {f.mode !== "signin" && <Field label="Your name" value={f.name} onInput={(v) => set({ name: v })} error={errs.name} />}
      <Field label="Email" type="email" value={f.email} onInput={(v) => set({ email: v })} error={errs.email} />
      <Field label={f.mode === "signin" ? "Password" : "Choose a password"} type="password" value={f.password} onInput={(v) => set({ password: v })} onEnter={go} error={errs.password}
        hint={<span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}><Icon name="lock" size={12} />Your portal token is kept in the vault.</span>} />
      {f.mode === "create" && <div class="muted" style={{ fontSize: textPx(12.5) }}>Creating an account works on portals that allow anyone to sign up. If this one is closed, ask for an invite.</div>}
      <ErrorNote error={c.error} />
    </>
  );
}

export function ConnectDialog({ onClose, onDone, initial }: { onClose: () => void; onDone: (message: string, res?: unknown) => void; initial?: Partial<ConnectForm> }) {
  const c = useConnect(initial, onDone);
  return (
    <Dialog title="Connect a portal" sub="A portal is where your organisation's workspaces and apps live." width={500} onClose={onClose}
      footer={<><Button onClick={onClose} disabled={c.busy}>Cancel</Button><Button kind="primary" onClick={c.go} disabled={c.busy}>{connectLabel(c.f.mode, c.busy)}</Button></>}>
      <ConnectFields c={c} />
    </Dialog>
  );
}
