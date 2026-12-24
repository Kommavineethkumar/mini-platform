// Settings, Privacy and data: encrypted backup and restore (DP8). The file is sealed with a passphrase chosen here or
// with the recovery key; Mini never stores either. A restore looks inside first, brings back only what is ticked, leaves
// what is here as it is unless the person asks for the newer copy, and can be undone (RestoreDialog.tsx).
import { useEffect, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Segmented } from "@mini/kit";
import { api, type RestoreUndoInfo } from "../../api/client";
import { broughtBackup, takeBackup } from "../../state/broughtBackup";
import { useAction, useLoad } from "../common/hooks";
import { ConfirmDialog } from "../common/ui";
import { Setting, SettingGroup } from "./SettingsUi";
import { BACKUP_HOLDS, BACKUP_LEAVES_OUT, lastBackupLine, olderLeftOutLine, undoLine, undoneLine } from "./backupModel";
import { RestoreDialog } from "./RestoreDialog";
import { backupFileName, backupSecretProblem, base64ToBytes, sizeLabel } from "./privacyModel";

export function downloadBytes(name: string, bytes: Uint8Array, mime = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.style.display = "none";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

type SecretKind = "passphrase" | "recovery";

export function BackupSection() {
  const st = useLoad(() => api.dpBackupStatus(), []);
  const [open, setOpen] = useState<"make" | "restore" | "undo" | undefined>();
  const [done, setDone] = useState<string | undefined>();
  const start = (what: "make" | "restore" | "undo") => { setDone(undefined); setOpen(what); };
  const finish = (message: string) => { setOpen(undefined); setDone(message); void st.reload(); };
  const undo = st.data?.undo;
  // A backup from "Bring something in" opens here.
  const [given, setGiven] = useState<File | undefined>();
  const waiting = broughtBackup.value;
  useEffect(() => { const file = waiting && takeBackup(); if (file) { setGiven(file); start("restore"); } }, [waiting]);
  return (
    <SettingGroup id="backup" title="Backup and restore" sub="One encrypted file you can keep anywhere and bring back on this or another computer.">
      <Setting id="backup-make" title="Make a backup" what={BACKUP_HOLDS} sub={st.data && lastBackupLine(st.data.lastAt, Date.now())}
        help={<>Not in the file: {BACKUP_LEAVES_OUT.charAt(0).toLowerCase() + BACKUP_LEAVES_OUT.slice(1)} You can also run <code>mini backup</code> and <code>mini restore</code> in a terminal. Mini asks you to approve them here.</>}
        control={<Button onClick={() => start("make")}>Make a backup</Button>} />
      <Setting id="backup-restore" title="Restore from a backup" sub="Look inside a backup and choose what comes back. What is here stays, and you can undo it."
        control={<Button onClick={() => start("restore")}>Restore from a backup</Button>} />
      {undo && <Setting id="backup-undo" title="Last restore" sub={undoLine(undo)} control={<Button onClick={() => start("undo")}>Undo the restore</Button>} />}
      {done && <div role="status" style={{ fontSize: "var(--fs-sm)", padding: "0 0 var(--sp-3)" }}>{done}</div>}
      {open === "make" && <MakeBackup onClose={() => setOpen(undefined)} onDone={finish} />}
      {open === "restore" && <RestoreDialog given={given} onClose={() => { setOpen(undefined); setGiven(undefined); }} onDone={finish} />}
      {open === "undo" && undo && <UndoRestore undo={undo} onClose={() => { setOpen(undefined); void st.reload(); }} onDone={finish} />}
    </SettingGroup>
  );
}

function UndoRestore({ undo, onClose, onDone }: { undo: RestoreUndoInfo; onClose: () => void; onDone: (msg: string) => void }) {
  const act = useAction();
  const go = async () => { const r = await act.run(() => api.dpRestoreUndo(undo.id)); if (r) onDone(undoneLine(r.undone)); };
  return (
    <ConfirmDialog title="Undo the restore?" confirm="Undo the restore" busy={act.busy} error={act.error} onConfirm={() => void go()} onClose={onClose}
      sub={undo.replaced > 0 ? "What it added is removed, and what it replaced comes back." : "What it added is removed."}>
      <div style={{ fontSize: "var(--fs-body)", lineHeight: "var(--lh)" }}>Anything you changed since then stays as it is now.</div>
    </ConfirmDialog>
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
    const older = olderLeftOutLine(r.olderLeftOut);
    onDone(`Saved ${backupFileName()} (${sizeLabel(r.bytes)}). Keep your ${kind === "passphrase" ? "passphrase" : "recovery key"} safe: without it the backup cannot be opened.${older ? ` ${older}` : ""}`);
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
        <div class="muted" style={{ fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" }}><b>Not in the file:</b> {BACKUP_LEAVES_OUT}</div>
        <ErrorNote error={act.error} />
      </div>
    </Dialog>
  );
}
