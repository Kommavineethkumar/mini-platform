// Giving a line to a bot, and what comes back: one press gives it to the usual bot, the form says more, and a note beside the
// line follows the work on Board until its report can be used as an answer. Nothing a bot writes is sent by itself.
import { useId, useRef, useState } from "preact/hooks";
import { BotAvatar, Button, Checkbox, Icon, IconButton, Popover, Select, useKeepFocus, type BotAvatarState } from "@mini/kit";
import { mini } from "@mini/sdk";
import { addressParts, botIconFor, type Address, type Message } from "@mini/types";
import type { Names } from "@mini/sdk/conversations";
import { JOBS, newsOf, notesFor, placeOfKey, replyIn, standingOfWork, titleFor, workWords, type BotAsk, type BotJob, type DeskBot, type Given, type WorkStanding } from "./bots";
import { jobOfCould, type Could, type CouldKind } from "./suggest";
import type { BotLines, Bots, GivenLine } from "./useBots";

const BOARD_APP = "dev.mini.teamboard", AGENT_APP = "dev.mini.agent";
export const openTask = (task: string) => mini.ui.openView({ app: BOARD_APP, view: "main", params: { task } });
const openAgent = (bot?: Address) => { const p = bot && addressParts(bot); mini.ui.openView({ app: AGENT_APP, view: "main", ...(p && p.kind === "bot" ? { params: { conversationId: p.bot } } : {}) }); };
const FACE: Record<WorkStanding, BotAvatarState> = { going: "working", needs: "needs-you", done: "idle", failed: "trouble", gone: "paused" };
const seedOf = (bot: Address): string => { const p = addressParts(bot); return p?.kind === "bot" ? p.bot : bot; };
/** A teammate's bot is only a name here, so its name says which of Mini's bot icons it wears. */
export const BotFace = ({ bot, name, state = "idle", size = 20 }: { bot: Address; name: string; state?: BotAvatarState; size?: number }) => <BotAvatar seed={seedOf(bot)} icon={botIconFor({ title: name })} state={state} size={size} class="brief-bot-face" />;

/** What one press asks for: an answer to a question, else to take care of it. */
export const usualJob = (question: boolean): BotJob => (question ? "reply" : "do");
/** What a line is given as, before the person changes anything. */
export function askFor(key: string, words: string, job: BotJob, bots: BotLines): BotAsk | null {
  const bot = bots.usual ?? bots.bots?.find((b) => b.mine) ?? bots.bots?.[0];
  const typed = bots.typed.get(key);
  if (typed && bots.bots?.some((b) => b.address === typed.bot)) return typed;
  return bot ? { job, bot: bot.address, words, more: "", whole: false } : null;
}

const owned = (b: DeskBot): string => `${b.name}${b.mine || !b.owner ? "" : ` (${b.owner}'s)`}`;

/** The form: which bot, what to do, what else it should know, and exactly what it gets. */
export function BotForm({ at, words, job, m, who, names, bots, onDone, first }: {
  at: string; words: string; job: BotJob; m: Message; who: string; names: Names; bots: BotLines; onDone: () => void; first?: boolean;
}) {
  const [ask, setAsk] = useState<BotAsk | null>(() => askFor(at, words, job, bots));
  const id = useId();
  const list = bots.bots;
  if (!list) return <p class="brief-keep-who" role="status">Looking for your bots…</p>;
  if (!list.length || !ask) return (
    <div class="brief-keep-none">
      <p>None of your bots takes work yet. Open one in Agent, go to its settings and turn on “Can take work”.</p>
      <div class="brief-box-acts"><Button size="sm" onClick={onDone}>Close</Button><Button size="sm" kind="primary" onClick={() => { onDone(); openAgent(); }}>Open Agent</Button></div>
    </div>
  );
  const change = (part: Partial<BotAsk>) => setAsk({ ...ask, ...part });
  const bot = list.find((b) => b.address === ask.bot) ?? list[0]!;
  const task = { title: titleFor(ask), notes: notesFor(ask, m, at, who, names) };
  const send = () => { bots.give(at, { ...ask, bot: bot.address }, task); onDone(); };
  const more = m.body.trim() !== ask.words.trim();
  return (
    <form class="brief-bot-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
      {list.length > 1 && <Select<Address> label="Bot" value={bot.address} options={list.map((b) => ({ value: b.address, label: owned(b) }))} onChange={(v) => change({ bot: v })} />}
      <Select<BotJob> label={`What ${bot.name} should do`} value={ask.job} options={[...JOBS]} onChange={(v) => change({ job: v })} />
      <p class="brief-about ell" title={ask.words}>{ask.words}</p>
      <div>
        <label class="lbl" for={id}>Anything it should know (optional)</label>
        <textarea id={id} class="inp" autofocus={first} rows={2} maxLength={2_000} placeholder="A limit, a name, how you want it done" value={ask.more}
          onInput={(e) => change({ more: e.currentTarget.value })}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); send(); } }} />
      </div>
      {more && <Checkbox checked={ask.whole} onChange={(whole) => change({ whole })} label="Send the whole message, not only this line" />}
      {/* biome-ignore lint/a11y/useSemanticElements: words to read, not a set of form fields */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
      <details class="brief-bot-gets"><summary>What {bot.name} gets</summary><div role="group" tabIndex={0} aria-label={`What ${bot.name} gets`}><b>{task.title}</b>{"\n\n"}{task.notes}</div></details>
      <p class="brief-keep-who">{bots.shared ? "It becomes a task on the board of the workspace you have open. Everyone there can read it and the report." : "It becomes a task on your own board, on this device."} {bot.mine ? `${bot.name} starts by itself and asks you before a step that changes something.` : `${bot.owner ?? "Its owner"} decides when it starts.`}</p>
      <div class="brief-box-acts">
        <Button size="sm" onClick={onDone}>Cancel</Button>
        <Button size="sm" type="submit" kind="primary">Give to {bot.name}</Button>
      </div>
    </form>
  );
}

const WIDTH = 340;
const COULD: Record<CouldKind, string> = { look: "look it up", make: "put it together" };
/** One press gives the line to the usual bot; before there is one, it opens the form. */
export function GiveChip({ at, words, job, could, m, who, names, bots, quiet }: { at: string; words: string; job: BotJob; /** It was put forward for this. */ could?: CouldKind; m: Message; who: string; names: Names; bots: BotLines; quiet?: boolean }) {
  const [form, setForm] = useState<{ x: number; y: number } | null>(null);
  if (!bots.bots?.length || bots.giving?.key === at) return null;
  const { usual } = bots;
  const press = (e: MouseEvent) => {
    const ask = usual && !bots.typed.has(at) ? askFor(at, words, job, bots) : null;
    const el = e.currentTarget as HTMLElement;
    // The button goes once it is pressed: the keyboard stays on the message it was in.
    if (ask) { const row = el.closest<HTMLElement>("[data-id]"), here = document.activeElement === el; bots.give(at, ask, { title: titleFor(ask), notes: notesFor(ask, m, at, who, names) }); if (here) row?.focus({ preventScroll: true }); return; }
    const r = el.getBoundingClientRect();
    setForm(form ? null : { x: Math.max(8, r.right - WIDTH), y: r.bottom + 4 });
  };
  const label = could ? `Let ${usual?.name ?? "a bot"} ${COULD[could]}` : usual ? `Give to ${usual.name}` : "Give to a bot";
  const what = JOBS.find((j) => j.value === job)?.label.toLowerCase();
  const title = usual ? `${usual.name}: ${what}. You can take it back for a few seconds` : "Choose a bot for this line";
  return <>
    {quiet ? <Button size="sm" title={title} {...(usual ? {} : { haspopup: "dialog" as const, expanded: !!form })} onClick={press}>{label}</Button>
      : <button type="button" class="brief-ask brief-give" data-could={could ? "" : undefined} title={title} aria-haspopup={usual ? undefined : "dialog"} aria-expanded={usual ? undefined : !!form} onClick={press}>{usual ? <BotFace bot={usual.address} name={usual.name} size={16} /> : <Icon name="agent" size={12} />}{label}</button>}
    {form && <Popover x={form.x} y={form.y} width={WIDTH} role="dialog" label="Give this line to a bot" modal onClose={() => setForm(null)}>
      <div class="brief-keep"><BotForm at={at} words={words} job={job} m={m} who={who} names={names} bots={bots} onDone={() => setForm(null)} first /></div>
    </Popover>}
  </>;
}

/** A line on its way to a bot, while it can still be taken back. */
export function GivingStrip({ bots }: { bots: BotLines }) {
  if (!bots.giving) return null;
  return (
    <div class="brief-held" role="status" key={bots.giving.key}>
      <div><span>Giving it to {bots.giving.name}, as a task {bots.shared ? "everyone on the board can read" : "on your board"}</span><Button size="sm" title="Take it back" onClick={bots.undo}>Undo</Button></div>
    </div>
  );
}

/** The mark after a line that a bot has or had; pressing it opens or closes the note. */
export function GivenMark({ at, g, bots }: { at: string; g: Given; bots: BotLines }) {
  const look = bots.look(g.task), s = standingOfWork(look), shown = g.seen !== newsOf(look);
  if (s === "gone") return null;
  const mine = bots.bots?.find((b) => b.address === g.bot)?.mine ?? true;
  const words = s === "done" ? `${g.name} is done` : s === "needs" ? (mine ? `${g.name} needs you` : `${g.name} waits`) : s === "failed" ? `${g.name} stopped` : `${g.name} is on it`;
  return <button type="button" class="brief-ask brief-given" data-given={at} data-standing={s} aria-expanded={shown} onClick={() => bots.see(at, shown)}><BotFace bot={g.bot} name={g.name} state={FACE[s]} size={16} />{words}</button>;
}

/** What a bot does with one line, and what it says about it. */
export function BotNote({ at, g, bots, canUse, onUse }: { at: string; g: Given; bots: BotLines; canUse: boolean; onUse: (words: string) => void }) {
  const look = bots.look(g.task), s = standingOfWork(look);
  const [all, setAll] = useState(false);
  const [more, setMore] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const report = look?.report?.text ?? "";
  const words = s === "done" && g.job === "reply" ? replyIn(report) : report;
  const long = words.length > 420 || words.split("\n").length > 9;
  const mine = bots.bots?.find((b) => b.address === g.bot)?.mine ?? true;
  const again = async () => {
    if (!more?.trim() || busy || !bots.again) return;
    setBusy(true); setError("");
    const why = await bots.again(at, more);
    setBusy(false);
    if (why) setError(why); else setMore(null);
  };
  const note = useRef<HTMLElement>(null);
  useKeepFocus(note);
  // The note goes with its button: the keyboard goes to the mark that opens it again, or to the message.
  const close = () => {
    const row = note.current?.closest<HTMLElement>("[data-id]"), here = note.current?.contains(document.activeElement);
    bots.see(at, true);
    if (here) (row?.querySelector<HTMLElement>(`[data-given="${CSS.escape(at)}"]`) ?? row)?.focus({ preventScroll: true });
  };
  return (
    <aside ref={note} class="brief-note brief-bot" data-for={at} data-standing={s} aria-label={`${g.name}, on: ${g.words.slice(0, 80)}`}>
      <div class="brief-bot-head">
        <BotFace bot={g.bot} name={g.name} state={FACE[s]} size={24} />
        <div><span class="brief-note-who">{g.name}</span><span class="brief-bot-state" role="status">{s === "done" ? (g.job === "reply" ? "Drafted a reply for you" : "Done") : workWords(look, mine)}</span></div>
        <IconButton icon="x" label="Close this note" size={12} onClick={close} />
      </div>
      {s === "done" && (words ? <div class="brief-bot-report" data-long={long && !all ? "" : undefined}>{words}</div> : <p class="muted">It left no report. The task on Board may say more.</p>)}
      {s === "done" && long && <button type="button" class="brief-more" onClick={() => setAll(!all)}>{all ? "Show less" : "Show all"}</button>}
      {more !== null && <form class="brief-box" onSubmit={(e) => { e.preventDefault(); void again(); }}>
        <textarea class="inp" autofocus rows={1} maxLength={2_000} aria-label={`More for ${g.name}`} placeholder="What should be different?" value={more} readOnly={busy} ref={(el) => { if (el && !el.dataset.met) { el.dataset.met = ""; el.focus({ preventScroll: true }); } }}
          onInput={(e) => setMore(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.isComposing || e.keyCode === 229) return; if (e.key === "Escape") { e.stopPropagation(); setMore(null); } else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void again(); } }} />
        {error && <p class="brief-keep-error" role="alert"><Icon name="warn" size={12} /> {error}</p>}
        <div class="brief-box-acts"><Button size="sm" onClick={() => { setMore(null); setError(""); }}>Cancel</Button><Button size="sm" type="submit" kind="primary" disabled={!more.trim() || busy}>{busy ? "Asking…" : "Ask again"}</Button></div>
      </form>}
      {more === null && <div class="brief-bot-acts">
        {s === "done" && words && canUse && <Button size="sm" kind="primary" onClick={() => onUse(words)}>Use as my answer</Button>}
        {s === "needs" && mine && <Button size="sm" kind="primary" onClick={() => openAgent(g.bot)}>Open Agent</Button>}
        {(s === "done" || s === "failed") && bots.again && <Button size="sm" onClick={() => setMore("")}>Ask again</Button>}
        <Button size="sm" kind="ghost" onClick={() => openTask(g.task)}>Open on Board</Button>
      </div>}
    </aside>
  );
}

export interface CouldRow extends Could { conversation: string; words: string; who: string; where: string }
/** The button just pressed is gone: the keyboard goes on to the one that takes it back. */
export const keepFocus = (el: HTMLElement | null) => { if (el && !el.dataset.met) { el.dataset.met = ""; if (document.activeElement === document.body || !document.activeElement) el.querySelector("button")?.focus({ preventScroll: true }); } };
/** What stands at the end of a line put forward for a bot: one press to give it, one to turn it down, and a moment to take it back. */
export function CouldActs({ r, bots, names, onNo }: { r: CouldRow; bots: Bots; names: Names; onNo: (key: string) => void }) {
  const lines = bots.lines(r.conversation);
  if (lines.giving?.key === r.key) return <span class="brief-giving" role="status" ref={keepFocus}><span>Giving it to {lines.giving.name}</span><Button size="sm" title="Take it back (Z)" onClick={lines.undo}>Undo</Button></span>;
  return (
    <span class="brief-could-acts">
      <GiveChip quiet at={r.key} words={r.words} job={jobOfCould(r.kind)} could={r.kind} m={r.message} who={r.who} names={names} bots={lines} />
      <IconButton icon="x" label={`Not for a bot: ${r.words.slice(0, 60)}`} size={12} onClick={() => onNo(r.key)} />
    </span>
  );
}
/** Where a bot stands with one line, in a word or two at the end of its row. */
export function BotStanding({ x }: { x: GivenLine }) {
  const s = standingOfWork(x.look);
  return <span class="brief-first-sub brief-standing" data-standing={s}>{s === "done" ? (x.given.job === "reply" ? "Reply drafted" : "Done") : workWords(x.look, true)}<BotFace bot={x.given.bot} name={x.given.name} state={FACE[s]} size={24} /></span>;
}
/** Lines a bot could take that no question above already shows. The words themselves open the message. */
export function CouldTake({ rows, also, bots, names, onNo, onOpen }: { rows: readonly CouldRow[]; /** Questions above are offered too. */ also: boolean; bots: Bots; names: Names; onNo: (key: string) => void; onOpen: (conversation: string, at: { message: string; line: { start: number } } | null, e: MouseEvent) => void }) {
  const shown = rows.slice(0, 3);
  const name = shown[0] && bots.lines(shown[0].conversation).usual?.name;
  return shown.length ? (
    <section class="brief-first brief-with">
      <h3 data-flip-key="head:could">{name ?? "A bot"} could {also ? "also " : ""}take {rows.length === 1 ? "this" : "these"}</h3>
      <ul>
        {shown.map((r) => (
          <li key={r.key} data-flip-key={`could:${r.key}`} class="brief-could">
            <button type="button" class="brief-could-words" onClick={(e) => onOpen(r.conversation, { message: r.message.id, line: r.line }, e)}>
              <span class="brief-could-ask">{r.words}</span><span class="brief-first-sub ell">{r.where}</span>
            </button>
            <CouldActs r={r} bots={bots} names={names} onNo={onNo} />
          </li>
        ))}
      </ul>
    </section>
  ) : null;
}

/** What bots have now, on the first screen: what needs the person first, then what is done, then what is going. */
export function WithBots({ rows, onOpen }: { rows: readonly GivenLine[]; onOpen: (conversation: string, at: { message: string; line: { start: number } } | null, e: MouseEvent) => void }) {
  const order: Record<WorkStanding, number> = { needs: 0, failed: 0, done: 1, going: 2, gone: 3 };
  const shown = [...rows].sort((a, b) => order[standingOfWork(a.look)] - order[standingOfWork(b.look)]).slice(0, 4);
  if (!shown.length) return null;
  return (
    <section class="brief-first brief-with">
      <h3 data-flip-key="head:bots">With your bots</h3>
      <ul>
        {shown.map((x) => { const s = standingOfWork(x.look); return (
          <li key={`${x.conversation}/${x.key}`} data-flip-key={`bot:${x.key}`}><button type="button" class="brief-soon" onClick={(e) => onOpen(x.conversation, placeOfKey(x.key), e)}>
            <BotFace bot={x.given.bot} name={x.given.name} state={FACE[s]} size={24} /><span class="ell">{x.given.words}</span><span class="brief-first-sub" data-standing={s}>{s === "done" ? (x.given.job === "reply" ? "Reply drafted" : "Done") : workWords(x.look, true)}</span>
          </button></li>
        ); })}
      </ul>
      {rows.length > shown.length && <p class="muted">{rows.length - shown.length} more with your bots.</p>}
    </section>
  );
}
