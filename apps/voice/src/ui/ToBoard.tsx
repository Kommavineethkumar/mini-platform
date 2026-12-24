// "Put on the Board…" on an open handoff: which of its tasks go, in which words and for whom, before the press that makes them.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote } from "@mini/kit";
import { mini } from "@mini/sdk";
import { forBoard, ownerOf, type HandoffTask, type TeamHandoff } from "../core/teamHandoff";
import type { Board } from "../session/handoffBoard";
import type { HandoffTeam } from "../session/handoffTeam";
import { tell } from "./tell";

const Whose = ({ t, me }: { t: HandoffTask; me: string }) => {
  const owner = ownerOf(t, me);
  if (owner === me) return <>For you</>;
  if (owner) return <>For <bdi>{t.for}</bdi></>;
  return t.for ? <>For nobody yet. The task says it is for “<bdi>{t.for}</bdi>”.</> : <>For nobody yet</>;
};

export function ToBoard({ h, team, board, onClose }: { h: TeamHandoff; team: HandoffTeam; board: Board | null; /** `said`: what was done. */ onClose: (said?: string) => void }) {
  const [out, setOut] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // What a teammate takes meanwhile goes from the list. While they are being made it stays as it was pressed.
  const now = forBoard(h), [pressed, setPressed] = useState<HandoffTask[] | null>(null), tasks = pressed ?? now, going = tasks.filter((t) => !out.has(t.id));
  const go = async () => {
    if (!board || busy || !going.length) return;
    setBusy(true); setErr(""); setPressed(going);
    let made = 0, late = 0, why = "";
    for (const t of going) {
      // Closed in the middle: the one that was being made is finished, and no other is begun.
      if (!live.current) break;
      const r = await team.toBoard(h, t, board);
      if (r.is === "refused") { why = r.why; break; }
      if (r.is === "made") made++; else late++;
    }
    if (made) tell(team, made === 1 ? "put a task on the Board" : "put tasks on the Board", h);
    if (!live.current) { if (why) mini.ui.toastError(why); return; }
    setBusy(false); setPressed(null);
    const said = [made && (made === 1 ? "One task is on the Board." : `${made} tasks are on the Board.`), late && (late === 1 ? "A teammate was first with one of them." : `Teammates were first with ${late} of them.`)].filter(Boolean).join(" ");
    if (why) setErr(made ? `${said} ${why}` : why); else onClose(said);
  };
  return (
    <Dialog title={tasks.length === 1 ? "Put this task on the Board" : "Put tasks on the Board"} width={440} onClose={() => onClose()}
      footer={<><Button onClick={() => onClose()}>{busy || !tasks.length ? "Close" : "Cancel"}</Button>{tasks.length > 0 && <Button kind="primary" busy={busy} disabled={busy || !board || !going.length} onClick={() => void go()}>{busy ? "Putting…" : going.length > 1 ? `Put ${going.length} on the Board` : "Put on the Board"}</Button>}</>}>
      <div class="ho-board">
        {tasks.length > 0 ? <>
          <ul aria-label="Tasks">
            {tasks.map((t) => <li key={t.id}>{tasks.length === 1 ? <><p class="ho-text" dir="auto">{t.text}</p><p class="sub"><Whose t={t} me={team.myId} /></p></>
              : <Checkbox checked={!out.has(t.id)} disabled={busy} onChange={(on) => setOut((was) => { const next = new Set(was); if (on) next.delete(t.id); else next.add(t.id); return next; })} label={<span dir="auto">{t.text}</span>} sub={<Whose t={t} me={team.myId} />} />}</li>)}
          </ul>
          <p class="sub">Everyone who can see the Board in <bdi>{team.name}</bdi> sees {tasks.length === 1 ? "it" : "them"}, with the name of this handoff, “<bdi>{h.title}</bdi>”, and a link back to it. From then on, who does {tasks.length === 1 ? "it" : "them"} and when is settled there.</p>
        </> : <p class="sub" role="status">Every task here is taken, on the Board or done.</p>}
        {!board && <p class="sub" role="status">Board is not here any more. Add it from the Library to put tasks on it.</p>}
        <ErrorNote error={err} />
      </div>
    </Dialog>
  );
}
