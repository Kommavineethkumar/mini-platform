import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Empty } from "@mini/kit";
import { CloseOut } from "./CloseOut";
import { explain, type ActAll, type Row } from "./core";
import { hoursToCsv } from "./hoursCsv";
import { HistoryList } from "./HistoryList";
import { ImportBackup } from "./ImportBackup";
import { MoreMenu } from "./MoreMenu";
import { useProjects } from "./projects/useProjects";
export function download(name: string, data: string, type: string) { const url = URL.createObjectURL(new Blob([data],{type})); const a = document.createElement("a"); a.href=url; a.download=name; a.click(); URL.revokeObjectURL(url); }
export function BackupView({hours, call, actAll, onTookBack, setError, onToday, onMonths}: {/** Open the month and the year. */ onMonths?: () => void; /** Go to Today, where hours are planned. */ onToday?: () => void; hours: Row[]; call: <T>(action: string, input?: object) => Promise<T>; actAll: ActAll; onTookBack: (words: string) => Promise<void>; setError: (value: string) => void}) {
 const active = useRef(false);
 const { of } = useProjects(), csv = (rows: Row[]) => download("capital-hours.csv", hoursToCsv(rows, h => of(h)?.name), "text/csv;charset=utf-8");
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
 const changeForm = (h: Row, close: () => void) => <CloseOut hour={h} lookedAt={0} energy="Medium" setEnergy={()=>{}} onCancel={close} onSave={(answers, next) => void (async () => {
   const added = next ? [{ action: "backlog.add", input: { title: next, category: h.category, energy: "Medium", minutes: 60, expectedOutput: "" } }] : [];
   if (await actAll([{ action: "hour.close", input: { id: h.id, ...answers } }, ...added], `Changed “${String(h.intention)}”${next ? `. Added “${next}” to the backlog` : ""}`)) close();
 })()}/>;
 return <section><div class="card-head"><h2>History & backup</h2>{onMonths && hours.length > 0 && <Button size="sm" onClick={onMonths}>Months and year</Button>}</div><div class="actions"><Button size="sm" disabled={exporting} busy={exporting} onClick={()=>void exportJson()}>Save a backup</Button><Button size="sm" haspopup="dialog" onClick={()=>setImporting(true)}>Import backup</Button><MoreMenu label="More" items={[{label:"Export hours as CSV", onSelect:()=>csv(hours)}]}/></div>{hours.length === 0 && <Empty icon="clock" title={<>No hours yet{" "}</>} sub="Once you plan and close hours, you can find any of them here." action={onToday && <button type="button" class="primary" onClick={onToday}>Go to Today</button>} />}<HistoryList hours={hours} change={changeForm} onExport={csv} />{importing && <ImportBackup call={call} add={actAll} onDone={onTookBack} onClose={()=>setImporting(false)}/>}</section>;
}
