// Code help (Labs, `labsCode`): the one question above the text, and the small state in the status bar with what can be done about it.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Banner, Button, Icon, Popover } from "@mini/kit";
import type { CodeEngine, CodeState, Question } from "./engine";
import { putInTerminal } from "./install";

const SAYS = "It marks mistakes as you type";
/** Said in full where there is room; in a narrow pane one sentence, and the rest behind "What it does". */
function Told({ short, children }: { short: string; children: ComponentChildren }) {
  return <>{SAYS}<span class="ed-code-more">. {children}</span><span class="ed-code-short">{short}</span><details class="ed-code-what"><summary>What it does</summary>{children}</details></>;
}
export function CodeQuestion({ question: q, onAnswer }: { question: Question; onAnswer: (yes: boolean) => void }) {
  const [putting, setPutting] = useState(false);
  if (q.kind === "start") return (
    <Banner class="ed-ext ed-code-ask" layout="bleed" role="note" icon="code" title="Turn on code help for this folder?"
      action={<><Button size="sm" kind="primary" onClick={() => onAnswer(true)}>Turn on</Button><Button size="sm" kind="ghost" onClick={() => onAnswer(false)}>Not now</Button></>}>
      <Told short={q.runs.short}>The program <code>{q.command}</code> reads the files in this folder. {q.runs.rest}</Told>
    </Banner>
  );
  return (
    <Banner class="ed-ext ed-code-ask" layout="bleed" role="note" icon="code" title={`Code help for ${q.language} needs a program.`}
      action={<><Button size="sm" kind="primary" disabled={putting} onClick={() => { setPutting(true); void putInTerminal(q.install, q.language).finally(() => setPutting(false)); }}>Put it in Terminal</Button><Button size="sm" kind="ghost" onClick={() => onAnswer(false)}>Not now</Button></>}>
      This line installs it: <code class="ed-code-line">{q.install}</code> <span class="ed-code-more">In Terminal it waits for you to press Enter. Come back here once it is done.</span>
    </Banner>
  );
}

/** "reading the project 40%" and the like. */
export function stateWords({ status }: Pick<CodeState, "status">): string {
  switch (status?.phase) {
    case "starting": return "starting";
    case "loading": return `reading the project${status.percent === undefined ? "" : ` ${status.percent}%`}`;
    case "ready": return status.note ? "ready, with a note" : "ready";
    default: return "stopped";
  }
}

export function CodeStatusButton({ engine }: { engine: CodeEngine }) {
  const [state, setState] = useState(engine.state);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), [log, setLog] = useState<string[]>([]);
  useEffect(() => { setState(engine.state()); return engine.subscribe(() => setState(engine.state())); }, [engine]);
  const { status, language } = state;
  if (!status) return null;
  const words = stateWords(state), stopped = status.phase === "failed", note = status.phase === "failed" ? status.message : status.phase === "ready" ? status.note : undefined;
  const lines = status.phase === "failed" && status.logTail ? status.logTail : log.slice(-20).join("\n");
  const close = () => setAt(null), then = (run: () => Promise<void>) => () => { close(); void run(); };
  return <>
    <button type="button" class={`sb ed-code-state${stopped ? " stopped" : ""}`} aria-haspopup="dialog" aria-expanded={!!at} title={`Code help for ${language}: ${words}`}
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setLog(engine.log()); setAt(at ? null : { x: Math.max(8, Math.min(r.left - 8, window.innerWidth - 348)), y: r.top - 6 }); }}>
      <span class="ed-code-mark" data-is={stopped ? "stopped" : status.phase === "ready" ? (status.note ? "note" : "ready") : "busy"}><Icon name="code" size={13} /></span><span class="ed-code-name">Code help: </span><span class="num">{words}</span>
    </button>
    {/* Said when it is asked for (F1), and when help stops. How far the reading is changes too often to be said. */}
    <span class="ed-problem-said" role="status">{state.said || (stopped ? "Code help stopped." : "")}</span>
    {at && (
      <Popover x={at.x} y={at.y} up width={Math.min(340, window.innerWidth - 16)} label="Code help" role="dialog" modal onClose={close}>
        <div class="ed-code-panel">
          <p class="ed-code-t">Code help for {language}: {words}</p>
          {note ? <p>{note}</p> : status.phase === "ready" ? <p class="muted">Mistakes are marked as you type. Rest on a name, or press F1, to see what it is.</p>
            : <p class="muted">The first time in a large project takes a while. You can write meanwhile.</p>}
          <div class="ed-code-acts">
            <Button size="sm" icon="refresh" kind={stopped ? "primary" : undefined} onClick={then(() => engine.restart())}>Restart</Button>
            <Button size="sm" kind="ghost" onClick={then(() => engine.turnOff())}>Turn off for this folder</Button>
          </div>
          <details>
            <summary>Technical details</summary>
            <p class="ed-code-where">{state.where ?? state.command}</p>
            <section aria-label="The program's last lines">
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable text block must be focusable so a keyboard user can scroll it */}
              <pre tabIndex={0}>{lines || "The program has said nothing."}</pre>
            </section>
          </details>
        </div>
      </Popover>
    )}
  </>;
}
