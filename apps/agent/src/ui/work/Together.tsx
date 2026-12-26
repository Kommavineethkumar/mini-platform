// Tasks, by setup: every setup and the work by it as cards that can be answered and steered from here (core/harness/overview.ts). What
// waits on the person stands first. The same cards can be laid out on a Canvas board, to arrange and add to (apps/canvas workCards.ts).
import { Button, Empty, Field, LinkButton, MenuItem, MenuSep, Pill, Popover, Skeleton, Waiting } from "@mini/kit";
import { isGoing, standWords, type AgentOverview, type PartStands, type SetupRow, type WorkAsk, type WorkRow, type WorkStands } from "@mini/types/agentWork";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { setForPerson } from "../../core/harness/app";
import { readTogether } from "../../core/harness/overview";
import { TIMES } from "../../core/harness/time";
import type { Tone } from "../../core/harness/types";
import { agoInline } from "../agoInline";
import { askParts } from "../../core/harness/deck";
import { answerQuestion, reviewRequest } from "../askBridge";
import { openAppView } from "../common";
import { turnTo } from "./deck/side";
import type { Controller, UiState } from "../controller";
import "./work.css";
import "./together.css";

const PILL: Readonly<Record<Tone, "ok" | "warn" | "danger" | "neutral">> = { ok: "ok", warn: "warn", bad: "danger", none: "neutral" };
const STAND: Readonly<Record<WorkStands, "ok" | "warn" | "agent" | "neutral">> = { asks: "warn", working: "agent", paused: "neutral", done: "ok", stopped: "neutral", idle: "neutral" };
/** While something is going the cards are read again this often: its panel changes without a word to this page. */
const EACH_MS = 4000;

/** What stands on the page, read again when a run starts, changes or ends, and now and then while one goes. */
export function useTogether(c: Controller, s: Pick<UiState, "tasks">): { seen: AgentOverview | null; failed: boolean; again: () => void } {
  const [at, setAt] = useState<{ seen: AgentOverview | null; failed: boolean }>({ seen: null, failed: false });
  const self = useRef({ here: true, busy: false, more: false });
  const again = () => {
    const me = self.current;
    if (me.busy) { me.more = true; return; }
    me.busy = true;
    void readTogether(c.store, c.store.kv).then((seen) => { if (me.here) setAt({ seen, failed: false }); }, () => { if (me.here) setAt((was) => ({ ...was, failed: true })); })
      .finally(() => { me.busy = false; if (me.more && me.here) { me.more = false; again(); } });
  };
  useEffect(() => { self.current.here = true; return () => { self.current.here = false; }; }, []);
  useEffect(again, [s.tasks.runs]);
  const going = !!at.seen?.work.some(isGoing);
  useEffect(() => (going ? c.mini.activeInterval(again, EACH_MS) : undefined), [going]);
  return { ...at, again };
}

/** There is something to show here: a chat that works by a setup. */
export const worthShowing = (s: Pick<UiState, "convs">): boolean => !!s.convs?.some((x) => x.setup && !x.archived);

export const togetherWords = (work: readonly WorkRow[]): string => {
  const n = (of: WorkStands) => work.filter((w) => w.stands === of).length, asks = n("asks"), on = n("working"), paused = n("paused");
  return [asks && (asks === 1 ? "1 needs you" : `${asks} need you`), on && `${on} working`, paused && `${paused} paused`].filter(Boolean).join(" · ") || "Nothing needs you";
};

/** The question of a task, answered here: Mini checks the answer against the question, as in the chat. */
function Ask({ ask, onChat, onDone }: { ask: WorkAsk; onChat: () => void; onDone: () => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [no, setNo] = useState<string>(), say = askParts(ask.prompt);
  const answer = async (reply: { choiceId?: string; text?: string }) => {
    if (busy) return;
    setBusy(true); setNo(undefined);
    const out = await answerQuestion(ask.request, "answer", reply);
    setBusy(false);
    if (out.ok) onDone(); else setNo(out.error);
  };
  return (
    <div class="tg-ask">
      <p class="tg-q">{ask.by && <span class="muted">{ask.by} asks: </span>}{say.title}</p>
      {say.more && <p class="muted wp-small">{say.more}</p>}
      {ask.elsewhere || (!ask.choices.length && !ask.words) ? <Button size="sm" kind="primary" onClick={onChat}>Answer in the chat</Button> : (
        <>
          {ask.choices.length > 0 && <div class="tg-choices">{ask.choices.map((x) => <Button key={x.id} size="sm" disabled={busy} onClick={() => void answer({ choiceId: x.id })}>{x.label}</Button>)}</div>}
          {ask.words && (
            <form class="tg-line" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void answer({ text }); }}>
              <Field ariaLabel={`Answer: ${ask.prompt}`} placeholder={ask.choices.length ? "Or say it in your own words" : "Your answer"} value={text} onInput={setText} />
              <Button size="sm" kind="primary" type="submit" disabled={busy || !text.trim()}>Answer</Button>
            </form>
          )}
        </>
      )}
      {no && <p class="tg-no" role="alert">{no}</p>}
    </div>
  );
}

function More({ c, w, onSay, onChange }: { c: Controller; w: WorkRow; onSay: () => void; onChange: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const run = w.run, act = (fn: () => unknown) => () => { setAt(null); void Promise.resolve(fn()).then(onChange); };
  if (!run || !isGoing(w)) return null;
  const set = (minutes: number | null) => act(() => setForPerson(c.store, w.chat, { minutes }, Date.now()));
  return (
    <>
      <Button size="sm" kind="ghost" icon="more" label={`More for ${w.title}`} haspopup="menu" expanded={!!at} onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: b.right - 220, y: b.bottom + 4 }); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={220} label={`More for ${w.title}`} onClose={() => setAt(null)}>
          <MenuItem icon="chat" onClick={() => { setAt(null); onSay(); }}>Tell it something…</MenuItem>
          {w.stands === "paused" || c.state.tasks.pausing.includes(run) ? <MenuItem icon="play" onClick={act(() => c.requestResume(run))}>Go on</MenuItem> : <MenuItem icon="pause" onClick={act(() => c.requestPause(run))}>Pause</MenuItem>}
          <MenuItem icon="stop" onClick={act(() => c.requestStop(run))}>Stop</MenuItem>
          {w.setup && <><MenuSep /><div class="menu-head">Your time for its questions</div>
            {TIMES.map((m) => <MenuItem key={String(m)} check={w.minutes === m} onClick={set(m)}>{m === 0 ? "None" : m === null ? "As long as it takes" : `${m} minutes`}</MenuItem>)}</>}
        </Popover>
      )}
    </>
  );
}

function Tell({ c, w, onDone }: { c: Controller; w: WorkRow; onDone: () => void }) {
  const [text, setText] = useState(""), [no, setNo] = useState<string>();
  const send = async () => {
    const out = await c.mini.call<{ steered?: boolean }>("agent.run.steer.v1", { task: w.run, text }).catch(() => undefined);
    if (out?.steered) onDone(); else setNo(out ? "It has finished. Open the chat to go on." : "That did not reach it. Try again.");
  };
  return (
    <form class="tg-line" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void send(); }}>
      <Field ariaLabel={`Tell ${w.title} something`} placeholder="It reads this at its next step" value={text} onInput={setText} autoFocus {...(no ? { error: no } : {})} />
      <Button size="sm" onClick={onDone}>Cancel</Button><Button size="sm" kind="primary" type="submit" disabled={!text.trim()}>Send</Button>
    </form>
  );
}

const TARGETS = 3, SIGNS = 3, STAGE: Readonly<Record<PartStands, string>> = { next: "to come", now: "now", asks: "waits for you", held: "stopped for you", done: "done" };
/** The way of the work in one line: a piece for each part, and the name of the part it is at. */
function Track({ track }: { track: WorkRow["track"] }) {
  const i = track.findIndex((t) => t.state !== "done" && t.state !== "next"), past = track.filter((t) => t.state === "done").length;
  return (
    <div class="tg-track">
      <div class="tg-pieces" role="img" aria-label={track.map((t) => `${t.label}: ${STAGE[t.state]}`).join(", ")}>{track.map((t, n) => <i key={n} data-state={t.state} />)}</div>
      <div class="muted wp-small">{i >= 0 ? <><span class="tg-at">{track[i]!.label}</span> · {i + 1} of {track.length}</> : past ? `${past} of ${track.length} parts done` : track[0]!.label}</div>
    </div>
  );
}

export function WorkCard({ c, w, onChat, onCanvas, onChange, named }: { c: Controller; w: WorkRow; onChat: () => void; onCanvas: () => void; onChange: () => void; /** Says which setup, where the cards of several stand together. */ named?: boolean }) {
  const [telling, setTelling] = useState(false), [head, ...more] = w.targets, big = head?.reads ? head : undefined, rows = big ? more : w.targets, left = rows.length - TARGETS;
  const under = w.hidden ? "What it found stays in its chat: it used something private." : w.result?.text ?? w.doing;
  // A sign that is fine needs no place here: the canvas of the task has them all.
  const signs = w.signs.filter((x) => x.tone === "warn" || x.tone === "bad").slice(0, SIGNS), canvas = w.track.length > 0;
  return (
    <article class="tg-card" data-stands={w.stands} aria-label={`${w.title}, ${standWords(w)}`}>
      <div class="wp-row tg-top"><b class="wp-grow">{w.title}</b><Pill kind={STAND[w.stands]}>{standWords(w)}</Pill></div>
      {named && w.setup && <p class="muted wp-small tg-by">{w.setup.name}</p>}
      {canvas && isGoing(w) && <Track track={w.track} />}
      {w.ask ? <Ask key={w.ask.request} ask={w.ask} onChat={onChat} onDone={onChange} />
        : w.review ? <div class="tg-ask"><p class="tg-q">{w.review.title}</p><Button size="sm" kind="primary" onClick={() => reviewRequest(c, w.review!.request)}>Review</Button></div>
          : w.stands === "asks" && <div class="tg-ask"><p class="tg-q">It waits for you in the chat.</p><Button size="sm" kind="primary" onClick={onChat}>Open chat</Button></div>}
      {big && (
        <div class="tg-big">
          <div class="wp-grow"><div class="muted wp-small">{big.text}</div><div class="tg-reads"><b>{big.reads}</b>{big.from && <span class="muted wp-small">was {big.from}</span>}</div></div>
          <Pill kind={PILL[big.tone]}>{big.word}</Pill>
          {big.way !== undefined && <div class="wp-way tg-to" aria-hidden="true"><i style={{ width: `${Math.round(big.way * 100)}%` }} /></div>}
        </div>
      )}
      {rows.slice(0, TARGETS).map((t) => <div key={t.text} class="wp-row tg-target"><span class="wp-grow">{t.text}</span>{t.reads && <b>{t.reads}</b>}<Pill kind={PILL[t.tone]}>{t.word}</Pill></div>)}
      {left > 0 && <p class="muted wp-small">{left} more {left === 1 ? "target" : "targets"}</p>}
      {under && <p class="wp-small tg-under">{under}</p>}
      {signs.length > 0 && <div class="tg-signs">{signs.map((x) => <span key={x.label} class="tg-sign" data-tone={x.tone}><i aria-hidden="true" /><span class="muted">{x.label}</span> {x.value}</span>)}</div>}
      {w.result && w.result.left.length > 0 && <p class="muted wp-small">Left to do: {w.result.left.slice(0, 2).join(". ")}{w.result.left.length > 2 ? ` and ${w.result.left.length - 2} more` : ""}</p>}
      {telling && <Tell c={c} w={w} onDone={() => { setTelling(false); onChange(); }} />}
      <div class="wp-row tg-foot"><span class="muted wp-small wp-grow">{w.time && isGoing(w) ? w.time : agoInline(w.at)}</span><Button size="sm" {...(canvas ? { kind: "ghost" as const } : {})} label={`Open chat ${w.title}`} onClick={onChat}>{canvas ? "Chat" : "Open chat"}</Button>{canvas && <Button size="sm" label={`Open canvas ${w.title}`} onClick={onCanvas}>Canvas</Button>}<More c={c} w={w} onSay={() => setTelling(true)} onChange={onChange} /></div>
    </article>
  );
}

function Lane({ title, sub, tools, children }: { title: string; sub?: string; tools?: ComponentChildren; children: ComponentChildren }) {
  return (
    <section class="tasks-group" aria-label={title}>
      <div class="tasks-group-head"><h2 class="cap" style={{ margin: 0 }}>{title}</h2>{sub && <span class="muted wp-small">{sub}</span>}<span class="wp-grow" />{tools}</div>
      <div class="tg-cards">{children}</div>
    </section>
  );
}

const usedWords = (s: SetupRow): string => [s.used ? `used ${s.used} ${s.used === 1 ? "time" : "times"}` : "", s.learned.length ? `${s.learned.length} learned` : "", s.proposes ? `${s.proposes} to approve` : ""].filter(Boolean).join(" · ");
const SHOWN = 6;

export function Together({ c, s, onOpenChat }: { c: Controller; s: UiState; onOpenChat: () => void }) {
  const { seen, failed, again } = useTogether(c, s), [all, setAll] = useState<ReadonlySet<string>>(new Set());
  const open = (w: WorkRow) => void c.open(w.chat).then((ok) => { if (ok) onOpenChat(); }, () => {});
  const chat = (w: WorkRow) => void (w.track.length ? turnTo(c, w.chat, "chat") : Promise.resolve()).then(() => open(w));
  const start = (id: string) => void (async () => { c.newChat(); await c.setups.load(); await c.setups.choose(id); onOpenChat(); })();
  if (!seen) return failed ? <p role="status">This could not be read. <LinkButton onClick={again}>Try again</LinkButton></p> : <Waiting class="tg-cards"><Skeleton width="80%" /><Skeleton width="60%" /></Waiting>;
  const asks = seen.work.filter((w) => w.stands === "asks"), rest = seen.work.filter((w) => w.stands !== "asks"), card = (w: WorkRow, named = false) => <WorkCard key={w.chat} c={c} w={w} named={named} onChat={() => chat(w)} onCanvas={() => void turnTo(c, w.chat, "canvas").then(() => open(w))} onChange={again} />;
  const lanes = seen.setups.map((x) => ({ x, work: rest.filter((w) => w.setup?.id === x.id) })), own = new Set(seen.setups.map((x) => x.id)), loose = rest.filter((w) => !w.setup || !own.has(w.setup.id)), other = lanes.filter((l) => !l.work.length);
  const go = (x: SetupRow) => <Button size="sm" kind="ghost" icon="plus" label={`New task with ${x.name}`} onClick={() => start(x.id)}>New task</Button>;
  return (
    <>
      <p class="muted" role="status">{togetherWords(seen.work)}{failed ? ". Showing what was read last." : ""}</p>
      {!seen.work.length && <Empty icon="agent" title="No work by a setup yet" sub="A setup says how the Agent works on one kind of task, and what you fill in and watch." />}
      {asks.length > 0 && <Lane title="Needs you">{asks.map((w) => card(w, true))}</Lane>}
      {lanes.filter((l) => l.work.length).map(({ x, work }) => (
        <Lane key={x.id} title={x.name} sub={usedWords(x)} tools={go(x)}>
          {(all.has(x.id) ? work : work.slice(0, SHOWN)).map((w) => card(w))}
          {work.length > SHOWN && !all.has(x.id) && <LinkButton onClick={() => setAll(new Set([...all, x.id]))}>Show {work.length - SHOWN} more</LinkButton>}
        </Lane>
      ))}
      {loose.length > 0 && <Lane title="Without a setup">{loose.map((w) => card(w))}</Lane>}
      {other.length > 0 && (
        <details class="ag-fold" open={!seen.work.length}>
          <summary>{other.length < lanes.length ? "Other setups" : "Your setups"}</summary>
          <div>{other.map(({ x }) => <div key={x.id} class="trow"><div class="wp-grow"><div class="t">{x.name}</div><div class="s muted">{[x.about, usedWords(x)].filter(Boolean).join(" ")}</div>{x.stages.length > 0 && <ol class="tg-way" aria-label="The way it works">{x.stages.map((t) => <li key={t}>{t}</li>)}</ol>}</div>{go(x)}</div>)}</div>
        </details>
      )}
    </>
  );
}

/** Canvas lays the same cards out on a board of the person's own and keeps them live there. */
export const layOnBoard = (c: Controller): void => {
  void openAppView(c, { id: "dev.mini.canvas", name: "Canvas" }, { view: "main", params: { layWork: "all" } });
};
