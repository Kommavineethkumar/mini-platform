// Make a table from these files (Labs): before the Agent is asked for what the rules did not find. It shows which files are asked about and
// every line that would go; nothing goes before the button is pressed.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, Icon, LinkButton, Spinner } from "@mini/kit";
import { ACTS } from "../askfolder/AskPanel";
import type { Problem } from "../askfolder/request";
import type { Asked, Session } from "./useSession";
import type { Column } from "./columns";
import { plural } from "./words";

export function AskDialog({ column, session, onClose, onDone }: { column: Column; session: Session; onClose: () => void; onDone: (found: number, asked: number) => void }) {
  const [asked, setAsked] = useState<Asked>(), [busy, setBusy] = useState<"asking" | "waits">(), [problem, setProblem] = useState<Problem>(), stop = useRef<AbortController>();
  useEffect(() => { let live = true; void session.prepare(column).then((a) => { if (live) setAsked(a); }); return () => { live = false; stop.current?.abort(); }; }, []);
  const act = problem?.act && ACTS[problem.act], lines = asked?.parts.reduce((n, p) => n + p.lines.length, 0) ?? 0;
  const go = async () => {
    if (!asked) return;
    const mine = new AbortController();
    stop.current = mine;
    setProblem(undefined); setBusy("asking");
    const got = await session.ask(asked, mine.signal, (waits) => { if (!mine.signal.aborted) setBusy(waits ? "waits" : "asking"); });
    if (mine.signal.aborted) return;
    setBusy(undefined);
    if ("problem" in got) setProblem(got.problem); else onDone(got.found, asked.parts.length);
  };
  return <Dialog title={`Ask the Agent for “${column.name}”`} sub="It answers only from the lines below. What it finds is marked until you check it." width={600} onClose={onClose} footer={<>
    <Button onClick={() => { if (busy) { stop.current?.abort(); setBusy(undefined); } else onClose(); }}>{busy ? "Stop" : "Cancel"}</Button>
    <Button kind="primary" disabled={!asked?.parts.length || !!busy} onClick={() => void go()}>{problem ? "Try again" : asked?.parts.length ? `Ask about ${plural(asked.parts.length, "file")}` : "Ask the Agent"}</Button>
  </>}>
    {!asked ? <p class="ft-blank" role="status"><Spinner size={14} label="" />Looking for the lines…</p> : !asked.parts.length ? <p>There is nothing in these files to ask about.</p> : <div class="ft-ask">
      <p role="status">{busy === "waits" ? <><Spinner size={14} label="" /> Waiting for your OK in Requests. Nothing is sent before that. <Button size="sm" onClick={() => mini.ui.openView({ app: "core", view: "requests" })}>Open Requests</Button></> : busy ? <><Spinner size={14} label="" /> The Agent is reading {plural(lines, "line")}…</>
        : `${plural(lines, "line")} from ${plural(asked.parts.length, "file")} ${lines === 1 ? "goes" : "go"} to the Agent.${asked.more ? ` ${plural(asked.more, "more file")} can be asked about after these.` : ""}`}</p>
      {problem && <p class="ft-problem" role="alert"><Icon name="warn" size={14} /><span>{problem.words.replace(/ The passages above.*$/, "")}{act && <> <LinkButton onClick={act.open}>{act.label}</LinkButton></>}</span></p>}
      <div class="ft-asklist">{asked.parts.map((p) => <details key={p.path}><summary><span>{p.name}</span><small class="ft-sub num">{plural(p.lines.length, "line")}</small></summary><pre>{p.lines.map((l) => l.text).join("\n")}</pre></details>)}</div>
    </div>}
  </Dialog>;
}
