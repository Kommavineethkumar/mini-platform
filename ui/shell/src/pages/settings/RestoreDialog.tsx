// Restore from a backup, in two steps: choose the file and open it, then tick what comes back. The first step only counts;
// nothing is written before the person presses Restore. The secret stays in this dialog, because the host opens the file
// again for the restore and keeps neither.
import { useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, FilePicker, Radio, textPx } from "@mini/kit";
import { api, type BackupInfo, type BackupSecret, type RestorePreview } from "../../api/client";
import { useAction } from "../common/hooks";
import { dayAndTime, differWords, restoreChoice, restoreLines, restoreSummary, restoreTotals, type WhenDifferent } from "./backupModel";
import { BACKUP_EXT, backupNeeds, bytesToBase64 } from "./privacyModel";

/** How many lines show before "Show all": a long list of apps is mostly small ones. */
const LINES = 8;
const small = { fontSize: textPx(12.5), lineHeight: 1.5 };
const column = { display: "flex", flexDirection: "column", gap: "var(--sp-25)" } as const;
/** The host found the restore too large to keep a way back (`mini_store::restore_undo`). */
const tooLarge = (e: unknown) => ((e as { detail?: { reason?: string } } | undefined)?.detail?.reason === "no_way_back");

export function RestoreDialog({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [file, setFile] = useState<{ name: string; b64: string } | undefined>();
  const [info, setInfo] = useState<BackupInfo | undefined>();
  const [typed, setTyped] = useState("");
  const [seen, setSeen] = useState<RestorePreview | undefined>();
  const act = useAction();
  const secret: BackupSecret = info?.wrap === "recovery" ? { recoveryKey: typed } : { passphrase: typed };
  const pick = async (f: File | undefined) => {
    setInfo(undefined); setFile(undefined);
    if (!f) return;
    const i = await act.run(async () => {
      const b64 = bytesToBase64(new Uint8Array(await f.arrayBuffer()));
      const header = await api.dpBackupInspect(b64);
      setFile({ name: f.name, b64 });
      return header;
    });
    if (i) setInfo(i);
  };
  const look = async () => {
    if (!file || !info || !typed.trim() || act.busy) return;
    const p = await act.run(() => api.dpRestorePreview(file.b64, secret));
    if (p) setSeen(p);
  };
  if (seen && file) return <ChooseWhat seen={seen} file={file} secret={secret} onBack={() => setSeen(undefined)} onClose={onClose} onDone={onDone} />;
  return (
    <Dialog title="Restore from a backup" sub="First look inside. Nothing changes until you choose what comes back." width={520} onClose={onClose}
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={act.busy || !info || !typed.trim()} onClick={() => void look()}>{act.busy ? "Working…" : "See what is inside"}</Button></>}>
      <div style={column}>
        <div>
          <label class="lbl" for="mini-restore-file">Backup file ({BACKUP_EXT})</label>
          <FilePicker ariaLabel={`Backup file (${BACKUP_EXT})`} accept={BACKUP_EXT} fileNames={file ? [file.name] : []} onFiles={(fs) => void pick(fs[0])} />
        </div>
        {info && file && (
          <>
            <div class="muted" style={small}>Made {dayAndTime(info.createdAt)} by {info.producer}. {backupNeeds(info)}</div>
            {info.wrap === "recovery"
              ? <Field label="Recovery key" value={typed} onInput={setTyped} mono placeholder="XXXX-XXXX-XXXX-..." onEnter={() => void look()} autoFocus />
              : <Field label="Backup passphrase" type="password" value={typed} onInput={setTyped} onEnter={() => void look()} autoFocus />}
          </>
        )}
        <ErrorNote error={act.error} />
      </div>
    </Dialog>
  );
}

function ChooseWhat({ seen, file, secret, onBack, onClose, onDone }: { seen: RestorePreview; file: { name: string; b64: string }; secret: BackupSecret; onBack: () => void; onClose: () => void; onDone: (msg: string) => void }) {
  const { lines, sameHere } = restoreLines(seen);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(lines.filter((l) => !l.disabled).map((l) => l.id)));
  const [all, setAll] = useState(lines.length <= LINES);
  const [differ, setDiffer] = useState<WhenDifferent>("keep");
  const [refused, setRefused] = useState(false);
  const [goOn, setGoOn] = useState(false);
  const act = useAction();
  const totals = restoreTotals(lines, ticked);
  const words = differWords(totals);
  const differs = totals.backupNewer + totals.hereNewer;
  // The preview's answer is for everything in the file; the host decides for what is really chosen.
  const noWayBack = refused || (lines.every((l) => ticked.has(l.id)) && !seen.wayBack[differs ? differ : "keep"]);
  const nothing = totals.add === 0 && (differ === "keep" || totals.backupNewer === 0);
  const tick = (id: string, on: boolean) => { const next = new Set(ticked); if (on) next.add(id); else next.delete(id); setTicked(next); setRefused(false); };
  const go = async () => {
    const r = await act.run(() => api.dpRestore(file.b64, secret, restoreChoice(lines, ticked, differs ? differ : "keep", noWayBack && goOn)).catch((e: unknown) => { if (tooLarge(e)) setRefused(true); throw e; }));
    if (r) onDone(restoreSummary(r.restored));
  };
  return (
    <Dialog title="Choose what comes back" sub={`${file.name}${seen.madeAt ? `, made ${dayAndTime(seen.madeAt)}` : ""}`} width={520} onClose={onClose}
      footer={<><Button kind="ghost" disabled={act.busy} onClick={onBack}>Back</Button><Button kind="primary" disabled={act.busy || nothing || (noWayBack && !goOn)} onClick={() => void go()}>{act.busy ? "Working…" : "Restore"}</Button></>}>
      <div style={{ ...column, gap: "var(--sp-35)" }}>
        {lines.length > 0 ? (
          <fieldset aria-label="What comes back" style={{ ...column, gap: "var(--sp-2)", border: 0, margin: 0, padding: 0, minWidth: 0 }}>
            {(all ? lines : lines.slice(0, LINES)).map((l) => (
              <Checkbox key={l.id} checked={ticked.has(l.id)} disabled={l.disabled} onChange={(on) => tick(l.id, on)} label={l.name} sub={l.note} />
            ))}
            {!all && <div><Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show all {lines.length}</Button></div>}
          </fieldset>
        ) : <div style={{ fontSize: "var(--fs-body)" }}>Everything in this backup is here already, so there is nothing to bring back.</div>}
        {lines.length > 0 && sameHere > 0 && <div class="muted" style={small}>{sameHere === 1 ? "1 more part of the backup is" : `${sameHere} more parts of the backup are`} here already, the same as in the file.</div>}
        {seen.leftOut.length > 0 && (
          <div style={small}>
            <b>Cannot come back now</b>
            <ul style={{ margin: "var(--sp-1) 0 0", paddingLeft: 18 }}>{seen.leftOut.map((l) => <li key={l.id}>{l.why}</li>)}</ul>
          </div>
        )}
        {differs > 0 && (
          <div role="radiogroup" aria-labelledby="mini-restore-differ" style={{ ...column, gap: "var(--sp-2)" }}>
            <b id="mini-restore-differ" style={{ fontSize: "var(--fs-body)" }}>{differs === 1 ? "1 entry is different here" : `${differs.toLocaleString("en-US")} entries are different here`}</b>
            <Radio name="mini-restore-differ" checked={differ === "keep"} onChange={() => setDiffer("keep")} label="Keep what is here" sub={words.keep} />
            <Radio name="mini-restore-differ" checked={differ === "newer"} onChange={() => { setDiffer("newer"); setRefused(false); }} label="Use the newer one" sub={words.newer} />
          </div>
        )}
        {noWayBack
          ? <Checkbox checked={goOn} onChange={setGoOn} label="Restore without a way back" sub="This restore changes too much for Mini to undo it later. Choose less, or tick this to go on." />
          : lines.length > 0 && <div class="muted" style={small}>You can undo this for {seen.wayBack.days} days.</div>}
        <ErrorNote error={refused ? undefined : act.error} />
      </div>
    </Dialog>
  );
}
