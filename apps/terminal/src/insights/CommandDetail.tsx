// One command: its past runs, and what to do with it. Nothing here runs it.
import { useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { took } from "../cmdStatus";
import { RunChart } from "./charts";
import { type Command, type Grown, LATELY, isSaved, outcome, staysOpen, timeOf } from "./model";
import type { InsightsApp } from "./useInsights";
import { OUTCOME, plural, runWords, whenRan } from "./words";

const RUNS = 8, CHART = 40;

export function DetailActions({ app, c }: { app: InsightsApp; c: Command }) {
  return <>
    <Button icon="copy" onClick={() => void app.copy(c.command)}>Copy</Button>
    {isSaved(c.command, app.snippets) ? <span class="ins-saved"><Icon name="check" size={14} />Saved as a snippet</span> : <Button icon="zap" onClick={() => app.saveSnippet(c.command)}>Save as snippet…</Button>}
    <span class="ins-gap" />
    <Button kind="primary" icon="term" disabled={!app.target} describedBy="ins-put" onClick={() => app.put(c.command)}>Put at the prompt</Button>
  </>;
}

export function CommandDetail({ app, c, slower, nameOf, now, onBack }: { app: InsightsApp; c: Command; slower: readonly Grown[]; nameOf(path: string): string; now: number; onBack(): void }) {
  const [all, setAll] = useState(false);
  const stays = staysOpen(c.command);
  const newest = [...c.runs].reverse(), shown = all ? newest : newest.slice(0, RUNS);
  const timed = c.runs.filter((r) => r.ms !== null).slice(-CHART), times = timed.map((r) => r.ms ?? 0);
  const spent = c.runs.map((r) => (stays ? r.ms : timeOf(r))).filter((ms) => ms !== null);
  const { target } = app, busy = target?.busy() ?? false;
  const places = new Set(c.runs.map((r) => r.folder)).size;
  return (
    <>
        <div class="ins-back"><button type="button" class="btn ghost sm" data-ins-back onClick={onBack}><Icon name="left" size={14} />All commands</button>
          <Button kind="ghost" size="sm" icon="trash" onClick={() => app.drop(c.command)}>Remove from insights</Button></div>
        <h3 class="sr-only">Command</h3>
      <pre class="ins-cmd">{c.command}</pre>
        <p class="ins-small" id="ins-put">{!target ? "Open a terminal to put it at a prompt." : busy ? `A command is running in “${target.name}”, so what you put there goes to that program.` : `Put at the prompt types it in “${target.name}”. It runs only when you press Enter.`}</p>
        <dl class="ins-facts">
          <div><dt>Runs</dt><dd class="num">{c.count.toLocaleString()}</dd></div>
          <div><dt>Failed</dt><dd class="num" data-bad={c.failed ? "" : undefined}>{c.failed.toLocaleString()}</dd></div>
          <div><dt>Usual time</dt><dd class="num">{stays ? "Not counted" : c.usual === null ? "Not known" : took(c.usual)}</dd></div>
          <div><dt>{stays ? "Time open" : "Time spent"}</dt><dd class="num">{spent.length ? took(spent.reduce((sum, ms) => sum + ms, 0)) : "Not known"}</dd></div>
        </dl>
        {slower.map((g) => <p key={g.folder} class="ins-note"><Icon name="clock" size={14} /><span>It got slower{places > 1 && nameOf(g.folder) ? ` in ${nameOf(g.folder)}` : ""}: usually {took(g.lately)} over the last {LATELY} runs, and {took(g.before)} before that.</span></p>)}
        {times.length > 1 && <RunChart usual={c.usual} rest={c.usual === null ? "" : `Usual: ${took(c.usual)}`} label={`Time of the last ${times.length} runs, from ${took(Math.min(...times))} to ${took(Math.max(...times))}. The list below has each one.`}
          bars={timed.map((r, i) => ({ key: `${r.at}-${i}`, says: `${whenRan(r.at, now)}: ${runWords(r)}`, ms: r.ms ?? 0, kind: outcome(r) }))} />}
        <section class="ins-list" aria-label="Past runs">
          <h3>Past runs</h3>
          <ul class="ins-past">{shown.map((r, i) => { const o = outcome(r), say = OUTCOME[o]; return (
            <li key={`${r.at}-${i}`} data-was={o}><span class="ins-was" title={o === "failed" ? `Exit code ${r.exit}` : undefined}><Icon name={say.icon} size={14} />{say.word}</span><span class="num">{whenRan(r.at, now)}</span><span class="ins-in" title={r.folder}>{nameOf(r.folder)}</span><span class="num ins-took">{r.ms === null ? <span class="ins-dim">Time not known</span> : took(r.ms)}</span></li>
          ); })}</ul>
          {newest.length > RUNS && <Button kind="ghost" size="sm" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${plural(newest.length, "run")}`}</Button>}
        </section>
    </>
  );
}
