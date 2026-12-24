/** biome-ignore-all lint/a11y/noNoninteractiveTabindex: a box of text that scrolls has to be reached with the keyboard */
// Review and commit (Labs, `labsCommit`): what a check said when it stopped a commit (or the sending), as something to act on. The
// places it names open at their line and F8 goes on from there; the rules a message broke; the files the check changed itself; and
// the Agent, on a press. What the program printed is always there to read, folded once the box says it in fewer words.
import { useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { PlacesHere } from "../pasted/here";
import { basename } from "../paths";
import "../run/run.css"; // a place reads as an error of a run does
import { type Change, type Doing, tickable, ticked, type Ticks } from "./model";
import { changedWords, placesWords, rulesIn, SINCE_WORDS, type Stopped, stoppedAsk } from "./stopped";

interface Props {
  /** For the message field to point at. */
  id: string;
  /** "" when it said nothing. */
  output: string;
  /** Not for a check that stopped the sending. */
  stopped?: Stopped;
  /** Null while they are looked up: what the check printed shows meanwhile. */
  here: PlacesHere | null | undefined;
  changes: readonly Change[];
  ticks: Ticks;
  doing: Doing;
  onGo(i: number): void;
  onAdd(changes: readonly Change[]): void;
}

export function StoppedBox({ id, output, stopped, here, changes, ticks, doing, onGo, onAdd }: Props) {
  const [asking, setAsking] = useState(false);
  const list = here?.list ?? [], rules = list.length ? [] : rulesIn(output), ofMessage = stopped?.by === "message" && !list.length, looking = here === null;
  const moved = changes.filter((c) => stopped?.changed.includes(c.path)), out = moved.filter((c) => tickable(c, doing) && !ticked(c, ticks, doing));
  const several = new Set(list.map((p) => p.file)).size > 1, short = list.length > 0 || rules.length > 0;
  const printed = output && <section class="gc-out" tabIndex={0} aria-label="What the check said"><pre>{output}</pre></section>;
  const ask = () => {
    setAsking(true);
    void mini.intents.send(stoppedAsk(output, stopped)).catch(() => { mini.ui.toastError("Could not hand this to the Agent. Try again."); }).finally(() => setAsking(false));
  };
  return (
    <div class="gc-stop" id={id}>
      {moved.length > 0 && stopped && (!stopped.since || out.length > 0) && <p class="gc-stop-row"><span>{changedWords(moved.map((c) => c.path), out.length)}</span>{out.length > 0 && <Button size="sm" onClick={() => onAdd(out)}>{out.length === 1 ? "Add it" : "Add them"}</Button>}</p>}
      {list.length > 0 && <>
        <p>It names {placesWords(list)}{here?.missing ? `, and ${here.missing} not in this folder` : ""}.</p>
        <ul class="gc-places" aria-label="Places the check names">
          {list.map((p, i) => <li key={`${p.file}:${p.line}:${i}`}><button type="button" class="run-row" title={`${p.file}, line ${p.line}${p.words ? `\n${p.words}` : ""}`} onClick={() => onGo(i)}><span class="l">{several ? `${basename(p.file)}, line ${p.line}` : `Line ${p.line}`}</span><span class="m">{p.words}</span></button></li>)}
        </ul>
      </>}
      {rules.length > 0 && <ul class="gc-rules">{rules.map((r) => <li key={r}>{r}</li>)}</ul>}
      {short ? <details class="gc-more"><summary>All it said</summary>{printed}</details> : printed}
      {ofMessage && looking ? null : ofMessage ? <p>Change the message below, then commit again.</p>
        : <div class="gc-stop-row">{stopped?.since && <p role="status">{SINCE_WORDS}</p>}{output && <Button size="sm" icon="agent" disabled={asking} title="Puts what the check said in the Agent's box, for you to read and send" onClick={ask}>Ask the Agent to fix it</Button>}</div>}
    </div>
  );
}
