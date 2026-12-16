// Settings › Accounts › More: two-step sign-in, and signing one of your devices out. The portal does the work
// (`/me/two-step…`, `POST /me/devices/{id}/revoke`; docs/PORTAL_API.md § Two-step sign-in); this is its form.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { AccountNode } from "@mini/types";
import { BusyButton, Button, Dialog, ErrorNote, Field, Pill } from "@mini/kit";
import { api } from "../../api/client";
import { Code, Loading } from "../common/ui";
import { codeProblem, deviceRows, deviceSignOutError, groupKey, recoveryCodesText, twoStepError, twoStepStatus, type DeviceRow, type TwoStepStatus } from "./accountsLogic";

const where = (acct: AccountNode) => `${acct.user.email} · ${acct.portalUrl.replace(/^https?:\/\//, "")}`;
const TWO_STEP_ERROR_ID = "two-step-error";

/** What the two-step routes answer with; every field is read defensively. */
type Answer = { secret?: unknown; recoveryCodes?: unknown } | undefined;
const codesOf = (res: Answer): string[] => (Array.isArray(res?.recoveryCodes) ? res.recoveryCodes.map(String) : []);

type Stage =
  | { at: "loading" }
  | { at: "unreachable"; message: string }
  | { at: "off" }
  | { at: "confirm"; secret: string }
  | { at: "codes"; codes: string[]; fresh: boolean }
  | { at: "on"; status: TwoStepStatus }
  | { at: "turn-off" | "new-codes"; status: TwoStepStatus };

/**
 * Two-step sign-in for one account. Off: the password, then the setup key and a first code (the portal signs the
 * account's other sessions out as it turns on, and the form says so before and after), then the recovery codes,
 * shown once. On: how many recovery codes are left, new codes, or turn it off (the password and a code each time).
 * Nothing typed here is kept after the request, and the setup key and the recovery codes are in memory only while shown.
 */
export function TwoStepDialog({ acct, onClose, onDone }: { acct: AccountNode; onClose: () => void; onDone: (text: string) => void }) {
  const [stage, setStage] = useState<Stage>({ at: "loading" });
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [errs, setErrs] = useState<{ password?: string; code?: string }>({});
  const [failure, setFailure] = useState<ReturnType<typeof twoStepError> | undefined>();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const root = useRef<HTMLDivElement>(null);
  const focus = (name: string) => setTimeout(() => { const el = root.current?.querySelector<HTMLInputElement>(`[name="${name}"]`); el?.focus(); el?.select(); }, 0);
  const clear = () => { setPassword(""); setCode(""); setErrs({}); setFailure(undefined); };
  const go = (next: Stage) => { clear(); setStage(next); };

  const load = async () => {
    try {
      const status = twoStepStatus(await api.portal(acct.id, "GET", "me/two-step", undefined, { cache: "no-store" }));
      if (!alive.current) return;
      if (!status.available) setStage({ at: "unreachable", message: "This account signs in through your organisation, so two-step sign-in is set up there." });
      else go(status.enabled ? { at: "on", status } : { at: "off" });
    } catch (err) {
      if (alive.current) setStage({ at: "unreachable", message: twoStepError(err, "Nothing was changed.").message });
    }
  };
  useEffect(() => { void load(); }, []);

  /** One request; `unchanged` is what the error says stayed as it was. */
  const send = async (path: string, body: Record<string, string>, unchanged: string, then: (res: Answer) => void) => {
    if (sending.current) return;
    sending.current = true;
    setFailure(undefined);
    setBusy(true);
    try {
      const res = await api.portal<Answer>(acct.id, "POST", path, body);
      if (alive.current) then(res);
    } catch (err) {
      if (!alive.current) return;
      const failed = twoStepError(err, unchanged);
      setFailure(failed);
      if (failed.field) focus(failed.field);
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  /** Checks the fields a step needs before anything is sent. */
  const ready = (needsPassword: boolean, needsCode: false | "app" | "any"): boolean => {
    const e: typeof errs = {};
    if (needsPassword && !password) e.password = "Enter your password.";
    if (needsCode) { const p = codeProblem(code, needsCode === "any"); if (p) e.code = p; }
    setErrs(e);
    if (e.password) focus("password"); else if (e.code) focus("code");
    return !e.password && !e.code;
  };

  const start = () => { if (ready(true, false)) void send("me/two-step/setup", { password }, "Two-step sign-in is still off.", (res) => go({ at: "confirm", secret: String(res?.secret ?? "") })); };
  const confirm = () => { if (ready(false, "app")) void send("me/two-step/confirm", { code }, "Two-step sign-in is still off.", (res) => go({ at: "codes", codes: codesOf(res), fresh: false })); };
  const turnOff = () => { if (ready(true, "any")) void send("me/two-step/disable", { password, code }, "Two-step sign-in is still on.", () => { clear(); onDone("Two-step sign-in is off. Your password alone signs in."); }); };
  const newCodes = () => { if (ready(true, "any")) void send("me/two-step/recovery-codes", { password, code }, "Your recovery codes are unchanged.", (res) => go({ at: "codes", codes: codesOf(res), fresh: true })); };

  const passwordField = <Field label="Password" name="password" type="password" value={password} onInput={(v) => { setPassword(v); setErrs({}); setFailure(undefined); }} error={errs.password}
    invalid={failure?.field === "password"} describedBy={TWO_STEP_ERROR_ID} autoFocus onEnter={() => submit()} />;
  const codeField = (label: string, hint: string, autoFocus = false) => <Field label={label} name="code" mono value={code} onInput={(v) => { setCode(v); setErrs({}); setFailure(undefined); }} error={errs.code}
    invalid={failure?.field === "code"} describedBy={TWO_STEP_ERROR_ID} hint={hint} autoFocus={autoFocus} onEnter={() => submit()} />;
  const submit = () => { if (stage.at === "off") start(); else if (stage.at === "confirm") confirm(); else if (stage.at === "turn-off") turnOff(); else if (stage.at === "new-codes") newCodes(); };
  const cancel = <Button onClick={onClose} disabled={busy}>Cancel</Button>;
  const back = (status: TwoStepStatus) => <Button onClick={() => go({ at: "on", status })} disabled={busy}>Back</Button>;

  let body: ComponentChildren;
  let footer: ComponentChildren = <Button onClick={onClose}>Close</Button>;
  switch (stage.at) {
    case "loading":
      body = <Loading rows={2} />;
      break;
    case "unreachable":
      body = <div role="status" style={{ fontSize: "var(--fs-body)" }}>{stage.message}</div>;
      break;
    case "off":
      body = <>
        <div style={{ fontSize: "var(--fs-body)" }}>Signing in will ask for your password and then a 6-digit code from an authenticator app on your phone. Someone who learns your password still cannot sign in without your phone.</div>
        {passwordField}
        <div class="hint">You need an authenticator app, such as the one built into your phone's password settings. Mini shows a setup key to type into it. Mini does not show a QR code yet.</div>
      </>;
      footer = <>{cancel}<BusyButton kind="primary" onClick={start} busy={busy} busyLabel="Checking…">Continue</BusyButton></>;
      break;
    case "confirm":
      body = <>
        <div style={{ fontSize: "var(--fs-body)" }}>In your authenticator app, add an account and enter this setup key. Then type the 6-digit code the app shows.</div>
        <div data-testid="two-step-key"><Code copy>{groupKey(stage.secret)}</Code></div>
        {codeField("Code from the app", "Two-step sign-in turns on when this code is right. Until then nothing changes. Turning it on signs you out on your other devices.", true)}
        <div class="hint">This key is shown only now. Anyone who has it can make your codes, so do not keep it anywhere but the app.</div>
      </>;
      footer = <>{cancel}<BusyButton kind="primary" onClick={confirm} busy={busy} busyLabel="Turning on…">Turn on</BusyButton></>;
      break;
    case "codes":
      body = <>
        <div role="status" style={{ fontSize: "var(--fs-body)" }}>{stage.fresh ? "These are your new recovery codes. The old ones no longer work." : "Two-step sign-in is on. Your other devices were signed out and have to sign in again."} Save these recovery codes somewhere safe, such as a password manager or a printed page. Each one signs you in once if you lose your phone.</div>
        <div data-testid="recovery-codes"><Code copy>{stage.codes.join("\n")}</Code></div>
        <div class="hint">They are shown only now. If you lose your phone and these codes, an owner of your organisation or the person who runs the portal can give you a one-time reset code.</div>
      </>;
      footer = <Button kind="primary" onClick={() => onDone(stage.fresh ? "New recovery codes made." : "Two-step sign-in is on.")}>I saved them</Button>;
      break;
    case "on":
      body = <>
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-body)" }}><Pill kind="ok" dot>On</Pill><span>Signing in asks for your password and a code from your authenticator app.</span></div>
        <div class={stage.status.recoveryCodesLeft <= 3 ? undefined : "muted"} style={{ fontSize: "var(--fs-body)" }} data-testid="recovery-left">{recoveryCodesText(stage.status.recoveryCodesLeft)}</div>
        <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <Button onClick={() => go({ at: "new-codes", status: stage.status })}>New recovery codes…</Button>
          <Button kind="danger" onClick={() => go({ at: "turn-off", status: stage.status })}>Turn off…</Button>
        </div>
      </>;
      break;
    case "turn-off":
      body = <>
        <div style={{ fontSize: "var(--fs-body)" }}>After this, your password alone signs in. Your recovery codes stop working.</div>
        {passwordField}
        {codeField("Code", "The 6-digit code from your authenticator app, or a recovery code if you lost the app.")}
      </>;
      footer = <>{back(stage.status)}<BusyButton kind="danger" onClick={turnOff} busy={busy} busyLabel="Turning off…">Turn off two-step sign-in</BusyButton></>;
      break;
    case "new-codes":
      body = <>
        <div style={{ fontSize: "var(--fs-body)" }}>You get ten new recovery codes. The ones you have now stop working.</div>
        {passwordField}
        {codeField("Code", "The 6-digit code from your authenticator app, or one of your current recovery codes.")}
      </>;
      footer = <>{back(stage.status)}<BusyButton kind="primary" onClick={newCodes} busy={busy} busyLabel="Making codes…">Make new codes</BusyButton></>;
      break;
  }
  // The recovery codes are shown once: closing by accident (Escape, a click outside) would lose them, so only the button closes.
  return (
    <Dialog title="Two-step sign-in" sub={where(acct)} width={480} onClose={busy || stage.at === "codes" ? undefined : onClose} footer={footer}>
      <div ref={root} style={{ display: "grid", gap: "var(--sp-25)" }}>
        {body}
        <ErrorNote id={TWO_STEP_ERROR_ID} error={failure?.message} />
      </div>
    </Dialog>
  );
}

/**
 * The devices signed in to one account, each with "Sign out". This computer is listed and cannot be signed out here
 * (Leave does that). A device that was signed out has to sign in again with the password, and the second step if it is on.
 */
export function DevicesDialog({ acct, onClose, toast }: { acct: AccountNode; onClose: () => void; toast: (text: string) => void }) {
  const [rows, setRows] = useState<DeviceRow[] | undefined>();
  const [loadError, setLoadError] = useState<string | undefined>();
  const [asking, setAsking] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const sending = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const load = async () => {
    try {
      const res = await api.portal(acct.id, "GET", "me/devices", undefined, { cache: "no-store" });
      if (alive.current) { setRows(deviceRows(res, Date.now())); setLoadError(undefined); }
    } catch {
      if (alive.current) setLoadError("Mini could not read your devices from the portal. Check your connection, then open this again.");
    }
  };
  useEffect(() => { void load(); }, []);
  const signOut = async (d: DeviceRow) => {
    if (sending.current) return;
    sending.current = true;
    setError(undefined);
    setBusy(d.id);
    try {
      await api.portal(acct.id, "POST", `me/devices/${encodeURIComponent(d.id)}/revoke`, {});
      if (!alive.current) return;
      setAsking(undefined);
      toast(`${d.name} was signed out.`);
      await load();
    } catch (err) {
      if (alive.current) setError(deviceSignOutError(err, d.name));
    } finally {
      sending.current = false;
      if (alive.current) setBusy(undefined);
    }
  };
  return (
    <Dialog title="Your devices" sub={where(acct)} width={500} onClose={busy ? undefined : onClose} footer={<Button onClick={onClose} disabled={!!busy}>Close</Button>}>
      <div style={{ display: "grid", gap: "var(--sp-2)" }}>
        {loadError ? <div role="status" style={{ fontSize: "var(--fs-body)" }}>{loadError}</div> : !rows ? <Loading rows={2} /> : (
          <>
            <div class="muted" style={{ fontSize: "var(--fs-body)" }}>A device you sign out has to sign in again. Your password does not change.</div>
            <ul aria-label="Devices signed in to this account" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {rows.map((d) => (
                <li key={d.id} data-device={d.id} style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", padding: "var(--sp-2) 0", borderTop: "1px solid var(--hair)" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div class="ell" style={{ fontWeight: "var(--fw-semibold)" }}>{d.name}</div>
                    <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{d.detail}</div>
                  </div>
                  {d.current ? <Pill kind="ok">This computer</Pill>
                    : asking === d.id ? <><Button size="sm" onClick={() => setAsking(undefined)} disabled={!!busy}>Keep</Button><BusyButton size="sm" kind="danger" onClick={() => void signOut(d)} busy={busy === d.id} busyLabel="Signing out…">Sign out {d.name}</BusyButton></>
                    : <Button size="sm" onClick={() => { setError(undefined); setAsking(d.id); }} disabled={!!busy} label={`Sign out ${d.name}`}>Sign out</Button>}
                </li>
              ))}
            </ul>
            {rows.every((d) => d.current) && <div class="muted" style={{ fontSize: "var(--fs-body)" }}>No other device is signed in to this account.</div>}
          </>
        )}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
