// The answer view of the launcher ("Answer here"): the question, the reply as it is written, and a field for the next question.
// Everything in a reply is drawn as words (palette/peekText.ts): no HTML, no link to follow, no picture to fetch. Leaving the view
// or pressing Stop ends the call to the model.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { closeOpenMarks } from "../../state/glanceChat";
import { protection, showsLock } from "../../state/lock";
import { paletteSession } from "../../state/desktopBridge";
import { Blocks } from "../palette/Peek";
import { readable } from "../palette/peekText";
import { askModel } from "../palette/answerAsk";
import { authorLine, linksAsText, noteOf, toPutIn, usable, type Problem, type Turn } from "../palette/answerHere";
import { shortSelection } from "../palette/barRows";
import { namesSaid } from "../palette/mention";
import { ActionsMenu, type RowAction } from "./Actions";
import { composing, keyIs } from "./keys";
import { Crumb, Foot, type Place } from "./Place";
import "./answer.css";

const COPY_KEY = "Mod+Shift+C", AGENT_KEY = "Mod+Enter", STOP_KEY = "Mod+.";
/** A reply is drawn at most this often while it is written. */
const DRAW_MS = 50;
const WAY_WORDS: Record<Problem["ways"][number], string> = { connect: "Connect a model", models: "Open model settings", again: "Try again", agent: "Continue in the Agent" };

export function AnswerPlace({ place, top, pop }: { place: Extract<Place, { kind: "answer" }>; top: boolean; pop: () => void }) {
  const { exchange, ways } = place;
  const [turns, setTurns] = useState<Turn[]>(exchange.turns);
  const [q, setQ] = useState("");
  const [menu, setMenu] = useState(false);
  const [said, setSaid] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const going = useRef<AbortController | null>(null);
  /** The newest question is kept at the top of the view until the person scrolls. */
  const hold = useRef(true);
  const last = turns[turns.length - 1];
  const busy = last?.state === "asking";

  const keep = (next: Turn[]) => { exchange.turns = next; setTurns(next); };
  const change = (part: Partial<Turn>) => { const l = exchange.turns; const t = l[l.length - 1]; if (t) keep([...l.slice(0, -1), { ...t, ...part }]); };

  const ask = async (question: string, instead = false) => {
    const words = question.trim();
    if (!words || going.current) return;
    const run = new AbortController();
    going.current = run;
    hold.current = true;
    keep([...(instead ? exchange.turns.slice(0, -1) : exchange.turns), { q: words, a: "", state: "asking" }]);
    setSaid("Thinking…");
    let text = "", timer: ReturnType<typeof setTimeout> | undefined;
    const draw = () => { timer = undefined; if (!run.signal.aborted) change({ a: text }); };
    if (ways.given && !exchange.asked.given) {
      const read = await ways.given().catch(() => ({ ok: false as const, message: "Mini could not read what you added. Nothing was sent." }));
      if (run.signal.aborted) return;
      if (!read.ok) { going.current = null; change({ state: "failed", problem: { says: read.message, ways: ["again"] } }); setSaid(""); return; }
      exchange.asked = { ...exchange.asked, given: read.given };
    }
    const out = await askModel(ways.agentId, exchange.asked, exchange.turns, {
      text: (all) => { text = all; timer ??= setTimeout(draw, DRAW_MS); },
      model: (model) => change({ model }),
    }, run.signal);
    clearTimeout(timer);
    if (run.signal.aborted) return;
    going.current = null;
    if ("problem" in out) { change({ a: text, state: "failed", problem: out.problem }); setSaid(""); return; }
    change({ a: text, state: "done", ...(out.cut ? { cut: true } : {}) });
    setSaid(text);
  };
  const stop = () => {
    if (!going.current) return;
    going.current.abort();
    going.current = null;
    change({ state: "stopped" });
    setSaid("Stopped.");
    field.current?.focus();
  };
  const again = () => { if (last && !busy) void ask(last.q, true); };

  useEffect(() => {
    if (!exchange.turns.length) void ask(exchange.asked.question);
    return () => {
      going.current?.abort();
      going.current = null;
      const t = exchange.turns[exchange.turns.length - 1];
      if (t?.state === "asking") exchange.turns = t.a ? [...exchange.turns.slice(0, -1), { ...t, state: "stopped" }] : exchange.turns.slice(0, -1);
      // A first question that got no answer is asked afresh the next time.
      if (!exchange.turns.some((x) => x.a)) exchange.turns = [];
      place.left();
    };
  }, []);
  // Mini locked, or the floating launcher went away: nothing of the exchange stays on screen.
  const shut = showsLock(protection.value);
  const session = paletteSession.value;
  const shown = useRef(session.shown);
  useEffect(() => { if (shut || (shown.current && !session.shown)) { exchange.turns = []; pop(); } shown.current = session.shown; }, [shut, session.shown]);
  useLayoutEffect(() => { if (top && !menu) field.current?.focus(); }, [top, menu]);
  useLayoutEffect(() => {
    const el = box.current, turn = el?.querySelector<HTMLElement>(".la-turn:last-of-type");
    if (el && turn && hold.current) el.scrollTop = turns.length > 1 ? turn.offsetTop - 8 : 0;
  }, [turns]);

  // ------------------------------------------------ what can be done with it
  const answer = [...turns].reverse().find((t) => t.a.trim() && t.state !== "asking");
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(false), 1600); return () => clearTimeout(t); }, [copied]);
  const copy = () => { if (!answer) return; ways.copy(usable(answer.a)); setCopied(true); if (!ways.stays) setSaid("Copied."); };
  const insert = ways.insert && answer ? () => ways.insert?.(toPutIn(answer.a)) : undefined;
  const save = ways.save && answer ? () => { ways.save?.(noteOf(answer)); field.current?.focus(); } : undefined;
  const agent = () => ways.agent(exchange, q);
  const run: Record<Problem["ways"][number], () => void> = { connect: ways.connect, models: ways.connect, again, agent };
  const fix = last?.state === "failed" ? last.problem?.ways[0] : undefined;

  const main = q.trim() ? (busy ? undefined : { label: "Ask", run: () => { setQ(""); void ask(q); } })
    : busy ? undefined
    : fix ? { label: WAY_WORDS[fix], run: run[fix] }
    : last?.state === "stopped" ? { label: "Try again", run: again }
    : insert ? { label: "Put it in", run: insert }
    : answer ? { label: "Copy", run: copy } : undefined;
  const actions: RowAction[] = [
    ...(busy ? [{ id: "stop", title: "Stop", icon: "stop", key: STOP_KEY, run: stop }] : []),
    ...(insert ? [{ id: "insert", title: "Put it where I was typing", icon: "edit", run: insert }] : []),
    ...(answer ? [{ id: "copy", title: "Copy the answer", icon: "copy", key: COPY_KEY, run: copy }] : []),
    ...(answer && toPutIn(answer.a) !== usable(answer.a) ? [{ id: "code", title: "Copy the code only", icon: "code", run: () => ways.copy(toPutIn(answer.a)) }] : []),
    ...(save ? [{ id: "save", title: "Save as a note", icon: "note", run: save }] : []),
    { id: "agent", title: "Continue in the Agent", icon: "agent", key: AGENT_KEY, run: agent },
    ...(last && !busy ? [{ id: "again", title: "Try again", icon: "refresh", run: again }] : []),
  ];

  const scroll = (by: number) => { hold.current = false; if (box.current) box.current.scrollTop += by; };
  const onKey = (e: KeyboardEvent) => {
    if (composing(e) || menu) return;
    const stopKey = () => { e.preventDefault(); e.stopPropagation(); };
    const chord = e.metaKey || e.ctrlKey || e.altKey;
    if (keyIs("Mod+K", e)) { stopKey(); setMenu(true); return; }
    const own = actions.find((a) => a.key && keyIs(a.key, e));
    if (own) { stopKey(); if (!e.repeat) own.run(); return; }
    const page = Math.max(40, (box.current?.clientHeight ?? 200) - 48);
    if (e.key === "PageDown" || e.key === "PageUp") { stopKey(); scroll(e.key === "PageDown" ? page : -page); return; }
    if (e.currentTarget !== field.current && e.target !== field.current) return;
    if (!chord && (e.key === "ArrowDown" || e.key === "ArrowUp")) { stopKey(); scroll(e.key === "ArrowDown" ? 40 : -40); return; }
    if (e.key === "Backspace" && !q && !e.repeat && !chord) { stopKey(); pop(); return; }
    if (e.key === "Enter") { stopKey(); if (!e.repeat) main?.run(); }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the view's own keys, wherever in it the focus is
    <div class="la" onKeyDown={onKey}>
      <div class="pal-head">
        <Crumb place={place} pop={pop} />
        <input ref={field} value={q} placeholder="Ask a follow-up" aria-label="Ask a follow-up" autocomplete="off" onInput={(e) => setQ(e.currentTarget.value)} />
      </div>
      <div class="lp-body">
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long answer is scrolled from the keyboard here too */}
        <div class="la-talk" ref={box} role="log" aria-live="off" aria-busy={busy} aria-label="Your question and the answer" tabIndex={0} data-selectable="" onWheel={() => { hold.current = false; }} onPointerDown={() => { hold.current = false; }}>
          {turns.map((t, i) => (
            <section key={i} class="la-turn">
              <h2 dir="auto"><span class="sr-only">You asked: </span>{t.q}</h2>
              {i === 0 && exchange.asked.selection && <p class="la-sel" title={exchange.asked.selection.text}><Icon name="link" size={12} /><span>{exchange.asked.selection.copied ? "Copied" : "Selected"} in {exchange.asked.selection.from}: “{shortSelection(exchange.asked.selection.text, 90)}”</span></p>}
              {i === 0 && !!exchange.asked.things?.length && <p class="la-sel"><Icon name="link" size={12} /><span>With {namesSaid(exchange.asked.things)}</span></p>}
              {t.a.trim() && <div class="pal-peek la-words"><Blocks blocks={readable(linksAsText(t.state === "asking" ? closeOpenMarks(t.a) : t.a))} words={[]} /></div>}
              {t.state === "asking" ? (
                <div class="la-going"><span class="pal-reel-spin" aria-hidden="true" /><span>{t.a ? "Writing…" : t.model ? `Asking ${t.model}…` : "Thinking…"}</span><Button size="sm" icon="stop" onClick={stop}>Stop</Button></div>
              ) : t.state === "failed" ? (
                <div class="la-problem" role="alert">
                  <p><Icon name="warn" size={14} /><span>{t.problem?.says}</span></p>
                  {t === last && !!t.problem?.ways.length && <div class="la-row">{t.problem.ways.map((w, n) => <Button key={w} size="sm" kind={n ? undefined : "primary"} onClick={run[w]}>{WAY_WORDS[w]}</Button>)}</div>}
                </div>
              ) : t.state === "stopped" ? (
                <div class="la-going"><span>Stopped.</span>{t === last && <Button size="sm" icon="refresh" onClick={again}>Try again</Button>}</div>
              ) : null}
              {t.a.trim() && t.state !== "asking" && <p class="la-by">{t.cut && "The answer was cut short. Ask it to go on. "}{authorLine(t)}</p>}
            </section>
          ))}
          {answer && answer === last && (
            <div class="la-row">
              {insert && <Button size="sm" kind="primary" icon="edit" onClick={insert}>Put it where I was typing</Button>}
              <Button size="sm" icon={copied ? "check" : "copy"} onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
              {save && <Button size="sm" icon="note" onClick={save}>Save as a note</Button>}
              <Button size="sm" icon="agent" onClick={agent}>Continue in the Agent</Button>
            </div>
          )}
        </div>
        {menu && <ActionsMenu title="this answer" actions={actions} onClose={() => setMenu(false)} />}
      </div>
      <span class="sr-only" role="status" aria-live="polite">{top ? said : ""}</span>
      <Foot name={place.title} main={main && { ...main, key: "Enter" }} actions={() => setMenu(true)} />
    </div>
  );
}
