// The recovery key (D13): shown at first run for everyone with Copy, Download and Print, and a confirmation that
// it was saved; also the Locked screen (passphrase, recovery key, retry) and the passphrase setup used when this
// computer has no keychain. Shared by the onboarding step and Settings, Privacy and data.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field, Icon, Segmented, Spinner, Checkbox, platformKind } from "@mini/kit";
import { api, type DataProtectionStatus, type RecoveryDoc } from "../../api/client";
import { humanError } from "../common/errors";
import { useAction } from "../common/hooks";
import { canContinue, keyKeeper, keyLines, lockText, passphraseProblem, recoveryKeyHint, recoveryKeyShape, recoveryView } from "./recoveryModel";
import { ownerCheckName } from "../settings/privacyModel";
import "./recovery.css";

/** Save text as a file through a temporary link (works in the desktop webview and the browser). */
export function downloadText(name: string, text: string, mime = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.style.display = "none";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Print the sheet through a hidden frame, so no pop-up is needed. */
export function printSheet(sheet: string) {
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(f);
  const d = f.contentDocument;
  if (!d) { f.remove(); return; }
  d.open(); d.write("<!doctype html><title>Mini recovery key</title><pre style=\"font:13px/1.5 ui-monospace,Menlo,monospace\"></pre>"); d.close();
  const pre = d.querySelector("pre"); if (pre) pre.textContent = sheet;
  f.contentWindow?.focus(); f.contentWindow?.print();
  setTimeout(() => f.remove(), 3000);
}

/** The key itself with Copy, Download and Print. Nothing is stored or logged here. */
export function RecoveryKeyBox({ doc, onCopied }: { doc: RecoveryDoc; onCopied?: (msg: string) => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(doc.clipboard); setCopied(true); onCopied?.("Recovery key copied. Paste it into a password manager."); setTimeout(() => setCopied(false), 2500); }
    catch { onCopied?.("Mini could not copy it. Use Download instead."); }
  };
  return (
    <div>
      <div class="card" role="group" aria-label="Your recovery key" style={{ padding: "var(--sp-35) var(--sp-4)", fontFamily: "var(--mono)", fontFeatureSettings: "var(--mono-features)", fontSize: "var(--fs-title)", lineHeight: "var(--lh-loose)", letterSpacing: "0.04em", userSelect: "all", background: "var(--raised)" }}>
        {keyLines(doc.key).map((l) => <div>{l}</div>)}
      </div>
      <div style={{ display: "flex", gap: "var(--sp-2)", marginTop: "var(--sp-25)", flexWrap: "wrap", alignItems: "center" }}>
        <Button icon="copy" onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</Button>
        <Button icon="download" onClick={() => downloadText(doc.fileName, doc.sheet, doc.mime)}>Download</Button>
        <Button onClick={() => printSheet(doc.sheet)}>Print</Button>
        <span class="muted num" style={{ fontSize: "var(--fs-sm)", marginLeft: "auto" }}>Key check {doc.fingerprint}</span>
      </div>
    </div>
  );
}

/** Choose a passphrase (this computer has no keychain Mini can use). */
export function PassphraseSetup({ why, onDone, cta = "Set passphrase" }: { why?: string; onDone: (st: DataProtectionStatus) => void; cta?: string }) {
  const [p, setP] = useState(""); const [p2, setP2] = useState("");
  const [shown, setShown] = useState(false);
  const act = useAction();
  const problem = p || p2 ? passphraseProblem(p, p2) : undefined;
  const go = async () => {
    if (passphraseProblem(p, p2)) return;
    const st = await act.run(() => api.dpSetup(p));
    setP(""); setP2("");
    if (st) onDone(st);
  };
  return (
    <div data-own-reveal="" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
      <div class="muted" style={{ fontSize: "var(--fs-body)", lineHeight: "var(--lh)" }}>{why ? `Mini cannot use ${keyKeeper().a} on this computer: ${why.replace(/[.\s]+$/, "")}. ` : ""}Choose a passphrase. Mini asks for it every time it starts, and it protects your chats, terminal text and history. It cannot be recovered; the recovery key on the next step can.</div>
      <Field label="Passphrase" type={shown ? "text" : "password"} value={p} onInput={setP} autoFocus />
      <Field label="Repeat passphrase" type={shown ? "text" : "password"} value={p2} onInput={setP2} onEnter={() => void go()} error={problem && p2 ? problem : undefined} />
      <Checkbox checked={shown} onChange={setShown} label="Show passphrase" />
      <ErrorNote error={act.error} />
      <div><Button kind="primary" onClick={() => void go()} disabled={act.busy || !!passphraseProblem(p, p2)}>{act.busy ? "Setting passphrase…" : cta}</Button></div>
    </div>
  );
}

/** The Locked screen: passphrase, recovery key, retry the keychain, and (last, with a warning) erase. */
export function LockedPanel({ st, onUnlocked, allowErase = true }: { st: DataProtectionStatus; onUnlocked: (st: DataProtectionStatus) => void; allowErase?: boolean }) {
  const [pass, setPass] = useState(""); const [rk, setRk] = useState("");
  const [mode, setMode] = useState<"pass" | "key">((st.reason === "needs_passphrase" || st.reason === "user_locked") && st.canUsePassphrase ? "pass" : "key");
  const [suggest, setSuggest] = useState<string | undefined>();
  const [erase, setErase] = useState(false);
  const warnId = useId();
  const warning = useRef<HTMLDivElement>(null);
  // A refusal of what was typed sits under that field; a refused keychain retry or erase sits above the buttons.
  const [typed, setTyped] = useState(true);
  const act = useAction();
  const t = lockText(st.reason, st.why);
  // The shape only (length and characters): the hint and the mark under the field. Unlock stays as it was.
  const shape = recoveryKeyShape(rk);
  const show = (m: "pass" | "key") => { act.setError(undefined); setMode(m); };
  const unlock = async (b: Parameters<typeof api.dpUnlock>[0]) => {
    setSuggest(undefined);
    setTyped(!b.retryOs && !b.touchId);
    try { const r = await act.run(() => api.dpUnlock(b)); setPass(""); setRk(""); if (r) onUnlocked(r); }
    catch { /* act shows it */ }
  };
  useEffect(() => { setSuggest(undefined); }, [rk]);
  // Opening the erase panel moves focus to its warning, so what erasing costs is read before the button that does it.
  useEffect(() => { if (erase) warning.current?.focus(); }, [erase]);
  return (
    <div class="rk-lock" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
      <div><b style={{ fontSize: "var(--fs-lead)" }}>{t.title}</b><div class="muted" style={{ fontSize: "var(--fs-body)", marginTop: 3, lineHeight: "var(--lh)" }}>{t.sub}</div></div>
      {st.canUsePassphrase && st.canUseRecovery && (
        <div><Segmented label="Unlock with" value={mode} onChange={show} items={[{ value: "pass", label: "Passphrase" }, { value: "key", label: "Recovery key" }]} /></div>
      )}
      {mode === "pass" && st.canUsePassphrase
        ? <Field label="Passphrase" type="password" value={pass} onInput={setPass} onEnter={() => void unlock({ passphrase: pass })} autoFocus error={typed ? act.error : undefined} />
        : st.canUseRecovery
          ? (
            <div class="rk-keyfield" data-shape={shape.state}>
              <Field label="Recovery key" value={rk} onInput={setRk} mono placeholder="XXXX-XXXX-XXXX-..." onEnter={() => void unlock({ recoveryKey: rk })} autoFocus error={typed ? act.error : undefined}
                hint={<span class="rk-hint">{shape.state === "ok" && <Icon name="check" size={12} />}<span>{recoveryKeyHint(shape)}</span></span>} />
              <span class="sr-only" role="status">{shape.state === "ok" && !(typed && act.error) ? "The key has the right shape." : ""}</span>
            </div>
          )
          : null}
      {!typed && <ErrorNote error={act.error} />}
      <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        {mode === "pass" && st.canUsePassphrase
          ? <Button kind="primary" onClick={() => void unlock({ passphrase: pass })} disabled={act.busy || !pass}>{act.busy ? "Unlocking…" : "Unlock"}</Button>
          : st.canUseRecovery && <Button kind="primary" onClick={() => void unlock({ recoveryKey: rk })} disabled={act.busy || !rk.trim()}>{act.busy ? "Unlocking…" : "Unlock with recovery key"}</Button>}
        {st.touchId?.canUnlock && <Button icon="lock" onClick={() => void unlock({ touchId: true })} disabled={act.busy}>Unlock with {ownerCheckName(st)}</Button>}
        {st.canRetryOs && <Button onClick={() => void unlock({ retryOs: true })} disabled={act.busy}>{platformKind() === "windows" ? "Try Windows again" : "Try the keychain again"}</Button>}
        {allowErase && <Button kind="ghost" expanded={erase} onClick={() => setErase(!erase)}>Erase sealed data…</Button>}
      </div>
      {suggest && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Did you mean <b>{suggest}</b>?</div>}
      {erase && (
        <div class="card" style={{ padding: "var(--sp-3)", borderColor: "var(--danger)" }}>
          <div id={warnId} ref={warning} tabIndex={-1} style={{ fontSize: "var(--fs-body)", lineHeight: "var(--lh)" }}>This deletes your chats, saved passwords (unless the vault has its own passphrase), agent memory, terminal text, history and activity details for good, and starts with a new key. Settings, apps and permissions stay.{st.reason === "user_locked" && st.hasOsSlot && <b style={{ display: "block", marginTop: "var(--sp-1)", fontWeight: "var(--fw-semibold)" }}>Try this first: quit Mini and start it again. On this computer it opens by itself.</b>}</div>
          <div style={{ marginTop: "var(--sp-2)" }}><Button kind="danger" size="sm" describedBy={warnId} disabled={act.busy} onClick={async () => { setTyped(false); const r = await act.run(() => api.dpErase()); if (r) onUnlocked(r); }}>Erase for good</Button></div>
        </div>
      )}
    </div>
  );
}

/** The onboarding step body: whatever the host needs before the key can be shown, then the key and the confirmation. */
export function RecoveryBody({ toast, onReady }: { toast: (m: string) => void; onReady: (ready: boolean) => void }) {
  const [st, setSt] = useState<DataProtectionStatus | undefined>();
  const [doc, setDoc] = useState<RecoveryDoc | undefined>();
  const [confirmed, setConfirmed] = useState(false);
  const [err, setErr] = useState<string | undefined>();
  const act = useAction();
  const load = async () => {
    try {
      const s = await api.dpStatus(); setSt(s);
      if (s.state === "ready") { const r = await api.dpRecoveryKey(); setDoc(r.pending ? r.recovery : undefined); }
    } catch (e) { setErr(humanError(e)); }
  };
  useEffect(() => { void load(); }, []);
  const view = recoveryView(st, !!doc);
  useEffect(() => onReady(canContinue(view, confirmed)), [view, confirmed]);
  if (err) return <ErrorNote error={err} />;
  if (view === "loading") return <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}><Spinner /> <span class="muted">Opening your key file…</span></div>;
  if (view === "setup") return <PassphraseSetup why={st?.why} onDone={() => void load()} />;
  if (view === "unlock" && st) return <LockedPanel st={st} onUnlocked={() => void load()} />;
  if (view === "saved") return <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}><Icon name="check" size={15} /><span>Your recovery key is saved. You can make a new one in Settings › Privacy and security › Privacy and data.</span></div>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
      {doc && <RecoveryKeyBox doc={doc} onCopied={toast} />}
      <div class="muted" style={{ fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" }}>Keep it somewhere safe, like a password manager or a printed sheet. Anyone with this key and a copy of your Mini data can read it, and Mini cannot show it again. If {keyKeeper().here} ever stops working, this key is the way back in.</div>
      <Checkbox checked={confirmed} onChange={setConfirmed} label={<b>I saved my recovery key</b>} />
      <ErrorNote error={act.error} />
      {st?.protection && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Protection on this computer: {st.protection}.</div>}
    </div>
  );
}

/** Tell the host the key was saved. Called by Continue. */
export const acknowledgeRecovery = () => api.dpAcknowledge();
