import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { FilePicker } from "@mini/kit";
import { explain, hoursCsv, type Row } from "./core";
import { MoreMenu } from "./MoreMenu";
function download(name: string, data: string, type: string) { const url = URL.createObjectURL(new Blob([data],{type})); const a = document.createElement("a"); a.href=url; a.download=name; a.click(); URL.revokeObjectURL(url); }
export function BackupView({hours, call, act, setError}: {hours: Row[]; call: <T>(action: string, input?: object) => Promise<T>; act: (action: string, input: object) => Promise<boolean>; setError: (value: string) => void}) {
 const active = useRef(false);
 const selection = useRef(0);
 const exportPending = useRef(false);
 const [exporting, setExporting] = useState(false);
 const importPending = useRef(false);
 const [importing, setImporting] = useState(false);
 useLayoutEffect(() => {
   active.current = true;
   return () => { active.current = false; };
 }, []);
 async function exportJson() {
   if (!active.current || exportPending.current) return;
   exportPending.current = true;
   setExporting(true);
   try {
     const backup = await call("backup.export");
     if (active.current) download("capital-backup.json", JSON.stringify(backup, null, 2), "application/json");
   } catch (err) {
     if (active.current) setError(explain(err));
   } finally {
     exportPending.current = false;
     if (active.current) setExporting(false);
   }
 }
 async function importFile(file: File) {
   if (!active.current || importPending.current) return;
   const requested = ++selection.current;
   const current = () => active.current && requested === selection.current;
   try {
     const text = await file.text();
     if (current()) {
       const backup: unknown = JSON.parse(text);
       importPending.current = true;
       setImporting(true);
       try { await act("backup.import", { backup }); }
       finally {
         importPending.current = false;
         if (current()) setImporting(false);
       }
     }
   } catch (err) {
     if (current()) setError(explain(err));
   }
 }
 return <section><h2>History & backup</h2><div class="actions"><button type="button" disabled={exporting} aria-busy={exporting} onClick={()=>void exportJson()}>Export JSON</button><FilePicker ariaLabel="Import backup" buttonLabel={importing ? "Importing backup…" : "Import backup"} disabled={importing} accept="application/json" emptyText="" onFiles={fs=>{const f=fs[0]; if(f) void importFile(f);}}/><MoreMenu label="More" items={[{label:"Export hours as CSV", onSelect:()=>download("capital-hours.csv",hoursCsv(hours),"text/csv")}]}/></div>{hours.length === 0 && <p class="quiet">No hours yet. Plan one on Today.</p>}{hours.map(h=><article key={String(h.id)}><strong>{String(h.date)} {String(h.startTime)} · {String(h.intention)}</strong>{h.output ? <p>{String(h.output)}</p> : null}</article>)}</section>;
}
