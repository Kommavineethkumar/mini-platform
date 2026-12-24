// Settings, Privacy and data: encrypted backup and restore (DP8). The file is sealed with a passphrase chosen here or
// with the recovery key; Mini never stores either. Restore adds to what is on this computer and never overwrites.
import { useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, KV, Pill, Segmented, textPx, FilePicker } from "@mini/kit";
import { api, type BackupInfo, type RestoreReport } from "../../api/client";
import { useAction } from "../common/hooks";
import { Setting, SettingGroup } from "./SettingsUi";
import { backupFileName, backupNeeds, backupSecretProblem, base64ToBytes, bytesToBase64, restoreRows, restoreSummary, sizeLabel, BACKUP_EXT } from "./privacyModel";

export function downloadBytes(name: string, bytes: Uint8Array, mime = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.style.display = "none";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

type SecretKind = "passphrase" | "recovery";

export function BackupSection() {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | undefined>();
  const [restoring, setRestoring] = useState(false);
  return (
    <SettingGroup id="backup" title="Backup and restore" sub="One encrypted file you can keep anywhere and bring back on this or another computer.">
      <Setting id="backup-make" title="Make a backup" sub="Saves your chats, memory, terminal text, history, activity and vault."
        help={<>You can also run <code>mini backup</code> and <code>mini restore</code> in a terminal. Mini asks you to approve them here.</>}
        control={<Button onClick={() => { setDone(undefined); setOpen(true); }}>Make a backup</Button>} />
      <Setting id="backup-restore" title="Restore from a backup" sub="Adds a backup's data to this computer without overwriting anything."
        control={<Button onClick={() => { setDone(undefined); setRestoring(true); }}>Restore from a backup</Button>} />
      {done && <div role="status" style={{ fontSize: textPx(12.5), padding: "0 0 var(--sp-3)" }}>{done}</div>}
      {open && <MakeBackup onClose={() => setOpen(false)} onDone={(m) => { setOpen(false); setDone(m); }} />}
      {restoring && <RestoreBackup onClose={() => setRestoring(false)} onDone={(m) => { setRestoring(false); setDone(m); }} />}
    </SettingGroup>
  );
}

function MakeBackup({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [kind, setKind] = useState<SecretKind>("passphrase");
  const [p, setP] = useState(""); const [p2, setP2] = useState(""); const [rk, setRk] = useState("");
  const [vault, setVault] = useState(true);
  const act = useAction();
  const problem = kind === "passphrase" ? backupSecretProblem(p, p2) : rk.trim() ? undefined : "Enter your recovery key.";
  const go = async () => {
    if (problem) return;
    const r = await act.run(() => api.dpBackup({ ...(kind === "passphrase" ? { passphrase: p } : { recoveryKey: rk }), includeVault: vault }));
    setP(""); setP2(""); setRk("");
    if (!r) return;
    downloadBytes(backupFileName(), base64ToBytes(r.file));
    onDone(`Saved ${backupFileName()} (${sizeLabel(r.bytes)}). Keep your ${kind === "passphrase" ? "passphrase" : "recovery key"} safe: without it the backup cannot be opened.`);
  };
  return (
    <Dialog title="Make a backup" sub="The file is encrypted. Only the passphrase or recovery key you use here opens it." width={520} onClose={onClose}
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={act.busy || !!problem} onClick={() => void go()}>{act.busy ? "Working…" : "Make backup"}</Button></>}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
        <Segmented<SecretKind> kind="choice" label="Seal the backup with" value={kind} onChange={setKind} items={[{ value: "passphrase", label: "A passphrase" }, { value: "recovery", label: "My recovery key" }]} />
        {kind === "passphrase" ? (
          <>
            <Field label="Backup passphrase" type="password" value={p} onInput={setP} autoFocus />
            <Field label="Repeat passphrase" type="password" value={p2} onInput={setP2} onEnter={() => void go()} error={p2 ? problem : undefined} hint="Mini cannot recover this passphrase. Write it down." />
          </>
        ) : (
          <Field label="Recovery key" value={rk} onInput={setRk} mono placeholder="XXXX-XXXX-XXXX-..." onEnter={() => void go()} autoFocus hint="The key from your saved sheet. Capitals, dashes and spaces do not matter." />
        )}
        <Checkbox checked={vault} onChange={setVault} label="Include my vault (passwords, one-time codes, API keys)" sub="They stay encrypted inside the file." />
        <ErrorNote error={act.error} />
      </div>
    </Dialog>
  );
}

function RestoreBackup({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [file, setFile] = useState<{ name: string; b64: string } | undefined>();
  const [info, setInfo] = useState<BackupInfo | undefined>();
  const [secret, setSecret] = useState("");
  const [report, setReport] = useState<RestoreReport | undefined>();
  const act = useAction();
  const pick = async (f: File | undefined) => {
    setInfo(undefined); setFile(undefined); setReport(undefined);
    if (!f) return;
    const b64 = bytesToBase64(new Uint8Array(await f.arrayBuffer()));
    const i = await act.run(() => api.dpBackupInspect(b64));
    if (i) { setFile({ name: f.name, b64 }); setInfo(i); }
  };
  const go = async () => {
    if (!file || !info || !secret.trim()) return;
    const body = info.wrap === "recovery" ? { recoveryKey: secret } : { passphrase: secret };
    const r = await act.run(() => api.dpRestore(file.b64, body));
    setSecret("");
    if (r) { setReport(r.restored); onDone(restoreSummary(r.restored)); }
  };
  return (
    <Dialog title="Restore from a backup" sub={`Adds the backup's data to this computer. Nothing here is overwritten or deleted.`} width={520} onClose={onClose}
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={act.busy || !info || !secret.trim()} onClick={() => void go()}>{act.busy ? "Working…" : "Restore"}</Button></>}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
        <div>
          <label class="lbl" for="mini-restore-file">Backup file ({BACKUP_EXT})</label>
          <FilePicker ariaLabel={`Backup file (${BACKUP_EXT})`} accept={BACKUP_EXT} fileNames={file ? [file.name] : []} onFiles={(fs) => void pick(fs[0])} />
        </div>
        {info && file && (
          <>
            <div class="muted" style={{ fontSize: textPx(12.5) }}>{file.name}: made {new Date(info.createdAt).toLocaleString()} by {info.producer}. {backupNeeds(info)}</div>
            {info.wrap === "recovery"
              ? <Field label="Recovery key" value={secret} onInput={setSecret} mono placeholder="XXXX-XXXX-XXXX-..." onEnter={() => void go()} autoFocus />
              : <Field label="Backup passphrase" type="password" value={secret} onInput={setSecret} onEnter={() => void go()} autoFocus />}
          </>
        )}
        {report && <div role="status" style={{ fontSize: textPx(12.5) }}>{restoreSummary(report)}</div>}
        {report && <KV rows={restoreRows(report).map((r) => [r.label, <span>{r.detail} <Pill kind={r.label === "Added" && r.count !== "0" ? "ok" : "neutral"}>{r.count}</Pill></span>])} />}
        {report && <div class="muted" style={{ fontSize: textPx(12.5) }}>Restore adds, never overwrites.</div>}
        <ErrorNote error={act.error} />
      </div>
    </Dialog>
  );
}
