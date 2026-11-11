import { TodayView } from "./TodayView";
import { BacklogView } from "./BacklogView";
import { BackupView } from "./BackupView";
import { AgentQueueView } from "./AgentQueueView";
import { PromoteDialog } from "./PromoteDialog";
import { PatternsView } from "./PatternsView";
import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { categories, closeHourFromParams, type Row, type Weekly } from "./core";
import "./styles.css";

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
function App() {
 const [tab,setTab]=useState("Today"), [hours,setHours]=useState<Row[]>([]), [backlog,setBacklog]=useState<Row[]>([]), [tasks,setTasks]=useState<Row[]>([]), [weekly,setWeekly]=useState<Weekly>(), [error,setError]=useState("");
 const [intention,setIntention]=useState(""), [expectedOutput,setExpected]=useState(""), [category,setCategory]=useState<string>(categories[0]), [energy,setEnergy]=useState("Medium"), [promotion,setPromotion]=useState<Row | null>(null);
 const [closeHourId,setCloseHourId]=useState<{id:string} | null>(null);
 const workspace = useRef(mini.context?.workspace);
 const call = <T,>(action:string, input:object={}) => mini.call<T>(`capital.${action}.v1`,input);
 async function refresh() { try { if (workspace.current !== mini.context?.workspace) throw new Error("Workspace changed; reopen Capital before continuing."); const [h,b,t,w] = await Promise.all([call<{hours:Row[]}>("hour.list",{limit:1000}),call<{backlog:Row[]}>("backlog.list"),call<{tasks:Row[]}>("task.list"),call<Weekly>("analytics.weekly",{date:today()})]); if (workspace.current !== mini.context?.workspace) throw new Error("Workspace changed; reopen Capital before continuing."); setHours(h.hours);setBacklog(b.backlog);setTasks(t.tasks);setWeekly(w);setError(""); } catch(e) {setError(String(e));} }
 async function act(action:string, input:object) { try { if (workspace.current !== mini.context?.workspace) throw new Error("Workspace changed; reopen Capital before continuing."); await call(action,{...input,expectedWorkspace:workspace.current}); await refresh(); return true; } catch(e) {setError(String(e)); return false;} }
 useEffect(()=>{void refresh(); const openCloseOut=(params:unknown)=>{const id=closeHourFromParams(params); if(id){setTab("Today");setCloseHourId({id});}}; openCloseOut(mini.view.params); const offParams=mini.on("command",({name,args})=>{if(name === "view.params") openCloseOut(args);}); const off = mini.on("context", () => { if (workspace.current !== mini.context?.workspace) { setHours([]); setBacklog([]); setTasks([]); setWeekly(undefined); setError("Workspace changed; reopen Capital before continuing."); } }); const handler=(e:KeyboardEvent)=>{if((e.metaKey||e.ctrlKey)&&e.shiftKey&&e.code==="KeyK"){e.preventDefault();setTab("Today");setTimeout(()=>document.getElementById("intention")?.focus(),0);}};window.addEventListener("keydown",handler);return()=>{off(); offParams(); window.removeEventListener("keydown",handler);};},[]);
 return <main><header><p class="eyebrow">YOUR TIME, INTENTIONALLY</p><h1>Capital</h1><p>Make the next hour count.</p></header><nav aria-label="Capital sections">{["Today","7-Day Patterns","Backlog","Agent Queue","History & Backup"].map(t=><button aria-current={tab===t?"page":undefined} onClick={()=>setTab(t)}>{t}</button>)}</nav>{error&&<p role="alert" class="error">{error}</p>}
 <div hidden={tab!=="Today"}><TodayView closeHourId={closeHourId} hours={hours} act={act} intention={intention} setIntention={setIntention} expectedOutput={expectedOutput} setExpected={setExpected} category={category} setCategory={setCategory} energy={energy} setEnergy={setEnergy}/></div>
 {tab==="7-Day Patterns"&&weekly&&<PatternsView weekly={weekly}/>}
 <div hidden={tab!=="Backlog"}><BacklogView backlog={backlog} act={act} category={category} setCategory={setCategory} energy={energy} setEnergy={setEnergy} expectedOutput={expectedOutput} setExpected={setExpected} setIntention={setIntention} setTab={setTab} setPromotion={setPromotion}/></div>
 {tab==="Agent Queue"&&<AgentQueueView tasks={tasks} act={act} onError={setError}/>}
 {tab==="History & Backup"&&<BackupView hours={hours} call={call} act={act} setError={setError}/>}
 {promotion && <PromoteDialog title={String(promotion.title)} onClose={()=>setPromotion(null)} onShare={(title,notes)=>act("promote.teamboard",{title,notes})}/>}
 </main>;
}
mini.ready().then(()=>render(<App/>,document.getElementById("app")!),e=>{document.getElementById("app")!.textContent=String(e);});
