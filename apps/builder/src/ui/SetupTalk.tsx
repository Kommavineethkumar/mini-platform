// "Set up by talking" (Labs, Builder setting `labsSetupTalk`, off by default). A short conversation on the left asks one thing
// at a time, with suggested answers as chips; the card on the right ("Your app") fills in as each answer lands, and every row on
// it can be changed by hand. Create app applies the draft exactly like an accepted "Draft with Agent" proposal; nothing touches
// the project before that. The logic is in core/setupTalk.ts.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Icon, Toggle } from "@mini/kit";
import { BLUEPRINTS, blueprint } from "../core/blueprints";
import { review } from "../core/capabilities";
import { agentPrompt, parseAgentPlan, planFromPrompt, type Plan } from "../core/scaffold";
import { answer, answerWhat, draftFrom, edit, nextStep, permissions, progress, question, rows, startTalk, type Edit, type Row, type Talk } from "../core/setupTalk";
import type { Draft } from "../core/types";
import { surfaceTitle } from "../core/validate";
import type { Ask } from "./DraftBar";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function SetupTalk({ draft, ask, onCreate, onClose, preview }: {
  draft: Draft;
  ask: Ask | null;
  /** Builder's live preview for a draft. The app the talk is making runs here from the first answer, before it exists. */
  preview?: (d: Draft) => ComponentChildren;
  /** Apply the draft the talk made. Resolves false when the project changed under it. */
  onCreate: (next: Draft, base: Draft) => Promise<boolean>;
  onClose: () => void;
}) {
  const [talk, setTalk] = useState<Talk>(() => startTalk(draft));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createReview, setCreateReview] = useState(() => ({ base: draft, refusals: 0 }));
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  const createInFlight = useRef(false);
  const [editing, setEditing] = useState<Row["field"] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLOListElement>(null);
  const seq = useRef(0);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [talk.lines.length, busy]);

  const q = question(talk);
  // The app as the answers make it so far. It runs in the preview from the first answer; nothing is saved until Create app.
  const live = useMemo(() => draftFrom(talk), [talk.plan, talk.publisherId, talk.publisherName]);
  const { done, of } = progress(talk);

  const say = async (words: string) => {
    if (busy || creating || !q) return;
    if (q.step === "what") {
      const what = words.trim();
      if (!what) return;
      const mine = ++seq.current;
      setBusy(true); setText("");
      const base = planFromPrompt(what);
      let plan = base;
      if (ask) {
        try { plan = parseAgentPlan(await ask(agentPrompt(what)), base) ?? base; } catch { /* Builder reads the sentence itself */ }
      }
      if (seq.current !== mine) return;
      setTalk((t) => (nextStep(t) === "what" ? answerWhat(t, what, plan) : t));
      setBusy(false);
      input.current?.focus();
      return;
    }
    setText("");
    setTalk((t) => answer(t, words));
    input.current?.focus();
  };

  const change = (e: Edit) => { setTalk((t) => edit(t, e)); setEditing(null); };

  const create = async () => {
    const next = live;
    if (!next || creating || busy || createInFlight.current) return;
    createInFlight.current = true;
    setCreating(true);
    try {
      const ok = await onCreate(next, createReview.base);
      if (ok) {
        setCreateReview((r) => ({ ...r, refusals: 0 }));
      } else {
        // A retry covers only the draft present when the refusal was shown, not later edits.
        const base = latestDraft.current;
        setCreateReview((r) => ({ base, refusals: r.refusals + 1 }));
      }
    } finally {
      createInFlight.current = false;
      setCreating(false);
    }
  };
  const close = () => { if (!creating) { seq.current += 1; onClose(); } };

  const plan = talk.plan;
  const asks = permissions(talk).map((id) => review({ id }).title);
  return (
    <section class="st-talk" aria-label="Set up by talking" onKeyDown={(e) => { if (e.key === "Escape" && !editing) close(); }}>
      <div class="st-chat">
        <div class="ph">
          <h2 class="cap-t">Set up a new app</h2>
          <span class="grow" />
          <button type="button" class="btn sm" onClick={close} disabled={creating}>Use the form instead</button>
        </div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
        <ol class="st-log" ref={log} role="log" aria-live="polite" aria-label="Conversation" tabIndex={0}>
          {talk.lines.map((l, i) => (
            <li key={i} class={`st-l ${l.who}`}><span class="sr">{l.who === "builder" ? "Builder: " : "You: "}</span>{l.text}</li>
          ))}
          {busy && <li class="st-l builder muted" role="status">Thinking…</li>}
        </ol>
        {q && !busy && q.offers.length > 0 && (
          <fieldset class="st-offers">
            <legend class="sr">Suggested answers</legend>
            {q.offers.map((o) => <button key={o.label} type="button" class="btn sm" onClick={() => void say(o.value)}>{o.label}</button>)}
          </fieldset>
        )}
        <form class="st-form" onSubmit={(e) => { e.preventDefault(); void say(text); }}>
          <label class="sr" for="st-in">Your answer</label>
          <input id="st-in" ref={input} class="inp" value={text} maxLength={600} autocomplete="off" disabled={!q || busy || creating}
            placeholder={q ? q.placeholder : "Everything is in. Change anything on the card."} onInput={(e) => setText((e.target as HTMLInputElement).value)} />
          <button type="submit" class="btn" disabled={!q || busy || creating || (q.step === "what" && !text.trim())}>
            <Icon name="send" size={14} /><span class="sr">Send</span>
          </button>
        </form>
      </div>

      <aside class="st-card" aria-label="Your app">
        <div class="ph">
          <h3 class="cap-t">Your app</h3>
          <span class="grow" />
          <span class="muted small num">{done} of {of}<span class="sr"> answered</span></span>
        </div>
        <dl class="st-rows">
          {rows(talk).map((r) => (
            <div key={r.field} class="st-row" data-filled={r.filled ? "true" : "false"}>
              <dt>{r.label}</dt>
              <dd>{editing === r.field && plan ? <Editor row={r} talk={talk} plan={plan} onDone={change} onCancel={() => setEditing(null)} /> : ((r.field === "surfaces" ? cap(r.value) : r.value) || <span class="muted">Not yet</span>)}</dd>
              {editing !== r.field && (
                <button type="button" class="btn sm ghost" disabled={!plan || busy || creating} onClick={() => setEditing(r.field)} aria-label={`Change ${r.label}`} title={`Change ${r.label}`}>
                  <Icon name="edit" size={12} />
                </button>
              )}
            </div>
          ))}
        </dl>
        {plan && (
          <p class="muted small">
            {asks.length ? `It will ask to use: ${asks.map((a) => a.toLowerCase()).join(", ")}. ` : ""}
            {plan.source === "agent" ? "Mini's agent picked the blueprint and the words; Builder checked each one." : "Builder picked the blueprint from your words."}
          </p>
        )}
        {live && preview && (
          <section class="st-live" aria-label="Running now">
            <h4 class="cap-t">Running now</h4>
            <p class="muted small">Your app as your answers make it. Try it while you talk; it changes with each answer.</p>
            {preview(live)}
          </section>
        )}
        {createReview.refusals > 0 && !creating && <Banner key={createReview.refusals} class="note" tone="warn" role="status">The project changed while you were setting this up. Press Create app again to replace it with this one.</Banner>}
        <p class="muted small">Nothing changes in your project until you press Create app. You can change everything in Compose afterwards.</p>
        <div class="row-gap">
          <span class="grow" />
          <button type="button" class="btn" onClick={close} disabled={creating}>Cancel</button>
          <button type="button" class="btn primary" disabled={!plan || busy || creating} onClick={() => void create()}>{creating ? "Creating…" : "Create app"}</button>
        </div>
      </aside>
    </section>
  );
}

/** The editor one row of the card opens in place. */
function Editor({ row, talk, plan: p, onDone, onCancel }: { row: Row; talk: Talk; plan: Plan; onDone: (e: Edit) => void; onCancel: () => void }) {
  const start = row.field === "description" ? p.description : row.field === "name" ? p.name : row.field === "hosts" ? p.hosts.join(", ") : row.field === "publisher" ? talk.publisherName : "";
  const [v, setV] = useState(start);
  const [ss, setSs] = useState(p.surfaces);
  const ref = useRef<HTMLInputElement & HTMLSelectElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const keys = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } };

  if (row.field === "blueprint") {
    return (
      <form class="st-ed" onKeyDown={keys} onSubmit={(e) => e.preventDefault()}>
        <label class="sr" for="st-bp">Starts from</label>
        <select id="st-bp" ref={ref} class="inp" value={p.blueprint} onChange={(e) => onDone({ field: "blueprint", value: (e.target as HTMLSelectElement).value })}>
          {BLUEPRINTS.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
        </select>
      </form>
    );
  }
  if (row.field === "surfaces") {
    return (
      <form class="st-ed col" onKeyDown={keys} onSubmit={(e) => { e.preventDefault(); onDone({ field: "surfaces", value: ss }); }}>
        {blueprint(p.blueprint).offers.map((s) => (
          <span key={s} class="st-sw"><span>{cap(surfaceTitle(s))}</span>
            <Toggle on={ss.includes(s)} label={`${cap(surfaceTitle(s))} on`} onChange={(on) => setSs(on ? [...ss, s] : ss.filter((x) => x !== s))} />
          </span>
        ))}
        <span class="row-gap"><button type="button" class="btn sm" onClick={onCancel}>Cancel</button><button type="submit" class="btn sm primary">Done</button></span>
      </form>
    );
  }
  const field = row.field;
  return (
    <form class="st-ed" onKeyDown={keys} onSubmit={(e) => { e.preventDefault(); onDone({ field, value: v } as Edit); }}>
      <label class="sr" for="st-ed-in">{row.label}</label>
      <input id="st-ed-in" ref={ref} class="inp" value={v} maxLength={field === "description" ? 300 : 60} onInput={(e) => setV((e.target as HTMLInputElement).value)} />
      <button type="submit" class="btn sm primary">Done</button>
    </form>
  );
}
