// What should stay true of an answer, one sentence a line. Press a sentence to change it where it stands.
import { Button, Field, Icon, IconButton, MenuItem, Popover, Select, useKeepFocus } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { type CheckResult, TYPES, gotLine, needsValue, opsFor, sayMs, sentence, statusCheck, subjectOf, textCheck, timeCheck, withOp, withValue } from "../core/checks";
import { sayPlace } from "../core/json";
import type { Outcome } from "../core/run";
import { secretName } from "../core/secrets";
import type { Check, CheckOp, Req } from "../core/types";
import type { Tests } from "../model";
import { Mark, type Spot, spotOf } from "./parts";

export function Checks({ m, req, outcome, fresh, onFresh }: { m: Tests; req: Req; outcome?: Outcome; fresh?: string; onFresh: (id?: string) => void }) {
  const [adding, setAdding] = useState<Spot | null>(null), box = useRef<HTMLUListElement>(null), root = useRef<HTMLElement>(null);
  useKeepFocus(root);
  const results = new Map((outcome?.checks ?? []).map((c) => [c.id, c])), judged = outcome?.answer !== undefined, good = req.checks.filter((c) => results.get(c.id)?.ok).length;
  const set = (id: string, c: Check) => m.change(req.id, (r) => ({ ...r, checks: r.checks.map((x) => (x.id === id ? c : x)) }));
  const add = (c: Check) => { setAdding(null); m.change(req.id, (r) => ({ ...r, checks: [...r.checks, c] })); if (c.on === "text") onFresh(c.id); };
  const remove = (c: Check) => {
    const i = req.checks.findIndex((x) => x.id === c.id);
    onFresh(undefined);
    m.change(req.id, (r) => ({ ...r, checks: r.checks.filter((x) => x.id !== c.id) }));
    m.say("Check removed", () => m.change(req.id, (r) => ({ ...r, checks: [...r.checks.slice(0, i), c, ...r.checks.slice(i)] })));
    const panel = box.current?.closest(".ts-checks");
    requestAnimationFrame(() => (box.current?.querySelectorAll<HTMLElement>(".ts-check-say")[Math.min(i, req.checks.length - 2)] ?? panel?.querySelector<HTMLElement>(".ts-add-check"))?.focus());
  };
  const status = outcome?.status, ms = outcome?.answer?.ms;
  return (
    <section ref={root} class="ts-checks" aria-label="Checks">
      <header>
        <h2>Checks</h2>
        {judged && req.checks.length > 0 && <span class="num ts-tally" data-tone={good === req.checks.length ? "ok" : "bad"}>{good === req.checks.length ? (good === 1 ? "It holds" : good === 2 ? "Both hold" : `All ${good} hold`) : req.checks.length === 1 ? "It does not hold" : `${req.checks.length - good} of ${req.checks.length} failed`}</span>}
        <Button class="ts-add-check" size="sm" kind="ghost" icon="plus" haspopup="menu" expanded={!!adding} onClick={(e) => setAdding(adding ? null : spotOf(e.currentTarget as HTMLElement, 240))}>Add</Button>
      </header>
      {req.checks.length === 0 ? <p class="ts-hint">{judged ? "Press a value in the answer to check that it stays that way. Until then, any answer that is a success passes." : "Send the request, then press what you see in the answer to make a check of it."}</p> : (
        <ul ref={box}>{req.checks.map((c) => <CheckRow key={c.id} c={c} r={results.get(c.id)} judged={judged} open={fresh === c.id} onOpen={(o) => onFresh(o ? c.id : undefined)} named={m.state.labs.rows} onChange={(x) => set(c.id, x)} onRemove={() => remove(c)} />)}</ul>
      )}
      {req.keeps.length > 0 && (
        <div class="ts-keeps">
          <h3>Kept for the next requests</h3>
          <ul>{req.keeps.map((k) => {
            const v = m.state.kept[k.name], now = v?.from === req.id ? v.value : undefined, hide = secretName(k.name) || k.path.some((p) => typeof p === "string" && secretName(p));
            return <li key={k.id}><Icon name="tag" size={14} /><span><code>{`{{${k.name}}}`}</code><span class="muted">{now === undefined ? ` from ${sayPlace(k.path)}` : hide ? " is kept" : <> is <b title={now}>{now.length > 40 ? `${now.slice(0, 40)}…` : now}</b></>}</span></span><IconButton icon="x" size={14} label={`Stop keeping ${k.name}`} onClick={() => m.change(req.id, (r) => ({ ...r, keeps: r.keeps.filter((x) => x.id !== k.id) }))} /></li>;
          })}</ul>
        </div>
      )}
      {adding && (
        <Popover x={adding.x} y={adding.y} up={adding.up} width={240} label="Add a check" onClose={() => setAdding(null)}>
          <MenuItem icon="check" onClick={() => add(statusCheck(status ?? 200))}>Status is {status ?? 200}</MenuItem>
          <MenuItem icon="clock" onClick={() => add(timeCheck(ms ?? 500))}>Answers within {sayMs(Number(timeCheck(ms ?? 500).value))}</MenuItem>
          <MenuItem icon="search" onClick={() => add(textCheck())}>Contains some text…</MenuItem>
        </Popover>
      )}
    </section>
  );
}

function CheckRow({ c, r, judged, open, named, onOpen, onChange, onRemove }: { c: Check; r?: CheckResult; judged: boolean; open: boolean; /** Labs: a check may compare with a value by its name, so the box takes more than a number. */ named: boolean; onOpen: (open: boolean) => void; onChange: (c: Check) => void; onRemove: () => void }) {
  const row = useRef<HTMLLIElement>(null), was = useRef(open), tone = !judged || !r ? "none" : r.ok ? "ok" : "bad", says = sentence(c);
  useEffect(() => {
    if (open) { const f = row.current?.querySelector<HTMLInputElement>("input"); f?.focus(); f?.select(); }
    else if (was.current) row.current?.querySelector<HTMLElement>(".ts-check-say")?.focus();
    was.current = open;
  }, [open]);
  const ops = opsFor(c);
  return (
    <li ref={row} class="ts-check" data-tone={tone} data-open={open ? "" : undefined} onKeyDown={(e) => { if (open && (e.key === "Escape" || (e.key === "Enter" && e.target instanceof HTMLInputElement))) { e.preventDefault(); e.stopPropagation(); onOpen(false); } }}>
      <Mark tone={tone} size={18} />
      {open ? (
        <fieldset class="ts-check-edit" aria-label={`Change: ${says}`}>
          <span class="ts-check-who">{subjectOf(c)}</span>
          {ops.length > 1 && <Select<CheckOp> ariaLabel="What to check" value={c.op} options={ops.map((o) => ({ value: o.op, label: o.label }))} onChange={(op) => onChange(withOp(c, op))} />}
          {c.op === "type" && <Select ariaLabel="Kind of value" value={c.value} options={TYPES as { value: string; label: string }[]} onChange={(v) => onChange({ ...c, value: v })} />}
          {needsValue(c) && <Field ariaLabel={c.on === "time" ? "Milliseconds" : "Expected value"} value={c.value} type={!named && (c.on === "time" || c.op === "atLeast" || c.on === "status") ? "number" : "text"} width={!named && (c.on === "time" || c.on === "status" || c.op === "atLeast") ? 96 : 200} onInput={(v) => onChange(withValue(c, v))} />}
          {ops.length === 1 && c.on === "time" && <span class="muted">ms</span>}
          <span class="ts-check-end"><Button size="sm" onClick={() => onOpen(false)}>Done</Button><IconButton icon="trash" label="Remove this check" size={14} onClick={onRemove} /></span>
        </fieldset>
      ) : (
        <button type="button" class="ts-check-say" aria-label={`${says}. ${tone === "ok" ? "Holds." : tone === "bad" && r ? `Failed, ${gotLine(r)}.` : ""} Change`} onClick={() => onOpen(true)}><Sentence c={c} /></button>
      )}
      {tone === "bad" && r && <p class="ts-check-got">{r.lost ? "The value to compare with was not saved. Type it again." : `E${gotLine(r).slice(1)}`}</p>}
    </li>
  );
}

/** The sentence with the place and the value set apart, so a list of them can be scanned. */
export function Sentence({ c }: { c: Check }) {
  const who = subjectOf(c), says = sentence(c);
  if (!says.startsWith(who) || (c.on !== "body" && c.on !== "header")) return <>{says}</>;
  return <><code>{who}</code>{says.slice(who.length)}</>;
}
