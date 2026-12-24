// Back up automatically: how often, where to, and what opens the files. The recovery key or passphrase typed here goes to the
// host once; it makes the key of these backups from it, keeps only that, and never sends it back (docs/design/data-protection.md
// § 9). So a change of anything else asks for no secret again.
import { useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Segmented, Select, textPx, tidyPath } from "@mini/kit";
import { api, type AutoBackupStatus, type BackupEvery } from "../../api/client";
import { pathExample, typedPath } from "../../state/typedPath";
import { useAction } from "../common/hooks";
import { needsSecret } from "./backupModel";
import { backupSecretProblem } from "./privacyModel";
import { MoreOptions } from "./SettingsUi";
import { folderError } from "./workspacesLogic";

type Kind = "recovery" | "passphrase";
const KEEP = [3, 7, 14, 30];
const note = { fontSize: textPx(12.5), lineHeight: 1.5 };
/** The host's word for what is wrong with the folder, when it is about the folder. */
const aboutFolder = (e: unknown): string | undefined => {
  const { detail, message } = (e ?? {}) as { detail?: { reason?: string }; message?: string };
  return detail?.reason?.startsWith("folder_") ? message : undefined;
};

export function AutoBackupDialog({ status: s, onClose, onDone }: { status: AutoBackupStatus; onClose: () => void; onDone: (s: AutoBackupStatus) => void }) {
  const [every, setEvery] = useState<BackupEvery>(s.every);
  const [folder, setFolder] = useState(tidyPath(s.folder ?? ""));
  const [folderBad, setFolderBad] = useState<string | undefined>();
  const [vault, setVault] = useState(s.includeVault);
  const [keep, setKeep] = useState(s.keep);
  const has = s.on && s.opensWith !== null && !needsSecret(s);
  const [asking, setAsking] = useState(!has);
  const [kind, setKind] = useState<Kind>(s.opensWith ?? "recovery");
  const [rk, setRk] = useState(""); const [p, setP] = useState(""); const [p2, setP2] = useState("");
  const [step, setStep] = useState<"save" | "make" | undefined>();
  const act = useAction();
  const secretBad = !asking ? undefined : kind === "recovery" ? (rk.trim() ? undefined : "Enter your recovery key.") : backupSecretProblem(p, p2);
  const ready = !!folder.trim() && !secretBad;
  const send = async () => {
    if (!ready || act.busy) return;
    const bad = folderError(folder);
    setFolderBad(bad);
    if (bad) return;
    const r = await act.run(async () => {
      setStep("save");
      const secret = !asking ? {} : kind === "recovery" ? { recoveryKey: rk } : { passphrase: p };
      const saved = await api.dpAutoBackupSet({ on: true, every, folder: folder.trim(), keep, includeVault: vault, ...secret }).catch((e: unknown) => { setFolderBad(aboutFolder(e)); throw e; });
      // The first one now, so that a folder that does not work is found out here and not tomorrow.
      if (saved.on && (!s.on || !saved.last || s.problem)) { setStep("make"); return api.dpAutoBackupRun(); }
      return saved;
    });
    setStep(undefined);
    if (r) { setRk(""); setP(""); setP2(""); onDone(r); }
  };
  const off = async () => { const r = await act.run(() => api.dpAutoBackupSet({ on: false })); if (r) onDone(r); };
  return (
    <Dialog title="Back up automatically" sub="Mini saves an encrypted file in your folder, also when no window is open." width={520} onClose={onClose}
      footer={<>
        {s.on && <Button kind="ghost" disabled={act.busy} onClick={() => void off()}>Turn off</Button>}
        <span style={{ flex: 1 }} />
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" disabled={act.busy || !ready} onClick={() => void send()}>{step === "make" ? "Making a backup…" : act.busy ? "Working…" : s.on ? "Save" : "Turn on"}</Button>
      </>}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
        <div>
          <div class="lbl">How often</div>
          <Segmented<BackupEvery> kind="choice" label="How often" value={every} onChange={setEvery} items={[{ value: "day", label: "Every day" }, { value: "week", label: "Every week" }]} />
        </div>
        <Field label="Folder" value={folder} onInput={(v) => { setFolder(typedPath(v)); setFolderBad(undefined); }} mono autoFocus={!s.on} error={folderBad} placeholder={pathExample("~/Backups")} onEnter={() => void send()}
          hint="A folder that exists. Best on another disk, or one that is copied to your other devices." />
        {asking ? (
          <>
            <div>
              <div class="lbl">What opens the backups</div>
              <Segmented<Kind> kind="choice" label="What opens the backups" value={kind} onChange={setKind} items={[{ value: "recovery", label: "My recovery key" }, { value: "passphrase", label: "A passphrase" }]} />
            </div>
            {kind === "recovery"
              ? <Field label="Recovery key" value={rk} onInput={setRk} mono placeholder="XXXX-XXXX-XXXX-..." onEnter={() => void send()} hint="From your saved sheet. You enter it here once." />
              : <>
                <Field label="Backup passphrase" type="password" value={p} onInput={setP} />
                <Field label="Repeat passphrase" type="password" value={p2} onInput={setP2} onEnter={() => void send()} error={p2 ? secretBad : undefined} />
              </>}
            <div class="muted" style={note}>{kind === "recovery"
              ? "Mini does not keep your recovery key. It makes a key from it that opens only these backups and keeps that, encrypted, so it can make them on its own. On a new computer you need your recovery key."
              : "Mini does not keep your passphrase. It makes a key from it that opens only these backups and keeps that, encrypted, so it can make them on its own. Write the passphrase down: on a new computer you need it."}</div>
          </>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-2)" }}>
            <span style={{ ...note, flex: "1 1 220px" }}>The backups open with {s.opensWith === "recovery" ? "your recovery key" : "the passphrase you chose for them"}.</span>
            <Button size="sm" onClick={() => setAsking(true)}>Use another</Button>
          </div>
        )}
        <Checkbox checked={vault} onChange={setVault} label="Include my vault (passwords, one-time codes, API keys)" sub="Only when the vault is unlocked at that time. If it is locked, the backup is made without it." />
        <MoreOptions open={s.keep !== 7}>
          <div style={{ paddingTop: "var(--sp-2)" }}><Select label="How many to keep" value={String(keep)} onChange={(v) => setKeep(Number(v))} options={[...new Set([...KEEP, keep])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: n === 1 ? "The newest one" : `The newest ${n}` }))}
            hint="Mini removes only older backups it made itself, and only after a new one is saved and checked." /></div>
        </MoreOptions>
        <ErrorNote error={folderBad ? undefined : act.error} />
      </div>
    </Dialog>
  );
}
