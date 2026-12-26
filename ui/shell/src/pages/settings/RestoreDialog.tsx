// Restore from a backup, in two steps: choose the file and open it, then tick what comes back. The first step only counts;
// nothing is written before the person presses Restore. The secret stays in this dialog, because the host opens the file
// again for the restore and keeps neither.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, FilePicker, Radio } from "@mini/kit";
import { api, type BackupInfo, type BackupSecret, type MissingApp, type RestoreInto, type RestorePreview } from "../../api/client";
import { useAction } from "../common/hooks";
import { dayAndTime, differWords, restoreChoice, restoredWorkspaces, restoreLines, restoreSummary, restoreTotals, workspaceLine, type WhenDifferent } from "./backupModel";
import { BACKUP_EXT, backupFileProblem, backupNeeds, bytesToBase64 } from "./privacyModel";

/** How many lines show before "Show all": a long list of apps is mostly small ones. */
const LINES = 8;
const small = { fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" };
const column = { display: "flex", flexDirection: "column", gap: "var(--sp-25)" } as const;
/** The host found the restore too large to keep a way back (`mini_store::restore_undo`). */
const tooLarge = (e: unknown) => ((e as { detail?: { reason?: string } } | undefined)?.detail?.reason === "no_way_back");

export function RestoreDialog({ onClose, onDone, given }: { /** A file chosen in "Bring something in". */ given?: File; onClose: () => void; onDone: (msg: string, workspaces?: { id: string; name: string }[], missing?: MissingApp[]) => void }) {
  const [file, setFile] = useState<{ name: string; b64: string } | undefined>();
  const [info, setInfo] = useState<BackupInfo | undefined>();
  const [typed, setTyped] = useState("");
  const [seen, setSeen] = useState<RestorePreview | undefined>();
  const act = useAction();
  const choice = useChoice(seen);
  // Both steps are one dialog, so closing it gives the focus back to the button that opened it. What had the focus goes away
  // between the steps; the first box gets it, never the button that restores.
  const body = useRef<HTMLDivElement>(null);
  const opened = !!seen;
  useEffect(() => { if (opened) (body.current?.querySelector<HTMLElement>("input:not(:disabled)") ?? body.current)?.focus(); }, [opened]);
  const secret: BackupSecret = info?.wrap === "recovery" ? { recoveryKey: typed } : { passphrase: typed };
  const pick = async (f: File | undefined) => {
    setInfo(undefined); setFile(undefined);
    if (!f) return;
    const i = await act.run(async () => {
      const refused = backupFileProblem(f.size);
      if (refused) throw new Error(refused);
      const b64 = bytesToBase64(new Uint8Array(await f.arrayBuffer()));
      const header = await api.dpBackupInspect(b64);
      setFile({ name: f.name, b64 });
      return header;
    });
    if (i) setInfo(i);
  };
  useEffect(() => { if (given) void pick(given); }, [given]);
  // Where the backup's workspace goes changes what is new here and what differs, so the host counts again.
  const look = async (into?: RestoreInto) => {
    if (!file || !info || !typed.trim() || act.busy) return;
    const p = await act.run(() => api.dpRestorePreview(file.b64, secret, into));
    if (p) { choice.reset(p); setSeen(p); }
  };
  const restore = async () => {
    if (!file) return;
    const r = await act.run(() => api.dpRestore(file.b64, secret, choice.send()).catch((e: unknown) => { if (tooLarge(e)) choice.refuse(); throw e; }));
    if (r) onDone(restoreSummary(r.restored), restoredWorkspaces(r.restored), r.restored.missingApps ?? []);
  };
  if (seen) return (
    <Dialog title="Choose what comes back" sub={`${file?.name ?? "Backup"}${seen.madeAt ? `, made ${dayAndTime(seen.madeAt)}` : ""}`} width={520} onClose={onClose}
      footer={<><Button key="back" kind="ghost" disabled={act.busy} onClick={() => { act.setError(undefined); setSeen(undefined); }}>Back</Button><Button key="restore" kind="primary" disabled={act.busy || !choice.ready} onClick={() => void restore()}>{act.busy ? "Working…" : "Restore"}</Button></>}>
      <div key="choose" ref={body} tabIndex={-1} style={{ ...column, gap: "var(--sp-35)" }}>
        {seen.place && <Place place={seen.place} busy={act.busy} onChoose={(into) => void look(into)} />}
        <Choices seen={seen} choice={choice} />
        <ErrorNote error={choice.refused ? undefined : act.error} />
      </div>
    </Dialog>
  );
  return (
    <Dialog title="Restore from a backup" sub="First look inside. Nothing changes until you choose what comes back." width={520} onClose={onClose}
      footer={<><Button key="cancel" kind="ghost" onClick={onClose}>Cancel</Button><Button key="look" kind="primary" disabled={act.busy || !info || !typed.trim()} onClick={() => void look()}>{act.busy ? "Working…" : "See what is inside"}</Button></>}>
      <div key="open" style={column}>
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

/** One workspace or two: every Mini starts with one called Personal, and the backup's can come into the one that is here. */
function Place({ place, busy, onChoose }: { place: NonNullable<RestorePreview["place"]>; busy: boolean; onChoose: (into: RestoreInto) => void }) {
  // On a Mini in use the host only finds "here" best when this backup went there before.
  const again = place.best === "here" && !place.untouched;
  return (
    <div role="radiogroup" aria-labelledby="mini-restore-place" style={{ ...column, gap: "var(--sp-2)" }}>
      <b id="mini-restore-place" style={{ fontSize: "var(--fs-body)" }}>Where it goes</b>
      <Radio name="mini-restore-place" checked={place.into === "here"} onChange={() => { if (!busy) onChoose("here"); }} label={`Into ${place.to}, ${again ? "where this backup went before" : "the workspace you are in"}`} sub={place.untouched ? "Best on a new Mini: it looks like your old one." : "It joins what is there already."} />
      <Radio name="mini-restore-place" checked={place.into === "own"} onChange={() => { if (!busy) onChoose("own"); }} label="Into a workspace of its own" sub="You switch between the two at the top of the sidebar." />
    </div>
  );
}

/** What the person has chosen in the second step. */
function useChoice(seen: RestorePreview | undefined) {
  const { lines, sameHere } = useMemo(() => (seen ? restoreLines(seen) : { lines: [], sameHere: 0 }), [seen]);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [differ, setDiffer] = useState<WhenDifferent>("keep");
  const [refused, setRefused] = useState(false);
  const [goOn, setGoOn] = useState(false);
  const totals = restoreTotals(lines, ticked);
  const differs = totals.backupNewer + totals.hereNewer;
  const wins: WhenDifferent = differs > 0 ? differ : "keep";
  // The look inside answers for everything in the file; for less than that the host decides when it restores.
  const noWayBack = refused || (!!seen && lines.every((l) => ticked.has(l.id) || l.disabled) && !seen.wayBack[wins]);
  const something = totals.add > 0 || (wins === "newer" && totals.backupNewer > 0);
  return {
    lines, sameHere, ticked, differ, differs, words: differWords(totals), noWayBack, refused, goOn, setGoOn,
    ready: something && (!noWayBack || goOn),
    reset: (p: RestorePreview) => { setTicked(new Set(restoreLines(p).lines.filter((l) => !l.disabled).map((l) => l.id))); setDiffer("keep"); setRefused(false); setGoOn(false); },
    tick: (id: string, on: boolean) => { const next = new Set(ticked); if (on) next.add(id); else next.delete(id); setTicked(next); setRefused(false); },
    choose: (d: WhenDifferent) => { setDiffer(d); setRefused(false); },
    refuse: () => setRefused(true),
    send: () => restoreChoice(lines, ticked, wins, noWayBack && goOn, seen?.place?.into),
  };
}

function Choices({ seen, choice: c }: { seen: RestorePreview; choice: ReturnType<typeof useChoice> }) {
  const [all, setAll] = useState(false);
  const shown = all || c.lines.length <= LINES ? c.lines : c.lines.slice(0, LINES);
  // With less than everything chosen, only the workspaces the chosen data is in come along.
  const some = c.lines.some((l) => !l.disabled && !c.ticked.has(l.id));
  const missing = seen.missingApps?.length ?? 0;
  const places = seen.workspaces.names?.length ? (some ? "What you choose comes back in the workspace it was in." : workspaceLine(seen.workspaces)) : undefined;
  return (
    <>
      {c.lines.length > 0 ? (
        <fieldset aria-label="What comes back" style={{ ...column, gap: "var(--sp-2)", border: 0, margin: 0, padding: 0, minWidth: 0 }}>
          {shown.map((l) => <Checkbox key={l.id} checked={c.ticked.has(l.id)} disabled={l.disabled} onChange={(on) => c.tick(l.id, on)} label={l.name} sub={l.note} />)}
          {shown.length < c.lines.length && <div><Button size="sm" kind="ghost" style={{ marginInlineStart: "calc(-1 * var(--sp-2))" }} onClick={() => setAll(true)}>Show all {c.lines.length}</Button></div>}
        </fieldset>
      ) : <div style={{ fontSize: "var(--fs-body)" }}>{seen.leftOut.length > 0 ? "Everything else in this backup is here already." : "Everything in this backup is here already, so there is nothing to bring back."}</div>}
      {c.lines.length > 0 && c.sameHere > 0 && <div class="muted" style={small}>{c.sameHere === 1 ? "1 more part of the backup is" : `${c.sameHere} more parts of the backup are`} here already, the same as in the file.</div>}
      {seen.leftOut.length > 0 && (
        <div style={small}>
          <b>Cannot come back now</b>
          <ul style={{ margin: "var(--sp-1) 0 0", paddingLeft: "var(--sp-4)" }}>{seen.leftOut.map((l) => <li key={l.id}>{l.why}</li>)}</ul>
        </div>
      )}
      {c.differs > 0 && (
        <div role="radiogroup" aria-labelledby="mini-restore-differ" style={{ ...column, gap: "var(--sp-2)" }}>
          <b id="mini-restore-differ" style={{ fontSize: "var(--fs-body)" }}>{c.differs === 1 ? "1 entry is different here" : `${c.differs.toLocaleString("en-US")} entries are different here`}</b>
          <Radio name="mini-restore-differ" checked={c.differ === "keep"} onChange={() => c.choose("keep")} label="Keep what is here" sub={c.words.keep} />
          <Radio name="mini-restore-differ" checked={c.differ === "newer"} onChange={() => c.choose("newer")} label="Use the newer one" sub={c.words.newer} />
        </div>
      )}
      {c.noWayBack && <Checkbox checked={c.goOn} onChange={c.setGoOn} label="Restore without a way back" sub="This restore changes too much for Mini to undo it later. Choose less, or tick this to go on." />}
      {c.lines.length > 0 && <div class="muted" style={small}>{[places, missing > 0 && `${missing === 1 ? "1 app of the backup is" : `${missing} apps of the backup are`} not here. You can add ${missing === 1 ? "it" : "them"} right after.`, !c.noWayBack && `You can undo this for ${seen.wayBack.days} days.`].filter(Boolean).join(" ")}</div>}
    </>
  );
}
