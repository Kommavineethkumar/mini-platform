// Labs, "Pretend server": a collection that answers in the place of the real server, at an address only this computer has. On one
// side what it answers and how badly it behaves; on the other what called, as it happens.
import { Banner, Button, Dialog, Field, Icon, NumberField, Select, TextArea, Toggle } from "@mini/kit";
import { useState } from "preact/hooks";
import { labelOf } from "../core/address";
import { statusWords } from "../core/checks";
import { type Call, type Expect, type Given, MAX_CALLS, MOODS, type Mood, type Part, type Row, SLOW, STAND_IN, TIMES, coverGiven, forCall, fromAnswer, judgeCalls, newGiven, rowFor, sayCall, sayExpect, sayParts, serversOf, spotOf } from "../core/pretend";
import { METHODS, type Collection, type Method, type Pair, newId } from "../core/types";
import { explain } from "../host";
import type { Tests } from "../model";
import { Pairs } from "./Pairs";
import { Mark, sayBytes } from "./parts";

export function PretendView({ m, set, side }: { m: Tests; set: Collection; side: boolean }) {
  const p = m.pretend, now = p.at(set.id), on = now?.state === "on", rows = p.rows(set), kept = rows.filter((r) => r.given), ready = p.ready(set), ran = now?.url ? now : undefined, port = p.of(set.id).port, url = on ? now.url : port ? `http://127.0.0.1:${port}` : undefined;
  const [editing, setEditing] = useState<{ row?: Row; given: Given } | null>(null), servers = serversOf(set, m.look), other = m.state.pretending && m.state.pretending.set !== set.id && m.pretend.running() ? m.setOf(m.state.pretending.set) : undefined;
  const expects = kept.flatMap(({ given: g }) => (g?.expect && ran ? [judgeCalls(g.expect, ran.counts[g.id] ?? 0, on)] : [])), held = expects.filter((x) => x.tone === "ok").length;
  const copy = async () => { try { await m.host.copy(url ?? ""); m.say("Address copied"); } catch (e) { m.say(explain(e), undefined, true); } };
  const head = on ? (now.down ? "Everything is down." : "Answering.") : now?.state === "starting" ? "Starting." : now && !now.error ? "Stopped." : kept.length ? "Ready to answer." : "Nothing to answer with yet.";
  const instead = servers.length === 1 ? servers[0] : "the real server";
  return (
    <div class="ts-run ts-pretend">
      <div class="ts-back-run"><Button size="sm" kind="ghost" icon="left" onClick={() => m.showRun(set.id)}>Runs of {set.name}</Button></div>
      <header class="ts-run-head">
        <div class="ts-run-say">
          <p class="ts-over">{set.name}, pretend server</p>
          <h2>{head}</h2>
          {expects.length > 0 && <p class="ts-run-rest">{held} of {expects.length} called as often as expected.</p>}
          <p class="muted">Point your own program at this address in place of {instead}. It gives the answers below, and only this computer can reach it.</p>
        </div>
      </header>
      <div class="ts-socket" data-on={on ? "" : undefined} data-down={on && now.down ? "" : undefined}>
        <span class="ts-socket-state"><i aria-hidden="true" />{on ? "On" : "Off"}</span>
        {url ? <code class="ts-socket-at" title={url}>{url}</code> : <span class="ts-socket-at muted">The address shows here when you start</span>}
        {url && <Button kind="ghost" icon="copy" onClick={() => void copy()}>Copy</Button>}
        {on ? <Button icon="stop" onClick={() => void p.stop()}>Stop</Button> : <Button kind="primary" icon="play" disabled={now?.state === "starting"} onClick={() => void p.start(set.id)}>Start</Button>}
      </div>
      <p class="sr-only" role="status">{on ? `Answering at ${now.url}` : ""}</p>
      {now?.error && !on && <Banner tone="danger" action={now.taken ? <Button size="sm" onClick={() => void p.start(set.id, true)}>Use another address</Button> : undefined}>{now.error}</Banner>}
      {other && !now && <p class="ts-hint">{other.name} is answering now. Starting this one stops it.</p>}
      {on && (
        <div class="ts-down">
          <Toggle on={now.down} label="Everything is down" onChange={(v) => p.down(v)} />
          <span><b>Everything is down</b><span class="muted">Every call gets 503, whatever is chosen below.</span></span>
        </div>
      )}
      <div class="ts-run-cols" data-side={side && now?.state === "on" ? "" : undefined}>
        <section class="ts-gives" aria-label="What it answers">
          <header>
            <h3>What it answers</h3>
            {ready.length > 1 && <Button size="sm" onClick={() => p.useLast(set, ready.map((r) => r.id))}>Use the last {ready.length} answers</Button>}
            <Button size="sm" kind="ghost" icon="plus" onClick={() => setEditing({ given: newGiven({ path: "" }) })}>Add an answer</Button>
          </header>
          {rows.length > 0 ? <ul class="ts-steps">{rows.map((r) => <Gives key={r.id} m={m} set={set} r={r} count={ran ? ran.counts[r.given?.id ?? ""] ?? 0 : undefined} on={on} onEdit={(given) => setEditing({ row: r, given })} />)}</ul>
            : <p class="ts-hint">This collection has no requests with an address. Add an answer to give one yourself.</p>}
          {ready.length > 0 && <p class="ts-hint">An answer can hold somebody's data. The ones you keep stay on this device, with passwords and keys replaced.</p>}
        </section>
        {on && <Calls key={now.id} m={m} calls={now.calls} rows={rows} onAdd={(c) => { const row = rowFor(rows, c); setEditing(row?.req && !row.given ? { row, given: newGiven({ req: row.id, method: row.spot.method }) } : { given: forCall(c) }); }} />}
      </div>
      {editing && <AnswerDialog m={m} set={set} row={editing.row} from={editing.given} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** A path with its open places marked: whatever stands there is taken. */
function Where({ method, parts }: { method: string; parts: Part[] }) {
  return (
    <span class="ts-where"><span class="ts-verb">{method}</span><span class="mono" title={sayParts(parts)}>{parts.length ? parts.map((x, i) => <span key={i}>/{"text" in x ? x.text : <>{x.before}<span class="ts-any" title="Any value fits here">{x.name || x.any}</span>{x.after}</>}</span>) : "/"}</span></span>
  );
}

function Gives({ m, set, r, count, on, onEdit }: { m: Tests; set: Collection; r: Row; count?: number; on: boolean; onEdit: (g: Given) => void }) {
  const { given: g, req, spot } = r, p = m.pretend, name = req ? labelOf(req) : sayParts(spot.parts), last = req && m.state.outcomes[req.id]?.answer, judged = g?.expect && count !== undefined ? judgeCalls(g.expect, count, on) : undefined;
  const words = <span class="ts-gives-words"><span class="ts-step-name ell" title={name}>{req ? name : <Where method={spot.method} parts={spot.parts} />}</span><span class="ts-gives-sub">{req && <Where method={spot.method} parts={spot.parts} />}{g && <span class="num">{g.status} {statusWords(g.status)}</span>}{g && count !== undefined && !g.expect && <span class="num">{count === 1 ? "1 call" : `${count} calls`}</span>}</span></span>;
  if (!g) return (
    <li class="ts-give" data-none="">
      <div class="ts-give-main">{words}</div>
      <div class="ts-give-do"><span class="ts-hint">No answer kept</span>{last && <Button size="sm" label={`Use the last answer of ${name}`} onClick={() => p.useLast(set, [r.id])}>Use the last answer</Button>}<Button size="sm" kind="ghost" label={`Write an answer for ${name}`} onClick={() => onEdit(newGiven({ req: r.id, method: spot.method }))}>Write one</Button></div>
    </li>
  );
  return (
    <li class="ts-give" data-mood={g.mood === "normal" ? undefined : g.mood}>
      <button type="button" class="ts-give-main" aria-haspopup="dialog" aria-label={`Change the answer of ${name}`} onClick={() => onEdit(g)}>{words}<Icon name="edit" size={13} /></button>
      <div class="ts-give-do">
        <Select<Mood> ariaLabel={`How ${name} is answered`} value={g.mood} options={MOODS} onChange={(mood) => p.mood(set.id, g.id, { mood })} />
        {g.mood === "slow" && <Select ariaLabel={`How slowly ${name} is answered`} value={String(g.seconds)} options={SLOW.some((s) => s.value === String(g.seconds)) ? SLOW : [...SLOW, { value: String(g.seconds), label: `${g.seconds} seconds` }]} onChange={(v) => p.mood(set.id, g.id, { seconds: Number(v) })} />}
        {g.mood !== "normal" && g.mood !== "slow" && <Select ariaLabel={`How often ${name} does this`} value={String(g.times)} options={TIMES} onChange={(v) => p.mood(set.id, g.id, { times: Number(v) })} />}
        {g.mood !== "normal" && g.times > 0 && <span class="ts-hint">then works</span>}
      </div>
      {g.expect && <p class="ts-give-want" data-tone={judged?.tone}>{judged ? <Mark tone={judged.tone} size={14} /> : <Icon name="flag" size={13} />}{judged ? judged.says : sayExpect(g.expect)}</p>}
    </li>
  );
}

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function Calls({ m, calls, rows, onAdd }: { m: Tests; calls: Call[]; rows: Row[]; onAdd: (c: Call) => void }) {
  const [open, setOpen] = useState<string | null>(null), first = calls[0], lost = first && first.how === "none" ? sayCall(first).says : "";
  return (
    <section class="ts-calls" aria-label="What called">
      <header><h3>What called</h3>{calls.length > 0 && <Button size="sm" kind="ghost" icon="refresh" title="Empties the list, and counts from the start" onClick={() => m.pretend.startOver()}>Start over</Button>}</header>
      <p class="sr-only" role="status">{lost}</p>
      {!first ? <p class="ts-calls-none"><Icon name="server" size={18} /><span>Waiting for the first call. Run your program, or open the address with a path of yours.</span></p> : (
        <ol class="ts-steps">{calls.map((c) => {
          const { tone, says } = sayCall(c), shown = open === c.id;
          return (
            <li key={c.id} class="ts-called" data-tone={tone} data-open={shown ? "" : undefined}>
              <button type="button" aria-expanded={shown} onClick={() => setOpen(shown ? null : c.id)}>
                <Mark tone={tone === "bad" ? "bad" : tone} size={16} />
                <span class="ts-called-words"><span class="ts-where"><span class="ts-verb">{c.method}</span><span class="mono ell" title={c.target}>{c.target}</span></span><span class="ts-called-says">{says}</span></span>
                <time class="num" dateTime={new Date(c.at).toISOString()}>{clock.format(c.at)}</time>
              </button>
              {c.how === "none" && (rowFor(rows, c)?.given ? <p class="ts-called-since">It has an answer from now on.</p> : <Button size="sm" icon="plus" label={`Add an answer for ${c.method} ${c.path}`} onClick={() => onAdd(c)}>Add an answer</Button>)}
              {shown && <Sent c={c} />}
            </li>
          );
        })}</ol>
      )}
      {calls.length >= MAX_CALLS && <p class="ts-hint">The last {MAX_CALLS} calls are shown.</p>}
      {first && <p class="ts-hint">Calls are gone when you stop. Passwords and keys in them are covered.</p>}
    </section>
  );
}

const tidy = (s: string): string => { try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; } };
/** What the program sent, with its keys covered. */
function Sent({ c }: { c: Call }) {
  return (
    <div class="ts-sent">
      <h4>Headers</h4>
      <dl>{c.headers.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <h4>Body{c.size > 0 && <span class="muted">{sayBytes(c.size)}</span>}</h4>
      {c.size > 0 ? <pre>{tidy(c.body)}</pre> : <p class="muted">Nothing was sent in it.</p>}
    </div>
  );
}

const WANTS: { value: "none" | Expect["op"]; label: string }[] = [{ value: "none", label: "Not checked" }, { value: "exactly", label: "Exactly" }, { value: "atLeast", label: "At least" }];

function AnswerDialog({ m, set, row, from, onClose }: { m: Tests; set: Collection; row?: Row; from: Given; onClose: () => void }) {
  const [g, setG] = useState(from), [heads, setHeads] = useState<Pair[]>(() => pairs(from.headers)), [error, setError] = useState("");
  const req = row?.req, own = !req, there = m.pretend.of(set.id).answers.some((x) => x.id === from.id), spot = spotOf(g, req, m.look), names = spot.parts.flatMap((x) => ("name" in x && x.name ? [x.name] : [])), last = req && m.state.outcomes[req.id]?.answer;
  const put = (patch: Partial<Given>) => { setG((x) => ({ ...x, ...patch })); setError(""); };
  const full: Given = { ...g, headers: heads.filter((h) => h.name.trim()).map((h) => [h.name.trim(), h.value]) }, { covered } = coverGiven(full);
  const useLast = () => { if (!req || !last) return; const made = fromAnswer(req, last, g); if ("error" in made) { setError(made.error); return; } setG(made.given); setHeads(pairs(made.given.headers)); };
  const save = () => {
    if (!(g.status >= 200 && g.status <= 599)) { setError("The status has to be from 200 to 599."); return; }
    if (own && !/^\/?[^\s?#/]/.test(g.path)) { setError("Say which address it answers, like /v2/users."); return; }
    if (full.headers.some(([k, v]) => !/^[!#$%&'*+\-.^_`|~\w]+$/.test(k) || /[\r\n\0]/.test(v))) { setError("One of the headers has a name or a value that cannot be sent."); return; }
    if (m.pretend.keep(set.id, { ...full, path: own ? `/${g.path.trim().replace(/^\/+/, "")}` : "" })) onClose();
  };
  const more = !!g.expect || !!g.query || heads.some((h) => !/^content-type$/i.test(h.name));
  return (
    <Dialog title={req ? `Answer for ${labelOf(req)}` : there ? "Change the answer" : "Add an answer"} sub={req ? <Where method={spot.method} parts={spot.parts} /> : "It is given to every call to this address."} width={600} onClose={onClose}
      footer={<>{there && <Button kind="ghost" icon="trash" onClick={() => { m.pretend.drop(set.id, from.id); onClose(); }}>Delete</Button>}<span class="ts-gap" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={save}>Keep this answer</Button></>}>
      <div class="ts-open ts-write">
        {own && (
          <div class="ts-write-at">
            <Select<Method> label="Method" width={110} value={g.method} options={METHODS.map((x) => ({ value: x, label: x }))} onChange={(method) => put({ method })} />
            <div class="ts-write-path"><Field label="Address" mono value={g.path} placeholder="/v2/users" onInput={(path) => put({ path })} /></div>
          </div>
        )}
        {own && spot.parts.some((x) => "any" in x) && <p class="ts-hint">{sayAny(spot.parts)}</p>}
        <div class="ts-write-at">
          <NumberField label="Status" width={110} value={g.status || null} min={200} max={599} step={1} onInput={(v) => put({ status: v ?? 0 })} />
          <p class="ts-hint ts-write-status">{statusWords(g.status)}</p>
          <span class="ts-gap" />
          {last && <Button icon="history" onClick={useLast}>Use the last answer</Button>}
        </div>
        <TextArea label="What it says" mono resizable rows={9} value={g.body} placeholder={'{ "users": [] }'} onInput={(body) => put({ body })} hint={names.length ? <>Write <code>{`{{${names[0]}}}`}</code> to give back the one that was asked for.</> : undefined} />
        {covered > 0 && <p class="ts-hint ts-write-lock"><Icon name="lock" size={13} /><span>{covered === 1 ? "One value looks like a password or key. It is" : `${covered} values look like passwords or keys. They are`} kept as <code>{STAND_IN}</code>.</span></p>}
        <details class="ts-write-more" open={more}>
          <summary>More details</summary>
          <div class="ts-open">
            <div class="ts-write-at">
              <Select label="Should be called" width={140} value={g.expect?.op ?? "none"} options={WANTS} onChange={(op) => put({ expect: op === "none" ? undefined : { op, n: g.expect?.n ?? 1 } })} />
              {g.expect && <NumberField label="Times" width={90} value={g.expect.n} min={g.expect.op === "exactly" ? 0 : 1} max={9999} step={1} onInput={(n) => g.expect && put({ expect: { ...g.expect, n: Math.max(0, Math.round(n ?? 0)) } })} />}
            </div>
            {spot.query.length > 0 && <label class="ts-write-tick"><input type="checkbox" checked={!!g.query} onChange={(e) => put({ query: e.currentTarget.checked || undefined })} /><span>Only when it also asks for {spot.query.map((q, i) => <span key={q.name}>{i > 0 && ", "}<code>{q.name}</code></span>)}</span></label>}
            <div><span class="lbl">Headers</span><Pairs what="Header" switches={false} items={heads} onChange={setHeads} /></div>
          </div>
        </details>
        {error && <p class="ts-hero-bad" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
const pairs = (list: [string, string][]): Pair[] => list.map(([name, value]) => ({ id: newId("p"), name, value }));
const sayAny = (parts: Part[]): string => { const open = parts.flatMap((x) => ("any" in x ? [x.name || x.any] : [])); return `Any value fits in place of ${open.join(" and ")}.`; };
