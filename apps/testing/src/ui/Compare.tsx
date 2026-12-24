// Labs, "Compare two servers": the same requests sent to both, and every answer that differs, each difference a sentence.
import { Banner, Button, Dialog, EmptyPanel, Icon, Select } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { labelOf } from "../core/address";
import { type Compared, type Diff, changesData, reportCompare, sayKey, saysCompare, seen } from "../core/compare";
import type { Collection, Req } from "../core/types";
import { explain } from "../host";
import type { Tests } from "../model";
import { Mark, whenOf } from "./parts";

export function CompareView({ m, set, values }: { m: Tests; set: Collection; values: () => void }) {
  const now = m.state.compare, { a, b } = m.compare.sets(), sets = m.state.values.sets, [asking, setAsking] = useState(false), changing = set.requests.filter(changesData);
  if (!now) return null;
  const back = <div class="ts-back-run"><Button size="sm" kind="ghost" icon="left" onClick={() => m.showRun(set.id)}>Runs of {set.name}</Button></div>;
  if (sets.length < 2 || !a || !b) return (
    <div class="ts-run">{back}<EmptyPanel icon="columns" title="Two servers need two sets of values" action={{ label: "Open values", onClick: values }}>Write the server in each address as a value, like {"{{base}}"}. Then keep one set of values for each server, such as Test server and Live server.</EmptyPanel></div>
  );
  const { live, rows } = now, why = live ? null : m.compare.why(), ignored = (id: string) => set.requests.find((r) => r.id === id)?.ignore ?? [], said = rows ? saysCompare(rows, ignored) : undefined, options = sets.map((s) => ({ value: s.id, label: s.name || "Set without a name" }));
  const go = () => { if (changing.length) setAsking(true); else void m.compare.run(false); };
  const copy = async () => { if (!rows) return; try { await m.host.copy(reportCompare(set, rows, { a: a.name, b: b.name }, whenOf(now.at))); m.say("Report copied"); } catch (e) { m.say(explain(e), undefined, true); } };
  return (
    <div class="ts-run" data-fresh={rows ? "" : undefined}>
      {back}
      <header class="ts-run-head">
        <div class="ts-run-say" key={live ? "going" : rows ? "over" : "first"}>
          <p class="ts-over">{set.name}, two servers</p>
          <h2>{live ? (live.total ? `${live.done} of ${live.total} sent.` : "Starting.") : said?.head ?? (now.stopped ? "Stopped. Nothing was compared." : "What differs?")}</h2>
          <p class="sr-only" role="status">{said ? `${said.head} ${said.rest}` : ""}</p>
          {said?.rest && <p class="ts-run-rest">{said.rest}</p>}
          <p class="muted">{live ? `${a.name} is asked twice, to see what changes by itself.` : rows ? whenOf(now.at) : "The same requests go to both. Answers are compared by what they say, not letter by letter."}</p>
        </div>
        <div class="ts-run-do">
          {rows && <Button icon="copy" onClick={() => void copy()}>Copy report</Button>}
          {live ? <Button icon="stop" onClick={() => m.compare.stop()}>Stop</Button> : <Button kind="primary" icon="columns" disabled={!!why || m.busy()} onClick={go}>{rows ? "Compare again" : "Compare"}</Button>}
        </div>
      </header>
      <div class="ts-two">
        <Select label="Was" value={a.id} options={options} disabled={!!live} onChange={(v) => m.compare.choose("a", v)} />
        <Icon name="right" size={14} />
        <Select label="Now" value={b.id} options={options} disabled={!!live} onChange={(v) => m.compare.choose("b", v)} />
      </div>
      {why && <Banner tone="warn" role="note" action={<Button size="sm" onClick={values}>Open values</Button>}>{why}</Banner>}
      {live && <div class="ts-tape" aria-hidden="true"><span><i data-tone="busy" style={{ flex: Math.max(live.done, 0.02) }} /><i style={{ flex: Math.max(0, live.total - live.done) }} /></span></div>}
      {!why && <ol class="ts-steps" aria-label="Answers compared" data-dim={live ? "" : undefined}>{set.requests.map((r) => <Row key={r.id} m={m} r={r} x={rows?.find((x) => x.id === r.id)} live={!!live} />)}</ol>}
      {asking && (
        <Dialog title={changing.length === 1 ? "One request changes data" : `${changing.length} requests change data`} width={480} onClose={() => setAsking(false)}
          sub={`Comparing sends ${changing.length === 1 ? "it" : "each of them"} for real: twice to ${a.name} and once to ${b.name}.`}
          footer={<><Button kind="ghost" onClick={() => setAsking(false)}>Cancel</Button><span class="ts-gap" /><Button onClick={() => { setAsking(false); void m.compare.run(true); }}>Send to both servers</Button><Button kind="primary" onClick={() => { setAsking(false); void m.compare.run(false); }}>Leave {changing.length === 1 ? "it" : "them"} out</Button></>}>
          <ul class="ts-look">{changing.map((r) => <li key={r.id}><span class="ts-verb">{r.method}</span><span><strong class="ell">{labelOf(r)}</strong><span class="ell mono" title={r.url}>{r.url}</span></span></li>)}</ul>
        </Dialog>
      )}
    </div>
  );
}

function Row({ m, r, x, live }: { m: Tests; r: Req; x?: Compared; live: boolean }) {
  const diffs = x && !x.not ? seen(x, r.ignore) : [], state = !x ? "none" : x.not ? "not" : diffs.length ? "differs" : "same", list = useRef<HTMLLIElement>(null);
  const word = { none: live ? "Waiting" : "Not compared yet", not: "Not compared", differs: diffs.length === 1 ? "Differs" : `${diffs.length} things differ`, same: "The same" }[state];
  // What was pressed goes with its row, so the keyboard moves to the next one.
  const count = useRef(diffs.length), pressed = useRef(false);
  useEffect(() => { if (pressed.current && diffs.length < count.current) (list.current?.querySelector<HTMLElement>(".ts-diff button") ?? list.current?.querySelector<HTMLElement>("button"))?.focus(); pressed.current = false; count.current = diffs.length; }, [diffs.length]);
  return (
    <li ref={list} class="ts-step ts-cmp" data-state={state}>
      <button type="button" onClick={() => m.show(r.id)} aria-label={`${labelOf(r)}: ${word}. Open`}>
        {state === "differs" ? <span class="ts-mark ts-mark-differs" aria-hidden="true">≠</span> : <Mark tone={state === "same" ? "ok" : state === "not" ? "skip" : "none"} size={20} />}
        <span class="ts-step-name ell" title={labelOf(r)}>{labelOf(r)}</span>
        <span class="ts-step-facts"><span>{r.page ? "Page check" : r.method}</span><span class="ts-step-word">{word}</span></span>
        <Icon name="right" size={13} />
      </button>
      {x?.not && <p class="ts-cmp-note">{x.not}.</p>}
      {diffs.length > 0 && <ul class="ts-diffs">{diffs.map((d) => <DiffRow key={d.key} d={d} onIgnore={() => { pressed.current = true; m.compare.ignore(r.id, d.key); }} />)}</ul>}
      {!!x && !x.not && x.steady.length > 0 && <p class="ts-cmp-note">Changes on every call, so not compared: {names(x.steady)}.</p>}
      {!!r.ignore?.length && <p class="ts-cmp-note">You ignore: {r.ignore.map((k, i) => <span key={k}>{i > 0 && ", "}<code>{sayKey(k)}</code> <button type="button" class="ts-link" aria-label={`Compare ${sayKey(k)} again`} onClick={() => m.compare.unignore(r.id, k)}>compare again</button></span>)}</p>}
    </li>
  );
}
const names = (keys: string[]) => <>{keys.slice(0, 5).map((k, i) => <span key={k}>{i > 0 && ", "}<code>{sayKey(k)}</code></span>)}{keys.length > 5 && ` and ${keys.length - 5} more`}</>;

function DiffRow({ d, onIgnore }: { d: Diff; onIgnore: () => void }) {
  return (
    <li class="ts-diff">
      <span><code>{d.where}</code> {d.says}{d.more ? <span class="muted">, and {d.more} more like it</span> : null}</span>
      <Button size="sm" kind="ghost" label={`Ignore ${sayKey(d.key)} from now on`} onClick={onIgnore}>Ignore from now on</Button>
    </li>
  );
}
