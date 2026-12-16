// Accounts and organisations (PM4): connected portals, connect / join, leave, what the org manages.
import { useEffect, useRef, useState } from "preact/hooks";
import type { AccountNode, ContextsTree } from "@mini/types";
import { Avatar, BusyButton, Button, Dialog, Empty, ErrorNote, Field, Icon, Locked, Pill, Segmented, Spinner } from "@mini/kit";
import { api } from "../../api/client";
import { apps as appsSignal, refreshApps, refreshContexts, rulesTick, switchContext } from "../../state";
import { useContexts } from "../common/data";
import { connectError, type ConnectFailure } from "../common/errors";
import { useAction, useLoad, useWatch } from "../common/hooks";
import { plural } from "../common/format";
import { Code, ConfirmDialog, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { DEMO_COMMAND, accountStatus, canChangeSessions, passwordBody, passwordChangeError, passwordDoneText, signOutElsewhereError, signedOutElsewhereText, validatePasswordChange, type PasswordForm, connectBody, connectDoneText, connectLabel, connectedToDemo, demoConnectInitial, normalisePortalUrl, parseInvite, twoStepAsk, twoStepAskText, validateSignIn, type ConnectForm } from "./accountsLogic";
import { DevicesDialog, TwoStepDialog } from "./AccountSignIn";
import { MoreOptions, SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { DOOR_CONTINUE, DoorButtons, DoorPanel, LobbyPanel, doorApplies, useDoorGate, useLobby } from "./Door";
import type { InvitePreview } from "../../state/door";
import { labDoor } from "../../state/labSignals";
import { inviteCard } from "../../state/orgJoin";

export function Accounts(props: PageProps) {
  const tree = useContexts();
  const [connect, setConnect] = useState<Partial<ConnectForm> | false>(false);
  const [leaving, setLeaving] = useState<AccountNode | undefined>();
  const act = useAction();
  const rules = useLoad(() => api.rules(), []);
  useWatch(() => rulesTick.value, () => { void rules.reload(); });
  const t = tree.data;

  return (
    <>
      <SectionHead title="Accounts and organisations" sub="Portals this computer is connected to" />
      <SettingGroup id="connect-portal-group">
        <Setting id="connect-portal" title="Connect a portal" sub="Sign in or join an organisation."
          help="A portal is where your organisation's workspaces and apps live. You get its shared workspaces and apps, and it can manage settings like agent rules."
          control={<Button icon="plus" onClick={() => setConnect({})}>Connect a portal</Button>} />
      </SettingGroup>
      {!t ? <Loading rows={3} /> : t.accounts.length === 0 ? (
        <SettingGroup id="no-accounts">
          <div style={{ padding: "var(--sp-35) 0" }}><Empty icon="org" title="Just you, on this computer" sub="Connect a portal to join an organisation. You get its shared workspaces and apps, and it can manage settings like agent rules." action={<Button kind="primary" onClick={() => setConnect({})}>Connect a portal</Button>} /></div>
        </SettingGroup>
      ) : t.accounts.map((a, i) => <AccountCard first={i === 0} acct={a} tree={t} toast={props.toast} orgRules={(rules.data ?? []).filter((r) => r.source !== "local")} onLeave={() => { act.setError(undefined); setLeaving(a); }} onOpen={(ws) => void switchContext(ws)} />)}

      {t && <DemoOrg connected={connectedToDemo(t.accounts)} onConnect={() => setConnect(demoConnectInitial())} />}

      {connect && <ConnectDialog initial={connect} onClose={() => setConnect(false)} onDone={(label) => { setConnect(false); props.toast(label); void refreshContexts(); void refreshApps(); void rules.reload(); }} />}
      {leaving && (
        <ConfirmDialog title={`Leave ${leaving.portalUrl.replace(/^https?:\/\//, "")}?`} confirm="Sign out and leave" danger busy={act.busy} error={act.error} onClose={() => setLeaving(undefined)}
          onConfirm={async () => { const ok = await act.run(async () => { await api.removeAccount(leaving.id); await Promise.all([refreshContexts(), refreshApps()]); }); if (ok !== undefined) { setLeaving(undefined); props.toast("Signed out. Organisation data was removed from this computer."); } }}>
          <div style={{ fontSize: "var(--fs-body)" }}>Its workspaces, organisation apps and org rules are removed from this computer after you confirm. Your personal data and local workspaces stay.</div>
        </ConfirmDialog>
      )}
    </>
  );
}

/** SET-42: the Acme demo org. The terminal starts it and prints its passwords; Mini only shows the command and fills in the sign-in. */
export function DemoOrg({ connected, onConnect }: { connected: boolean; onConnect: () => void }) {
  return (
    <SettingGroup id="demo-org-group" title="Try the demo organisation">
      <Setting id="demo-org" title="Acme demo organisation"
        sub={connected ? "This computer is signed in to the demo portal. Switch between Personal and Acme › Engineering › Mini 1.4 with the workspace switcher in the sidebar."
          : "Run this in a terminal. It starts a portal with the Acme demo org and prints each demo account's password once. Then sign in as its admin."}
        help="The demo is made up: nothing in it is real, and it keeps its data in its own folder. Mini does not start it or read its passwords. Your personal workspace stays separate."
        control={connected ? <Pill kind="ok" dot>Connected</Pill> : <Button onClick={onConnect}>Sign in to the demo</Button>} />
      {!connected && <div data-testid="demo-org-command" style={{ padding: "0 0 var(--sp-25)" }}><Code copy>{DEMO_COMMAND}</Code></div>}
    </SettingGroup>
  );
}

function AccountCard({ first, acct, tree, toast, orgRules, onLeave, onOpen }: { first: boolean; acct: AccountNode; tree: ContextsTree; toast: PageProps["toast"]; orgRules: { source: string }[]; onLeave: () => void; onOpen: (c: { account: string; org: string; workspace: string }) => void }) {
  const required = appsSignal.value.filter((a) => a.required);
  const status = acct.status ?? "connected";
  const shown = accountStatus(status);
  const who = acct.orgs.length === 1 ? acct.orgs[0]!.name : "your organisation";
  return (
    <SettingGroup id={first ? "account" : `account-${acct.id}`} title={acct.user.name || acct.user.email} sub={`${acct.user.email} · ${acct.portalUrl.replace(/^https?:\/\//, "")}`}>
      <Setting id={first ? "account-status" : `account-status-${acct.id}`} title="Signed in" sub={shown.hint ?? (acct.orgs.length === 0 ? "This account is not in an organisation yet." : "Leaving removes this organisation's data from this computer.")}
        control={<div style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)" }}><Pill kind={shown.kind} dot>{shown.label}</Pill><Button kind="danger" onClick={onLeave}>Leave…</Button></div>} />
      {acct.orgs.map((o) => (
        <div style={{ padding: "var(--sp-1) 0 var(--sp-2)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", marginBottom: "var(--sp-15)" }}>
            <Avatar name={o.name} size={22} /><b style={{ fontWeight: "var(--fw-semibold)" }}>{o.name}</b><span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{o.role} · {plural(o.workspaces.length, "workspace")}</span>
          </div>
          {o.workspaces.map((w) => (
            <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", padding: "var(--sp-15) 0 var(--sp-15) 30px", borderTop: "1px solid var(--hair)", fontSize: "var(--fs-body)" }}>
              <Icon name="layers" size={13} />
              <span style={{ flex: 1 }}>{w.name}{w.projects.length > 0 && <span class="muted"> · {w.projects.map((p) => p.name).join(", ")}</span>}</span>
              {tree.active.workspace === w.id ? <Pill kind="ok">Open</Pill> : <Button size="sm" onClick={() => onOpen({ account: acct.id, org: o.id, workspace: w.id })}>Switch</Button>}
            </div>
          ))}
        </div>
      ))}
      {acct.orgs.length > 0 && [
        { id: "org-rules", icon: "shield", title: "Agent rules", sub: orgRules.length ? `${plural(orgRules.length, "rule")} set by your organisation` : "No organisation rules yet" },
        { id: "org-apps", icon: "grid", title: "Required apps", sub: required.length ? required.map((a) => a.manifest.name).join(", ") : "None required here" },
        { id: "org-activity", icon: "history", title: "Activity", sub: "Shared with the organisation's audit log", help: "Events in organisation workspaces are shared with its audit log." },
      ].map((r) => (
        <Setting id={first ? r.id : `${r.id}-${acct.id}`} title={r.title} sub={r.sub} help={r.help} control={<Locked text={`Set by ${who}`} />} />
      ))}
      <AccountMore acct={acct} first={first} toast={toast} />
    </SettingGroup>
  );
}

/**
 * What a person rarely needs for an account they are signed in to: change its password, two-step sign-in, sign one
 * device out, and sign out everywhere else.
 * Behind "More" (docs/dev/SIMPLE_FIRST.md); Settings search opens it (`ROW_IDS.accounts`, search.ts). Not shown for the
 * account Mini manages itself, or while this computer is signed out or waiting for approval.
 */
export function AccountMore({ acct, first, toast }: { acct: AccountNode; first: boolean; toast: PageProps["toast"] }) {
  const [dialog, setDialog] = useState<"password" | "sessions" | "two-step" | "devices" | undefined>();
  if (!canChangeSessions(acct)) return null;
  const id = (base: string) => (first ? base : `${base}-${acct.id}`);
  return (
    <>
      <MoreOptions summary="More" name={id("account-more")}>
        <Setting id={id("account-password")} title="Change password" sub="Your other devices are signed out of this account. This computer stays signed in."
          control={<Button onClick={() => setDialog("password")}>Change password…</Button>} />
        <Setting id={id("account-two-step")} title="Two-step sign-in" sub="Signing in asks for a code from an authenticator app on your phone, as well as your password."
          help="If you lose your phone, a recovery code signs you in. If you lose those too, an administrator can give you a one-time reset code."
          control={<Button onClick={() => setDialog("two-step")}>Two-step sign-in…</Button>} />
        <Setting id={id("account-devices")} title="Your devices" sub="See where this account is signed in, and sign out one device."
          control={<Button onClick={() => setDialog("devices")}>Show devices…</Button>} />
        <Setting id={id("account-sessions")} title="Sign out everywhere else" sub="Ends this account's sign-ins on your other devices and browsers. This computer stays signed in."
          help="Use this if you lost a device or signed in somewhere you no longer use."
          control={<Button onClick={() => setDialog("sessions")}>Sign out everywhere else…</Button>} />
      </MoreOptions>
      {dialog === "password" && <ChangePasswordDialog acct={acct} onClose={() => setDialog(undefined)} onDone={(text) => { setDialog(undefined); toast(text); }} />}
      {dialog === "two-step" && <TwoStepDialog acct={acct} onClose={() => setDialog(undefined)} onDone={(text) => { setDialog(undefined); toast(text); }} />}
      {dialog === "devices" && <DevicesDialog acct={acct} onClose={() => setDialog(undefined)} toast={toast} />}
      {dialog === "sessions" && <SignOutElsewhereDialog acct={acct} onClose={() => setDialog(undefined)} onDone={(text) => { setDialog(undefined); toast(text); }} />}
    </>
  );
}

const PASSWORD_ERROR_ID = "change-password-error";

function ChangePasswordDialog({ acct, onClose, onDone }: { acct: AccountNode; onClose: () => void; onDone: (text: string) => void }) {
  const [f, setF] = useState<PasswordForm>({ current: "", next: "", again: "" });
  const [errs, setErrs] = useState<ReturnType<typeof validatePasswordChange>>({});
  const [failure, setFailure] = useState<ReturnType<typeof passwordChangeError> | undefined>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const root = useRef<HTMLDivElement>(null);
  const focus = (name: string) => { const el = root.current?.querySelector<HTMLInputElement>(`[name="${name}"]`); el?.focus(); el?.select(); };
  const set = (patch: Partial<PasswordForm>) => { setF((x) => ({ ...x, ...patch })); setErrs({}); setFailure(undefined); };
  const go = async () => {
    if (sending.current) return;
    const e = validatePasswordChange(f);
    setErrs(e);
    if (Object.keys(e).length) { focus(e.current ? "currentPassword" : e.next ? "newPassword" : "newPasswordAgain"); return; }
    sending.current = true;
    setFailure(undefined);
    setBusy(true);
    try {
      const res = await api.portal<{ sessionsRevoked?: number }>(acct.id, "POST", "me/password", passwordBody(f));
      // The typed passwords leave memory with the form, whether or not the dialog is still open.
      setF({ current: "", next: "", again: "" });
      if (alive.current) onDone(passwordDoneText(res?.sessionsRevoked));
    } catch (err) {
      if (!alive.current) return;
      const failed = passwordChangeError(err);
      setFailure(failed);
      if (failed.field) setTimeout(() => focus(failed.field === "current" ? "currentPassword" : "newPassword"), 0);
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return (
    <Dialog title="Change password" sub={`${acct.user.email} · ${acct.portalUrl.replace(/^https?:\/\//, "")}`} width={460} onClose={busy ? undefined : onClose}
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><BusyButton kind="primary" onClick={() => void go()} busy={busy} busyLabel="Changing…">Change password</BusyButton></>}>
      <div ref={root} style={{ display: "contents" }}>
        <Field label="Current password" name="currentPassword" type="password" value={f.current} onInput={(v) => set({ current: v })} onEnter={() => void go()} error={errs.current}
          invalid={failure?.field === "current"} describedBy={PASSWORD_ERROR_ID} autoFocus />
        <Field label="New password" name="newPassword" type="password" value={f.next} onInput={(v) => set({ next: v })} onEnter={() => void go()} error={errs.next}
          invalid={failure?.field === "next"} describedBy={PASSWORD_ERROR_ID} hint="At least 8 characters." />
        <Field label="New password again" name="newPasswordAgain" type="password" value={f.again} onInput={(v) => set({ again: v })} onEnter={() => void go()} error={errs.again} />
        <div class="hint">Your other devices are signed out of this account. This computer stays signed in.</div>
        <ErrorNote id={PASSWORD_ERROR_ID} error={failure?.message} />
      </div>
    </Dialog>
  );
}

function SignOutElsewhereDialog({ acct, onClose, onDone }: { acct: AccountNode; onClose: () => void; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const sending = useRef(false);
  const go = async () => {
    if (sending.current) return;
    sending.current = true;
    setError(undefined);
    setBusy(true);
    try {
      const res = await api.portal<{ sessionsRevoked?: number }>(acct.id, "POST", "me/sessions/revoke-others", {});
      onDone(signedOutElsewhereText(res?.sessionsRevoked));
    } catch (err) {
      setError(signOutElsewhereError(err));
      setBusy(false);
    } finally {
      sending.current = false;
    }
  };
  return (
    <ConfirmDialog title="Sign out everywhere else?" sub={`${acct.user.email} · ${acct.portalUrl.replace(/^https?:\/\//, "")}`} confirm="Sign out everywhere else" busy={busy} busyLabel="Signing out…" error={error} onClose={onClose} onConfirm={() => void go()}>
      <div style={{ fontSize: "var(--fs-body)" }}>Your other devices and browsers are signed out of this account and have to sign in again with your password. This computer stays signed in. Your password does not change.</div>
    </ConfirmDialog>
  );
}

/** The fields a failure points at: a wrong password is "email or password", so both; other errors name one field. */
const atFault = (field: ConnectFailure["field"]): ReadonlyArray<"portal" | "email" | "password" | "invite"> => (field === "password" ? ["email", "password"] : field ? [field] : []);
/** The message under the form; each field at fault points at it. */
export const CONNECT_ERROR_ID = "connect-error";

/** Form state and submit for connecting an account; shared by the dialog and onboarding. */
export function useConnect(initial: Partial<ConnectForm> | undefined, onDone: (message: string, res: unknown) => void) {
  const editVersion = useRef(0);
  const composing = useRef(false);
  const [f, setF] = useState<ConnectForm>({ mode: "signin", portal: "", email: "", password: "", name: "", invite: "", ...initial });
  const [errs, setErrs] = useState<ReturnType<typeof validateSignIn>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ConnectFailure | undefined>();
  /** The portal answered the password with "now the code" (two-step sign-in): the form shows the code field from then on. */
  const [twoStep, setTwoStep] = useState(false);
  /** How many times the person stopped a join that was still waiting; a stop is neither a success nor an error. */
  const [stopped, setStopped] = useState(0);
  const attempt = useRef<{ id: number; pending?: boolean; abort?: AbortController }>({ id: 0 });
  const abandon = () => {
    const { abort, id } = attempt.current;
    attempt.current = { id: id + 1 };
    abort?.abort();
  };
  useEffect(() => abandon, []);
  /** Wraps the fields, so focus can be moved to the first field, an invalid one, or the one an error names. */
  const root = useRef<HTMLDivElement>(null);
  const [focusReq, setFocusReq] = useState<{ n: number; field?: ConnectFailure["field"] | "invalid" | "first" | "code" }>({ n: 1, field: "first" });
  const askFocus = (field: NonNullable<typeof focusReq.field>) => setFocusReq((x) => ({ n: x.n + 1, field }));
  // A stale network error goes when the connection comes back; the person's input is never touched.
  useEffect(() => {
    const on = () => setFailure((x) => (x?.transient ? undefined : x));
    window.addEventListener("online", on);
    return () => window.removeEventListener("online", on);
  }, []);
  const set = (patch: Partial<ConnectForm>) => {
    editVersion.current++;
    setF((x) => {
      const next = { ...x, ...patch };
      if (next.portal !== x.portal) { delete next.setupCode; delete next.recoveryCode; }
      if (next.mode !== x.mode) delete next.recoveryCode;
      // The code belongs to one account on one portal: another address, email or way to connect starts over.
      if (next.portal !== x.portal || next.email !== x.email || next.mode !== x.mode) delete next.twoStepCode;
      return next;
    });
    if ("portal" in patch || "email" in patch || "mode" in patch) setTwoStep(false);
    setErrs({});
    setFailure(undefined);
  };
  const go = async () => {
    if (attempt.current.pending || composing.current) return;
    editVersion.current++;
    const e = validateSignIn(f, twoStep);
    setErrs(e);
    if (Object.keys(e).length) { askFocus("invalid"); return; }
    const body = connectBody(f);
    const id = attempt.current.id + 1;
    const abort = typeof AbortController === "undefined" ? undefined : new AbortController();
    attempt.current = { id, pending: true, abort };
    setFailure(undefined);
    setBusy(true);
    try {
      const res = await api.connectAccount(body, abort ? { signal: abort.signal } : undefined);
      if (attempt.current.id !== id) return;
      setF((x) => ({ ...x, password: "", recoveryCode: "", twoStepCode: "" }));
      onDone(connectDoneText(f.mode), res);
    } catch (err) {
      if (attempt.current.id === id) {
        // Two-step sign-in: the password was right and the portal wants the code, or the code was not right. The
        // password stays in the form (in memory only) so the same sign-in can be sent again with the code.
        const ask = f.mode === "signin" ? twoStepAsk(err) : undefined;
        if (ask) {
          setTwoStep(true);
          setF((x) => ({ ...x, twoStepCode: "" }));
          setFailure(ask === "invalid" ? { message: twoStepAskText(ask) } : undefined);
          askFocus("code");
          return;
        }
        const failed = connectError(err);
        // The one-time code may already have been consumed if a response was lost.
        // Never send it again automatically; offer an ordinary sign-in first.
        if (f.mode === "recover") {
          setF((x) => ({ ...x, recoveryCode: "" }));
          setFailure({ ...failed, message: `${failed.message} If the reset may have completed, choose Sign in and try your new password. Otherwise ask the operator for a new code.` });
        } else setFailure(failed);
        if (failed.field) askFocus(failed.field);
      }
    } finally {
      if (attempt.current.id === id) {
        attempt.current = { id };
        setBusy(false);
      }
    }
  };
  /** Stop waiting; this cannot undo a recovery that already reached Portal. */
  const cancel = () => {
    abandon();
    setBusy(false);
    setStopped((n) => n + 1);
    if (f.mode === "recover") {
      setF((x) => ({ ...x, recoveryCode: "" }));
      setFailure({ message:"Stopped waiting. The reset may still have completed. Choose Sign in and try your new password before requesting another code." });
    }
    askFocus("first");
  };
  // Escape while the portal is being checked is Cancel, and nothing else: it must not close the dialog or skip onboarding.
  useEffect(() => {
    if (!busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy]);
  useEffect(() => {
    if (!focusReq.field) return;
    const q = { invalid: '[aria-invalid="true"]', first: "input", portal: '[name="portal"]', email: '[name="email"]', password: '[name="password"]', invite: '[name="invite"]', code: '[name="twoStepCode"]' }[focusReq.field];
    const el = root.current?.querySelector<HTMLInputElement>(q) ?? root.current?.querySelector<HTMLInputElement>("input");
    el?.focus();
    if (focusReq.field === "password") el?.select();
  }, [focusReq]);
  return { f, set, errs, go, busy, stopped, cancel, root, editVersion, composing, twoStep, error: failure?.message, detail: failure?.detail, atFault: atFault(failure?.field) };
}

/** Visible progress while the portal is checked: a spinner and Cancel at once, and a longer-wait line after a few seconds. */
export function ConnectProgress({ onCancel }: { onCancel: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 6000); return () => clearTimeout(t); }, []);
  return (
    <div role="status" style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
      <Spinner size={14} /><span class="muted" style={{ flex: 1 }}>{slow ? "Still waiting for the portal. You can cancel and check the address." : "Checking the portal"}</span>
      <Button kind="ghost" onClick={onCancel}>Cancel</Button>
    </div>
  );
}

export function ConnectFields({ c, onSubmit }: { c: ReturnType<typeof useConnect>; /** What Enter does instead of joining at once (the door, when its lab is on). */ onSubmit?: () => void }) {
  const { f, set, errs } = c;
  const go = onSubmit ?? c.go;
  const inv = parseInvite(f.invite);
  return (
    <div ref={c.root} style={{ display: "contents" }}
      onCompositionStart={() => { c.composing.current = true; }}
      onCompositionEnd={() => { c.composing.current = false; }}>
      <Segmented<ConnectForm["mode"]> label="How to connect" value={f.mode} onChange={(m) => set({ mode: m })} items={[{ value: "signin", label: "Sign in" }, { value: "invite", label: "I have an invite" }, { value: "create", label: "Create an account" }, { value: "recover", label: "Recover account" }]} />
      {f.mode === "invite" && <Field label="Invite link or token" name="invite" invalid={c.atFault.includes("invite")} describedBy={CONNECT_ERROR_ID} onEnter={go} value={f.invite} onInput={(v) => { const p = parseInvite(v); set({ invite: v, ...(p?.portalUrl ? { portal: p.portalUrl } : {}) }); }} placeholder="https://acme.mini.host/invite/…" error={errs.invite} mono autoFocus />}
      <Field label="Portal address" name="portal" invalid={c.atFault.includes("portal")} describedBy={CONNECT_ERROR_ID} onEnter={go} value={f.portal} onInput={(v) => set({ portal: v })} placeholder="acme.mini.host" error={errs.portal} mono autoFocus={f.mode !== "invite"}
        hint={inv?.portalUrl ? "Taken from your invite link." : normalisePortalUrl(f.portal) ? `Mini connects to ${normalisePortalUrl(f.portal)}` : undefined} />
      {f.mode === "invite" && !labDoor.value && <InviteCardView invite={inv} portal={f.portal} />}
      {(f.mode === "create" || f.mode === "invite") && <Field label="Your name" name="name" onEnter={go} value={f.name} onInput={(v) => set({ name: v })} error={errs.name} />}
      <Field label="Email" name="email" invalid={c.atFault.includes("email")} describedBy={CONNECT_ERROR_ID} type="email" onEnter={go} value={f.email} onInput={(v) => set({ email: v })} error={errs.email} />
      <Field label={f.mode === "signin" ? "Password" : "Choose a password"} name="password" invalid={c.atFault.includes("password")} describedBy={CONNECT_ERROR_ID} type="password" value={f.password} onInput={(v) => set({ password: v })} onEnter={go} error={errs.password}
        hint={<span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}><Icon name="lock" size={12} />Your portal token is kept in the vault.</span>} />
      {f.mode === "signin" && c.twoStep && <Field label="Code" name="twoStepCode" mono value={f.twoStepCode ?? ""} onInput={(v) => set({ twoStepCode: v })} onEnter={go} error={errs.twoStepCode}
        hint="This account uses two-step sign-in. Enter the 6-digit code from your authenticator app. If you lost the app, enter one of your recovery codes." />}
      {f.mode === "signin" && <div class="hint" data-testid="forgot-password">Forgot your local portal password? Ask the server operator to verify your identity and issue a one-time recovery code, then choose Recover account. For single sign-on, contact your identity provider.</div>}
      {f.mode === "recover" && <Field label="One-time recovery code" name="recoveryCode" type="password" value={f.recoveryCode ?? ""} onInput={(v) => set({ recoveryCode: v })} onEnter={go} error={errs.recoveryCode} hint="The operator gives this to you privately. It expires in 15 minutes. If sign-in fails after a reset, sign in with your new password instead of retrying the code." />}
      {f.mode === "create" && <Field label="Setup code (optional)" name="setupCode" type="password" value={f.setupCode ?? ""} onInput={(v) => set({ setupCode: v })} onEnter={go}
        hint="Creating the first operator account? Enter the setup code printed in the terminal where the portal started (it works once and expires after 24 hours). For open sign-up, leave this blank. If sign-up is closed, ask for an invite." />}
      {c.busy && <ConnectProgress onCancel={c.cancel} />}
      <ErrorNote id={CONNECT_ERROR_ID} error={c.error} />
      {c.error && c.detail && <details class="muted" style={{ fontSize: "var(--fs-meta)" }}><summary>Technical detail</summary><span class="mono">{c.detail}</span></details>}
    </div>
  );
}

/**
 * Before Join, what the invite itself says (flow ACC-03): the portal it points at, and plainly what an invite link does not
 * carry. Built from the pasted text alone; nothing is read from the portal. With The door on (Labs), the door shows instead.
 */
export function InviteCardView({ invite, portal }: { invite: ReturnType<typeof parseInvite>; portal: string }) {
  const card = inviteCard(invite, normalisePortalUrl(portal));
  if (!card) return null;
  return (
    <section class="invite-card" aria-label="Your invite" data-invite-card
      style={{ display: "grid", gap: "var(--sp-1)", padding: "var(--sp-2) var(--sp-25)", border: "1px solid var(--hair)", borderRadius: "var(--r-md)" }}>
      <div style={{ fontSize: "var(--fs-sm)", fontWeight: "var(--fw-semibold)", display: "inline-flex", gap: "var(--sp-15)", alignItems: "center" }}><Icon name="org" size={13} />Your invite</div>
      {card.rows.length > 0 && (
        <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "auto 1fr", gap: "var(--sp-05) var(--sp-2)" }}>
          {card.rows.map((r) => [<dt key={`${r.label}-t`} class="muted">{r.label}</dt>, <dd key={`${r.label}-d`} style={{ margin: 0 }} class="ell">{r.value}</dd>])}
        </dl>
      )}
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{card.note}</div>
    </section>
  );
}

export function ConnectDialog({ onClose, onDone, initial }: { onClose: () => void; onDone: (message: string, res?: unknown) => void; initial?: Partial<ConnectForm> }) {
  // The door (Labs, `labs.door`): a join that went through the door ends in its lobby; Done there, or closing, finishes as before.
  const gateRef = useRef<ReturnType<typeof useDoorGate> | undefined>();
  const [lobby, setLobby] = useState<{ message: string; res: unknown } | undefined>();
  const c = useConnect(initial, (message, res) => { if (gateRef.current?.throughDoor()) setLobby({ message, res }); else onDone(message, res); });
  const gate = useDoorGate(c);
  gateRef.current = gate;
  if (lobby && gate.stage === "door") {
    const finish = () => onDone(lobby.message, lobby.res);
    return (
      <Dialog title={`${gate.model.org} · lobby`} width={720} onClose={finish} footer={<Button kind="primary" onClick={finish}>Done</Button>}>
        <DoorLobby preview={gate.preview} portalUrl={gate.portalUrl} res={lobby.res} />
      </Dialog>
    );
  }
  if (gate.showing) {
    return (
      <Dialog title={gate.stage === "door" ? `Invitation · ${gate.model.org}` : "Invitation"} width={760} onClose={c.busy ? undefined : onClose}
        footer={<DoorButtons gate={gate} c={c} />}>
        {gate.stage === "door" ? <DoorPanel m={gate.model} /> : <div role="status" class="muted">Reading the invite…</div>}
        {c.busy && <ConnectProgress onCancel={c.cancel} />}
      </Dialog>
    );
  }
  return (
    <Dialog title="Connect a portal" sub="A portal is where your organisation's workspaces and apps live." width={500} onClose={onClose}
      footer={<><Button onClick={onClose} disabled={c.busy}>Cancel</Button><Button kind="primary" onClick={doorApplies(c.f) ? () => void gate.ask() : c.go} disabled={c.busy}>{doorApplies(c.f) && !c.busy ? DOOR_CONTINUE : connectLabel(c.f.mode, c.busy)}</Button></>}>
      <ConnectFields c={c} onSubmit={doorApplies(c.f) ? () => void gate.ask() : undefined} />
    </Dialog>
  );
}

function DoorLobby({ preview, portalUrl, res }: { preview?: InvitePreview; portalUrl: string; res: unknown }) {
  return <LobbyPanel l={useLobby(preview, portalUrl, res)} />;
}
