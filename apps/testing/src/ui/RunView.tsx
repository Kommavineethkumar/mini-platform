// A collection run from top to bottom: one line for each request as it goes, one sentence at the end, and the runs before it.
import { Button, Icon } from "@mini/kit";
import { nameFor } from "../core/address";
import { type CheckResult, gotLine, sayMs, sentence, statusWords } from "../core/checks";
import { EMPTY_BOOK, type Fact, type Run, runOk, truth } from "../core/history";
import { type Outcome, report, summary } from "../core/run";
import type { Collection, Req } from "../core/types";
import { explain } from "../host";
import type { Tests } from "../model";
import { Mark, type Tone } from "./parts";

const nameOf = (r: Req): string => r.name || nameFor(r.url);
const whenOf = (at: number): string => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(at);

export function RunView({ m, set }: { m: Tests; set: Collection }) {
  const live = m.state.run?.set === set.id ? m.state.run : undefined, res = live?.result, going = !!live && !res, book = m.state.books[set.id] ?? EMPTY_BOOK, past = book.runs[book.runs.length - 1];
  const done = new Map((live?.done ?? []).map((o) => [o.id, o])), facts = new Map((!live ? past?.facts ?? [] : []).map((f) => [f.r, f])), names = set.requests.map((r) => ({ id: r.id, name: nameOf(r) }));
  const passed = live ? live.done.filter((o) => o.state === "passed").length : past?.passed ?? 0;
  const says = going ? `${live.done.length} of ${set.requests.length} done${live.done.length - passed ? `, ${live.done.length - passed} failed` : ""}` : res ? (res.stopped ? `Stopped after ${res.outcomes.length} of ${set.requests.length}. This run is not kept.` : summary(names, res.outcomes)) : past ? `${past.passed} of ${past.total} passed.` : "Not run yet.";
  const said = truth(book.runs, Date.now()), copy = async () => {
    if (!res) return;
    try { await m.host.copy(report(set, res, { set: live?.setName, when: whenOf(res.at), name: nameOf })); m.say("Report copied"); } catch (e) { m.say(explain(e), undefined, true); }
  };
  const toneOf = (r: Req): Tone => { const o = done.get(r.id), f = facts.get(r.id); return live?.doing === r.id ? "busy" : o ? (o.state === "passed" ? "ok" : o.state === "blocked" ? "skip" : "bad") : f ? (f.ok ? "ok" : f.not ? "skip" : "bad") : "none"; };
  return (
    <div class="ts-run">
      <header class="ts-run-head">
        <div class="ts-run-say">
          <p class="ts-over">{set.name}{live?.setName ? `, ${live.setName}` : ""}</p>
          <h2>{says}</h2>
          <p class="sr-only" role="status">{res ? says : ""}</p>
          <p class="muted">{going ? "Every request is sent in turn. A failure does not stop the others." : res ? `Took ${sayMs(res.ms)}` : past ? whenOf(past.at) : `${set.requests.length} ${set.requests.length === 1 ? "request" : "requests"} to send, top to bottom.`}</p>
        </div>
        <div class="ts-run-do">
          {res && !res.stopped && <Button icon="copy" onClick={() => void copy()}>Copy report</Button>}
          {going ? <Button icon="stop" onClick={() => m.stopRun()}>Stop</Button> : <Button kind="primary" icon="play" disabled={!set.requests.length} onClick={() => void m.runAll(set.id)}>{res || past ? "Run again" : "Run all"}</Button>}
        </div>
      </header>
      <div class="ts-tape" aria-hidden="true">{set.requests.map((r) => <i key={r.id} data-tone={toneOf(r)} />)}</div>
      <ol class="ts-steps" aria-label="Requests in this run">{set.requests.map((r) => <Step key={r.id} r={r} tone={toneOf(r)} o={done.get(r.id)} f={facts.get(r.id)} onOpen={() => m.show(r.id)} />)}</ol>
      {book.runs.length > 0 && <Past runs={book.runs} said={said?.text ?? ""} detail={said?.detail ?? ""} />}
    </div>
  );
}

function Step({ r, tone, o, f, onOpen }: { r: Req; tone: Tone; o?: Outcome; f?: Fact; onOpen: () => void }) {
  const status = o?.status ?? f?.status, ms = o?.ms ?? f?.ms, bad: { says: string; got?: string }[] = o ? o.checks.filter((c) => !c.ok).map((c) => line(r, c)) : (f?.checks ?? []).filter(([, ok]) => !ok).flatMap(([id]) => { const c = r.checks.find((x) => x.id === id); return c ? [{ says: sentence(c) }] : []; });
  const words = tone === "busy" ? "Sending" : tone === "ok" ? "Passed" : tone === "skip" ? "Not sent" : tone === "bad" ? "Failed" : "Waiting";
  return (
    <li class="ts-step" data-tone={tone}>
      <button type="button" onClick={onOpen} aria-label={`${nameOf(r)}: ${words}. Open`}>
        <Mark tone={tone} size={20} />
        <span class="ts-step-name ell" title={nameOf(r)}>{nameOf(r)}</span>
        <span class="ts-step-facts num">{status !== undefined && <span>{status} {statusWords(status)}</span>}{ms !== undefined && <span>{sayMs(ms)}</span>}<span class="ts-step-word">{words}</span></span>
        <Icon name="right" size={13} />
      </button>
      {bad.length > 0 ? <ul class="ts-step-bad">{bad.map((b, i) => <li key={i}>{b.says}{b.got && <span>{b.got}</span>}</li>)}</ul> : o?.why && <p class="ts-step-bad">{o.why.charAt(0).toUpperCase() + o.why.slice(1)}</p>}
    </li>
  );
}
const line = (r: Req, c: CheckResult) => { const k = r.checks.find((x) => x.id === c.id); return { says: k ? sentence(k) : "Check", got: `E${gotLine(c).slice(1)}` }; };

/** The runs before, as a pulse: taller took longer, and a failed one is cut off at the top and marked, so it reads without colour. */
function Past({ runs, said, detail }: { runs: readonly Run[]; said: string; detail: string }) {
  const most = Math.max(...runs.map((r) => r.ms), 1);
  return (
    <section class="ts-past" aria-label="Past runs">
      <h3>{said}</h3>
      <p class="muted">{detail}</p>
      <ol>{runs.map((r) => {
        const words = `${whenOf(r.at)}${r.set ? `, ${r.set}` : ""}: ${r.passed} of ${r.total} passed, ${sayMs(r.ms)}`;
        return <li key={r.id} data-ok={runOk(r) ? "" : undefined} title={words}><span class="sr-only">{words}</span><i style={{ height: `${Math.round(18 + (r.ms / most) * 34)}px` }} aria-hidden="true" />{!runOk(r) && <Icon name="x" size={10} stroke={2.6} />}</li>;
      })}</ol>
      <p class="ts-past-key muted">Taller bars took longer. The last {runs.length === 1 ? "run is" : `${runs.length} runs are`} kept, without any answers.</p>
    </section>
  );
}
