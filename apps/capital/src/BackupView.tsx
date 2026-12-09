import { FilePicker } from "@mini/kit";
import { hoursCsv, type Row } from "./core";
function download(name: string, data: string, type: string) { const url = URL.createObjectURL(new Blob([data],{type})); const a = document.createElement("a"); a.href=url; a.download=name; a.click(); URL.revokeObjectURL(url); }
const label=(text:string, element:preact.ComponentChildren)=><label>{text}{element}</label>;
export function BackupView({hours, call, act, setError}: {hours: Row[]; call: <T>(action: string, input?: object) => Promise<T>; act: (action: string, input: object) => Promise<boolean>; setError: (value: string) => void}) {
 return <section><h2>History & Backup</h2><div class="actions"><button onClick={()=>download("capital-hours.csv",hoursCsv(hours),"text/csv")}>Export CSV</button><button onClick={()=>void call("backup.export").then(b=>download("capital-backup.json",JSON.stringify(b,null,2),"application/json")).catch(e=>setError(String(e)))}>Export JSON</button><FilePicker ariaLabel="Import backup" buttonLabel="Import backup" accept="application/json" onFiles={fs=>{const f=fs[0]; if(f) void f.text().then(s=>act("backup.import",{backup:JSON.parse(s)})).catch(err=>setError(String(err)));}}/></div>{hours.map(h=><article><strong>{String(h.date)} {String(h.startTime)} · {String(h.intention)}</strong><p>{String(h.output??"")}</p></article>)}</section>;
}
