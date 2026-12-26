// The work panel above the message box: what a setup that says how to work lets the person fill in, watch and decide
// (core/harness/). One line until it is opened; before the first message it is open, since filling it in is the point then.
// Mini draws the same parts for every setup, in the order the setup names. Loaded only when a chat has such a setup.
import { Button, Field, Icon, LinkButton, Pill, Segmented, TextArea } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BASIS_WORDS, indicatorOf, readRule, valueIn } from "../../core/harness/indicators";
import { inUse } from "../../core/harness/kept";
import { sayNumber, standOf, type Standing } from "../../core/harness/numbers";
import type { RequestCheck } from "../../core/harness/request";
import { TIMES, timeWords } from "../../core/harness/time";
import type { Fill, Indicator, PanelPart, Sign, Target, Tone, WorkNote, WorkSpec, WorkState } from "../../core/harness/types";
import { openView } from "../common";
import type { Setup } from "../../core/setups";
import type { Controller, UiState } from "../controller";
import { workSpec } from "./panelActions";
import "./work.css";

const PILL: Readonly<Record<Tone, "ok" | "warn" | "danger" | "neutral">> = { ok: "ok", warn: "warn", bad: "danger", none: "neutral" };
const STANDS: Readonly<Record<Standing, { word: string; tone: Tone }>> = {
  reached: { word: "Reached", tone: "ok" }, closer: { word: "Closer", tone: "ok" }, same: { word: "No change", tone: "warn" },
  worse: { word: "Worse", tone: "bad" }, started: { word: "First readings", tone: "none" }, none: { word: "Not measured", tone: "none" },
};
const ANY = "any";
const timeKey = (m: number | null | undefined): string => (m === null ? ANY : m === undefined ? "" : String(m));
const TIME_ITEMS = TIMES.map((m) => ({ value: timeKey(m), label: m === 0 ? "None" : m === null ? "Any" : `${m} min` }));

interface Seen { i: Indicator & { how?: string }; sign: Sign }
/** What the indicators say. While a message is being written, the one about the request goes by the words in the box. */
export function signsNow(spec: WorkSpec, w: WorkState, request?: RequestCheck): Seen[] {
  return [...spec.indicators, ...w.added].flatMap((raw) => {
    const i = indicatorOf(raw), live = raw.rule === "known" || (raw.rule === "request" && request) || (raw.rule && !w.signs[raw.id]);
    const sign = live && raw.rule ? readRule(raw.rule, spec, w, { request, now: w.at }) : w.signs[raw.id];
    return sign && valueIn(raw, sign.value) ? [{ i, sign }] : [];
  });
}
const RANK: Readonly<Record<Tone, number>> = { bad: 0, warn: 1, ok: 2, none: 3 };
/** The folded panel in a few words: what needs a look first, and else how the targets stand. */
export function panelLine(seen: readonly Seen[], w: Pick<WorkState, "minutes" | "spentMs" | "asked">): string {
  const tone = (x: Seen) => valueIn(x.i, x.sign.value)?.tone ?? "none";
  // How the targets stand comes first once there are numbers. What was good about the request says little once the work has begun.
  const first = (x: Seen) => (x.i.id === "targets" && tone(x) !== "none" ? 0 : x.i.id === "request" || x.i.id === "known" ? 2 : 1);
  const top = [...seen].sort((a, b) => first(a) - first(b) || RANK[tone(a)] - RANK[tone(b)]).filter((x) => tone(x) !== "none").slice(0, 2);
  return [...top.map((x) => `${x.i.label}: ${valueIn(x.i, x.sign.value)!.label}`), ...(top.length < 2 && w.asked ? [timeWords(w)] : [])].join(" · ");
}

function Part({ title, children, note }: { title: string; children?: ComponentChildren; note?: string }) {
  return <section class="wp-part"><h4>{title}</h4>{note && <p class="muted wp-small">{note}</p>}{children}</section>;
}

/** A box that keeps what is typed until the person stops for a moment or leaves it, so the record is not written at each letter. */
function FillBox({ f, value, by, onKeep }: { f: Fill; value: string; by?: string; onKeep: (text: string) => void }) {
  const [text, setText] = useState(value);
  const typed = useRef(false), keep = useRef(onKeep), last = useRef(text);
  keep.current = onKeep;
  last.current = text;
  // An app, or another window, filled it in meanwhile: shown unless the person is typing here.
  useEffect(() => { if (!typed.current) setText(value); }, [value]);
  const flush = () => { if (typed.current) { typed.current = false; keep.current(last.current); } };
  useEffect(() => { if (!typed.current) return; const t = setTimeout(flush, 500); return () => clearTimeout(t); }, [text]);
  useEffect(() => flush, []);
  const many = text.length > 60 || text.includes("\n");
  return (
    <div class="wp-fill" onFocusOut={flush}>
      <TextArea label={f.label} value={text} rows={many ? 2 : 1} placeholder={f.hint} {...(by ? { hint: `Filled in by ${by}` } : {})} onInput={(v) => { typed.current = true; setText(v); }} />
    </div>
  );
}

function TargetRow({ t }: { t: Target }) {
  const s = standOf(t), n = (x: number | undefined) => (x === undefined ? undefined : sayNumber(x, t.unit)), stand = STANDS[s.standing];
  const way = s.goal !== undefined && s.before !== undefined && s.now !== undefined && s.goal !== s.before ? Math.max(0, Math.min(1, (s.now - s.before) / (s.goal - s.before))) : undefined;
  return (
    <li class="wp-target">
      <div class="wp-row"><span class="wp-grow">{t.text}</span><Pill kind={PILL[stand.tone]}>{stand.word}</Pill></div>
      {way !== undefined && <div class="wp-way" aria-hidden="true"><i style={{ width: `${Math.round(way * 100)}%` }} /></div>}
      {(s.before !== undefined || s.now !== undefined) && (
        <div class="muted wp-small">
          {[s.before !== undefined ? `before ${n(s.before)}` : "", s.now !== undefined ? `now ${n(s.now)}` : "", `${s.runs} ${s.runs === 1 ? "run" : "runs"}`, s.measured ? BASIS_WORDS.measured : "The Agent's word, not measured"].filter(Boolean).join(" · ")}
        </div>
      )}
    </li>
  );
}

function Signs({ c, spec, seen, more }: { c: Controller; spec: WorkSpec; seen: readonly Seen[]; more: boolean }) {
  const [open, setOpen] = useState("");
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState(""), [values, setValues] = useState(""), [wrong, setWrong] = useState(false);
  const at = seen.find((x) => x.i.id === open), value = at && valueIn(at.i, at.sign.value);
  const add = async () => {
    const ok = await c.workPanel.watch(spec, name, values.split(",").map((v) => v.trim()).filter(Boolean));
    setWrong(!ok);
    if (ok) { setAdding(false); setName(""); setValues(""); }
  };
  return (
    <Part title="Watch">
      <div class="wp-signs">
        {seen.map(({ i, sign }) => {
          const v = valueIn(i, sign.value)!;
          return (
            <button type="button" key={i.id} class="wp-sign" aria-expanded={open === i.id} onClick={() => setOpen(open === i.id ? "" : i.id)}>
              <span>{i.label}</span><Pill kind={PILL[v.tone]}>{v.label}</Pill>{sign.basis === "agent" && <span class="muted">its view</span>}
            </button>
          );
        })}
        {more && !adding && <Button size="sm" kind="ghost" icon="plus" onClick={() => setAdding(true)}>Watch something else</Button>}
      </div>
      {at && value && (
        <p class="wp-small wp-why" role="status">
          {at.sign.why ? `${at.sign.why}. ` : ""}<span class="muted">{BASIS_WORDS[at.sign.basis]}.{at.i.how ? ` ${at.i.how}` : ""}</span>
        </p>
      )}
      {adding && (
        <form class="wp-form" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <Field label="What to watch" value={name} onInput={setName} placeholder="Tone of the text" />
          <Field label="What it can be, with commas between" value={values} onInput={setValues} placeholder="Too stiff, Right, Too casual" {...(wrong ? { error: "Give it a name and two to five values." } : {})} />
          <div class="wp-acts"><Button size="sm" onClick={() => setAdding(false)}>Cancel</Button><Button size="sm" kind="primary" type="submit" disabled={!name.trim() || !values.includes(",")}>Watch it</Button></div>
        </form>
      )}
    </Part>
  );
}

function Choice({ c, w, n, onSay }: { c: Controller; w: WorkState; n: WorkNote; onSay?: (text: string) => void }) {
  const others = (n.options ?? []).filter((o) => o.label.toLowerCase() !== n.text.toLowerCase()), now = n.changed?.to ?? n.text;
  const from = (n.because ?? []).flatMap((id) => w.notes.find((x) => x.id === id && x.said) ?? []);
  const take = (to: string) => {
    void c.workPanel.instead(n.id, to);
    // Nothing runs, so nobody would read it: the words are put in the message box to send.
    if (!c.state.session.running) onSay?.(`${n.about ? `${n.about}: ` : ""}use “${to}” instead of “${now}”.`);
  };
  return (
    <li>
      {n.about && <div class="muted wp-small">{n.about}</div>}
      <div class="wp-row"><b class="wp-grow">{now}</b>{n.changed ? <Pill>{n.changed.by ? `From ${n.changed.by}` : "You chose this"}</Pill> : n.hard && <Pill kind="warn">Hard to undo</Pill>}</div>
      {n.why && !n.changed && <div class="wp-small">{n.why}</div>}
      {from.length > 0 && !n.changed && <div class="muted wp-small">From your answer: “{from[0]!.said}”</div>}
      {others.length > 0 && (
        <details class="ag-fold">
          <summary>{others.length === 1 ? "Another way" : `${others.length} other ways`}</summary>
          <ul class="wp-list">
            {[...others, ...(n.changed ? [{ label: n.text }] : [])].filter((o) => o.label !== now).map((o) => (
              <li key={o.label} class="wp-row">
                <span class="wp-grow">{o.label}<span class="muted wp-small wp-block">{["gives" in o && o.gives ? `Better: ${o.gives}` : "", "costs" in o && o.costs ? `But: ${o.costs}` : ""].filter(Boolean).join(". ")}</span></span>
                <Button size="sm" label={`Use ${o.label} instead`} onClick={() => take(o.label)}>Use this</Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function Guess({ c, n }: { c: Controller; n: WorkNote }) {
  const [fixing, setFixing] = useState(false), [text, setText] = useState("");
  return (
    <li>
      <div class="wp-row"><span class="wp-grow">{n.text}</span>{!n.changed && !fixing && <Button size="sm" kind="ghost" label={`Not so: ${n.text}`} onClick={() => setFixing(true)}>Not so</Button>}</div>
      {n.changed ? <div class="wp-small">{n.changed.by ? `From ${n.changed.by}` : "You said"}: {n.changed.to}</div> : n.other && <div class="muted wp-small">If not: {n.other}</div>}
      {fixing && !n.changed && (
        <form class="wp-form" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void c.workPanel.instead(n.id, text); setFixing(false); }}>
          <Field label="What is right?" value={text} onInput={setText} />
          <div class="wp-acts"><Button size="sm" onClick={() => setFixing(false)}>Cancel</Button><Button size="sm" kind="primary" type="submit" disabled={!text.trim()}>Say so</Button></div>
        </form>
      )}
    </li>
  );
}

function Learned({ c, s }: { c: Controller; s: UiState }) {
  const kept = s.workPanel!.kept, lessons = inUse(kept), changes = kept.changes.filter((x) => !x.undone).slice(-6).reverse();
  const [text, setText] = useState(""), [no, setNo] = useState<string>();
  const teach = async () => { const why = text.trim() ? await c.workPanel.teach(text) : undefined; setNo(why); if (!why) setText(""); };
  return (
    <Part title="Learned" note={lessons.length ? undefined : "Nothing yet. It adds a line when a task shows something useful for the next one."}>
      {kept.suggestions.map((x) => (
        <div key={x.id} class="wp-row wp-ask"><span class="wp-grow">Add this to how it works? {x.text}{x.why && <span class="muted wp-small wp-block">{x.why}</span>}</span>
          <Button size="sm" label={`Leave out: ${x.text}`} onClick={() => void c.workPanel.no(x.id)}>No</Button><Button size="sm" kind="primary" label={`Add: ${x.text}`} onClick={() => void c.workPanel.yes(x.id)}>Add</Button></div>
      ))}
      {lessons.length > 0 && <ul class="wp-list">{lessons.map((l) => (
        <li key={l.id} class="wp-row">
          <span class="wp-grow">{l.text}<span class="muted wp-small wp-block">{[l.from === "you" ? "You said so" : l.why ? `It saw: ${l.why}` : "From an earlier task", l.up ? `helped ${l.up} ${l.up === 1 ? "time" : "times"}` : ""].filter(Boolean).join(" · ")}</span></span>
          <Button size="sm" kind="ghost" label={`Forget: ${l.text}`} onClick={() => void c.workPanel.forget(l.id)}>Forget</Button>
        </li>
      ))}</ul>}
      <form class="wp-form" onSubmit={(e) => { e.preventDefault(); void teach(); }}>
        <Field ariaLabel="Teach it something" placeholder="Teach it something for next time" value={text} onInput={setText} {...(no ? { error: no } : {})} />
      </form>
      {changes.length > 0 && (
        <details class="ag-fold">
          <summary>What changed</summary>
          <ul class="wp-list">{changes.map((x) => (
            <li key={x.id} class="wp-row"><span class="wp-grow">{x.text}<span class="muted wp-small wp-block">{x.by === "you" ? "By you" : x.by === "agent" ? "By the Agent" : "By Mini"}{x.why ? `. ${x.why}` : ""}</span></span>
              {(x.lesson || x.took) && <Button size="sm" kind="ghost" label={`Undo: ${x.text}`} onClick={() => void c.workPanel.undo(x.id)}>Undo</Button>}</li>
          ))}</ul>
        </details>
      )}
    </Part>
  );
}

/** The parts of the panel, each with what it holds; undefined when it has nothing to show. */
function draw(part: PanelPart, o: { c: Controller; s: UiState; spec: WorkSpec; w: WorkState; seen: readonly Seen[]; onSay?: (text: string) => void }): ComponentChildren {
  const { c, s, spec, w, seen, onSay } = o, of = (k: WorkNote["kind"]) => w.notes.filter((n) => n.kind === k).slice(-8).reverse();
  switch (part) {
    case "targets": return w.targets.length ? <Part title="Targets"><ul class="wp-list">{w.targets.map((t) => <TargetRow key={t.id} t={t} />)}</ul></Part> : undefined;
    case "fill": return spec.fill.length ? <Fills c={c} spec={spec} w={w} /> : undefined;
    case "indicators": return seen.length ? <Signs c={c} spec={spec} seen={seen} more={!!s.workPanel?.chat} /> : undefined;
    case "choices": { const x = of("choice"); return x.length ? <Part title="Choices it made"><ul class="wp-list">{x.map((n) => <Choice key={n.id} c={c} w={w} n={n} onSay={onSay} />)}</ul></Part> : undefined; }
    case "assumed": { const x = of("guess"); return x.length ? <Part title="Taken as true" note="It did not ask about these. Say when one is wrong."><ul class="wp-list">{x.map((n) => <Guess key={n.id} c={c} n={n} />)}</ul></Part> : undefined; }
    case "saw": { const x = of("saw"); return x.length ? <Part title="Found"><ul class="wp-list">{x.map((n) => <li key={n.id} class="wp-row"><span class="wp-grow">{n.text}</span>{!n.step && <Pill kind="warn">No proof</Pill>}</li>)}</ul></Part> : undefined; }
    case "varies": { const x = of("varies"); return x.length ? (
      <Part title="Could come out differently" note="Doing this again may not give the same result."><ul class="wp-list">{x.map((n) => (
        <li key={n.id} class="wp-row"><span class="wp-grow">{n.text}{n.other && <span class="muted wp-small wp-block">To keep it the same: {n.other}</span>}</span>
          {onSay && <Button size="sm" label={`Keep it the same: ${n.text}`} onClick={() => onSay(`Make this come out the same every time: ${n.text}${/[.!?]$/.test(n.text) ? "" : "."}${n.other ? ` ${n.other}` : ""}`)}>Keep it the same</Button>}</li>
      ))}</ul></Part>) : undefined; }
    case "learned": return <Learned c={c} s={s} />;
  }
}

/** The boxes: what matters and what is filled in, then the rest behind one press. */
function Fills({ c, spec, w }: { c: Controller; spec: WorkSpec; w: WorkState }) {
  const first = useRef(new Set(spec.fill.filter((f) => f.need || w.fill[f.id]).map((f) => f.id))).current;
  const box = (f: Fill) => <FillBox key={f.id} f={f} value={w.fill[f.id] ?? ""} by={w.by?.[f.id]} onKeep={(t) => void c.workPanel.fill(spec, f.id, t)} />;
  const shown = spec.fill.filter((f) => first.has(f.id)), rest = spec.fill.filter((f) => !first.has(f.id));
  return (
    <div class="wp-part">
      {shown.map(box)}
      {rest.length > 0 && (shown.length ? <details class="ag-fold"><summary>More to fill in</summary><div class="wp-part">{rest.map(box)}</div></details> : rest.map(box))}
    </div>
  );
}

export function WorkPanel({ c, s, setup, request, onSay }: { c: Controller; s: UiState; setup: Setup; request?: RequestCheck; onSay?: (text: string) => void }) {
  const chat = s.conv?.id, at = s.workPanel, spec = workSpec(setup);
  useEffect(() => { void c.workPanel.show(chat, setup); }, [chat, setup?.id]);
  const [chosen, setChosen] = useState<boolean>();
  // One that Mini chose for a task waits folded, with the reason in its line: the person did not ask for boxes to fill in.
  const picked = !chat && at?.w.picked, open = chosen ?? !(chat || picked);
  const seen = useMemo(() => (spec && at ? signsNow(spec, at.w, request) : []), [spec, at?.w, request]);
  if (!spec || !at || at.setup !== setup.id) return null;
  const { app } = setup.work!, { w } = at, line = picked ? `Chosen because ${picked}` : panelLine(seen, w), waits = at.kept.suggestions.length;
  const o = { c, s, spec, w, seen, onSay };
  // Before the first message only what helps to write it: the boxes and the check of the words.
  const front = spec.shows.filter((p) => (chat ? p !== "fill" : p === "fill" || p === "indicators")), rest = (["targets", "fill", "indicators", "choices", "assumed", "saw", "varies", "learned"] as const).filter((p) => !front.includes(p) && !(chat && p === "fill"));
  const more = rest.map((p) => [p, draw(p, o)] as const).filter(([, x]) => x !== undefined);
  return (
    <section class="todo wp" aria-label={`Work panel: ${setup.name}`}>
      <button type="button" class="todo-head" aria-expanded={open} onClick={() => setChosen(!open)}>
        <Icon name="sliders" size={12} />
        <b>{setup.name}</b>
        <span class="muted todo-now">{open ? "" : line}</span>
        {waits > 0 && !open && <Pill>{waits === 1 ? "1 idea" : `${waits} ideas`}</Pill>}
        <Icon name={open ? "down" : "up"} size={12} />
      </button>
      {open && (
        <div class="wp-body">
          <p class="muted wp-small">{w.picked ? `Chosen because ${w.picked}. ` : ""}{spec.about}{" "}
            {!s.session.running && !s.conv?.bot && <LinkButton tone="muted" onClick={() => void c.setups.choose(undefined)}>Take it off</LinkButton>}
            {app && <>{" "}<LinkButton onClick={() => openView(c, { app: app.id, view: "main", slot: "pane" })}>Open {app.name}</LinkButton></>}</p>
          <div class="wp-time">
            <span class="lbl" id="wp-time">Your time for questions</span>
            <Segmented kind="choice" label="Your time for questions" items={TIME_ITEMS} value={timeKey(w.minutes)} onChange={(v) => void c.workPanel.minutes(v === ANY ? null : Number(v))} />
            {(w.asked > 0 || w.minutes === 0) && <span class="muted wp-small">{timeWords(w)}{w.held ? ` · ${w.held} not asked` : ""}</span>}
          </div>
          {front.map((p) => <div key={p}>{draw(p, o)}</div>)}
          {/* Once the work has begun, what comes out of it stands first and what went in is a press away. */}
          {chat && spec.fill.length > 0 && <details class="ag-fold"><summary>What you filled in</summary>{draw("fill", o)}</details>}
          {more.length > 0 && <details class="ag-fold" open={waits > 0 || undefined}><summary>More</summary>{more.map(([p, x]) => <div key={p}>{x}</div>)}</details>}
        </div>
      )}
    </section>
  );
}
