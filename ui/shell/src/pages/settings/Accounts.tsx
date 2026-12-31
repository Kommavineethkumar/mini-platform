// Accounts and organisations (PM4): connected portals, connect / join, leave, what the org manages.
import { useEffect, useRef, useState } from "preact/hooks";
import type { AccountNode, ContextsTree } from "@mini/types";
import { Avatar, Button, Dialog, Empty, ErrorNote, Field, Icon, Pill, Segmented, Spinner } from "@mini/kit";
import { api } from "../../api/client";
import { refreshApps, refreshContexts, rulesTick, switchContext } from "../../state";
import { useContexts } from "../common/data";
import { changePasswordError, connectError, type ConnectFailure } from "../common/errors";
import { agentLimits } from "../common/agentLimits";
import { useAction, useLoad, useWatch } from "../common/hooks";
import { plural } from "../common/format";
import { Code, ConfirmDialog, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { DEMO_COMMAND, accountStatus, roleWord, canChangeSessions, signOutElsewhereError, signedOutElsewhereText, connectBody, connectDoneText, connectLabel, connectedToDemo, demoConnectInitial, inviteFields, normalisePortalUrl, parseInvite, PASSWORD_MIN, passwordChangedText, validateConnect, validatePasswordChange, joinFrom, type ConnectForm } from "./accountsLogic";
import { MemberSharing } from "./MemberSharing";
import { MoreOptions, SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { DOOR_CONTINUE, DoorButtons, DoorPanel, LobbyPanel, doorApplies, useDoorGate, useLobby } from "./Door";
import "./settingsPages.css";
import type { InvitePreview } from "../../state/door";
import { labDoor } from "../../state/labSignals";
import { TeamMark } from "../../frame/sidebar/TeamMark";
import { inviteCard } from "../../state/orgJoin";
import { takeInvite } from "../../state/joinLink";
import { eventTaps } from "../../state/store";

const JOIN_TAKEN = "mini.settings.joinTaken";
let taken: string | null = null;
const joinTaken = (): string | null => { try { return localStorage.getItem(JOIN_TAKEN) ?? taken; } catch { return taken; } };
const takeJoin = (key: string): void => { taken = key; try { localStorage.setItem(JOIN_TAKEN, key); } catch { /* private mode: for this window's life */ } };

export function Accounts(props: PageProps) {
  const tree = useContexts();
  const [connect, setConnect] = useState<Partial<ConnectForm> | false>(false);
  const [leaving, setLeaving] = useState<AccountNode | undefined>();
  // "Join with a link" in the Portal opens the form itself: params {join: "invite", n: <time>}. Each such opening is taken once,
  // also over a restart: the pane comes back with the params it had, and a form that was closed must not open again by itself.
  const join = joinFrom(props.params);
  useEffect(() => {
    if (!join || joinTaken() === join.key) return;
    takeJoin(join.key);
    // The link that opened Mini (state/joinLink.ts), if that is why they are here.
    const invite = join.mode === "invite" ? takeInvite() : undefined;
    setConnect({ mode: join.mode, ...(invite ? { invite, portal: parseInvite(invite)?.portalUrl ?? "" } : {}) });
  }, [join?.key]);
  const act = useAction();
  const rules = useLoad(() => api.rules(), []);
  useWatch(() => rulesTick.value, () => { void rules.reload(); });
  const t = tree.data;

  return (
    <>
      <SectionHead title="Accounts and organisations" sub="The organisations this computer is signed in to." />
      {/* With no account yet, one card says so and holds the one way in; with one, who you are comes first and joining another after it. */}
      {!t ? <Loading rows={3} /> : t.accounts.length === 0 ? (
        <SettingGroup id="no-accounts">
          <div data-setting="connect-portal" style={{ padding: "var(--sp-35) 0" }}><Empty icon="org" title="Just you, on this computer" sub="In an organisation you get its shared workspaces and apps, and it can manage settings like agent rules."
            action={<Button kind="primary" onClick={() => setConnect({})}>Join an organisation</Button>} /></div>
        </SettingGroup>
      ) : t.accounts.map((a, i) => <AccountCard first={i === 0} acct={a} tree={t} orgRules={(rules.data ?? []).filter((r) => r.source !== "local")} onLeave={() => { act.setError(undefined); setLeaving(a); }} onSignIn={() => setConnect({ mode: "signin", portal: a.portalUrl, email: a.user.email })} onOpen={(ws) => void switchContext(ws)} onToast={props.toast} />)}
      {t && t.accounts.length > 0 && (
        <SettingGroup id="connect-portal-group">
          <Setting id="connect-portal" title="Join another organisation" sub="Sign in with an invite or your work account."
            help="Mini connects to your organisation's portal, the server where its workspaces and apps live."
            control={<Button icon="plus" onClick={() => setConnect({})}>Join an organisation</Button>} />
        </SettingGroup>
      )}

      {t && <DemoOrg connected={connectedToDemo(t.accounts)} onConnect={() => setConnect(demoConnectInitial())} />}

      {connect && <ConnectDialog initial={connect} again={!!t?.accounts.some((a) => a.status === "signed_out" && a.portalUrl === connect.portal && a.user.email === connect.email)} onClose={() => setConnect(false)} onDone={(label) => { setConnect(false); props.toast(label); void refreshContexts(); void refreshApps(); void rules.reload(); }} />}
      {leaving && (
        <ConfirmDialog title={`Leave ${leaving.portalUrl.replace(/^https?:\/\//, "")}?`} confirm="Sign out and leave" danger busy={act.busy} error={act.error} onClose={() => setLeaving(undefined)}
          onConfirm={async () => { const ok = await act.run(async () => { await api.removeAccount(leaving.id); await Promise.all([refreshContexts(), refreshApps()]); }); if (ok !== undefined) { setLeaving(undefined); props.toast("Signed out. Organisation data was removed from this computer."); } }}>
          <div style={{ fontSize: "var(--fs-body)" }}>Its workspaces, organisation apps and org rules are removed from this computer after you confirm. Your personal data and personal workspaces stay.</div>
        </ConfirmDialog>
      )}
    </>
  );
}

/** SET-42: the Acme demo org. The terminal starts it and prints its passwords; Mini only shows the command and fills in the sign-in. */
export function DemoOrg({ connected, onConnect }: { connected: boolean; onConnect: () => void }) {
  return (
    <MoreOptions name="demo-org" summary="Try a demo organisation" open={connected} groups>
    <SettingGroup id="demo-org-group">
      <Setting id="demo-org" title="Acme demo organisation"
        sub={connected ? "You are signed in to the demo. Switch workspaces in the sidebar, for example to Acme › Engineering › Mini 1.4."
          : "Run this command in a terminal. It prints a password for each demo account once. Then sign in here."}
        help="Nothing in the demo is real. It keeps its data in its own folder, apart from your personal workspace. Mini does not start it or read its passwords."
        control={connected ? <Pill kind="ok" dot>Connected</Pill> : <Button onClick={onConnect}>Sign in to the demo</Button>} />
      {!connected && <div data-testid="demo-org-command" class="set-code" style={{ padding: "0 0 var(--sp-25)" }}><Code copy>{DEMO_COMMAND}</Code></div>}
    </SettingGroup>
    </MoreOptions>
  );
}

/** What each organisation's policy lets the agent do (common/agentLimits.ts), by organisation id. One that could not be read is left out: nothing is said of it. */
function useAgentLimits(acct: AccountNode): ReadonlyMap<string, string[]> {
  const read = useLoad(async () => new Map(await Promise.all(acct.orgs.map(async (o): Promise<[string, string[]]> => {
    const ws = o.workspaces[0]?.id;
    return [o.id, ws ? await api.policyIn({ account: acct.id, org: o.id, workspace: ws }).then(agentLimits, () => []) : []];
  }))), [acct.id, acct.orgs.map((o) => `${o.id} ${o.workspaces[0]?.id ?? ""}`).join()]);
  const again = useRef(read.reload);
  again.current = read.reload;
  useEffect(() => {
    const tap: Parameters<typeof eventTaps.add>[0] = (ev) => { if (ev.type === "policy.changed") void again.current(); };
    eventTaps.add(tap);
    return () => { eventTaps.delete(tap); };
  }, []);
  return read.data ?? new Map();
}

function AccountCard({ first, acct, tree, orgRules, onLeave, onSignIn, onOpen, onToast }: { first: boolean; acct: AccountNode; tree: ContextsTree; orgRules: { source: string }[]; onLeave: () => void; onSignIn: () => void; onOpen: (c: { account: string; org: string; workspace: string }) => void; onToast: (text: string) => void }) {
  const status = acct.status ?? "connected";
  const shown = accountStatus(status);
  // Signed out, there is one thing to do: what needs a sign-in (the password, switching to a workspace) waits until it is done.
  const out = status === "signed_out";
  const [changing, setChanging] = useState(false);
  const limits = useAgentLimits(acct);
  return (
    <SettingGroup id={first ? "account" : `account-${acct.id}`} title={acct.user.name || acct.user.email} sub={acct.portalUrl.replace(/^https?:\/\//, "")}>
      <Setting id={first ? "account-status" : `account-status-${acct.id}`} title={out ? "Signed out" : "Signed in"} what={acct.user.email} sub={shown.hint ?? (acct.orgs.length === 0 ? "This account is not in an organisation yet." : undefined)}
        control={out ? <Button kind="primary" onClick={onSignIn}>Sign in again</Button> : <Pill kind={shown.kind} dot>{shown.label}</Pill>} />
      {!out && <Setting id={first ? "account-password" : `account-password-${acct.id}`} title="Password" sub="Changing it signs out your other devices. This computer stays signed in."
        control={<Button onClick={() => setChanging(true)}>Change…</Button>} />}
      {changing && <ChangePasswordDialog accountId={acct.id} onClose={() => setChanging(false)} onDone={(text) => { setChanging(false); onToast(text); }} />}
      {acct.orgs.map((o) => (
        <div class="acct-org">
          <div class="acct-org-head">
            {o.logoSvg || o.color ? <TeamMark org={o} size={22} /> : <Avatar name={o.name} size={22} />}<b style={{ fontWeight: "var(--fw-semibold)" }}>{o.name}</b><span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{roleWord(o.role)} · {plural(o.workspaces.length, "workspace")}</span>
          </div>
          {o.workspaces.map((w) => (
            <div class="acct-ws">
              <Icon name="layers" size={13} />
              <span style={{ flex: 1 }}>{w.name}{w.projects.length > 0 && <span class="muted"> · {w.projects.map((p) => p.name).join(", ")}</span>}</span>
              {tree.active.workspace === w.id ? <Pill kind="ok">Open</Pill> : !out && <Button size="sm" onClick={() => onOpen({ account: acct.id, org: o.id, workspace: w.id })}>Switch</Button>}
            </div>
          ))}
        </div>
      ))}
      {shown.kind === "ok" && acct.orgs.map((o, i) => (
        <MemberSharing key={o.id} account={acct.id} org={o} id={first && i === 0 ? "org-sharing" : `org-sharing-${o.id.replace(/\W+/g, "-")}`} named={acct.orgs.length > 1} toast={onToast} />
      ))}
      {/* Nothing here can be changed, so it is one line and not a row for each. What reaches the audit log stays in sight. */}
      {acct.orgs.length > 0 && (
        <Setting id={first ? "org-decides" : `org-decides-${acct.id}`} title={<><Icon name="lock" size={12} /> {acct.orgs.length > 1 ? "Your organisations decide these" : "Your organisation decides these"}</>}
          sub={`${orgRules.length ? `Agent rules (${orgRules.length} now)` : "Agent rules"} and required apps, which vary by workspace. Activity in team workspaces goes to its audit log.`}
          what={acct.orgs.some((o) => limits.get(o.id)?.length) ? acct.orgs.map((o) => { const now = limits.get(o.id); return now?.length ? <div key={o.id}>{acct.orgs.length > 1 && <b>{o.name}: </b>}{now.join(" ")}</div> : null; }) : undefined} />
      )}
      <AccountMore acct={acct} first={first} toast={onToast} attention={shown.kind !== "ok" && !out} onLeave={onLeave} />
    </SettingGroup>
  );
}

/**
 * What a person rarely needs for an account they are signed in to: sign out everywhere else, without changing the password
 * (the Password row above changes it, which signs the other devices out too), and leaving. Behind "More" (docs/dev/SIMPLE_FIRST.md);
 * Settings search opens it (`ROW_IDS.accounts`, search.ts), and so does an account that needs `attention` (one that is only signed out has Sign in again). Signing out elsewhere is
 * not shown for the account Mini manages itself, or while this computer is signed out or waiting for approval.
 */
export function AccountMore({ acct, first, toast, attention, onLeave }: { acct: AccountNode; first: boolean; toast: (text: string) => void; attention?: boolean; onLeave?: () => void }) {
  const [asking, setAsking] = useState(false);
  const sessions = canChangeSessions(acct);
  if (!sessions && !onLeave) return null;
  const id = (base: string) => (first ? base : `${base}-${acct.id}`);
  return (
    <>
      <MoreOptions summary="More" name={id("account-more")} open={attention}>
        {sessions && <Setting id={id("account-sessions")} title="Sign out everywhere else" sub="Ends this account's sign-ins on your other devices and browsers. This computer stays signed in."
          help="Use this if you lost a device or signed in somewhere you no longer use."
          control={<Button onClick={() => setAsking(true)}>Sign out everywhere else…</Button>} />}
        {onLeave && <Setting id={id("account-leave")} title="Sign out and leave" sub="Removes this account's workspaces and apps from this computer. Your personal data stays."
          control={<Button kind="danger" onClick={onLeave}>Leave…</Button>} />}
      </MoreOptions>
      {asking && <SignOutElsewhereDialog acct={acct} onClose={() => setAsking(false)} onDone={(text) => { setAsking(false); toast(text); }} />}
    </>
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

/** Change the account's portal password. The portal checks the current one against its sign-in limit and signs out the other sessions. */
export function ChangePasswordDialog({ accountId, onClose, onDone }: { accountId: string; onClose: () => void; onDone: (text: string) => void }) {
  const [f, setF] = useState({ current: "", next: "", confirm: "" });
  const [shown, setShown] = useState<ReturnType<typeof validatePasswordChange>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (patch: Partial<typeof f>) => { setF((x) => ({ ...x, ...patch })); setShown({}); setError(undefined); };
  const go = async () => {
    if (busy) return;
    const errs = validatePasswordChange(f);
    setShown(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const r = await api.changeAccountPassword(accountId, f.current, f.next);
      onDone(passwordChangedText(r.otherSessionsRevoked));
    } catch (e) {
      setError(changePasswordError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Change password" sub="Your other devices will be signed out. This computer stays signed in." width={440} onClose={busy ? undefined : onClose}
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button kind="primary" onClick={() => void go()} disabled={busy}>{busy ? "Changing…" : "Change password"}</Button></>}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
        <Field label="Current password" name="currentPassword" type="password" value={f.current} onInput={(v) => set({ current: v })} onEnter={() => void go()} error={shown.current} invalid={!!error} describedBy={CHANGE_PASSWORD_ERROR_ID} autoFocus />
        <Field label="New password" name="newPassword" type="password" value={f.next} onInput={(v) => set({ next: v })} onEnter={() => void go()} error={shown.next} hint={`At least ${PASSWORD_MIN} characters.`} />
        <Field label="Type the new password again" name="confirmPassword" type="password" value={f.confirm} onInput={(v) => set({ confirm: v })} onEnter={() => void go()} error={shown.confirm} />
        <ErrorNote id={CHANGE_PASSWORD_ERROR_ID} error={error} />
      </div>
    </Dialog>
  );
}
const CHANGE_PASSWORD_ERROR_ID = "change-password-error";

/** The fields a failure points at: a wrong password is "email or password", so both; other errors name one field. */
const atFault = (field: ConnectFailure["field"]): ReadonlyArray<"portal" | "email" | "password" | "invite"> => (field === "password" ? ["email", "password"] : field ? [field] : []);
/** The message under the (last) field at fault, or under the form; each field at fault points at it. */
export const CONNECT_ERROR_ID = "connect-error";

/** Form state and submit for connecting an account; shared by the dialog and onboarding. */
export function useConnect(initial: Partial<ConnectForm> | undefined, onDone: (message: string, res: unknown) => void) {
  const editVersion = useRef(0);
  const composing = useRef(false);
  const [f, setF] = useState<ConnectForm>({ mode: "signin", portal: "", email: "", password: "", name: "", invite: "", ...initial });
  const [errs, setErrs] = useState<ReturnType<typeof validateConnect>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ConnectFailure | undefined>();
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
  const [focusReq, setFocusReq] = useState<{ n: number; field?: ConnectFailure["field"] | "invalid" | "first" }>({ n: 1, field: initial?.portal && initial.email ? "password" : "first" });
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
      return next;
    });
    setErrs({});
    setFailure(undefined);
  };
  const go = async () => {
    if (attempt.current.pending || composing.current) return;
    editVersion.current++;
    const e = validateConnect(f);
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
      setF((x) => ({ ...x, password: "", recoveryCode: "" }));
      onDone(connectDoneText(f.mode), res);
    } catch (err) {
      if (attempt.current.id === id) {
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
    const q = { invalid: '[aria-invalid="true"]', first: "input", portal: '[name="portal"]', email: '[name="email"]', password: '[name="password"]', invite: '[name="invite"]' }[focusReq.field];
    const el = root.current?.querySelector<HTMLInputElement>(q) ?? root.current?.querySelector<HTMLInputElement>("input");
    el?.focus();
    if (focusReq.field === "password") el?.select();
    root.current?.querySelector(".mini-error-note")?.scrollIntoView?.({ block: "nearest" });
  }, [focusReq]);
  return { f, set, errs, go, busy, stopped, cancel, root, editVersion, composing, error: failure?.message, detail: failure?.detail, atFault: atFault(failure?.field) };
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
  // What went wrong stands under the field it is about, which takes the keyboard: at the end of the form it was out of
  // sight in a small window, and pressing Join seemed to do nothing.
  const named = c.atFault[c.atFault.length - 1];
  const last = named === "invite" && f.mode !== "invite" ? undefined : named;
  const said = (
    <>
      <ErrorNote id={CONNECT_ERROR_ID} error={c.error} />
      {c.error && c.detail && <details class="muted set-disc" style={{ fontSize: "var(--fs-meta)" }}><summary>Technical detail</summary><span class="mono" style={{ overflowWrap: "anywhere" }}>{c.detail}</span></details>}
    </>
  );
  return (
    <div ref={c.root} style={{ display: "contents" }}
      onCompositionStart={() => { c.composing.current = true; }}
      onCompositionEnd={() => { c.composing.current = false; }}>
      <Segmented<ConnectForm["mode"]> label="How to connect" value={f.mode} onChange={(m) => set({ mode: m })} items={[{ value: "signin", label: "Sign in" }, { value: "invite", label: "I have an invite" }, { value: "create", label: "Create an account" }, { value: "recover", label: "Recover account" }]} />
      {f.mode === "invite" && <Field label="Invite link or code" name="invite" invalid={c.atFault.includes("invite")} describedBy={CONNECT_ERROR_ID} onEnter={go} value={f.invite} onInput={(v) => set(inviteFields(v))} placeholder="https://acme.mini.host/invite/…" error={errs.invite} mono autoFocus />}
      {last === "invite" && said}
      <Field label="Portal address" name="portal" invalid={c.atFault.includes("portal")} describedBy={CONNECT_ERROR_ID} onEnter={go} value={f.portal} onInput={(v) => set({ portal: v })} placeholder="acme.mini.host" error={errs.portal} mono autoFocus={f.mode !== "invite"}
        hint={inv?.portalUrl ? "Taken from your invite link." : normalisePortalUrl(f.portal) ? `Mini connects to ${normalisePortalUrl(f.portal)}` : undefined} />
      {last === "portal" && said}
      {f.mode === "invite" && !labDoor.value && <InviteCardView invite={inv} portal={f.portal} />}
      {(f.mode === "create" || f.mode === "invite") && <Field label="Your name" name="name" onEnter={go} value={f.name} onInput={(v) => set({ name: v })} error={errs.name} />}
      <Field label="Email" name="email" invalid={c.atFault.includes("email")} describedBy={CONNECT_ERROR_ID} type="email" onEnter={go} value={f.email} onInput={(v) => set({ email: v })} error={errs.email} />
      {last === "email" && said}
      <Field label={f.mode === "signin" ? "Password" : "Choose a password"} name="password" invalid={c.atFault.includes("password")} describedBy={CONNECT_ERROR_ID} type="password" value={f.password} onInput={(v) => set({ password: v })} onEnter={go} error={errs.password}
        hint={<span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}><Icon name="lock" size={12} />Mini keeps you signed in. Your sign-in is sealed on this computer.</span>} />
      {last === "password" && said}
      {f.mode === "signin" && <div class="hint" data-testid="forgot-password">Forgot your password? Ask whoever runs your organisation's portal for a recovery code, then choose Recover account. A work account's password is reset where you sign in to work.</div>}
      {f.mode === "recover" && <Field label="One-time recovery code" name="recoveryCode" type="password" value={f.recoveryCode ?? ""} onInput={(v) => set({ recoveryCode: v })} onEnter={go} error={errs.recoveryCode} hint="The operator gives this to you privately. It expires in 15 minutes. If sign-in fails after a reset, sign in with your new password instead of retrying the code." />}
      {f.mode === "create" && <Field label="Setup code (optional)" name="setupCode" type="password" value={f.setupCode ?? ""} onInput={(v) => set({ setupCode: v })} onEnter={go}
        hint="Only the first account on a new portal needs it. It is printed in the terminal where the portal started, and works once within 24 hours. If sign-up is closed, ask for an invite." />}
      {c.busy && <ConnectProgress onCancel={c.cancel} />}
      {!last && said}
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

export function ConnectDialog({ onClose, onDone, initial, again }: { /** An account that is here already and was signed out. */ again?: boolean; onClose: () => void; onDone: (message: string, res?: unknown) => void; initial?: Partial<ConnectForm> }) {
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
    <Dialog title={again ? "Sign in again" : "Join an organisation"} sub={again ? "Your workspaces are here when you are back in." : "You get its shared workspaces and apps, and it can manage settings like agent rules."} width={500} onClose={onClose}
      footer={<><Button onClick={onClose} disabled={c.busy}>Cancel</Button><Button kind="primary" onClick={doorApplies(c.f) ? () => void gate.ask() : c.go} disabled={c.busy}>{doorApplies(c.f) && !c.busy ? DOOR_CONTINUE : connectLabel(c.f.mode, c.busy)}</Button></>}>
      <ConnectFields c={c} onSubmit={doorApplies(c.f) ? () => void gate.ask() : undefined} />
    </Dialog>
  );
}

function DoorLobby({ preview, portalUrl, res }: { preview?: InvitePreview; portalUrl: string; res: unknown }) {
  return <LobbyPanel l={useLobby(preview, portalUrl, res)} />;
}
