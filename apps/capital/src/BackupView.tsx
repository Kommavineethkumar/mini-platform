import { useLayoutEffect, useRef } from "preact/hooks";
import { FilePicker } from "@mini/kit";
import { hoursCsv, type Row } from "./core";
function download(name: string, data: string, type: string) { const url = URL.createObjectURL(new Blob([data],{type})); const a = document.createElement("a"); a.href=url; a.download=name; a.click(); URL.revokeObjectURL(url); }
export function BackupView({hours, call, act, setError}: {hours: Row[]; call: <T>(action: string, input?: object) => Promise<T>; act: (action: string, input: object) => Promise<boolean>; setError: (value: string) => void}) {
 const active = useRef(false);
 const selection = useRef(0);
 useLayoutEffect(() => {
   active.current = true;
   return () => { active.current = false; };
 }, []);
 async function importFile(file: File) {
   if (!active.current) return;
   const requested = ++selection.current;
   const current = () => active.current && requested === selection.current;
   try {
     const text = await file.text();
     if (current()) {
       const backup: unknown = JSON.parse(text);
       await act("backup.import", { backup });
     }
   } catch (err) {
     if (current()) setError(String(err));
   }
 }
 return <section><h2>History & Backup</h2><div class="actions"><button type="button" onClick={()=>download("capital-hours.csv",hoursCsv(hours),"text/csv")}>Export CSV</button><button type="button" onClick={()=>void call("backup.export").then(b=>download("capital-backup.json",JSON.stringify(b,null,2),"application/json")).catch(e=>setError(String(e)))}>Export JSON</button><FilePicker ariaLabel="Import backup" buttonLabel="Import backup" accept="application/json" onFiles={fs=>{const f=fs[0]; if(f) void importFile(f);}}/></div>{hours.map(h=><article><strong>{String(h.date)} {String(h.startTime)} · {String(h.intention)}</strong><p>{String(h.output??"")}</p></article>)}</section>;
}
