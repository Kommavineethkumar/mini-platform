// Weigh up a choice (Labs, decide.ts): the panel a session decides in. Pros and cons hang on small balances that tip as
// reasons land; the impact and effort square takes everyone's own placing at once and shows where the group put each
// choice and how far apart people are; and deciding is a moment, with a stamp, that leaves a record.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, Icon, IconButton, motionLevel, Tabs } from "@mini/kit";
import { mini } from "@mini/sdk";
import {
  canDecide, currentDecision, DECIDE_LIMITS, decidedSaid, decideLab, decisionId, DEFAULT_QUESTION, DIFFER_SPREAD, leanText, namesText,
  newDecision, newKey, nudge, oneLine, placeAt, placeText, reasonId, recordText, spotId, spotText, ZONE_NAME,
  type ChoiceView, type Decision, type DecisionView, type Reason, type Side, type Spot, viewOf,
} from "./decide";
import { focusLost } from "./keepFocus";
import { hashOf } from "./lightUp";
import type { Entry, Item, Person } from "./model";
import { explain, type Room } from "./rooms";
import "./decide.css";

/** Creative's `labsDecide` setting, followed live; off when Creative is not hosted. */
export function useDecideLab(): boolean {
  const [on, setOn] = useState(() => { try { return decideLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(decideLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** A card the question can be put to. */
export interface DecideCard { id: string; text: string; lane: string }

type Mode = "reasons" | "square";
const MODES: { value: Mode; label: string }[] = [{ value: "reasons", label: "Pros and cons" }, { value: "square", label: "Impact and effort" }];
/** How often a dragged choice tells the room where it is, so others watch it move without a write per pixel. */
const DRAG_EVERY_MS = 150;

const still = (): boolean => { try { return motionLevel() !== "full"; } catch { return true; } };
const hueOf = (hues: ReadonlyMap<string, number>, name: string): number => hues.get(name) ?? hashOf(name) % 8;

/**
 * Everything the lab shows in a session: the question being weighed (or a line saying one is waiting, when this person
 * closed it), the dialog that puts a new one, and what is said to a screen reader. `ask` goes up each time the person
 * asks to weigh something up from the More menu.
 */
export function DecideSpace({ room, entries, me, runs, readonly, cards, shortlist, ask, hues }: {
  room: Room<Item>; entries: readonly Entry<Item>[]; me: Person; runs: boolean; readonly: boolean;
  cards: readonly DecideCard[]; shortlist: readonly string[]; ask: number; hues: ReadonlyMap<string, number>;
}) {
  const textOf = useMemo(() => { const m = new Map(cards.map((c) => [c.id, c.text] as const)); return (id: string) => m.get(id); }, [cards]);
  const current = useMemo(() => currentDecision(entries), [entries]);
  const view = useMemo(() => (current ? viewOf(entries, current.id, me.id, textOf) : null), [entries, current, me.id, textOf]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  // A question someone else puts, or one being decided, is news; one already there when the session opened is not.
  const known = useRef<Map<string, string | null> | null>(null);
  const [stamped, setStamped] = useState<string | null>(null);
  useEffect(() => {
    const seen = new Map(entries.flatMap((e) => (e.value.t === "decision" ? [[e.id, e.value.done?.card ?? null] as const] : [])));
    const before = known.current;
    known.current = seen;
    if (!before || !current || !view) return;
    const was = before.get(current.id);
    if (was === undefined && current.value.by.id !== me.id) setSaid(`${current.value.by.name} asks: ${oneLine(current.value.q, 80)}`);
    else if (was === null && current.value.done) { setSaid(decidedSaid(view)); setStamped(current.id); }
  }, [entries, current, view, me.id]);
  // The More menu's ask: a question still open that this person closed comes back; otherwise a new one is put.
  const lastAsk = useRef(ask);
  useEffect(() => {
    if (ask === lastAsk.current) return;
    lastAsk.current = ask;
    if (current && !current.value.done && hidden.has(current.id)) { setHidden((h) => without(h, current.id)); return; }
    if (!readonly) setStarting(true);
  }, [ask, current, hidden, readonly]);
  // A question that did not go through comes back with its words and cards, to put again as the same one.
  const [unsent, setUnsent] = useState<Unsent | null>(null);
  const start = (q: string, picked: readonly string[]) => {
    const choices = picked.map((id) => ({ card: id, text: textOf(id) ?? "" }));
    const id = unsent?.id ?? decisionId(newKey(Date.now(), Math.random()));
    setStarting(false);
    setUnsent(null);
    setError(null);
    room.update(id, newDecision(q, choices, me, Date.now())).then(() => setSaid(`Weighing up: ${oneLine(q || DEFAULT_QUESTION, 80)}`), (e: unknown) => {
      setUnsent({ id, q, picked, problem: `Couldn't put the question: ${explain(e)}` });
      setStarting(true);
    });
  };
  const open = view && current && !hidden.has(current.id);
  return (
    <>
      {open && (
        <DecidePanel key={view.id} view={view} room={room} me={me} runs={runs} readonly={readonly} hues={hues} stamped={stamped === view.id}
          onClose={() => setHidden((h) => new Set([...h, view.id]))} onAnother={() => setStarting(true)} onError={(e) => setError(e)} onSay={setSaid} />
      )}
      {!open && view && !view.d.done && (
        <div class="dz-waiting">
          <Icon name="columns" size={14} />
          <span class="dz-waiting-q">Still weighing up: {oneLine(view.d.q, 80)}</span>
          <Button size="sm" kind="ghost" onClick={() => setHidden((h) => without(h, view.id))}>Open</Button>
        </div>
      )}
      {error && <p class="dz-error" role="alert">{error}</p>}
      {starting && <DecideStart key={unsent?.id} cards={cards} shortlist={shortlist} unsent={unsent ?? undefined} onCancel={() => { setStarting(false); setUnsent(null); }} onStart={start} />}
      <span class="sr-only" role="status">{said}</span>
    </>
  );
}

const without = (s: ReadonlySet<string>, id: string): Set<string> => { const n = new Set(s); n.delete(id); return n; };

/** A question that could not be put: what was written and picked, and why. */
interface Unsent { id: string; q: string; picked: readonly string[]; problem: string }

/** Put a question: what is being decided and which two to six cards it is between. */
export function DecideStart({ cards, shortlist, unsent, onCancel, onStart }: {
  cards: readonly DecideCard[]; shortlist: readonly string[]; unsent?: Unsent; onCancel: () => void; onStart: (q: string, picked: string[]) => void;
}) {
  const [q, setQ] = useState(unsent?.q ?? "");
  const [chosen, setPicked] = useState<string[]>(() => {
    if (unsent) return [...unsent.picked];
    const ids = shortlist.filter((id) => cards.some((c) => c.id === id));
    return ids.length >= DECIDE_LIMITS.minChoices && ids.length <= DECIDE_LIMITS.maxChoices ? ids : [];
  });
  // A picked card that somebody deletes in the meantime is no choice any more.
  const picked = chosen.filter((id) => cards.some((c) => c.id === id));
  const lanes = useMemo(() => {
    const out = new Map<string, DecideCard[]>();
    for (const c of cards) { const l = out.get(c.lane) ?? []; l.push(c); out.set(c.lane, l); }
    return [...out];
  }, [cards]);
  const full = picked.length >= DECIDE_LIMITS.maxChoices;
  const ok = picked.length >= DECIDE_LIMITS.minChoices && picked.length <= DECIDE_LIMITS.maxChoices;
  const toggle = (id: string, on: boolean) => setPicked((p) => (on ? (p.includes(id) ? p : [...p, id]) : p.filter((x) => x !== id)));
  const go = () => { if (ok) onStart(q.trim(), picked); };
  const count = picked.length === 0 ? "Pick two to six cards." : `${picked.length} picked${full ? ", that's the most" : picked.length < 2 ? ", pick one more" : ""}.`;
  return (
    <Dialog title="Weigh up a choice" sub="Everyone can give reasons and place each choice on a square, then you decide together." onClose={onCancel} width={520}
      footer={<><span class="dz-count" aria-live="polite">{count}</span><Button onClick={onCancel}>Cancel</Button><Button kind="primary" disabled={!ok} onClick={go}>Start</Button></>}>
      {unsent && <p class="dz-error" role="alert">{unsent.problem}</p>}
      <Field label="What are you deciding?" value={q} onInput={(v) => setQ(v.slice(0, DECIDE_LIMITS.question))} placeholder={DEFAULT_QUESTION} autoFocus onEnter={go} />
      <fieldset class="dz-pick" aria-label="Cards to choose between">
        {lanes.map(([lane, list]) => (
          <div key={lane} class="dz-pick-lane">
            <p class="dz-pick-title">{lane}</p>
            {list.map((c) => {
              const on = picked.includes(c.id);
              return <Checkbox key={c.id} checked={on} disabled={!on && full} label={oneLine(c.text, 90) || "A card"} onChange={(v) => toggle(c.id, v)} />;
            })}
          </div>
        ))}
      </fieldset>
    </Dialog>
  );
}

/** The question as one person weighs it. */
function DecidePanel({ view, room, me, runs, readonly, hues, stamped, onClose, onAnother, onError, onSay }: {
  view: DecisionView; room: Room<Item>; me: Person; runs: boolean; readonly: boolean; hues: ReadonlyMap<string, number>; stamped: boolean;
  onClose: () => void; onAnother: () => void; onError: (e: string) => void; onSay: (t: string) => void;
}) {
  const [mode, setMode] = useState<Mode>("reasons");
  const [choosing, setChoosing] = useState(false);
  const d = view.d;
  const mayDecide = !readonly && canDecide(d, me.id, runs);
  const fail = (what: string) => (e: unknown) => onError(`${what}: ${explain(e)}`);
  const decide = (card: string) => {
    setChoosing(false);
    room.patch(view.id, { done: { card, by: me, at: Date.now() } } as Partial<Item>, d).catch(fail("Couldn't record the decision"));
  };
  const reopen = () => room.patch(view.id, { done: null } as Partial<Item>, d).then(() => onSay("Open again"), fail("Couldn't open it again"));
  const hint = view.hint;
  // Decide, a choice and "Not yet" each take the pressed button away: the keyboard stays in the panel, at what came instead.
  const panel = useRef<HTMLElement>(null);
  const step = d.done ? ".dz-chosen-text" : choosing ? ".dz-chooser-say" : ".dz-decide";
  const wasAt = useRef(step);
  useLayoutEffect(() => {
    if (wasAt.current === step) return;
    wasAt.current = step;
    if (focusLost()) panel.current?.querySelector<HTMLElement>(step)?.focus({ preventScroll: true });
  }, [step]);
  return (
    <section ref={panel} class={`dz-panel${d.done ? " dz-done" : ""}`} aria-label={`Weighing up: ${d.q}`}>
      <header class="dz-head">
        <div class="dz-titles">
          <h2 class="dz-q">{d.q}</h2>
          <p class="dz-who">{view.people.length > 0 ? `Weighed by ${namesText(view.people)}` : `Put by ${d.by.name}. Nobody has weighed in yet.`}</p>
        </div>
        {!d.done && !choosing && <Tabs items={MODES} value={mode} onChange={setMode} label="How to weigh it" />}
        {!d.done && mayDecide && !choosing && <Button kind="primary" size="sm" icon="check" class="dz-decide" onClick={() => setChoosing(true)}>Decide</Button>}
        <IconButton icon="x" label="Close for me" onClick={onClose} />
      </header>
      {d.done ? (
        <DecidedRecord view={view} hues={hues} stamped={stamped} mayDecide={mayDecide} readonly={readonly} onReopen={reopen} onAnother={onAnother} />
      ) : choosing ? (
        <DecideChooser view={view} onPick={decide} onCancel={() => setChoosing(false)} />
      ) : (
        <>
          {hint && <p class={`dz-hint dz-hint-${hint.kind}`}><Icon name={hint.kind === "ahead" ? "zap" : hint.kind === "differ" ? "users" : "eye"} size={14} />{hint.text}</p>}
          {mode === "reasons"
            ? <ReasonsView view={view} room={room} me={me} readonly={readonly} onError={onError} />
            : <SquareView view={view} room={room} me={me} readonly={readonly} hues={hues} onError={onError} />}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- pros and cons

function ReasonsView({ view, room, me, readonly, onError }: { view: DecisionView; room: Room<Item>; me: Person; readonly: boolean; onError: (e: string) => void }) {
  // Reasons already there when the panel opened sit still; ones that arrive drop onto their pan.
  const [old] = useState(() => new Set(view.choices.flatMap((c) => [...c.pros, ...c.cons].map((r) => r.id))));
  return (
    <div class="dz-choices" style={{ "--dz-n": view.choices.length } as JSX.CSSProperties}>
      {view.choices.map((c) => <ChoiceColumn key={c.card} c={c} d={view.id} room={room} me={me} readonly={readonly} old={old} onError={onError} />)}
    </div>
  );
}

function ChoiceColumn({ c, d, room, me, readonly, old, onError }: {
  c: ChoiceView; d: string; room: Room<Item>; me: Person; readonly: boolean; old: ReadonlySet<string>; onError: (e: string) => void;
}) {
  const [text, setText] = useState("");
  const [big, setBig] = useState(false);
  const add = (side: Side) => {
    const t = oneLine(text, DECIDE_LIMITS.reason);
    if (!t) return;
    const r: Reason = { t: "reason", d, card: c.card, side, text: t, big, by: me, at: Date.now() };
    setText("");
    setBig(false);
    room.update(reasonId(d, newKey(Date.now(), Math.random())), r).catch((e: unknown) => { setText(t); onError(`Couldn't add the reason: ${explain(e)}`); });
  };
  const takeBack = (id: string) => room.remove(id).catch((e: unknown) => onError(`Couldn't take it back: ${explain(e)}`));
  const name = oneLine(c.text, 48);
  return (
    <div class="dz-choice">
      <p class="dz-choice-title"><span class="dz-n" aria-hidden="true">{c.n}</span><span>{c.text}</span>{c.gone && <span class="dz-gone">(card deleted)</span>}</p>
      <Balance c={c} old={old} />
      <p class="dz-lean">{leanText(c)}</p>
      <div class="dz-sides">
        <ReasonList side="for" list={c.pros} onTakeBack={readonly ? undefined : takeBack} />
        <ReasonList side="against" list={c.cons} onTakeBack={readonly ? undefined : takeBack} />
      </div>
      {!readonly && (
        <div class="dz-add">
          <Field ariaLabel={`A reason about ${name}`} placeholder="A reason…" value={text} onInput={(v) => setText(v.slice(0, DECIDE_LIMITS.reason))} />
          <div class="dz-add-row">
            <Checkbox checked={big} onChange={setBig} label="Matters a lot" />
            <span class="dz-add-buttons">
              <Button size="sm" icon="plus" disabled={!text.trim()} onClick={() => add("for")} label={`For ${name}`}>For</Button>
              <Button size="sm" icon="minus" disabled={!text.trim()} onClick={() => add("against")} label={`Against ${name}`}>Against</Button>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

/** At most this many weights show on a pan; the words under the balance give the count. */
const PAN_MAX = 8;

/**
 * The choice's balance: a beam on a post with a pan at each end, for on the left and against on the right. Each reason is
 * a weight on its pan (one that matters a lot is a bigger one), and the beam tips to the heavier side on a springy curve.
 */
function Balance({ c, old }: { c: ChoiceView; old: ReadonlySet<string> }) {
  const pan = (list: ChoiceView["pros"]) => (
    <span class="dz-pan-weights">
      {list.slice(-PAN_MAX).map((r) => <span key={r.id} class={`dz-weight${r.big ? " dz-big" : ""}${old.has(r.id) || still() ? "" : " dz-drop"}`} />)}
    </span>
  );
  return (
    <div class="dz-balance" aria-hidden="true" style={{ "--tilt": String(c.tilt) } as JSX.CSSProperties}>
      <div class="dz-beam">
        <div class="dz-pan dz-pan-for">{pan(c.pros)}<span class="dz-pan-dish" /></div>
        <div class="dz-pan dz-pan-against">{pan(c.cons)}<span class="dz-pan-dish" /></div>
      </div>
      <span class="dz-post" />
    </div>
  );
}

function ReasonList({ side, list, onTakeBack }: { side: Side; list: ChoiceView["pros"]; onTakeBack?: (id: string) => void }) {
  const title = side === "for" ? "For" : "Against";
  return (
    <div class={`dz-side dz-side-${side}`}>
      <p class="dz-side-title">{title}</p>
      {list.length === 0 ? <p class="dz-none">Nothing yet</p> : (
        <ul class="dz-reasons" aria-label={title}>
          {list.map((r) => (
            <li key={r.id} class={`dz-reason${r.big ? " dz-big" : ""}`}>
              <span class="dz-reason-text">{r.text}</span>
              <span class="dz-reason-by">{r.big && <span class="dz-matters">Matters a lot · </span>}{r.mine ? "You" : r.by.name}</span>
              {r.mine && onTakeBack && <IconButton icon="x" size={12} label={`Take back “${oneLine(r.text, 40)}”`} onClick={() => onTakeBack(r.id)} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- impact and effort

interface Drag { card: string; impact: number; effort: number; over: boolean }

/**
 * The square: impact goes up, effort goes right. Each choice sits where the group put it on average, inside a halo as
 * wide as the group's disagreement; everyone's own dots show in their colours, and this person's own chips can be
 * dragged (or moved with the arrow keys). A choice nobody here has placed waits in the tray below.
 */
function SquareView({ view, room, me, readonly, hues, onError }: {
  view: DecisionView; room: Room<Item>; me: Person; readonly: boolean; hues: ReadonlyMap<string, number>; onError: (e: string) => void;
}) {
  const square = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const sent = useRef(0);
  const wait = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (wait.current) clearTimeout(wait.current); }, []);
  const write = (card: string, at: { impact: number; effort: number }) => {
    const s: Spot = { t: "spot", d: view.id, card, impact: at.impact, effort: at.effort, by: me, at: Date.now() };
    sent.current = Date.now();
    room.update(spotId(view.id, card, me.id), s).catch((e: unknown) => onError(`Couldn't place it: ${explain(e)}`));
  };
  // While dragging, the room hears where the chip is a few times a second, and once more where it lands.
  const soon = (card: string, at: { impact: number; effort: number }) => {
    if (wait.current) clearTimeout(wait.current);
    const left = DRAG_EVERY_MS - (Date.now() - sent.current);
    if (left <= 0) write(card, at);
    else wait.current = setTimeout(() => { wait.current = null; write(card, at); }, left);
  };
  const where = (e: PointerEvent): { at: { impact: number; effort: number }; over: boolean } | null => {
    const r = square.current?.getBoundingClientRect();
    if (!r || r.width === 0 || r.height === 0) return null;
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    return { at: placeAt(x, y), over: x >= -0.05 && x <= 1.05 && y >= -0.05 && y <= 1.05 };
  };
  const grab = (card: string, placed: boolean) => (e: PointerEvent) => {
    if (readonly || e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture?.(e.pointerId);
    const w = where(e);
    if (w) setDrag({ card, ...w.at, over: w.over || placed });
  };
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const w = where(e);
    if (!w) return;
    setDrag({ card: drag.card, ...w.at, over: w.over });
    if (w.over) soon(drag.card, w.at);
  };
  const drop = (e: PointerEvent) => {
    if (!drag) return;
    const w = where(e);
    setDrag(null);
    if (wait.current) { clearTimeout(wait.current); wait.current = null; }
    if (w?.over) write(drag.card, w.at);
  };
  // A choice placed from the tray, or taken off the square, is another button there: the keyboard goes along with it.
  const wrap = useRef<HTMLDivElement>(null);
  const follow = useRef<string | null>(null);
  useLayoutEffect(() => {
    const to = follow.current === null ? null : wrap.current?.querySelector<HTMLElement>(follow.current);
    if (!to) return;
    follow.current = null;
    if (focusLost()) to.focus({ preventScroll: true });
  });
  const goWith = (card: string, to: "dz-mine" | "dz-chip") => { follow.current = `.${to}[data-choice="${CSS.escape(card)}"]`; };
  const key = (c: ChoiceView) => (e: KeyboardEvent) => {
    if (readonly) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (c.mine) goWith(c.card, "dz-chip");
      room.remove(spotId(view.id, c.card, me.id)).catch((err: unknown) => onError(`Couldn't take it off: ${explain(err)}`));
      return;
    }
    const next = nudge(c.mine ?? { impact: 50, effort: 50 }, e.key, e.shiftKey);
    if (!next) return;
    e.preventDefault();
    if (!c.mine) goWith(c.card, "dz-mine");
    write(c.card, next);
  };
  const place = (c: ChoiceView) => () => { if (!readonly) { goWith(c.card, "dz-mine"); write(c.card, { impact: 50, effort: 50 }); } };
  const tray = view.choices.filter((c) => !c.mine && drag?.card !== c.card);
  const differ = view.hint?.kind === "differ" ? view.hint.card : null;
  return (
    <div ref={wrap} class="dz-square-wrap">
      <div class="dz-square-frame">
        <span class="dz-axis dz-axis-impact" aria-hidden="true">Impact <Icon name="up" size={12} /></span>
        <section class="dz-square" ref={square} aria-label="Impact and effort square" onPointerMove={move} onPointerUp={drop} onPointerCancel={() => setDrag(null)}>
          <span class="dz-zone dz-zone-quick" aria-hidden="true">{ZONE_NAME.quick}</span>
          <span class="dz-zone dz-zone-bet" aria-hidden="true">{ZONE_NAME.bet}</span>
          <span class="dz-zone dz-zone-extra" aria-hidden="true">{ZONE_NAME.extra}</span>
          <span class="dz-zone dz-zone-skip" aria-hidden="true">{ZONE_NAME.skip}</span>
          {view.choices.map((c) => c.center && (
            <At key={`g${c.card}`} impact={c.center.impact} effort={c.center.effort} class="dz-at-group"
              under={<span class={`dz-halo${c.spread >= DIFFER_SPREAD ? " dz-differ" : ""}${differ === c.card ? " dz-talk" : ""}`}
                style={{ "--spread": String(Math.max(6, c.spread)) } as JSX.CSSProperties} aria-hidden="true" />}>
              <span class="dz-group" title={`${c.text}: ${spotText(c)}`} role="img" aria-label={`${c.text}: ${spotText(c)}`}>{c.n}</span>
            </At>
          ))}
          {view.choices.flatMap((c) => c.spots.filter((s) => !s.mine).map((s) => (
            <At key={`o${c.card}${s.by.id}`} impact={s.impact} effort={s.effort} class="dz-at-dot">
              <span class="dz-dot" data-peer-hue={hueOf(hues, s.by.name)} title={`${s.by.name}: ${c.text}`} aria-hidden="true">{c.n}</span>
            </At>
          )))}
          {view.choices.map((c) => {
            const live = drag?.card === c.card ? drag : null;
            const at = live?.over ? live : c.mine;
            if (!at) return null;
            return (
              <At key={`m${c.card}`} impact={at.impact} effort={at.effort} class={`dz-at-mine${live ? " dz-dragging" : ""}`}>
                <button type="button" class="dz-mine" data-choice={c.card} disabled={readonly} aria-label={`${c.text}, your place: ${placeText(at.impact, at.effort)}. Arrow keys move it, Delete takes it off.`}
                  onPointerDown={grab(c.card, true)} onKeyDown={key(c)}>{c.n}</button>
              </At>
            );
          })}
        </section>
        <span class="dz-axis dz-axis-effort" aria-hidden="true">Effort <Icon name="right" size={12} /></span>
      </div>
      <fieldset class="dz-tray" aria-label="Not placed yet">
        {tray.length === 0
          ? <p class="dz-none">You've placed every choice. Drag one to move it.</p>
          : <p class="dz-tray-say">{readonly ? "Not placed by you" : "Drag each choice onto the square, or press it to start in the middle."}</p>}
        {tray.map((c) => (
          <button key={c.card} type="button" class="dz-chip" data-choice={c.card} disabled={readonly} onPointerDown={grab(c.card, false)} onClick={place(c)} onKeyDown={key(c)}
            aria-label={`Place ${c.text} on the square`}>
            <span class="dz-n" aria-hidden="true">{c.n}</span>{oneLine(c.text, 40)}
          </button>
        ))}
        {drag && !drag.over && <span class="dz-tray-say" aria-hidden="true">Let go over the square to place it.</span>}
      </fieldset>
      <ul class="dz-legend" aria-label="Where the group put each choice">
        {view.choices.map((c) => <li key={c.card}><span class="dz-n" aria-hidden="true">{c.n}</span><span class="dz-legend-text">{oneLine(c.text, 60)}</span><span class="dz-legend-where">{spotText(c)}</span></li>)}
      </ul>
    </div>
  );
}

/** A point on the square: a layer the size of the square slid to the place, so the move is a transform the browser can ease. */
function At({ impact, effort, class: cls, under, children }: { impact: number; effort: number; class: string; under?: ComponentChildren; children: ComponentChildren }) {
  return <span class={`dz-at ${cls}`} style={{ "--x": String(effort), "--y": String(100 - impact) } as JSX.CSSProperties}>{under}<span class="dz-pt">{children}</span></span>;
}

// ---------------------------------------------------------------- deciding

/** The choices side by side with how each stands, so whoever decides sees it all at once. */
function DecideChooser({ view, onPick, onCancel }: { view: DecisionView; onPick: (card: string) => void; onCancel: () => void }) {
  const top = Math.max(...view.choices.map((c) => c.weight));
  return (
    <div class="dz-chooser">
      <p class="dz-chooser-say" tabIndex={-1}>Which one did you decide on?</p>
      <ul class="dz-chooser-list">
        {view.choices.map((c) => (
          <li key={c.card}>
            <button type="button" class="dz-chooser-row" onClick={() => onPick(c.card)}>
              <span class="dz-n" aria-hidden="true">{c.n}</span>
              <span class="dz-chooser-text">{c.text}{c.weight === top && top > 0 && <span class="dz-ahead"> · Ahead on reasons</span>}</span>
              <span class="dz-chooser-why">{leanText(c)} · {spotText(c)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div class="dz-chooser-foot"><Button size="sm" onClick={onCancel}>Not yet</Button></div>
    </div>
  );
}

/** At most this many people's dots burst from the stamp. */
const BURST_MAX = 12;

/** What was decided: the chosen card under a "Decided" stamp, why, and what else was weighed. */
function DecidedRecord({ view, hues, stamped, mayDecide, readonly, onReopen, onAnother }: {
  view: DecisionView; hues: ReadonlyMap<string, number>; stamped: boolean; mayDecide: boolean; readonly: boolean; onReopen: () => void; onAnother: () => void;
}) {
  const done = view.d.done;
  const chosen = done?.card;
  const c = view.choices.find((x) => x.card === chosen);
  const others = view.choices.filter((x) => x.card !== chosen);
  const moment = stamped && !still();
  if (!c || !done) return null;
  const why = [...c.pros].sort((a, b) => Number(b.big) - Number(a.big)).slice(0, 3);
  const risk = [...c.cons].sort((a, b) => Number(b.big) - Number(a.big)).slice(0, 2);
  return (
    <div class={`dz-record${moment ? " dz-moment" : ""}`}>
      <div class="dz-chosen">
        <span class="dz-stamp" aria-hidden="true"><Icon name="check" size={14} />Decided</span>
        {moment && (
          <span class="dz-burst" aria-hidden="true">
            {view.people.slice(0, BURST_MAX).map((name, i, all) => (
              <span key={name} class="dz-spark" data-peer-hue={hueOf(hues, name)} style={{ "--a": `${(360 / all.length) * i}deg` } as JSX.CSSProperties} />
            ))}
          </span>
        )}
        <p class="dz-chosen-text" tabIndex={-1}>{c.text}</p>
        <p class="dz-chosen-why">{recordText(view)}</p>
        <p class="dz-chosen-by">Decided by {done.by.name}</p>
      </div>
      {(why.length > 0 || risk.length > 0) && (
        <ul class="dz-record-reasons">
          {why.map((r) => <li key={r.id}><span class="dz-plus">For</span> {r.text}</li>)}
          {risk.map((r) => <li key={r.id}><span class="dz-minus">Against</span> {r.text}</li>)}
        </ul>
      )}
      {others.length > 0 && (
        <p class="dz-also">Also weighed: {others.map((o) => `${oneLine(o.text, 40)} (${leanText(o).toLowerCase()})`).join("; ")}</p>
      )}
      {!readonly && (
        <div class="dz-record-foot">
          {mayDecide && <Button size="sm" kind="ghost" onClick={onReopen}>Open it again</Button>}
          <Button size="sm" icon="plus" onClick={onAnother}>Weigh up another choice</Button>
        </div>
      )}
    </div>
  );
}

export type { Decision };
