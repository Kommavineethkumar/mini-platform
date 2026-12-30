// Settings, Privacy and data: encrypted backup and restore (DP8). The file is sealed with a passphrase chosen here or
// with the recovery key; Mini never stores either. A restore looks inside first, brings back only what is ticked, leaves
// what is here as it is unless the person asks for the newer copy, and can be undone (RestoreDialog.tsx).
import { useEffect, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Icon, Segmented } from "@mini/kit";
import { api, type AutoBackupStatus, type MissingApp, type RestoreUndoInfo } from "../../api/client";
import { contexts, eventTaps, switchContext } from "../../state/store";
import { broughtBackup, takeBackup } from "../../state/broughtBackup";
import { useAction, useLoad } from "../common/hooks";
import { ConfirmDialog } from "../common/ui";
import { Setting, SettingGroup } from "./SettingsUi";
import { AutoBackupDialog } from "./AutoBackupDialog";
import { KeptCopies } from "./KeptCopies";
import { RemovedApps } from "./RemovedApps";
import { autoBackupLine, BACKUP_HOLDS, BACKUP_LEAVES_OUT, lastBackupLine, needsSecret, olderLeftOutLine, picturesNote, undoLine, undoneLine, unreadableLine } from "./backupModel";
import { MissingApps } from "./MissingApps";
import { RestoreDialog } from "./RestoreDialog";
import { backupFileName, backupSecretProblem, base64ToBytes, sizeLabel } from "./privacyModel";

export function downloadBytes(name: string, bytes: Uint8Array, mime = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.style.display = "none";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Every Mini starts with a workspace called Personal, so the one a restore brings often has the name of one that is here. */
const switchName = (w: { id: string; name: string }) => (contexts.value?.local.some((l) => l.id !== w.id && l.name === w.name) ? `the restored ${w.name}` : w.name);

type SecretKind = "passphrase" | "recovery";

export function BackupSection() {
  const st = useLoad(() => api.dpBackupStatus(), []);
  const [open, setOpen] = useState<"make" | "restore" | "undo" | undefined>();
  const [given, setGiven] = useState<File | undefined>();
  const [done, setDone] = useState<{ text: string; workspaces: { id: string; name: string }[]; missing: MissingApp[] } | undefined>();
  const start = (what: "make" | "restore" | "undo") => { setDone(undefined); setOpen(what); };
  const finish = (text: string, workspaces: { id: string; name: string }[] = [], missing: MissingApp[] = []) => { setOpen(undefined); setGiven(undefined); setDone({ text, workspaces, missing }); void st.reload(); };
  const undo = st.data?.undo;
  // A backup from "Bring something in" opens here.
  const waiting = broughtBackup.value;
  useEffect(() => { const file = waiting && takeBackup(); if (file) { setGiven(file); start("restore"); } }, [waiting]);
  return (
    <SettingGroup id="backup" title="Backup and restore" sub="One encrypted file you can keep anywhere and bring back on this or another computer.">
      <Setting id="backup-make" title="Make a backup" what={BACKUP_HOLDS} sub={st.data && lastBackupLine(st.data.lastAt, Date.now())}
        help={<>Not in the file: {BACKUP_LEAVES_OUT.charAt(0).toLowerCase() + BACKUP_LEAVES_OUT.slice(1)} You can also run <code>mini backup</code> and <code>mini restore</code> in a terminal. Mini asks you to approve them here.</>}
        control={<Button onClick={() => start("make")}>Make a backup</Button>} />
      <AutoBackup onChange={() => void st.reload()} />
      <Setting id="backup-restore" title="Restore from a backup" sub="Look inside a backup and choose what comes back. What is here stays, and you can undo it."
        control={<Button onClick={() => start("restore")}>Restore from a backup</Button>} />
      {undo && <Setting id="backup-undo" title="Last restore" sub={undoLine(undo)} control={<Button onClick={() => start("undo")}>Undo the restore</Button>} />}
      <KeptCopies />
      <RemovedApps />
      {done && (
        <div role="status" style={{ fontSize: "var(--fs-sm)", padding: "0 0 var(--sp-3)" }}>
          {done.text}
          {done.workspaces.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
              {done.workspaces.map((w) => <Button key={w.id} size="sm" onClick={() => void switchContext({ workspace: w.id })}>Switch to {switchName(w)}</Button>)}
            </div>
          )}
          {done.missing.length > 0 && <div style={{ marginTop: "var(--sp-2)" }}><MissingApps missing={done.missing} /></div>}
        </div>
      )}
      {open === "make" && <MakeBackup onClose={() => setOpen(undefined)} onDone={finish} />}
      {open === "restore" && <RestoreDialog given={given} onClose={() => { setOpen(undefined); setGiven(undefined); }} onDone={finish} />}
      {open === "undo" && undo && <UndoRestore undo={undo} onClose={() => { setOpen(undefined); void st.reload(); }} onDone={finish} />}
    </SettingGroup>
  );
}

/** The row for backups Mini makes by itself. An older Mini on the other end of a connection has none, and then there is no row. */
function AutoBackup({ onChange }: { onChange: () => void }) {
  const st = useLoad(() => api.dpAutoBackup(), []);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState<AutoBackupStatus | undefined>();
  const act = useAction();
  const reload = () => { setNow(undefined); void st.reload(); onChange(); };
  // A backup made while this page is open shows at once.
  useEffect(() => {
    const tap = (ev: { type: string }) => { if (ev.type === "backup.auto.changed") reload(); };
    eventTaps.add(tap);
    return () => { eventTaps.delete(tap); };
  }, []);
  const s = now ?? st.data;
  if (!s || s.locked) return null;
  const again = async () => { const r = await act.run(() => api.dpAutoBackupRun()); if (r) { setNow(r); onChange(); } };
  const retry = s.on && s.canChange && s.problem && !needsSecret(s);
  return (
    <>
      <Setting id="backup-auto" title="Back up automatically"
        what={s.on && s.problem ? <span role="status" style={{ display: "flex", gap: "var(--sp-15)", alignItems: "flex-start" }}>{!act.busy && <span style={{ color: "var(--warn-ink)", display: "flex", paddingTop: "var(--sp-05)" }}><Icon name="warn" size={13} /></span>}<span>{act.busy ? "Trying again." : s.problem.message}</span></span> : undefined}
        sub={<>{autoBackupLine(s, Date.now())}{!s.canChange && " You can set this up in Mini on that computer."}{act.error && <ErrorNote error={act.error} />}</>}
        control={s.canChange ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", justifyContent: "flex-end" }}>
            {retry && <Button disabled={act.busy} onClick={() => void again()}>{act.busy ? "Working…" : "Try again"}</Button>}
            <Button onClick={() => setOpen(true)}>{s.on ? "Change" : "Set up"}</Button>
          </div>
        ) : undefined} />
      {open && <AutoBackupDialog status={s} onClose={() => { setOpen(false); reload(); }} onDone={(r) => { setOpen(false); setNow(r); onChange(); }} />}
    </>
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
  const [vault, setVault] = useState(true), [pictures, setPictures] = useState(true);
  // Counted when the window opens; a Mini that does not say has none in its backups.
  const holds = useLoad(() => api.dpBackupContents().catch(() => undefined), []).data?.pictures;
  const act = useAction();
  const problem = kind === "passphrase" ? backupSecretProblem(p, p2) : rk.trim() ? undefined : "Enter your recovery key.";
  const go = async () => {
    if (problem) return;
    const r = await act.run(() => api.dpBackup({ ...(kind === "passphrase" ? { passphrase: p } : { recoveryKey: rk }), includeVault: vault, ...(pictures ? {} : { includePictures: false }) }));
    setP(""); setP2(""); setRk("");
    if (!r) return;
    downloadBytes(backupFileName(), base64ToBytes(r.file));
    const missing = [olderLeftOutLine(r.olderLeftOut), unreadableLine(r.unreadable)].filter(Boolean).join(" ");
    onDone(`Your backup is ready: ${backupFileName()} (${sizeLabel(r.bytes)}). Check that it is where you save files. Keep your ${kind === "passphrase" ? "passphrase" : "recovery key"} safe: without it the backup cannot be opened.${missing ? ` ${missing}` : ""}`);
  };
  return (
    <Dialog title="Make a backup" sub="The file is encrypted. Only the passphrase or recovery key you use here opens it." width={520} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={act.busy || !!problem} onClick={() => void go()}>{act.busy ? "Working…" : "Make backup"}</Button></>}>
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
        {holds && holds.count > 0 && <Checkbox checked={pictures} onChange={setPictures} label="Include the pictures in your notes" sub={picturesNote(holds)} />}
        <div class="muted" style={{ fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" }}><b>Not in the file:</b> {BACKUP_LEAVES_OUT}</div>
        <ErrorNote error={act.error} />
      </div>
    </Dialog>
  );
}
