import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { explain, type ActAll, type Row } from "./core";
import { hoursToCsv } from "./hoursCsv";
import { HistoryList } from "./HistoryList";
import { ImportBackup } from "./ImportBackup";
import { MoreMenu } from "./MoreMenu";
function download(name: string, data: string, type: string) { const url = URL.createObjectURL(new Blob([data],{type})); const a = document.createElement("a"); a.href=url; a.download=name; a.click(); URL.revokeObjectURL(url); }
export function BackupView({hours, call, actAll, onTookBack, setError}: {hours: Row[]; call: <T>(action: string, input?: object) => Promise<T>; actAll: ActAll; onTookBack: (words: string) => Promise<void>; setError: (value: string) => void}) {
 const active = useRef(false);
 const exportPending = useRef(false);
 const [exporting, setExporting] = useState(false);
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
 return <section><h2>History & backup</h2><div class="actions"><Button size="sm" disabled={exporting} busy={exporting} onClick={()=>void exportJson()}>Export JSON</Button><Button size="sm" haspopup="dialog" onClick={()=>setImporting(true)}>Import backup</Button><MoreMenu label="More" items={[{label:"Export hours as CSV", onSelect:()=>download("capital-hours.csv",hoursToCsv(hours),"text/csv;charset=utf-8")}]}/></div>{hours.length === 0 && <p class="quiet">No hours yet. Plan one on Today.</p>}<HistoryList hours={hours} onExport={rows=>download("capital-hours.csv",hoursToCsv(rows),"text/csv;charset=utf-8")} />{importing && <ImportBackup call={call} add={actAll} onDone={onTookBack} onClose={()=>setImporting(false)}/>}</section>;
}
