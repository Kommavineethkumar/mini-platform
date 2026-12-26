// The cards that stand at a station of the canvas. Each one can be pressed to do something about it, and each one can be spoken to:
// what is said there goes to the Agent with the card it was said at, and its answer comes back to the same card.
import { Button, Field, Icon, IconButton, Pill } from "@mini/kit";
import { Feedback } from "../WorkDone";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { askParts, cap, type DeckCard } from "../../../core/harness/deck";
import { sayNumber, standOf } from "../../../core/harness/numbers";
import type { Panel, WorkNote, WorkState } from "../../../core/harness/types";
import { STANDS } from "../../../core/harness/glance";
import { answerQuestion, reviewRequest } from "../../askBridge";
import type { Controller } from "../../controller";
import { PILL } from "./Instruments";
import { focusIn } from "./Rail";

export interface CardHost { c: Controller; w: WorkState; /** Says something at a card. */ say: (on: string, about: string, text: string) => void; onSay?: (text: string) => void }

/** The frame of a card: its kind in a word, what it holds, and what was said at it. */
export function Card({ h, id, kind, title, tone, tools, wide, say: open, children }: { h: CardHost; id: string; kind: string; title: string; tone?: "ask" | "result" | "quiet"; tools?: ComponentChildren; wide?: boolean; /** Ready to be spoken to. */ say?: boolean; children?: ComponentChildren }) {
  const [saying, setSaying] = useState(!!open), [text, setText] = useState(""), talk = (h.w.talk ?? []).filter((t) => t.on === id);
  const send = () => { if (!text.trim()) return; h.say(id, title, text.trim()); setText(""); setSaying(false); };
  return (
    <article class="dk-card" data-node={id} data-tone={tone} data-wide={wide || undefined} aria-label={`${kind}: ${title}`}>
      <div class="dk-card-top"><span class="dk-kind">{kind}</span>{tools}<IconButton icon="chat" size={12} label={`Say something about ${title.slice(0, 60)}`} expanded={saying} onClick={() => setSaying(!saying)} /></div>
      {children}
      {talk.length > 0 && <div class="dk-talk">{talk.map((t) => <p key={t.id} data-by={t.to ? "agent" : "you"}><span class="visually-hidden">{t.to ? "The Agent: " : "You: "}</span>{t.text}</p>)}</div>}
      {saying && (
        <form ref={focusIn} class="dk-say" onSubmit={(e) => { e.preventDefault(); send(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setSaying(false); } }}>
          <Field ariaLabel={`Say something about ${title.slice(0, 60)}`} placeholder="Ask, or say what to do" value={text} onInput={setText} />
          <IconButton icon="send" label="Send" disabled={!text.trim()} onClick={send} />
        </form>
      )}
    </article>
  );
}

/** What may be picked, as branches: the one taken is lit, and a press takes another. */
function Branches({ of, options, taken, pick, busy }: { of: string; options: readonly { id: string; label: string; gives?: string; costs?: string }[]; taken?: string; pick?: (id: string) => void; busy?: boolean }) {
  return (
    <ul class="dk-branches" aria-label={`Ways for ${of}`}>
      {options.map((o, n) => {
        const on = taken !== undefined && o.label.toLowerCase() === taken.toLowerCase(), body = <><span class="dk-branch-top"><span class="dk-num" aria-hidden="true">{on ? <Icon name="check" size={11} /> : n + 1}</span><b>{o.label}</b></span>{(o.gives || o.costs) && <span class="dk-branch-line">{[o.gives && cap(o.gives), o.costs && (o.gives ? `but ${o.costs}` : cap(o.costs))].filter(Boolean).join(", ")}</span>}</>;
        return <li key={o.id}>{on || !pick ? <div class="dk-branch" data-on={on || undefined}>{body}{on && <span class="visually-hidden">Taken</span>}</div> : <button type="button" class="dk-branch" disabled={busy} aria-label={[o.label, o.gives, o.costs && `but ${o.costs}`].filter(Boolean).join(", ")} onClick={() => pick(o.id)}>{body}</button>}</li>;
      })}
    </ul>
  );
}

function AskCard({ h, k }: { h: CardHost; k: Extract<DeckCard, { kind: "ask" }> }) {
  const { ask } = k, { title, more } = askParts(ask.prompt), [text, setText] = useState(""), [busy, setBusy] = useState(false), [no, setNo] = useState("");
  const answer = async (reply: { choiceId?: string; text?: string }) => { if (busy) return; setBusy(true); setNo(""); const out = await answerQuestion(ask.request, "answer", reply); setBusy(false); if (!out.ok) setNo(out.error); };
  return (
    <Card h={h} id={k.key} kind={k.by ? `${k.by} asks you` : "It asks you"} title={title} tone="ask" wide>
      <h3 class="dk-title">{title}</h3>
      {more && <p class="muted dk-small">{more}</p>}
      {ask.elsewhere ? <div><Button size="sm" kind="primary" onClick={() => reviewRequest(h.c, ask.request)}>Answer</Button></div> : <>
        {ask.choices.length > 0 && <Branches of={title} options={ask.choices} pick={(choiceId) => void answer({ choiceId })} busy={busy} />}
        {ask.words && <form class="dk-say" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void answer({ text }); }}><Field ariaLabel={`Answer: ${title}`} placeholder={ask.choices.length ? "Or in your own words" : "Your answer"} value={text} onInput={setText} /><Button size="sm" type="submit" disabled={busy || !text.trim()}>Answer</Button></form>}
      </>}
      {no && <p class="tg-no" role="alert">{no}</p>}
    </Card>
  );
}

function ChoiceCard({ h, n }: { h: CardHost; n: WorkNote }) {
  const now = n.changed?.to ?? n.text, all = [...(n.options ?? []), ...((n.options ?? []).some((o) => o.label.toLowerCase() === now.toLowerCase()) ? [] : [{ label: now }]), ...(n.changed && !(n.options ?? []).some((o) => o.label === n.text) ? [{ label: n.text }] : [])];
  const from = (n.because ?? []).flatMap((id) => h.w.notes.find((x) => x.id === id && x.said) ?? [])[0];
  const take = (to: string) => { void h.c.workPanel.instead(n.id, to); if (!h.c.state.session.running) h.onSay?.(`${n.about ? `${n.about}: ` : ""}use “${to}” instead of “${now}”.`); };
  return (
    <Card h={h} id={n.id} kind={n.changed ? "You chose" : "It chose"} title={n.about ?? now} tools={n.hard && <Pill kind="warn">Hard to undo</Pill>} wide>
      <h3 class="dk-title">{n.about ?? "One of several ways"}</h3>
      <Branches of={n.about ?? now} options={all.map((o) => ({ id: o.label, ...o }))} taken={now} pick={take} />
      {n.why && !n.changed && <p class="dk-small">{n.why}</p>}
      {from && !n.changed && <p class="muted dk-small">From your answer: “{from.said}”</p>}
    </Card>
  );
}

function GuessCard({ h, n }: { h: CardHost; n: WorkNote }) {
  const [fixing, setFixing] = useState(false), [text, setText] = useState("");
  return (
    <Card h={h} id={n.id} kind="Taken as true" title={n.text} tone="quiet">
      <p>{n.text}</p>
      {n.changed ? <p class="dk-small">You said: {n.changed.to}</p> : <>
        {n.other && <p class="muted dk-small">If not, {n.other}</p>}
        {fixing ? <form ref={focusIn} class="dk-say" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void h.c.workPanel.instead(n.id, text); setFixing(false); }}><Field ariaLabel="What is right?" placeholder="What is right?" value={text} onInput={setText} /><Button size="sm" type="submit" disabled={!text.trim()}>Say so</Button></form>
          : <div><Button size="sm" label={`Not so: ${n.text}`} onClick={() => setFixing(true)}>Not so</Button></div>}
      </>}
    </Card>
  );
}

/** A panel that the Agent made for this task, from Mini's own shapes. */
export function PanelBody({ p }: { p: Panel }) {
  const n = (v: number) => sayNumber(v, p.unit), top = Math.max(1e-9, ...p.rows.flatMap((r) => [Math.abs(r.value ?? 0), Math.abs(r.was ?? 0)]));
  return (
    <>
      {p.shape === "figures" && <div class="dk-figures">{p.rows.map((r) => <div key={r.label}><div class="dk-cap">{r.label}</div><div class="dk-mid" data-tone={r.tone}>{r.value !== undefined ? n(r.value) : r.text}</div></div>)}</div>}
      {p.shape === "bars" && <ul class="dk-bars">{p.rows.map((r) => <li key={r.label}><div class="dk-bar-top"><span>{r.label}</span><b>{n(r.value ?? 0)}{r.was !== undefined && <span class="muted"> was {n(r.was)}</span>}</b></div><div class="dk-bar" aria-hidden="true">{r.was !== undefined && <i class="was" style={{ width: `${(Math.abs(r.was) / top) * 100}%` }} />}<i data-tone={r.tone} style={{ width: `${(Math.abs(r.value ?? 0) / top) * 100}%` }} /></div></li>)}</ul>}
      {p.shape === "list" && <ul class="dk-list">{p.rows.map((r) => <li key={r.label}><span class="dk-sign-dot" data-tone={r.tone ?? "none"} aria-hidden="true" /><span>{r.label}{r.text && <span class="muted dk-block">{r.text}</span>}</span></li>)}</ul>}
      {p.shape === "table" && <table class="dk-table"><thead><tr>{p.columns!.map((x) => <th key={x} scope="col">{x}</th>)}</tr></thead><tbody>{p.cells!.map((r, i) => <tr key={i}>{r.map((x, k) => (k ? <td key={k}>{x}</td> : <th key={k} scope="row">{x}</th>))}</tr>)}</tbody></table>}
      {p.note && <p class="muted dk-small">{p.note}</p>}
    </>
  );
}

export function DeckCardView({ h, k }: { h: CardHost; k: DeckCard }) {
  switch (k.kind) {
    case "ask": return <AskCard h={h} k={k} />;
    case "review": return <Card h={h} id={k.key} kind="Needs your OK" title={k.review.title} tone="ask"><h3 class="dk-title">{k.review.title}</h3><div><Button size="sm" kind="primary" onClick={() => reviewRequest(h.c, k.review.request)}>Review</Button></div></Card>;
    case "choice": return <ChoiceCard h={h} n={k.note} />;
    case "guess": return <GuessCard h={h} n={k.note} />;
    case "saw": return <Card h={h} id={k.key} kind="Found" title={k.note.text} tools={!k.note.step && <Pill kind="warn">No proof</Pill>}><p>{k.note.text}</p></Card>;
    case "varies": return <Card h={h} id={k.key} kind="May come out differently" title={k.note.text} tone="quiet"><p>{k.note.text}</p>{k.note.other && <p class="muted dk-small">To keep it the same: {k.note.other}</p>}</Card>;
    case "answer": return <Card h={h} id={k.key} kind="You answered" title={k.note.said ?? k.note.text} tone="quiet"><p class="muted dk-small">{askParts(k.note.text).title}</p><p><b>{k.note.said}</b></p></Card>;
    case "try": {
      const s = standOf({ ...k.target, readings: [...k.target.readings.filter((r) => r.when === "before"), ...k.target.readings.filter((r) => r.when === "after" && r.change === k.reading.change)] }), stand = STANDS[s.standing], title = k.reading.change ?? "After a change";
      return <Card h={h} id={k.key} kind="Tried" title={title} tools={<Pill kind={PILL[stand.tone]}>{stand.word}</Pill>}><p>{title}</p><p class="dk-small"><b>{s.now !== undefined ? sayNumber(s.now, k.target.unit) : ""}</b>{s.before !== undefined && <span class="muted"> was {sayNumber(s.before, k.target.unit)}</span>}</p></Card>;
    }
    case "panel": return <Card h={h} id={k.key} kind="It shows you" title={k.panel.title} tools={<IconButton icon="x" size={11} label={`Take out ${k.panel.title}`} onClick={() => void h.c.workPanel.dropPanel(k.panel.id)} />} wide={k.panel.shape === "table" || k.panel.shape === "bars"}><h3 class="dk-title">{k.panel.title}</h3><PanelBody p={k.panel} /></Card>;
    case "result": return (
      <Card h={h} id={k.key} kind="What came out" title={k.outcome.text} tone="result" wide>
        <p>{k.outcome.text}</p>
        {k.outcome.met.length > 0 && <ul class="dk-list">{k.outcome.met.map((m) => <li key={m.what}><span class="dk-sign-dot" data-tone={m.state === "yes" ? "ok" : m.state === "partly" ? "warn" : "bad"} aria-hidden="true" /><span>{m.what}<span class="muted dk-block">{m.state === "yes" ? (m.step ? "Met" : "Met, without proof") : m.state === "partly" ? "Partly met" : "Not met"}</span></span></li>)}</ul>}
        {k.outcome.left.length > 0 && <p class="dk-small"><b>Left to do:</b> {k.outcome.left.join(". ")}</p>}
        <Feedback c={h.c} w={h.w} runId={k.outcome.run} />
      </Card>
    );
  }
}
