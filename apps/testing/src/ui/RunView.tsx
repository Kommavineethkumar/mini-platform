// A collection run from top to bottom: one line for each request as it goes, one sentence at the end, and the runs before it.
import { Button, Icon } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { labelOf } from "../core/address";
import { type CheckResult, gotLine, sayMs, sentence, statusWords } from "../core/checks";
import { EMPTY_BOOK, type Fact, type Run, runOk, runPart, truth } from "../core/history";
import { sayPage } from "../core/pages";
import { heldBack, type Outcome, report, summary } from "../core/run";
import { sayTests } from "../core/widgets";
import type { Collection, Req } from "../core/types";
import { explain } from "../host";
import type { Tests } from "../model";
import { Mark, type Tone, whenOf } from "./parts";
import { RowsRun } from "./Rows";
import { useWays } from "./Ways";

export function RunView({ m, set, side }: { m: Tests; set: Collection; side: boolean }) {
  const ways = useWays(m, set);
  return <>{m.state.labs.rows && m.state.tables[set.id] ? <RowsRun m={m} set={set} ways={ways.bar} onTable={() => ways.open("rows")} /> : <OneRun m={m} set={set} side={side} ways={ways.bar} />}{ways.dialog}</>;
}

function OneRun({ m, set, side, ways }: { m: Tests; set: Collection; side: boolean; ways: ComponentChildren }) {
  const live = m.state.run?.set === set.id ? m.state.run : undefined, res = live?.result, going = !!live && !res, book = m.state.books[set.id] ?? EMPTY_BOOK, past = book.runs[book.runs.length - 1];
  const done = new Map((live?.done ?? []).map((o) => [o.id, o])), facts = new Map((!live ? past?.facts ?? [] : []).map((f) => [f.r, f])), names = set.requests.map((r) => ({ id: r.id, name: labelOf(r) }));
  const failed = live?.done.filter((o) => o.state !== "passed" && o.state !== "notrun").length ?? 0;
  const says = going ? `${live.done.length} of ${set.requests.length} done${failed ? `, ${failed} failed` : ""}` : res ? (res.stopped ? `Stopped after ${res.outcomes.length} of ${set.requests.length}. This run is not kept.` : summary(names, res.outcomes)) : past ? `${past.passed} of ${past.total} passed.` : "Not run yet.";
  const said = truth(book.runs, Date.now()), copy = async () => {
    if (!res) return;
    try { await m.host.copy(report(set, res, { set: live?.setName, when: whenOf(res.at) })); m.say("Report copied"); } catch (e) { m.say(explain(e), undefined, true); }
  };
  const toneOf = (r: Req): Tone => { const o = done.get(r.id), f = facts.get(r.id); return live?.doing === r.id ? "busy" : o ? (o.state === "passed" ? "ok" : heldBack(o) || o.state === "notrun" ? "skip" : "bad") : f ? (f.ok ? "ok" : f.not || f.skip ? "skip" : "bad") : "none"; };
  // The result in a few words, and the rest of the sentence under it.
  const cut = says.indexOf(". "), head = cut < 0 ? says : says.slice(0, cut + 1), rest = cut < 0 ? "" : says.slice(cut + 2);
  const all = [...done.values()], over = going ? undefined : res ? (res.stopped ? undefined : all.every((o) => o.state === "passed") && all.length === set.requests.length ? "ok" : failed ? "bad" : "part") : past ? (runOk(past) ? "ok" : runPart(past) ? "part" : "bad") : undefined;
  const many = book.runs.length > 1;
  return (
    <div class="ts-run" data-fresh={res ? "" : undefined}>
      <header class="ts-run-head">
        <div class="ts-run-say" key={going ? "going" : "over"}>
          <p class="ts-over">{set.name}{live?.setName ? `, ${live.setName}` : ""}</p>
          <h2 data-tone={over}>{head}</h2>
          <p class="sr-only" role="status">{res ? says : ""}</p>
          {rest && <p class="ts-run-rest">{rest}</p>}
          <p class="muted">{going ? `They run in turn. ${set.stopOnFail ? "The first failure stops the run." : "A failure does not stop the others."}` : res ? `Took ${sayMs(res.ms)}` : past ? `${whenOf(past.at)}${past.by ? ", started by the Agent" : ""}` : `${sayTests(set)} to run, top to bottom.`}</p>
        </div>
        <div class="ts-run-do">
          {res && !res.stopped && <Button icon="copy" onClick={() => void copy()}>Copy report</Button>}
          {going ? <Button icon="stop" onClick={() => m.stopRun()}>Stop</Button> : <Button kind="primary" icon="play" disabled={!set.requests.length || m.busy()} onClick={() => void m.runAll(set.id)}>{res || past ? "Run again" : "Run all"}</Button>}
        </div>
      </header>
      {!going && ways}
      {/* The line. While a run goes on it is in pieces; when everything holds they close up into one, and what failed falls out of it. */}
      <div class="ts-tape" data-over={over} aria-hidden="true"><span>{set.requests.map((r) => <i key={r.id} data-tone={toneOf(r)} />)}</span>{over && <Mark tone={over === "part" ? "skip" : over} size={22} />}</div>
      <div class="ts-run-cols" data-side={side && many ? "" : undefined}>
        <ol class="ts-steps" aria-label="What was run">{set.requests.map((r) => <Step key={r.id} r={r} tone={toneOf(r)} o={done.get(r.id)} f={facts.get(r.id)} onOpen={() => m.show(r.id)} />)}</ol>
        {many && <Past runs={book.runs} said={said?.text ?? ""} detail={said?.detail ?? ""} />}
      </div>
    </div>
  );
}

function Step({ r, tone, o, f, onOpen }: { r: Req; tone: Tone; o?: Outcome; f?: Fact; onOpen: () => void }) {
  const status = o?.status ?? f?.status, ms = o?.ms ?? f?.ms, bad: { says: string; got?: string }[] = o ? o.checks.filter((c) => !c.ok).map((c) => line(r, c)) : (f?.checks ?? []).filter(([, ok]) => !ok).flatMap(([id]) => { const c = r.checks.find((x) => x.id === id); return c ? [{ says: sentence(c) }] : []; });
  const words = tone === "busy" ? (r.page ? "Running" : "Sending") : tone === "ok" ? "Passed" : tone === "skip" ? (r.page ? "Not run" : "Not sent") : tone === "bad" ? "Failed" : "Waiting";
  return (
    <li class="ts-step" data-tone={tone}>
      <button type="button" onClick={onOpen} aria-label={`${labelOf(r)}: ${words}. Open`}>
        <Mark tone={tone} size={20} />
        <span class="ts-step-name ell" title={labelOf(r)}>{labelOf(r)}</span>
        {r.page && <span class="ts-step-page ell"><Icon name="globe" size={12} />{sayPage(r.page)}</span>}
        <span class="ts-step-facts num">{status !== undefined && <span>{status} {statusWords(status)}</span>}{ms !== undefined && <span>{sayMs(ms)}</span>}<span class="ts-step-word">{words}</span></span>
        <Icon name="right" size={14} />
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
        const words = `${whenOf(r.at)}${r.set ? `, ${r.set}` : ""}: ${r.passed} of ${r.total} passed${r.skipped ? `, ${r.skipped} not run` : ""}, ${sayMs(r.ms)}${r.by ? ", started by the Agent" : ""}`;
        return <li key={r.id} data-ok={runOk(r) || runPart(r) ? "" : undefined} title={words}><span class="sr-only">{words}</span><i style={{ height: `${Math.round(18 + (r.ms / most) * 34)}px` }} aria-hidden="true" />{!runOk(r) && !runPart(r) && <Icon name="x" size={10} stroke={2.6} />}</li>;
      })}</ol>
      <p class="ts-past-key muted">Taller bars took longer. The last {runs.length === 1 ? "run is" : `${runs.length} runs are`} kept, without any answers.</p>
    </section>
  );
}
