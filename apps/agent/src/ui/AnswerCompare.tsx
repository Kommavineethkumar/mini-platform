// Compare answers, on screen: the sheet that picks two or three models, the answers side by side while they are written, and what is
// left in the chat once one is kept. What runs and what is stored is controllerAnswerCompare.ts and core/answer-compare.ts.
import { Button, ErrorNote, Icon, IconButton, Pill, Segmented, Sheet, Skeleton, Spinner } from "@mini/kit";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ANSWER_LIMITS, type AnswerCompare, type AnswerEstimate, type AnswerSide, isFree, modelRefusal, type WouldDo } from "../core/answer-compare";
import { runAnswerText } from "../core/bot-ledger";
import { priceKnown, prices } from "../core/pricing";
import { readSettings } from "../core/settings";
import { modelKey, parseModelKey } from "../core/tools";
import type { ModelInfo } from "../core/types";
import { checkUsd } from "./CheckRows";
import { kTokens, preciseDur } from "./common";
import type { Controller, UiState } from "./controller";
import { Markdown } from "./markdown";
import "./answerCompare.css";

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

// ---------------------------------------------------------------- the sheet

const estimateWords = (e: AnswerEstimate | undefined): string => (!e ? "" : e.free ? "No charge" : e.usd === undefined ? "Price not known" : `About ${checkUsd(e.usd).replace(/^under/, "under")}`.replace("About under", "Under"));

/** The estimate as a sentence: what is known is added up, and what is not is said. */
export function totalEstimate(list: readonly AnswerEstimate[]): string {
  const known = list.filter((e) => e.usd !== undefined), unknown = list.filter((e) => e.usd === undefined && !e.free);
  const usd = known.reduce((n, e) => n + (e.usd ?? 0), 0);
  if (!list.length) return "";
  if (!known.length) return unknown.length ? "Mini has no price for these models, so it can't say what this costs." : "These models run without a charge.";
  return `${usd < 0.01 ? "Under $0.01" : `About $${usd.toFixed(2)}`} for one reply each${unknown.length ? `, plus ${many(unknown.length, "model")} Mini has no price for` : ""}. Looking things up adds to it.`;
}

export function AnswerPickSheet({ c, s }: { c: Controller; s: UiState }) {
  const p = s.answerPick;
  const field = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [find, setFind] = useState("");
  // The box's own words, so typing never waits for the estimate.
  const [text, setText] = useState(p?.text ?? "");
  useEffect(() => { if (!p?.text && !p?.replaces) box.current?.focus(); }, []);
  if (!p) return null;
  const close = () => void c.answers((a) => a.closePick());
  const start = () => void c.answers((a) => a.start());
  const provider = (id: string | undefined) => s.modelProviders?.find((x) => x.id === id)?.name ?? id ?? "";
  const own = p.runId ? s.runs[p.runId] : undefined;
  const ownKey = own ? s.models.find((m) => m.id === own.model && (!own.provider || m.provider === own.provider)) : undefined;
  const room = ANSWER_LIMITS.max - (p.runId ? 1 : 0), least = p.runId ? 1 : ANSWER_LIMITS.min;
  const words = find.trim().toLowerCase();
  const rank = (m: ModelInfo) => (p.models.includes(modelKey(m)) ? 0 : modelRefusal(m, s.modelProviders) ? 2 : 1);
  // In the order they had when the sheet opened: a row does not jump away from under the pointer when it is ticked.
  const [order] = useState(() => [...s.models].sort((a, b) => rank(a) - rank(b)).map(modelKey));
  const rows = [...order, ...s.models.map(modelKey).filter((k) => !order.includes(k))].flatMap((k) => s.models.find((m) => modelKey(m) === k) ?? [])
    .filter((m) => m !== ownKey && (!words || `${m.name ?? ""} ${m.id} ${provider(m.provider)}`.toLowerCase().includes(words)));
  const ready = p.models.length >= least && !!text.trim();
  const full = p.models.length >= room;
  return (
    <Sheet title={p.replaces ? "Try with another model" : "Compare answers"} sub={p.replaces ? "The same message, side by side with the answer you have." : "One message to two or three models at once. Keep the answer you like and go on from it."} width={520} onClose={close}
      footer={<div class="ac-foot">
        <span class="ac-cost" role="status">{p.models.length ? totalEstimate(p.estimate) : `Choose ${p.runId ? "a model" : "two or three models"}.`}</span>
        <Button onClick={close}>Cancel</Button>
        <Button kind="primary" icon="columns" disabled={!ready} busy={p.busy} onClick={start}>{p.busy ? "Starting…" : "Compare"}</Button>
      </div>}>
      <div class="ac-pick">
        {p.replaces ? <blockquote class="ac-asked">{p.text}</blockquote> : (
          <div class="ac-field">
            <label for={field}>Your message</label>
            <textarea ref={box} id={field} class="inp" rows={3} value={text} disabled={p.busy} placeholder="What do you want to ask?"
              onInput={(e) => { const t = e.currentTarget.value; setText(t); void c.answers((a) => a.setText(t)); }}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && ready && !p.busy) { e.preventDefault(); start(); } }} />
            {p.attachments.length > 0 && <span class="muted ac-small">Goes to each: {p.attachments.map((a) => a.label).join(", ")}</span>}
          </div>
        )}
        <fieldset class="ac-models" disabled={p.busy}>
          <legend>Models <span class="muted">{p.models.length} of {room} chosen</span></legend>
          {s.models.length > 8 && <input class="inp" type="search" value={find} placeholder="Find a model" aria-label="Find a model" onInput={(e) => setFind(e.currentTarget.value)} />}
          <ul>
            {rows.map((m) => {
              const key = modelKey(m), on = p.models.includes(key), why = modelRefusal(m, s.modelProviders);
              const off = !!why || (full && !on);
              return (
                <li key={key}>
                  <label class={`ac-model${on ? " on" : ""}${off ? " off" : ""}`}>
                    <input type="checkbox" checked={on} disabled={off} onChange={() => void c.answers((a) => a.toggle(key))} />
                    <span class="ac-model-t"><b>{m.name ?? m.id}</b><small>{why ?? [provider(m.provider), m.local ? "On your computer" : ""].filter(Boolean).join(" · ")}</small></span>
                    {on && <span class="ac-model-c">{estimateWords(p.estimate.find((e) => e.model === key))}</span>}
                  </label>
                </li>
              );
            })}
            {!rows.length && <li class="muted ac-none">{words ? `No model matches “${find.trim()}”.` : "No other models yet. Add one in Settings › Agent › Models."}</li>}
          </ul>
        </fieldset>
        <p class="ac-safe"><Icon name="shield" size={14} /><span>They can look things up, but nothing is changed, sent or saved to memory. You decide afterwards what is done.{p.share ? ` Your spending limit is shared: up to ${checkUsd(p.share)} for each answer.` : ""}</span></p>
        {p.error && <ErrorNote error={p.error} />}
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- one answer

/** What an answer cost: a price is never made up, and one from a price list Mini keeps says "about". */
export function sideCost(x: Pick<AnswerSide, "cost" | "model" | "tokens" | "status">, models: readonly ModelInfo[], table = {} as ReturnType<typeof prices>): string {
  if (isFree(models.find((m) => modelKey(m) === x.model))) return "No charge";
  if (!x.cost) return x.status === "running" ? "" : "Not known";
  if (x.cost.unpriced && !priceKnown(parseModelKey(x.model).model, table)) return "Not known";
  return x.cost.usd >= 0.01 && x.cost.unpriced ? `about ${checkUsd(x.cost.usd)}` : checkUsd(x.cost.usd);
}

function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!on) return; setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, [on]);
  return now;
}

const tableOf = (c: Controller) => { try { return prices(readSettings(c.mini?.settings).modelPrices); } catch { return {}; } };

function Facts({ c, s, x }: { c: Controller; s: UiState; x: AnswerSide }) {
  const now = useNow(x.status === "running");
  const total = x.durationMs ?? (x.status === "running" ? Math.max(0, now - x.startedAt) : undefined);
  const used = !!x.tokens && x.tokens.inputTokens + x.tokens.outputTokens > 0;
  const facts: [string, string][] = [
    ["First word", x.firstWordMs !== undefined ? preciseDur(x.firstWordMs) : "–"],
    ["Time", total === undefined ? "–" : preciseDur(total)],
    ["Tokens", used && x.tokens ? `${kTokens(x.tokens.inputTokens)} in, ${kTokens(x.tokens.outputTokens)} out` : "–"],
    ["Cost", (used || x.status === "done") && sideCost(x, s.models, tableOf(c)) || "–"],
  ];
  return <dl class="ac-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

function Would({ list }: { list: readonly WouldDo[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, 3);
  return (
    <div class="ac-would">
      <span class="ac-would-h"><Icon name="shield" size={12} />Would do, not done</span>
      <ul>{shown.map((w, i) => <li key={i}>{w.title}</li>)}</ul>
      {list.length > shown.length && <button type="button" class="ac-link" onClick={() => setAll(true)}>Show {list.length - shown.length} more</button>}
    </div>
  );
}

const STATUS: Record<AnswerSide["status"], { words: string; kind: "ok" | "neutral" | "warn" | "danger" }> = {
  running: { words: "Writing", kind: "neutral" }, done: { words: "Finished", kind: "ok" }, error: { words: "Failed", kind: "danger" }, stopped: { words: "Stopped", kind: "warn" },
};

/** The words of an answer: here while the comparison is open, in its run once it is settled. */
function useWords(c: Controller, s: UiState, x: AnswerSide): { text: string; loading: boolean } {
  const run = x.runId ? s.runs[x.runId] : undefined;
  const [read, setRead] = useState<string>();
  const need = x.text === undefined && x.status !== "running" && !run && !!x.runId;
  useEffect(() => {
    if (!need || !x.runId) return;
    let live = true;
    void c.store.getRun(x.runId).then((r) => { if (live) setRead(r ? runAnswerText(r) : ""); }, () => { if (live) setRead(""); });
    return () => { live = false; };
  }, [need, x.runId]);
  return { text: x.text ?? (run ? runAnswerText(run) : read ?? ""), loading: need && read === undefined };
}

interface SideProps { c: Controller; s: UiState; x: AnswerSide; badge?: string; here?: boolean; act?: preact.ComponentChildren; onStop?: () => void; onRetry?: () => void }

function SideCard({ c, s, x, badge, here, act, onStop, onRetry }: SideProps) {
  const { text, loading } = useWords(c, s, x);
  const running = x.status === "running";
  const doing = running ? (x as AnswerSide & { doing?: string }).doing : undefined;
  const body = useRef<HTMLElement>(null);
  // Follows what is being written while its reader is at the end of it.
  useLayoutEffect(() => { const el = body.current; if (el && running && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight; }, [text, running]);
  const st = STATUS[x.status];
  return (
    <article class={`ac-side${here ? " here" : ""}`} data-status={x.status} aria-label={`${x.name}: ${st.words}`}>
      <header>
        <h3 title={x.name}>{x.name}</h3>
        {running ? <span class="ac-live"><Spinner size={12} />{doing ? "Looking" : text ? "Writing" : "Thinking"}</span>
          : here ? <Pill kind="ok">In the chat</Pill> : x.status !== "done" ? <Pill kind={st.kind}>{st.words}</Pill> : badge ? <Pill>{badge}</Pill> : x.existing ? <Pill>Already here</Pill> : null}
        {running && onStop && <IconButton icon="stop" size={14} label={`Stop ${x.name}`} onClick={onStop} />}
      </header>
      <Facts c={c} s={s} x={x} />
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
      <section ref={body} class="ac-body" tabIndex={0} aria-label={`${x.name}'s answer`} aria-busy={running}>
        {x.error && <p class="ac-error"><Icon name="warn" size={14} /><span>{x.error}</span></p>}
        {text ? <Markdown text={text} /> : running || loading ? <div class="ac-wait"><Skeleton width="92%" /><Skeleton width="78%" /><Skeleton width="55%" /></div> : !x.error && <p class="muted">{x.status === "stopped" ? "Stopped before it wrote anything." : "It gave no answer."}</p>}
        {doing && <p class="muted ac-doing">{doing}…</p>}
      </section>
      {!!x.would?.length && <Would list={x.would} />}
      {(act || (onRetry && !running && x.status !== "done" && !x.existing)) && <footer>
        {act}
        {onRetry && !running && x.status !== "done" && !x.existing && <Button size="sm" icon="refresh" onClick={onRetry}>Try again</Button>}
      </footer>}
    </article>
  );
}

// ---------------------------------------------------------------- side by side

const MIN_COLUMN = 264;
const MAX_COLUMN = 420;

/** Columns while each has room for a readable line, otherwise one at a time under tabs that also swipe. It may be wider than the chat's own column. */
function Sides({ sides, name, children }: { sides: readonly AnswerSide[]; name: string; children: (x: AnswerSide) => preact.ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null), rail = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ columns: boolean; width?: number; shift?: number }>({ columns: true });
  const [at, setAt] = useState(sides[0]?.model ?? "");
  useLayoutEffect(() => {
    const el = box.current, view = el?.closest<HTMLElement>(".ag-scroll") ?? el?.parentElement;
    if (!el || !view || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const own = el.parentElement?.clientWidth ?? 0, room = Math.max(own, view.clientWidth - 48);
      const columns = room / sides.length >= MIN_COLUMN;
      const width = columns ? Math.max(own, Math.min(room, sides.length * MAX_COLUMN)) : own;
      setFit((f) => (f.columns === columns && f.width === width ? f : { columns, width, shift: (own - width) / 2 }));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(view);
    if (el.parentElement) ro.observe(el.parentElement);
    measure();
    return () => ro.disconnect();
  }, [sides.length]);
  const go = (model: string) => {
    setAt(model);
    const card = rail.current?.children[sides.findIndex((x) => x.model === model)] as HTMLElement | undefined;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (card && rail.current) rail.current.scrollTo({ left: card.offsetLeft - rail.current.offsetLeft, behavior: calm ? "auto" : "smooth" });
  };
  const swiped = () => {
    const r = rail.current;
    if (!r || fit.columns) return;
    const x = sides[Math.round(r.scrollLeft / Math.max(1, r.clientWidth))];
    if (x && x.model !== at) setAt(x.model);
  };
  return (
    <div ref={box} class="ac-sides" data-columns={fit.columns ? "" : undefined} style={fit.columns && fit.width ? { width: fit.width, marginInline: fit.shift } : undefined}>
      {!fit.columns && <Segmented label={name} value={at} onChange={go} items={sides.map((x) => ({ value: x.model, label: <span class="ac-tab" data-status={x.status}>{x.name}</span> }))} />}
      <div ref={rail} class="ac-rail" onScroll={swiped} style={{ "--ac-n": sides.length }}>{sides.map((x) => children(x))}</div>
    </div>
  );
}

/** Which finished first and which cost least, said only once all are in and only where it is one of them. */
export function badges(sides: readonly AnswerSide[]): Map<string, string> {
  const out = new Map<string, string>(), done = sides.filter((x) => x.status === "done" && !x.existing);
  if (sides.some((x) => x.status === "running") || done.length < 2) return out;
  const best = (of: (x: AnswerSide) => number | undefined) => {
    const v = done.map((x) => of(x));
    if (v.some((n) => n === undefined)) return undefined;
    const low = Math.min(...v as number[]);
    return v.filter((n) => n === low).length === 1 ? done[v.indexOf(low)]?.model : undefined;
  };
  const fast = best((x) => x.durationMs), cheap = best((x) => (x.cost && !x.cost.unpriced ? x.cost.usd : undefined));
  if (fast) out.set(fast, "Fastest");
  if (cheap) out.set(cheap, cheap === fast ? "Fastest, lowest cost" : "Lowest cost");
  return out;
}

const canKeep = (x: AnswerSide) => !!x.existing || !!x.turn;

/** The comparison while nobody has chosen: the question, the answers, and one button on each to go on from it. */
export function AnswerBoard({ c, s, chat, compare: x }: { c: Controller; s: UiState; chat: string; compare: AnswerCompare }) {
  const [busy, setBusy] = useState("");
  const running = x.sides.filter((y) => y.status === "running");
  const paid = x.sides.filter((y) => !y.existing);
  const known = paid.every((y) => y.cost && !(y.cost.unpriced && !priceKnown(parseModelKey(y.model).model, tableOf(c))));
  const usd = paid.reduce((n, y) => n + (y.cost?.usd ?? 0), 0);
  const badge = badges(x.sides);
  const act = async (what: string, f: () => Promise<unknown>) => { setBusy(what); try { await f(); } finally { setBusy(""); } };
  const said = running.length ? `${x.sides.length - running.length} of ${x.sides.length} answers ready` : "All answers are in. Keep the one you like.";
  return (
    <section class="ac" aria-label="Answers side by side">
      {!x.replaces && <div class="msg-user">{!!x.attachments?.length && <div class="att">{x.attachments.map((a, i) => <span class="chip" key={i}>{a.label}</span>)}</div>}{x.text}</div>}
      <div class="ac-head">
        <span class="ac-say" role="status">{said}</span>
        {!running.length && <span class="muted ac-small">{known ? `${checkUsd(usd)} in all` : ""}</span>}
        <span class="ac-grow" />
        {running.length > 1 && <Button size="sm" icon="stop" onClick={() => void c.answers((a) => a.stop(x.id))}>Stop all</Button>}
        <Button size="sm" kind="ghost" disabled={!!busy} onClick={() => void act("away", async () => c.answers((a) => a.dismiss(chat, x.id)))}>{x.replaces ? "Keep what I had" : "Keep none"}</Button>
      </div>
      <Sides sides={x.sides} name="Answers">{(y) => (
        <SideCard key={y.model} c={c} s={s} x={y} {...(badge.get(y.model) ? { badge: badge.get(y.model) } : {})}
          onStop={() => void c.answers((a) => a.stop(x.id, y.model))} onRetry={() => void c.answers((a) => a.retry(chat, x.id, y.model))}
          act={canKeep(y) ? <Button size="sm" icon="check" busy={busy === y.model} disabled={!!busy} title={running.length ? "Stops the answers still being written" : undefined} label={`Keep ${y.name}'s answer`}
            onClick={() => void act(y.model, async () => c.answers((a) => a.keep(chat, x.id, y.model)))}>Keep this one</Button> : null} />
      )}</Sides>
    </section>
  );
}

// ---------------------------------------------------------------- afterwards

/** Under the answer that is in the chat: what it wanted to do and did not, and the others a press away. */
export function OtherAnswers({ c, s, chat, compare: x, side, last }: { c: Controller; s: UiState; chat: string; compare: AnswerCompare; side: AnswerSide; last: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const id = useId();
  const others = x.sides.filter((y) => y !== side);
  const would = side.would ?? [];
  const running = !!s.sessions[chat]?.running;
  return (
    <div class="ac-after">
      {would.length > 0 && !side.didAt && (
        <div class="ac-held" role="note">
          <Icon name="shield" size={16} />
          <div>
            <b>Nothing has been changed yet</b>
            <p>This answer was compared, so what it says it did is not done{last ? "" : ", and the chat has gone on since"}:</p>
            <ul>{would.slice(0, 4).map((w, i) => <li key={i}>{w.title}</li>)}{would.length > 4 && <li>{`${would.length - 4} more`}</li>}</ul>
          </div>
          {last && <Button size="sm" kind="primary" disabled={running || !!busy} busy={busy === "do"} onClick={() => { setBusy("do"); void c.answers((a) => a.doItNow(chat, x.id, side.model)).finally(() => setBusy("")); }}>Do it now</Button>}
        </div>
      )}
      {others.length > 0 && <button type="button" class="ac-line" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <Icon name="columns" size={12} />{many(others.length, "other answer")}<span class="muted">{others.map((y) => y.name).join(", ")}</span><Icon name={open ? "up" : "down"} size={12} />
      </button>}
      {open && <div id={id} class="ac-open">
        <Sides sides={x.sides} name="Answers">{(y) => {
          const there = !!y.branchId && !!s.conv?.branches?.some((b) => b.id === y.branchId);
          return (
            <SideCard key={y.model} c={c} s={s} x={y} here={y === side}
              act={y === side ? null : there ? <Button size="sm" icon="check" busy={busy === y.model} disabled={running || !!busy} label={`Go on from ${y.name}'s answer instead`} title={last ? undefined : "What was said after this answer stays on its own version"}
                onClick={() => { setBusy(y.model); void c.answers((a) => a.swap(chat, x.id, y.model)).finally(() => setBusy("")); }}>Use this one instead</Button> : <span class="muted ac-small">Only to read</span>} />
          );
        }}</Sides>
      </div>}
    </div>
  );
}

/** A comparison put away with none kept: still there to read, or to choose from after all. */
export function PutAside({ c, chat, compare: x }: { c: Controller; s: UiState; chat: string; compare: AnswerCompare }) {
  return (
    <div class="ac-after"><button type="button" class="ac-line" onClick={() => void c.answers((a) => a.reopen(chat, x.id))}>
      <Icon name="columns" size={12} />{many(x.sides.length, "answer")} you did not keep<span class="muted">{x.sides.map((y) => y.name).join(", ")}</span>
    </button></div>
  );
}
