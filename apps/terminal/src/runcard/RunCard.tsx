// The run card: how the last command went, what came out of it (parts.tsx) and what to do next, one main button first. While the
// command runs it only says so. Loaded when it is first opened (useRunCard.tsx).
import { Button, ErrorNote, Icon, IconButton, Pill, Popover, type IconName } from "@mini/kit";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { ending, failed, shortCommand, untoldReason, type CmdEntry } from "../cmdLog";
import { elapsed, took } from "../cmdStatus";
import { maskedText } from "../secretCover";
import { basename } from "../sessions";
import { PARTS, type Act, type Run, type Tools } from "./parts";
import { noteOf, type RunNote } from "./runNote";
import { clockWords } from "./tableFile";
import { readTable } from "./runTable";
import "./runcard.css";

const WIDTH = 360;

export interface RunCardProps {
  x: number;
  y: number;
  run: Run;
  /** Now, for the clock of a command that runs. */
  now: number;
  /** Secrets are covered on this screen (Labs, Cover secrets on screen). */
  cover: boolean;
  tools: Tools;
  onAgain(): void;
  onAsk(): void;
  onNote(note: RunNote): void;
  onShowStart(): void;
}

function Facts({ e, now }: { e: CmdEntry; now: number }) {
  const facts: { icon: IconName; text: string; tip?: string }[] = [];
  if (e.startedAt !== null && (e.running || e.endedAt !== null)) facts.push({ icon: "clock", text: e.running ? elapsed(now - e.startedAt) : took((e.endedAt ?? now) - e.startedAt), tip: e.running ? "How long it has run" : "How long it took" });
  if (e.endedAt !== null) facts.push({ icon: "history", text: clockWords(e.endedAt), tip: `Ended ${new Date(e.endedAt).toLocaleString()}` });
  if (e.cwd) facts.push({ icon: "folder", text: basename(e.cwd), tip: e.cwd });
  if (failed(e)) facts.push({ icon: "info", text: `Exit code ${e.exit}`, tip: "What the command answered when it ended. 0 means that it went well" });
  return facts.length ? <ul class="rc-facts">{facts.map((f) => <li key={f.icon} title={f.tip}><Icon name={f.icon} size={12} /><span>{f.text}</span></li>)}</ul> : null;
}

export function RunCard(p: RunCardProps) {
  const { run, tools } = p, e = run.entry, state = ending(e);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  /** It was running while this was open, so how it ended is news. */
  const ran = useRef(e.running);
  const parts = useMemo(() => (e.running ? [] : PARTS.flatMap((part) => { const found = part.look(run, tools); return found ? [{ id: part.id, ...found }] : []; })), [run]);

  // The popover gives the keyboard to what carries `autofocus`. A command that ends under the open card brings new buttons: the first of
  // them takes it over when the one that had it is gone.
  useLayoutEffect(() => {
    const first = box.current?.querySelector<HTMLElement>(".rc-acts .btn");
    first?.setAttribute("autofocus", "");
    if (document.activeElement === document.body) first?.focus({ preventScroll: true });
  }, [e.running]);

  const press = async (act: Act) => {
    if (busy) return;
    setBusy(act.label); setError(null);
    try { await act.run(); } catch (err) { setError((err as Error).message); } finally { setBusy(null); }
  };
  const broke = failed(e), lead = parts.find((x) => x.act);
  const acts: Act[] = e.running ? [] : [
    ...(broke ? [{ label: "Ask the Agent", icon: "agent" as const, run: p.onAsk }] : []),
    ...parts.flatMap((x) => (x.act ? [x.act] : [])),
    ...(run.apps.notes ? [{ label: "Save to Notes", icon: "note" as const, run: () => p.onNote(noteOf(e, run.output, run.lines && readTable(run.lines.lines, run.lines.cut), Date.now())) }] : []),
    ...(e.command !== null ? [{ label: "Run again", icon: "refresh" as const, run: p.onAgain }] : []),
  ];
  // With nothing else to go on with, running it again is what the card is for.
  if (!broke && !lead) acts.sort((a, b) => Number(b.label === "Run again") - Number(a.label === "Run again"));
  const command = e.command === null ? shortCommand(e) : p.cover ? maskedText(e.command) : e.command;

  return (
    <Popover x={p.x} y={p.y} width={Math.min(WIDTH, window.innerWidth - 16)} role="dialog" modal label="About the last command" onClose={tools.close}>
      <div class="runcard" ref={box}>
        <p class="sr-only" role="status">{ran.current && !e.running ? state.word : ""}</p>
        <div class="rc-top">
          <div class="rc-head">
            <Pill kind={state.kind} dot={e.running}>{state.word}</Pill>
            {!e.running && <IconButton icon="up" size={14} label="Show where it started" onClick={p.onShowStart} />}
          </div>
          <p class={`rc-cmd${e.command === null ? " untold" : ""}`} title={e.command === null ? untoldReason(e) : command}>{command}</p>
          {e.command === null && <p class="rc-why">{untoldReason(e)}</p>}
          <Facts e={e} now={p.now} />
        </div>
        {parts.map((x) => <div key={x.id} class="rc-part">{x.body}</div>)}
        {error && <ErrorNote error={error} />}
        {/* Only the main one has a picture, so three of them stand in one line of a narrow dock. */}
        <div class="rc-acts">
          {acts.map((act, i) => <Button key={act.label} size="sm" kind={i === 0 ? "primary" : undefined} icon={i === 0 ? act.icon : undefined} busy={busy === act.label} onClick={() => void press(act)}>{act.label}</Button>)}
          {e.running && <Button size="sm" icon="up" onClick={p.onShowStart}>Show where it started</Button>}
        </div>
        {lead?.hint && <p class="rc-hint">{lead.hint}</p>}
      </div>
    </Popover>
  );
}
