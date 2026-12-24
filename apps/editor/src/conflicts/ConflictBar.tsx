// Finish a merge in the Editor (Labs, `labsConflicts`): one calm line over the file with the next step, from the first
// choice to finishing what clashed, and the way back. What a side holds is chosen in the text itself (conflictsField.ts).
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, formatShortcut, Icon, IconButton, Spinner } from "@mini/kit";
import { copyText } from "../clipboard";
import type { Conflicts } from "./useConflicts";
import { conflictsWord, skipAsk, stopAsk } from "./words";
import "./conflicts.css";

const BUSY = { settling: "Marking it as settled…", finishing: "Finishing…", stopping: "Going back…" };

export function ConflictBar({ conflicts: c, edited }: { conflicts: Conflicts; edited: boolean }) {
  const [ask, setAsk] = useState<"stop" | "skip" | null>(null), [copied, setCopied] = useState(false);
  const bar = useRef<HTMLElement>(null), { step, st, stop, busy } = c;
  // After a choice made from the keyboard, the next step is under the keyboard too.
  useEffect(() => { if (step?.at !== "choose" && !busy && c.takeFocus()) bar.current?.querySelector<HTMLElement>(".cf-do button")?.focus(); }, [step?.at, step?.words, busy]);
  const primary = (label: string, run: () => void) => <span class="cf-do"><Button size="sm" kind="primary" disabled={!!busy} onClick={run}>{label}</Button></span>;
  const quiet = (label: string, run: () => void) => <Button size="sm" disabled={!!busy} onClick={run}>{label}</Button>;
  let acts: ComponentChildren = null;
  if (stop) acts = <>{stop.skip && primary("Leave it out", () => { c.hush(); c.skip(); })}{quiet(stop.skip ? "Not now" : "Hide", c.hush)}</>;
  else if (step) switch (step.at) {
    case "choose": acts = <>{step.same > 0 && <span class="cf-do"><Button size="sm" title="Both sides have the same words. Where only spaces differ, yours are kept." onClick={c.same}>{step.same === 1 ? "Settle 1 that is the same" : `Settle ${step.same.toLocaleString("en-US")} that are the same`}</Button></span>}
      <span class="cf-steps"><IconButton icon="up" size={14} label="Previous conflict" shortcut="Shift+F8" onClick={() => c.go(-1)} /><IconButton icon="down" size={14} label="Next conflict" shortcut="F8" onClick={() => c.go(1)} /></span>
      <Button size="sm" kind="ghost" title="See the lines git put around the two versions" onClick={() => c.marks(true)}>Show the marks</Button></>; break;
    case "raw": acts = primary("Show the two sides", () => c.marks(false)); break;
    case "settle": acts = step.stray ? <>{quiet("Go to it", () => c.toStray(step.stray as number))}{quiet("It belongs there", () => c.settle(true))}</> : primary(edited ? "Save and mark as settled" : "Mark as settled", () => c.settle()); break;
    case "either": acts = <><span class="cf-do">{quiet(step.keep, () => c.either(true))}</span>{quiet(step.drop, () => c.either(false))}</>; break;
    case "binary": acts = <>{quiet(copied ? "Copied" : "Copy both", () => { void copyText(step.commands).then(setCopied); })}{primary("Mark as settled", () => c.settle(true))}</>; break;
    case "next": acts = primary(`Settle ${c.files === 1 ? "it" : "the first"}`, c.next); break;
    case "finish": acts = primary(step.press, c.finish); break;
    default:
  }
  const canStop = !!st?.state && st.state !== "am" && !stop, question = st && (ask === "skip" ? skipAsk(st) : stopAsk(st, c.settled));
  return (
    <section ref={bar} class={`ed-conflict-bar${stop ? " stop" : ""}`} aria-label="Conflicts to settle" onKeyDown={(e) => {
      // Undo right after the last choice, which left the keyboard here.
      const z = e.key.toLowerCase() === "z" && (e.metaKey || e.ctrlKey) && !e.altKey;
      if (z && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); e.stopPropagation(); c.undo(e.shiftKey); }
    }}>
      <div class="cf-line">
        <Icon name={stop ? "warn" : step?.at === "finish" ? "check" : "split"} size={14} />
        <p role="status">{busy ? <><Spinner label="" color="var(--muted)" /> {BUSY[busy]}</> : stop ? stop.text : <>{step?.words}{c.way && <span class="d"> {c.way}</span>}</>}</p>
        <div class="cf-acts">{acts}{canStop && <Button size="sm" kind="ghost" disabled={!!busy} onClick={() => setAsk("stop")}>Stop…</Button>}</div>
      </div>
      {!stop && step?.at === "binary" && <pre class="cf-cmd">{step.commands}</pre>}
      {stop?.commands && <pre class="cf-cmd">{stop.commands.join("\n")}</pre>}
      {stop?.output && <pre class="cf-cmd out">{stop.output}</pre>}
      {stop?.details && <details class="cf-more"><summary>What git said</summary><pre class="cf-cmd out">{stop.details}</pre></details>}
      {ask && question && (
        <Dialog title={question.title} width={440} alert onClose={() => setAsk(null)}
          footer={<><Button onClick={() => setAsk(null)}>{ask === "skip" ? "Cancel" : "Keep going"}</Button>{ask === "stop" && st?.state !== "merge" && <Button onClick={() => setAsk("skip")}>Leave out this commit…</Button>}<Button kind="danger" onClick={() => { setAsk(null); if (ask === "skip") c.skip(); else c.back(); }}>{ask === "skip" ? skipAsk(st as never).press : "Stop and go back"}</Button></>}>
          <p>{question.body}</p>
        </Dialog>
      )}
      <span class="sr-only">{step?.at === "choose" ? `${conflictsWord(c.left)}. ${formatShortcut("F8")} goes to the next one.` : ""}</span>
    </section>
  );
}
