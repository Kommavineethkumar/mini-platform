// Labs · The night crew (frontier.html#night-crew): three named colleagues, a board kept on this device, one budget for the
// night in tokens, and in the morning a standup with what needs you at the top. "Set the budget, add a task, run the night."
// Nothing runs until the person presses Run the night; Stop the night ends every colleague at once. Each colleague only
// reads, within what the person already lets the Agent read (core/nightcrew.ts); what needs a yes becomes a question here.
import { Button, Checkbox, Empty, Icon, IconButton, Pill, Select, Spinner, useListMotion, type BotAvatarState } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  BUDGET_MAX, BUDGET_MIN, BUDGET_STEP, CREW, boardColumns, crewMember, kindOf, memberFor, onDuty, shareOf, standup, standupLine, tokensLabel, usedWords,
  type CardState, type CrewBoard, type CrewCard, type CrewId,
} from "../core/nightcrew";
import { kTokens } from "./common";
import { NightCrewDesk, type NightCrewHost } from "./nightCrewDesk";
import { FaceState } from "./agents/AgentFace";
import { BotLookFace } from "./BotFace";

/**
 * Tokens as the board shows them: the Agent's one token format (`kTokens`), a tenth of a thousand under 10k ("7.7k"),
 * whole thousands above ("23k"). A total is summed from the raw counts and then rounded, so the crew's lines add up to it.
 */
export const crewTokens = kTokens;

/** The exact tokens behind a plain "used" phrase, for its tooltip: "7.7k of 100k tokens". */
export const tokensTitle = (used: number, of: number): string => `${crewTokens(used)} of ${tokensLabel(of)} tokens`;

/**
 * What a colleague's card says of its share, in words (docs/dev/SIMPLE_FIRST.md, rule 4: no token counts as the main
 * text): "Nothing used yet", "8% of its share used", "Its share is used up". The tokens are its `title`.
 */
export function spendWords(used: number, share: number): string {
  const w = usedWords(used, share);
  return w === "none" ? "Nothing used yet" : w === "all" ? "Its share is used up" : `${w[0]?.toUpperCase()}${w.slice(1)} of its share used`;
}

/**
 * The standup's first line. While the night runs it counts what is done so far. Once it ended it says how the cards that
 * need the person relate to the done ones: a draft to read or a question raised by a finished task is one of the done
 * tasks, not one more ("3 done · 1 of them needs you"); anything else is counted on its own.
 */
export function standupHeadline(board: CrewBoard): string | undefined {
  const night = board.night;
  if (!night) return undefined;
  const done = board.cards.filter((c) => c.state === "done" && c.night === night.n);
  const needs = board.cards.filter((c) => c.state === "need");
  const verb = (n: number) => (n === 1 ? "needs" : "need");
  if (!night.endedAt) return `Running: ${done.length} done so far, ${needs.length} ${verb(needs.length)} you.`;
  const doneIds = new Set(done.map((c) => c.id));
  const ofDone = needs.filter((c) => c.from !== undefined && doneIds.has(c.from)).length;
  const other = needs.length - ofDone;
  const parts = [`${done.length} done`];
  if (ofDone) parts.push(`${ofDone} of them ${verb(ofDone)} you`);
  if (other) parts.push(`${other}${ofDone ? " more" : ""} ${verb(other)} you`);
  if (!needs.length) parts.push("nothing needs you");
  return `Overnight: ${parts.join(" · ")}.`;
}

/**
 * What a card says under its title: who took it and why, without the name twice ("Wren is on it."). A queued card shows
 * who takes it in its own picker, so there the line does not name them again: it says what happens next instead.
 */
export function cardWhy(name: string, why: string | undefined, picked = false): string {
  const said = why?.trim();
  if (picked) return said || "Waits for the night to run.";
  if (!said) return `${name} will take it.`;
  return said.startsWith(`${name} `) ? said : `${name} · ${said}`;
}

/**
 * Where the budget stands on its slider, in percent: the kit's range (`.mini-range`, controls.css) fills its track up to
 * `--p` in the token accent and leaves the rest in --faint, so the slider follows the theme in light and dark.
 */
export function budgetPercent(budget: number): number {
  const span = BUDGET_MAX - BUDGET_MIN;
  if (span <= 0) return 0;
  return Math.round((Math.min(BUDGET_MAX, Math.max(BUDGET_MIN, budget)) - BUDGET_MIN) / span * 1000) / 10;
}

const COLUMNS: [CardState, string][] = [["queue", "Queue"], ["working", "Working"], ["done", "Done"], ["need", "Needs you"]];
const MEMBER_OPTIONS: { value: CrewId | "auto"; label: string }[] = [{ value: "auto", label: "Whoever fits" }, ...CREW.map((m) => ({ value: m.id, label: `${m.name} (${m.role.toLowerCase()})` }))];

function useDesk(desk: NightCrewDesk): number {
  const [tick, setTick] = useState(0);
  useEffect(() => desk.subscribe(() => setTick((t) => t + 1)), [desk]);
  return tick;
}

function Meter({ used, share, label }: { used: number; share: number; label: string }) {
  const pct = share > 0 ? Math.min(100, Math.round((used / share) * 100)) : 0;
  return (
    // Decorative: the words beside it say the same ("12% of its share used").
    <div class="nc-meter" aria-hidden="true" title={label}>
      <span class="nc-meter-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** What a colleague's face is drawn from: their id, so each keeps one face on every night. */
export const crewSeed = (id: CrewId): string => `nightcrew:${id}`;

/**
 * A colleague's face: a bot's face (BotFace.tsx), the orb drawn from their id at every size, so the card's chip and the
 * crew row show one colleague, with the state dot the sub-agent faces wear (working while a
 * card of theirs is being worked on, paused off duty, nothing at rest). The kit's own ring and badge are hidden inside
 * `.nc-face`, so the state is one mark at every size.
 */
export function CrewFace({ id, state, size = "sm", label }: { id: CrewId; state: BotAvatarState; size?: "xs" | "sm" | "md"; label?: string }) {
  return (
    <span class="nc-face" data-size={size}>
      <BotLookFace look={{ seed: crewSeed(id) }} state={state} size={size} {...(label ? { label } : {})} />
      <FaceState state={state} />
    </span>
  );
}

function Crew({ desk, board }: { desk: NightCrewDesk; board: CrewBoard }) {
  const share = shareOf(board);
  const night = board.night;
  const live = desk.running;
  return (
    <ul class="nc-crew" aria-label="Your helpers">
      {CREW.map((m) => {
        const on = !board.offDuty.includes(m.id);
        const used = live || night ? night?.spent[m.id] ?? 0 : 0;
        const nightShare = live && night ? night.share : share;
        const busy = board.cards.some((c) => c.member === m.id && c.state === "working");
        return (
          <li class={`nc-member${on ? "" : " off"}`} data-member={m.id}>
            <div class="nc-mhead"><CrewFace id={m.id} size="md" state={busy ? "working" : on ? "idle" : "paused"} /><b>{m.name}</b><span class="muted">{m.role}</span>{busy && <span class="sr-only">Working</span>}</div>
            <div class="nc-tools muted">{m.tools}</div>
            <Meter used={used} share={on ? nightShare : 0} label={`${m.name}'s share of the budget`} />
            <div class="nc-spend muted num" title={on ? tokensTitle(used, nightShare) : undefined}>{on ? spendWords(used, nightShare) : "Off duty"}</div>
            <Checkbox checked={on} disabled={live || desk.elsewhere} onChange={(v) => desk.setOnDuty(m.id, v)} label="On duty" />
          </li>
        );
      })}
    </ul>
  );
}

function openChat(desk: NightCrewHostView, card: CrewCard) {
  if (!card.chatId) return;
  desk.openChat(card.chatId);
}

interface NightCrewHostView { openChat(conversationId: string): void }

/** What a card that needs the person asks of them, as its pill: a question to answer, or a draft to review. */
export const cardNeed = (kind: CrewCard["kind"]): string | undefined => (kind === "question" ? "Question" : kind === "review" ? "Review the draft" : undefined);

function Card({ desk, card, view, live, source }: { desk: NightCrewDesk; card: CrewCard; view: NightCrewHostView; live: boolean; source?: CrewCard | undefined }) {
  const m = crewMember(card.member) ?? memberFor(kindOf(card.title));
  const [open, setOpen] = useState(false);
  const label = cardNeed(card.kind);
  // A task shows what it wrote; a draft to review shows the draft, kept on the task it came from.
  const wrote = card.kind === "task" ? card.result : card.kind === "review" ? source?.result : undefined;
  const what = card.kind === "review" ? "the draft" : "what it wrote";
  return (
    <li class={`nc-card is-${card.state} is-${card.kind}`} data-card={card.id} data-flip-key={card.id}>
      <div class="nc-ctitle">
        {label && <Pill kind={card.kind === "question" ? "warn" : "agent"}>{label}</Pill>}
        <span>{card.title}</span>
      </div>
      <div class="nc-cwhy muted"><CrewFace id={m.id} size="sm" state={card.state === "working" ? "working" : "idle"} />{card.state === "working" && <span class="sr-only">Working</span>}<span>{cardWhy(m.name, card.why, card.state === "queue")}</span></div>
      {wrote && (
        <>
          <button type="button" class="nc-more muted" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? `Hide ${what}` : `Show ${what}`}</button>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
          {/* biome-ignore lint/a11y/useSemanticElements: a named box to scroll, not a section of the page */}
          {open && <div class="nc-result" role="group" aria-label={card.kind === "review" ? "The draft" : "What it wrote"} tabIndex={0}>{wrote}</div>}
        </>
      )}
      <div class="nc-cact">
        {card.state === "queue" && (
          <Select ariaLabel={`Who takes "${card.title}"`} value={card.member} disabled={desk.elsewhere} options={CREW.map((x) => ({ value: x.id, label: x.name }))} onChange={(v) => desk.assign(card.id, v)} />
        )}
        {card.chatId && card.state !== "working" && <button type="button" class="nc-link" onClick={() => openChat(view, card)}>Open its chat</button>}
        {card.kind === "task" && (card.state === "need" || card.state === "done") && !live && <button type="button" class="nc-link" onClick={() => desk.again(card.id)}>Queue again</button>}
        {card.state !== "working" && <IconButton icon="x" size={12} label={card.kind === "task" ? `Remove "${card.title}"` : `Dismiss "${card.title}"`} disabled={desk.elsewhere} onClick={() => desk.remove(card.id)} />}
      </div>
    </li>
  );
}

function Board({ desk, board, view }: { desk: NightCrewDesk; board: CrewBoard; view: NightCrewHostView }) {
  // One column per card: a done task whose draft waits for review is shown once, under Needs you (core/nightcrew.ts).
  const cols = boardColumns(board);
  const done = cols.done.length > 0;
  const empty = !board.cards.length;
  const byId = new Map(board.cards.map((c) => [c.id, c]));
  // A task added, sent back to the queue or removed: its card is seen to arrive, travel or go.
  const columns = useRef<HTMLDivElement>(null);
  useListMotion(columns, COLUMNS.flatMap(([state]) => cols[state].map((c) => c.id)));
  // All four columns stand in every state, the empty board and Working while nothing runs included, so the tracks keep
  // their width when the first card is added or a night starts or ends, and nothing jumps. An empty board says so once,
  // quietly, under Queue; the other columns stay blank rather than repeat it.
  return (
    <div ref={columns} class="nc-board">
      {COLUMNS.map(([state, name]) => {
        const cards = cols[state];
        return (
          <section class={`nc-col is-${state}`} aria-label={name}>
            <h3 class="nc-colh">{name}<span class="muted num">{cards.length}</span>{state === "done" && done && !desk.running && <button type="button" class="nc-link" onClick={() => desk.clearDone()}>Clear</button>}</h3>
            {cards.length ? <ul>{cards.map((c) => <Card key={c.id} desk={desk} card={c} view={view} live={desk.running} source={c.from ? byId.get(c.from) : undefined} />)}</ul> : empty ? state === "queue" && <p class="muted nc-none">Nothing queued yet.</p> : <p class="muted nc-none">{state === "queue" ? "Nothing queued." : state === "need" ? "Nothing waits on you." : state === "working" ? "Nobody is on a card." : "Nothing yet."}</p>}
          </section>
        );
      })}
    </div>
  );
}

function AddTask({ desk }: { desk: NightCrewDesk }) {
  const [text, setText] = useState("");
  const [who, setWho] = useState<CrewId | "auto">("auto");
  const [why, setWhy] = useState<string>();
  const guess = text.trim() ? memberFor(kindOf(text)).name : "";
  const submit = (e: Event) => {
    e.preventDefault();
    const r = desk.add(text, who === "auto" ? undefined : who);
    setWhy(r);
    if (!r) setText("");
  };
  return (
    <form class="nc-add" onSubmit={submit}>
      <input class="inp" type="text" value={text} maxLength={140} placeholder="Add a task: compare, budget, draft…" aria-label="New task" disabled={desk.elsewhere} onInput={(e) => setText((e.target as HTMLInputElement).value)} />
      <Select ariaLabel="Who takes it" value={who} options={MEMBER_OPTIONS} onChange={setWho} disabled={desk.elsewhere} />
      <Button type="submit" disabled={!text.trim() || desk.elsewhere}>Add to queue</Button>
      {who === "auto" && guess && <span class="muted nc-guess">{`${guess} will take it`}</span>}
      {why && <span class="nc-err" role="alert">{why}</span>}
    </form>
  );
}

function Standup({ board, view }: { board: CrewBoard; view: NightCrewHostView }) {
  const s = standup(board);
  const night = board.night;
  if (!s || !night) return (
    <aside class="nc-paper" aria-label="Standup">
      <h3>Standup</h3>
      <p class="muted">Written after the night's run. Set the budget, choose who is on duty, add tasks, then run the night.</p>
    </aside>
  );
  const headline = standupHeadline(board) ?? s.headline;
  const used = CREW.reduce((n, m) => n + (night.spent[m.id] ?? 0), 0);
  // The headline counts who needs the person ("0 need you", "nothing needs you"); a sentence saying so again is left out.
  const saysNone = /\b(0 need you|nothing needs you)\b/.test(headline);
  return (
    <aside class="nc-paper" aria-label="Standup" aria-live="polite">
      <h3>{`Standup · night ${board.night?.n ?? 1}`}</h3>
      <p><b>{headline}</b> <span class="muted" title={tokensTitle(used, night.budget)}>{`Used ${usedWords(used, night.budget)} of the budget.`}</span></p>
      {/* While it runs the headline already says so ("Running: ..."); the note only says how a night ended. */}
      {s.note && night.endedAt && <p class="muted">{s.note}</p>}
      {s.needs.length ? (
        <>
          <h4>Needs you first</h4>
          <ul class="nc-needs">
            {s.needs.map((c) => (
              <li>
                <span class="nc-need-text"><span>{c.title}</span> <span class="muted">{c.why}</span></span>
                {c.chatId && <button type="button" class="nc-link" onClick={() => openChat(view, c)}>Open its chat</button>}
              </li>
            ))}
          </ul>
        </>
      ) : saysNone ? null : <p>Nothing is waiting on you.</p>}
      <h4>Your helpers</h4>
      <ul class="nc-lines">{s.lines.map((l) => <li title={l.on ? tokensTitle(l.used, l.share) : undefined}>{standupLine(l)}</li>)}</ul>
    </aside>
  );
}

/** The night crew view. `host` builds crew runs from the Agent view's own platform and the person's own run options. */
export function NightCrew({ host, view }: { host: NightCrewHost; view: NightCrewHostView }) {
  const desk = useMemo(() => new NightCrewDesk(host), [host]);
  useDesk(desk);
  useEffect(() => { void desk.load(); return () => desk.dispose(); }, [desk]);
  useEffect(() => desk.follow(), [desk]);
  const board = desk.board;
  const crew = onDuty(board);
  const queued = board.cards.filter((c) => c.state === "queue" && c.kind === "task").length;
  const canRun = desk.loaded && !desk.running && !desk.elsewhere && crew.length > 0 && queued > 0;
  const runWhy = !crew.length ? "Put someone on duty first." : !queued ? "Add a task to the queue first." : desk.elsewhere ? "The night is running in another Agent window." : undefined;
  // Turned off while this view is open: the night has been stopped (desk.follow) and nothing here can start or change one.
  if (desk.off) return <Empty icon="kanban" title="Overnight tasks are off" sub="Turn it on in Settings › Advanced › Labs › Overnight tasks for helpers." />;
  if (!desk.loaded) return <div class="nc-page">{desk.error ? <><p class="nc-err" role="alert">{desk.error}</p><Button onClick={() => void desk.load()}>Try again</Button></> : <Spinner size={16} />}</div>;
  return (
    <div class="nc-page">
      <header class="nc-head">
        <div>
          <h2><Icon name="kanban" size={16} /> Overnight tasks</h2>
          <p class="muted">Three helpers work through the queue while you are away, then leave you a standup. They only read what you already let the Agent read: anything that needs your yes is not done and waits for you here. Nothing is sent, and the board stays on this device.</p>
        </div>
        <Pill kind="agent">Labs</Pill>
      </header>
      <div class="nc-ctl">
        {/* Plain words in front, the exact figure behind (SIMPLE_FIRST rule 4): the lead is the label, the tokens a muted detail. */}
        <label class="nc-budget" for="nc-budget">Budget for the night <span class="muted num nc-budget-n">{`${tokensLabel(board.budget)} tokens`}</span></label>
        <input id="nc-budget" class="mini-range" type="range" style={{ "--p": `${budgetPercent(board.budget)}%` } as never} min={BUDGET_MIN} max={BUDGET_MAX} step={BUDGET_STEP} value={board.budget} disabled={desk.running || desk.elsewhere}
          aria-valuetext={`${tokensLabel(board.budget)} tokens, ${crew.length ? `${tokensLabel(shareOf(board))} each` : "nobody on duty"}`}
          onInput={(e) => desk.setBudget(Number((e.target as HTMLInputElement).value))} />
        {desk.running
          ? <Button kind="danger" icon="stop" onClick={() => desk.stop()}>Stop the night</Button>
          : <Button kind="primary" icon="play" disabled={!canRun} title={runWhy} onClick={() => void desk.run()}>Run the night</Button>}
        {desk.running && <span class="muted nc-live"><Spinner size={10} /> The night is running. Keep this view open; Stop ends every helper at once.</span>}
      </div>
      <p class="muted nc-note" title="Counted in tokens, the same unit as each run's own limit.">The budget is split evenly between those on duty. A colleague who runs out of its share stops where it is and says why.</p>
      {desk.error && <p class="nc-err" role="alert">{desk.error}</p>}
      {desk.elsewhere && <p class="nc-err" role="status">The night is running in another Agent window. This one only shows the board.</p>}
      <div class="nc-grid">
        <div>
          <Crew desk={desk} board={board} />
          <AddTask desk={desk} />
          <Board desk={desk} board={board} view={view} />
        </div>
        <Standup board={board} view={view} />
      </div>
    </div>
  );
}
