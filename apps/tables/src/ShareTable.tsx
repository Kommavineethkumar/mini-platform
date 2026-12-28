// "Share with <the workspace>…": what goes there, who sees it and what stays behind, before anything goes. Only the press of Share
// sends a table. The file it comes from is not touched, and nothing of it goes later.
import { BusyButton, Button, Dialog, Field } from "@mini/kit";
import { useMemo, useState } from "preact/hooks";
import type { OpenFile, SheetView } from "./desk";
import { layoutIn } from "./gridLook";
import { type Ready, toShare } from "./teamTables";
import { roomWords } from "./useTeamRoom";
import type { TeamTables } from "./useTeamTables";
import { TABLE } from "./views/look";
import { quoted } from "./views/saved";
import { count } from "./words";

export function ShareTable({ file, view, team, onDone, onClose }: { file: OpenFile; view: SheetView; team: TeamTables; onDone: (r: Ready) => void; onClose: () => void }) {
  const [name, setName] = useState(() => file.name.replace(/\.(csv|tsv|xlsx)$/i, "")), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const ready = useMemo(() => {
    const s = view.shown;
    return toShare({ name: file.name, columns: s.columns.map((c) => (c.unnamed ? "" : c.name)), rows: Array.from({ length: s.rows }, (_, r) => s.columns.map((_, c) => s.text(r, c))) }, team.me, Date.now());
  }, []);
  // What the file hides in Excel is a row or a column here like any other, so it goes too: said before the press.
  const hides = view.base.notes.some((n) => /hidden in the file/.test(n));
  // What this person hides in the table is a column of the copy too.
  const away = useMemo(() => { const { shown } = layoutIn(view.shown, view.look.sets[TABLE]), on = new Set(shown); return shown ? view.shown.columns.filter((_, c) => !on.has(c)).map((c) => c.name) : []; }, []);
  const no = "no" in ready ? ready.no : "", called = name.replace(/\s+/g, " ").trim();
  const go = async () => {
    if (busy || "no" in ready) return;
    if (!called) { setError("Give the table a name."); return; }
    const full: Ready = { ...ready, table: { ...ready.table, name: called.slice(0, 80), by: team.me, at: Date.now() } };
    setBusy(true);
    try { await team.share(full); onDone(full); onClose(); } catch (e) { setBusy(false); setError(`${roomWords(e)} The table was not shared.`); }
  };
  if ("no" in ready) return (
    <Dialog title={`Share with ${team.place}`} width={420} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}><p class="refused" role="alert">{no}</p></Dialog>
  );
  return (
    <Dialog title={`Share with ${team.place}`} width={440} typed={[name]} onClose={busy ? () => { /* it is on its way */ } : onClose}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Sharing…" onClick={() => void go()}>Share</BusyButton></>}>
      <p class="share-what" data-tells>A copy of this table goes to {team.place}: {count(ready.rows.length, "row")} in {count(ready.table.columns.length, "column")}. Everyone there can open it, and those who may make changes edit it together with you.</p>
      {hides && <p class="share-what" data-tells>Some of its rows or columns are hidden in Excel. They go along too.</p>}
      {away.length > 0 && <p class="share-what" data-tells>{away.length === 1 ? `The column ${quoted(away)} is hidden here. It goes along too.` : `The columns ${quoted(away)} are hidden here. They go along too.`}</p>}
      <Field label="Name for the team" value={name} onInput={(v) => { setName(v.slice(0, 80)); setError(""); }} onEnter={() => void go()} error={error || undefined} autoFocus />
      <p class="hint">Your file stays as it is. What you change in it later is not shared, and what the team changes does not come into it. The columns are fixed once shared; rows can come and go.{view.base.formulas || view.shown.columns.some((c) => c.work) ? " Formulas go along as the results they show now." : ""}</p>
    </Dialog>
  );
}
