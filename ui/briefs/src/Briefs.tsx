// Conversations as briefs (Labs; brief.ts holds what it works out), for Board's Inbox and Portal's Messages: the list says whose turn
// each conversation is, a conversation opens with what is still asked, the days it names and what was agreed, a mail is a
// letter with the answers to its lines beside them, and one row of days runs along the foot. Every line it lists takes the
// reader to the words it came from. Nothing here writes, sends or adds anything by itself.
import { Fragment, type ComponentChildren, type RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Button, Icon, IconButton, Popover, MenuItem, MenuSep, Tabs, reducedMotion } from "@mini/kit";
import { addressParts, noticeText, type Address, type ChatMessage, type Conversation, type MailItem, type Message } from "@mini/types";
import { addressLabel, previewText, rowKey, whoText, type KindFilter, type Names } from "@mini/sdk/conversations";
import { momentsOf, type Aside } from "./aside";
import { BotNote, GiveChip, GivenMark, usualJob } from "./BotLine";
import { newsOf } from "./bots";
import { KeepButton, KeptMark } from "./KeepLine";
import type { Held } from "./useHeldSend";
import type { BotLines } from "./useBots";
import type { Keeper } from "./useKeep";
import { lineToKeep } from "./keep";
import { useArrived, usePushedLog } from "./motion";
import { couldTake, jobOfCould, type CouldKind } from "./suggest";
import { answersOf, briefOf, dayAt, dayLabel, lineKey, linesOf, readAnswer, answeredLine, short, stopsOf, type Answer, type Answers, type Brief, type Line, type Point, type Standing, type Stop, type Turn } from "./brief";
import { MailHistoryTime, Words, when } from "./parts";
import "./briefs.css";

const NONE: Brief = { open: [], days: [], agreed: [] };

/** A person's face, or the mark every bot has. */
function Face({ from, names, me, size = 26 }: { from: string; names: Names; me: Address; size?: number }) {
  const bot = addressParts(from as Address)?.kind === "bot";
  return <span class="brief-face" aria-hidden="true">{bot
    ? <span class="agent-av" style={{ width: size, height: size }}><Icon name="agent" size={Math.round(size / 2)} /></span>
    : <Avatar name={from === me ? names[me] ?? "You" : addressLabel(from, names).name} size={size} />}</span>;
}
/** A first name, for a small space; an address on another portal and a bot keep what tells them apart. */
function firstName(from: string, names: Names, me: Address): string {
  const l = addressLabel(from, names);
  return from === me ? "You" : l.host || l.bot ? whoText(from, names) : l.name.split(/\s+/)[0] || l.name;
}

// ---------------------------------------------------------------- whose turn

/** What a row's chip can say: whose turn, or where a conversation put aside stands. */
export type ChipKind = Turn | "later" | "done" | "due" | "bot";
const TURN_ICON: Record<ChipKind, string> = { yours: "edit", theirs: "clock", settled: "check", later: "clock", done: "check", due: "clock", bot: "agent" };
export function turnWords(turn: Turn, c: Pick<Conversation, "members">, names: Names, me: Address): string {
  if (turn === "yours") return "Your reply";
  if (turn === "settled") return "Settled";
  const rest = c.members.filter((a) => a !== me);
  return rest.length === 1 && rest[0] ? `Waiting for ${firstName(rest[0], names, me)}` : "Waiting for a reply";
}
export function TurnChip({ turn, children }: { turn: ChipKind; children: ComponentChildren }) {
  return <span class="brief-turn" data-turn={turn}><Icon name={TURN_ICON[turn]} size={12} /><span class="ell">{children}</span></span>;
}

/** A mail shows who wrote last, with a small envelope; a channel and a direct message keep their marks. */
export function MailMark({ from, names, me }: { from: string; names: Names; me: Address }) {
  return <span class="brief-mark" aria-hidden="true"><Face from={from} names={names} me={me} /><span class="brief-kind"><Icon name="mail" size={9} /></span></span>;
}
/** A time as short as it can be said: the hour today, else the day. */
export function shortWhen(at: number, now = Date.now()): string {
  if (dayAt(at) === dayAt(now)) return when(at, now);
  const d = new Date(at);
  if (dayAt(at) === dayAt(now - 864e5)) return "Yesterday";
  return d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}
/** What a last message says in the list: the words of an answer, not the line it quotes. */
export const lastWords = (m: Message): Message => { const said = m.notice ? null : readAnswer(m); return said ? { ...m, body: said.words } as Message : m; };

// ---------------------------------------------------------------- the list's tabs and its first screen

export type Attention = "all" | "unread" | "drafts" | "yours" | "theirs";
/** Which part of the list shows. A tab with nothing in it is left out, unless it is the one open. */
export function AttentionTabs({ value, counts, onChange }: { value: Attention; counts: Record<Attention, number>; onChange: (v: Attention) => void }) {
  const words: Record<Attention, string> = { all: "All", yours: "Your reply", theirs: "Waiting", unread: "Unread", drafts: "Drafts" };
  const items = (Object.keys(words) as Attention[]).filter((k) => k === "all" || k === value || counts[k] > 0)
    .map((k) => ({ value: k, label: <>{words[k]} <span class="brief-n num">{counts[k]}</span></> }));
  return <div class="brief-tabs"><Tabs<Attention> label="Show" value={value} onChange={onChange} items={items} /></div>;
}

export type Put = "in" | "later" | "done";
/** Which kind shows, and the way to what was put aside. */
export function KindMenu({ value, onChange, place, later, done, onPlace, suggesting, onSuggesting }: {
  value: KindFilter; onChange: (k: KindFilter) => void; place: Put; later: number; done: number; onPlace: (p: Put) => void;
  /** Whether lines are put forward for a bot; left out when there is no bot to take them. */
  suggesting?: boolean; onSuggesting?: (on: boolean) => void;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const kinds: [KindFilter, string, string][] = [["all", "Everything", "org"], ["channel", "Channels", "users"], ["dm", "Direct messages", "user"], ["mail", "Mail", "mail"]];
  const chosen = place === "later" ? "what comes back later" : place === "done" ? "what is done" : value === "all" ? "" : kinds.find(([k]) => k === value)?.[1].toLowerCase();
  const go = (f: () => void) => () => { setAt(null); f(); };
  return <>
    <IconButton icon="filter" label={chosen ? `Showing ${chosen}` : "Filter"} active={!!chosen} haspopup="menu" expanded={!!at}
      onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: r.right - 220, y: r.bottom + 4 }); }} />
    {at && <Popover x={at.x} y={at.y} width={220} label="Filter" onClose={() => setAt(null)}>
      {kinds.map(([k, label, icon]) => <MenuItem key={k} icon={icon} check={place === "in" && k === value} onClick={go(() => onChange(k))}>{label}</MenuItem>)}
      {(later > 0 || done > 0) && <MenuSep />}
      {later > 0 && <MenuItem icon="clock" check={place === "later"} sub={String(later)} onClick={go(() => onPlace("later"))}>Comes back later</MenuItem>}
      {done > 0 && <MenuItem icon="check" check={place === "done"} sub={String(done)} onClick={go(() => onPlace("done"))}>Done</MenuItem>}
      {onSuggesting && <><MenuSep /><MenuItem icon="agent" check={!!suggesting} onClick={go(() => onSuggesting(!suggesting))}>Suggest work for bots</MenuItem></>}
    </Popover>}
  </>;
}

/** Puts a conversation away until a day. The days it names itself come first, each with the words that name it. */
export function LaterButton({ days, aside, onPick, onBack }: { days: Brief["days"]; aside?: Aside; onPick: (until?: number) => void; onBack: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const away = aside?.how === "later";
  return <span class="brief-later">
    <IconButton icon="clock" label={away ? "Comes back later" : "Come back later"} shortcut="L" active={away} haspopup="menu" expanded={!!at}
      onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: r.right - 280, y: r.bottom + 4 }); }} />
    {at && <Popover x={at.x} y={at.y} width={280} label="Come back later" onClose={() => setAt(null)}>
      {away && <><MenuItem icon="undo" onClick={() => { setAt(null); onBack(); }}>Put it back now</MenuItem><MenuSep /></>}
      {momentsOf(Date.now(), days).map((m) => <MenuItem key={m.id} icon={m.id === "reply" ? "mail" : m.id.startsWith("day:") ? "cal" : "clock"} sub={m.sub && short(m.sub, 70)} onClick={() => { setAt(null); onPick(m.until); }}>{m.label}</MenuItem>)}
    </Popover>}
  </span>;
}

/** A message just sent, while it can still be taken back. */
export function HeldStrip({ held, onUndo }: { held: Held; onUndo: () => void }) {
  if (held.going) return null;
  return (
    <div class="brief-held" role="status" key={held.message.clientId}>
      <div><span>Sending in a moment</span><Button size="sm" title="Take it back (Z)" onClick={onUndo}>Undo</Button></div>
    </div>
  );
}

/** Where a conversation will open, when nothing asks for the reader: so it says, and says what comes back and when. */
export function NothingWaits({ rows, theirs, onOpen, onTheirs }: {
  rows: readonly { c: MailItem; title: string; back: string; until?: number }[]; theirs: number; onOpen: (id: string, e: MouseEvent) => void; onTheirs: () => void;
}) {
  const next = [...rows].sort((a, b) => (a.until ?? Infinity) - (b.until ?? Infinity)).slice(0, 4);
  return (
    <div class="brief-first">
      <h2>Nothing waits for your reply</h2>
      {theirs > 0 && <p class="muted">You are waiting for a reply in <button type="button" class="brief-link" onClick={onTheirs}>{theirs === 1 ? "one conversation" : `${theirs} conversations`}</button>.</p>}
      {next.length > 0 && <ul aria-label="Comes back later">
        {next.map(({ c, title, back }) => (
          <li key={c.id}><button type="button" class="brief-soon" onClick={(e) => onOpen(c.id, e)}>
            <Icon name="clock" size={14} /><span class="ell">{c.kind === "channel" && !c.open ? `# ${title}` : title}</span><span class="brief-first-sub num">{back}</span>
          </button></li>
        ))}
      </ul>}
    </div>
  );
}

export interface Waiting { c: MailItem; title: string; ask: NonNullable<Standing["ask"]> }
/** The line a waiting question is, by its key. */
export const askKey = (w: Waiting): string => (w.ask.line ? lineKey(w.ask.message, w.ask.line) : w.ask.message);
export const WAITING_SHOWN = 5;
/** What stands where a conversation will open: the questions themselves, so the first thing read is what is being asked. */
export function WaitingFirst({ rows, names, me, onOpen, bot }: {
  rows: readonly Waiting[]; names: Names; me: Address; onOpen: (id: string, e: MouseEvent) => void;
  /** What a bot has to do with a question: where it stands, inside the row, or an offer, at its end. */
  bot?: (key: string) => { is?: ComponentChildren; offer?: ComponentChildren };
}) {
  const shown = rows.slice(0, WAITING_SHOWN);
  return (
    <div class="brief-first">
      <h2 data-flip-key="head">{rows.length === 1 ? "One conversation waits for your reply" : `${rows.length} conversations wait for your reply`}</h2>
      <ul>
        {shown.map((w) => { const { c, title, ask } = w, has = bot?.(askKey(w)); return (
          <li key={c.id} data-flip-key={c.id} class={has?.offer ? "brief-could" : undefined}>
            <button type="button" onClick={(e) => onOpen(c.id, e)}>
              <Face from={ask.from} names={names} me={me} size={32} />
              <span class="brief-first-main">
                <span class="brief-first-ask">{short(previewText(ask.text, names, 200), 140)}</span>
                <span class="brief-first-sub ell">{firstName(ask.from, names, me)}{c.kind === "dm" ? "" : ` in ${c.kind === "channel" && !c.open ? "#" : ""}${title}`} · {shortWhen(ask.at)}{ask.more ? ` · ${ask.more} more question${ask.more === 1 ? "" : "s"}` : ""}</span>
              </span>
              {has?.is ?? (!has?.offer && <Icon name="right" size={14} />)}
            </button>
            {has?.offer}
          </li>
        ); })}
      </ul>
      {rows.length > shown.length && <p class="muted" data-flip-key="more">{rows.length - shown.length} more under Your reply.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- one conversation

type Go = (messageId: string, line?: Pick<Line, "start">) => void;
export interface BriefThread {
  brief: Brief; answers: Answers; stops: Stop[]; today: string;
  /** The line or message just gone to, lit for a moment. */
  lit: string | null;
  opened: ReadonlySet<string>;
  open: (id: string) => void;
  /** The day being read. */
  day: string | null;
  go: Go;
  /** The line or message last gone to. */
  went: () => string | null;
  /** The line being answered, and what is typed for each. */
  answering: string | null;
  answer: (key: string | null) => void;
  typed: Map<string, string>;
  /** How far the reader had read when the conversation opened. */
  newFrom: number;
  /** Where the messages are. */
  log: RefObject<HTMLDivElement>;
}

export function useBriefThread({ on, items, names, log, readSeq, ready }: {
  on: boolean; items: readonly ChatMessage[]; names: Names; log: RefObject<HTMLDivElement>; readSeq: number; ready: boolean;
}): BriefThread {
  const today = dayAt(Date.now());
  const answers = useMemo<Answers>(() => (on ? answersOf(items, names) : new Map()), [on, items, names]);
  const brief = useMemo(() => (on ? briefOf(items, answers) : NONE), [on, items, answers]);
  const stops = useMemo(() => (on ? stopsOf(items, brief.days, today) : []), [on, items, brief, today]);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const open = useCallback((id: string) => setOpened((s) => (s.has(id) ? s : new Set([...s, id]))), []);
  const [lit, setLit] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [answering, answer] = useState<string | null>(null);
  const typed = useRef(new Map<string, string>()).current;
  // Fixed once, when the messages first show: reading them moves the read mark, and the "New" line must stay where it was.
  const mark = useRef<number>();
  if (ready && mark.current === undefined) mark.current = readSeq;

  const target = useRef<string | null>(null);
  const went = useCallback(() => target.current, []);
  const go = useCallback<Go>((id, line) => {
    open(id);
    const key = line ? lineKey(id, line) : id;
    target.current = key;
    setLit(null);
    requestAnimationFrame(() => {
      const box = log.current;
      if (!box || target.current !== key) return;
      const row = box.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
      const el = (line && box.querySelector<HTMLElement>(`[data-line="${CSS.escape(key)}"]`)) || row;
      if (!el || !row) return;
      const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - box.clientHeight / 3;
      box.scrollTo?.({ top: Math.max(0, top), behavior: reducedMotion() ? "auto" : "smooth" });
      row.focus({ preventScroll: true });
      setLit(key);
    });
  }, [log, open]);
  useEffect(() => {
    if (!lit) return;
    const t = setTimeout(() => setLit(null), 2400);
    return () => clearTimeout(t);
  }, [lit]);

  // The day being read: the last one that starts above the middle of what shows, or the newest at the very end.
  useEffect(() => {
    const box = log.current;
    if (!on || !box || !stops.length) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const rows = [...box.querySelectorAll<HTMLElement>("[data-day]")];
      const edge = box.getBoundingClientRect().top + box.clientHeight / 2;
      const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 4;
      const row = atEnd ? rows.at(-1) : rows.filter((r) => r.getBoundingClientRect().top <= edge).at(-1) ?? rows[0];
      setDay(row?.dataset.day ?? null);
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(read); };
    soon();
    box.addEventListener("scroll", soon, { passive: true });
    return () => { cancelAnimationFrame(frame); box.removeEventListener("scroll", soon); };
  }, [on, stops, log]);

  return { brief, answers, stops, today, lit, opened, open, day, go, went, answering, answer, typed, newFrom: mark.current ?? 0, log };
}

/** What the conversation comes to, in one row: whose turn, what is still asked, the next day it names, what was agreed. */
export function Facts({ b, turn, conv, names, me }: { b: BriefThread; turn: Turn | null; conv: Conversation; names: Names; me: Address }) {
  const [shown, setShown] = useState<"open" | "days" | "agreed" | null>(null);
  const follow = usePushedLog(b.log, shown ?? "");
  const { open, days, agreed } = b.brief;
  const next = days.find((d) => d.day >= b.today);
  const list: Point[] = shown === "open" ? open : shown === "days" ? days : shown === "agreed" ? agreed : [];
  useEffect(() => { if (shown && !list.length) setShown(null); }, [shown, list.length]);
  if (!turn && !open.length && !days.length && !agreed.length) return null;
  const fact = (id: "open" | "days" | "agreed", label: string, value: ComponentChildren) => (
    <button type="button" class="brief-fact" aria-expanded={shown === id} aria-controls="brief-list" onClick={() => { follow(true); setShown(shown === id ? null : id); }}>
      <span class="brief-label">{label}</span><span class="brief-value">{value}<Icon name="down" size={12} /></span>
    </button>
  );
  return (
    <section class="brief-facts" aria-label="In short">
      <div class="brief-row">
        {turn && <div class="brief-fact"><span class="brief-label">Now</span><span class="brief-value"><TurnChip turn={turn}>{turnWords(turn, conv, names, me)}</TurnChip></span></div>}
        {open.length > 0 && fact("open", open.length === 1 ? "Open question" : "Open questions", <span class="num">{open.length}</span>)}
        {days.length > 0 && fact("days", next ? "Next date" : "Dates", next ? dayLabel(next.day, b.today) : <span class="num">{days.length}</span>)}
        {agreed.length > 0 && fact("agreed", "Agreed", <span class="num">{agreed.length}</span>)}
      </div>
      <ul key={shown ?? ""} id="brief-list" class="brief-points" hidden={!shown}>
        {list.map((p) => (
          <li key={"day" in p ? String(p.day) : p.key}>
            <button type="button" onClick={() => { follow(false); setShown(null); b.go(p.message.id, p.line); }}>
              {shown === "days" && <span class="brief-when num">{dayLabel((p as Point & { day: string }).day, b.today)}</span>}
              <span class="brief-point">{previewText(p.line.text, names, 200)}</span>
              <span class="brief-by">{firstName(p.message.from, names, me)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The days along the foot: written on, today, and ahead. Pressing one goes to it. */
export function Days({ b, names, me }: { b: BriefThread; names: Names; me: Address }) {
  const list = useRef<HTMLOListElement>(null);
  const { stops, day, today } = b;
  const current = stops.find((s) => s.kind === "said" && s.day === day)?.key;
  // Keeps the day being read, and at first the newest, in view without moving the page.
  useLayoutEffect(() => {
    const box = list.current;
    const at = box?.querySelector<HTMLElement>('[aria-current="true"]');
    if (box && at) box.scrollLeft = Math.max(0, at.offsetLeft - box.clientWidth / 3);
  }, [current, stops.length]);
  if (!stops.length) return null;
  return (
    <nav class="brief-days" aria-label="Days in this conversation">
      <ol ref={list}>
        {stops.map((s, i) => {
          const label = dayLabel(s.day, today);
          const said = s.kind === "said" ? `${s.count} message${s.count === 1 ? "" : "s"}` : "";
          const words = s.point ? previewText(s.point.line.text, names, 200) : "";
          const inside = <>
            <span class="brief-dot" aria-hidden="true" />
            <span class="brief-day-name">{label}</span>
            {s.kind === "said" && <span class="brief-wrote"><span class="brief-faces" aria-hidden="true">{s.who.slice(0, 3).map((a) => <Face key={a} from={a} names={names} me={me} size={16} />)}</span><span class="num">{s.count}</span></span>}
            {s.point && <span class="brief-cap ell">{words}</span>}
          </>;
          const go = () => { if (s.point) b.go(s.point.message.id, s.point.line); else if (s.first) b.go(s.first); };
          return (
            <li key={s.key} data-kind={s.kind} data-ahead={stops[i + 1] && stops[i + 1]?.kind !== "said" ? "" : undefined}>
              {s.kind === "today" ? <span class="brief-stop">{inside}</span>
                : <button type="button" class="brief-stop" aria-current={s.key === current ? "true" : undefined} title={words || undefined}
                  aria-label={s.point ? `${label}: ${words}` : `${label}, ${said}`} onClick={go}>{inside}</button>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// ---------------------------------------------------------------- the messages

export interface BriefItemsProps {
  b: BriefThread; items: readonly ChatMessage[]; conv: Conversation | null; title: string; me: Address; names: Names;
  failed: Record<string, string>; canAnswer: boolean; onDm?: (a: Address) => void;
  onAnswer: (m: Message, line: Line, words: string) => Promise<boolean>;
  /** What an app adds under a message of its own kind (Portal's shared things); nothing for most. */
  extra?: (m: Message) => ComponentChildren;
  /** Turns a line into a task or an event; without it nothing offers to. */
  keep?: Keeper;
  /** Gives a line to a bot and shows what comes back; without it nothing offers to. */
  bots?: BotLines;
  /** Lines put forward for a bot, worked out once for the whole conversation. */
  could?: ReadonlyMap<string, CouldKind>;
  /** How "sent through" is said; as it came when left out. */
  via?: (via: string) => string | undefined;
}

const RUN_MS = 5 * 60_000;
export function BriefItems(p: BriefItemsProps) {
  const { b, items, conv, me, names } = p;
  const mail = conv?.kind === "mail";
  const byId = useMemo(() => new Map(items.flatMap((m) => (!m.pending && !m.notice ? [[m.id, m] as const] : []))), [items]);
  const firstNew = items.find((m) => !m.pending && !m.notice && m.seq > b.newFrom && m.from !== me);
  const { bots } = p;
  const could = useMemo(() => new Map(conv && bots ? couldTake(conv, items, me, names, Date.now(), b.answers).map((x) => [x.key, x.kind] as const) : []), [conv, !!bots, items, me, names, b.answers]);
  let day = "";
  return (
    <ol class={`brief-items${mail ? " brief-letters" : ""}`}>
      {items.map((m, i) => {
        const on = dayAt(m.at), turned = on !== day;
        day = on;
        const before = items[i - 1];
        const fresh = m === firstNew && !!before;
        const parent = m.replyTo ? byId.get(m.replyTo) : undefined;
        const said = parent ? readAnswer(m) : null;
        const line = parent && said ? answeredLine(parent, said.quote, names) : null;
        const follows = !turned && !fresh && !said && !!before && !before.pending && !m.pending && !before.notice && !m.notice && before.from === m.from && before.via === m.via && m.at - before.at < RUN_MS;
        return (
          <Fragment key={rowKey(m)}>
            {turned && !mail && <li class="brief-sep"><span>{dayLabel(on, b.today)}</span></li>}
            {fresh && <li class="brief-new"><span>New</span></li>}
            {m.notice ? <NoticeRow m={m} day={on} mail={mail} onOriginal={parent ? () => b.go(parent.id) : undefined} />
              : mail && parent && said && line ? <AnsweredRow m={m} day={on} quote={said.quote} names={names} me={me} failed={m.pending ? p.failed[m.clientId] : undefined} onGo={() => b.go(parent.id, line)} />
              : mail ? <Letter {...p} could={could} m={m} day={on} last={i >= items.length - 2} subject={m.subject && m.subject !== p.title ? m.subject : undefined} />
              : <Said {...p} could={could} m={m} day={on} follows={follows} quote={parent && said ? { text: said.quote, words: said.words, go: () => b.go(parent.id, line ?? undefined) } : undefined} />}
          </Fragment>
        );
      })}
    </ol>
  );
}

function NoticeRow({ m, day, mail, onOriginal }: { m: Message; day: string; mail: boolean; onOriginal?: () => void }) {
  return (
    <li class="brief-notice" role="note" data-id={m.id} data-day={day} tabIndex={-1}>
      <Icon name="server" size={12} /> <b>Portal</b> <span>{m.notice && noticeText(m.notice)}</span>
      {mail ? <MailHistoryTime at={m.at} /> : <time class="num muted">{when(m.at)}</time>}
      {onOriginal && <Button size="sm" kind="ghost" onClick={onOriginal}>Show original</Button>}
    </li>
  );
}

const isHeld = (m: ChatMessage): boolean => !!m.pending && m.clientId.startsWith("held:");
function SendState({ failed, held }: { failed?: string; held?: boolean }) {
  return <span class="brief-state" role="status">{failed ? <><Icon name="warn" size={12} /> Not sent: {failed}</> : <><Icon name="clock" size={12} /> {held ? "Sending" : "Waiting to send"}</>}</span>;
}

/** In a letter thread the answer itself stands beside the line it answers; here is when it came, and the way there. */
function AnsweredRow({ m, day, quote, names, me, failed, onGo }: { m: ChatMessage; day: string; quote: string; names: Names; me: Address; failed?: string; onGo: () => void }) {
  const who = m.from ? firstName(m.from, names, me) : "You";
  const row = useRef<HTMLLIElement>(null);
  useArrived(row, isHeld(m));
  return (
    <li ref={row} class="brief-came" data-id={m.pending ? undefined : m.id} data-day={day} tabIndex={-1}>
      <button type="button" onClick={onGo}>
        <Face from={m.from ?? me} names={names} me={me} size={18} />
        <span class="ell"><b>{who}</b> answered “{short(quote, 90)}”</span>
        {m.pending ? <SendState failed={failed} held={isHeld(m)} /> : <MailHistoryTime at={m.at} />}
      </button>
    </li>
  );
}

/** A mail as a letter: who, when, the words at a comfortable width, and the answers to its lines beside them. */
function Letter({ b, m, day, last, subject, conv, names, me, failed, canAnswer, onDm, onAnswer, extra, keep, bots, could, via = (v) => v }: BriefItemsProps & { m: ChatMessage; day: string; last: boolean; subject?: string }) {
  const stored = m.pending || m.notice ? null : m;
  const row = useRef<HTMLLIElement>(null);
  useArrived(row, isHeld(m));
  // What was read before and asks nothing more is one line, so the letter that matters is the one on screen.
  const waits = !!stored && b.brief.open.some((q) => q.message.id === stored.id);
  const folded = !!stored && !last && !waits && stored.seq <= b.newFrom && !b.opened.has(stored.id);
  const from = m.from ?? me;
  const who = m.from ? whoText(m.from, names, me) : "You";
  const to = (conv?.members ?? []).filter((a) => a !== from);
  if (folded && stored) {
    return (
      <li class="brief-fold" data-id={stored.id} data-day={day} tabIndex={-1}>
        <button type="button" aria-expanded={false} onClick={() => b.open(stored.id)}>
          <Face from={from} names={names} me={me} size={22} /><b>{firstName(from, names, me)}</b>
          <span class="ell">{previewText(stored.body, names, 160)}</span><MailHistoryTime at={stored.at} />
        </button>
      </li>
    );
  }
  return (
    <li ref={row} class="brief-letter" data-id={stored?.id} data-day={day} data-mine={from === me ? "" : undefined} data-pending={m.pending ? "" : undefined} data-lit={stored && b.lit === stored.id ? "" : undefined} tabIndex={-1}>
      <div class="brief-from">
        <Face from={from} names={names} me={me} size={30} />
        <div class="brief-names">
          <span class="brief-who">{who}{stored?.via && via(stored.via) && <span class="brief-via">via {via(stored.via)}</span>}</span>
          {to.length > 0 && <span class="muted ell">to {to.map((a) => firstName(a, names, me)).join(", ")}</span>}
        </div>
        {stored && <LineActs b={b} m={stored} names={names} me={me} keep={keep} bots={bots} canAnswer={canAnswer} could={could} />}
        {m.pending ? <SendState failed={failed[m.clientId]} held={isHeld(m)} /> : <MailHistoryTime at={m.at} />}
      </div>
      {subject && <div class="brief-subject">{subject}</div>}
      {stored ? <Noted b={b} m={stored} keep={keep} bots={bots} could={could} margin names={names} me={me} canAnswer={canAnswer} onDm={onDm} onAnswer={onAnswer} />
        : <p class="brief-body"><Words text={m.body} names={names} me={me} onDm={onDm} /></p>}
      {stored && extra?.(stored)}
    </li>
  );
}

/** A chat message, with the line it answers above it when it answers one. */
function Said({ b, m, day, follows, quote, names, me, failed, canAnswer, onDm, onAnswer, extra, keep, bots, could, via = (v) => v }: BriefItemsProps & { m: ChatMessage; day: string; follows: boolean; quote?: { text: string; words: string; go: () => void } }) {
  const stored = m.pending || m.notice ? null : m;
  const from = m.from ?? me;
  const host = m.from ? addressLabel(m.from, names).host : null;
  const row = useRef<HTMLLIElement>(null);
  useArrived(row, isHeld(m));
  return (
    <li ref={row} class="brief-item brief-said" data-follows={follows ? "" : undefined} data-mine={from === me ? "" : undefined} data-pending={m.pending ? "" : undefined} data-id={stored?.id} data-day={day}
      data-lit={stored && b.lit === stored.id ? "" : undefined} tabIndex={-1}>
      {!follows && <Face from={from} names={names} me={me} />}
      <div class={follows ? "brief-meta sr-only" : "brief-meta"}>
        <span class="brief-who">{m.from ? whoText(m.from, names, me) : "You"}</span>
        {host && from !== me && <span class="brief-host" title="On another portal">@{host}</span>}
        {stored?.via && via(stored.via) && <span class="brief-via">via {via(stored.via)}</span>}
        {m.pending ? <SendState failed={failed[m.clientId]} held={isHeld(m)} /> : <time class="num muted" dateTime={new Date(m.at).toISOString()}>{when(m.at)}</time>}
      </div>
      {quote && <button type="button" class="brief-quote" onClick={quote.go}><Icon name="up" size={12} /><span class="ell"><span class="sr-only">Answers: </span>{quote.text}</span></button>}
      {stored && !quote ? <Noted b={b} m={stored} keep={keep} bots={bots} could={could} names={names} me={me} canAnswer={canAnswer} onDm={onDm} onAnswer={onAnswer} />
        : <p class="brief-body"><Words text={quote?.words ?? m.body} names={names} me={me} onDm={onDm} /></p>}
      {stored && extra?.(stored)}
      {stored && !quote && <LineActs b={b} m={stored} names={names} me={me} keep={keep} bots={bots} canAnswer={canAnswer} could={could} />}
    </li>
  );
}

/** What one message offers: a reply to the words selected in it, else to its open question, else to its first line, and a task or an event made from a line. */
function LineActs({ b, m, names, me, keep, bots, canAnswer, could }: { could?: ReadonlyMap<string, CouldKind>; b: BriefThread; m: Message; names: Names; me: Address; keep?: Keeper; bots?: BotLines; canAnswer: boolean }) {
  if (!canAnswer && !keep) return null;
  const isOpen = (key: string) => b.brief.open.some((q) => q.key === key);
  // One press for a message with no question of its own; a question has it beside its words.
  const lines = linesOf(m.body).filter((l) => !l.quoted);
  const own = m.from !== me && !lines.some((l) => { const key = lineKey(m.id, l); return isOpen(key) || (!!could?.has(key) && !!bots?.suggests(key)); }) ? lineToKeep(m, b.today) : null;
  const ownKey = own && lineKey(m.id, own);
  const press = (e: MouseEvent) => {
    const row = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-id]");
    const at = window.getSelection?.();
    const from = at && !at.isCollapsed && at.anchorNode ? (at.anchorNode.nodeType === 1 ? at.anchorNode as Element : at.anchorNode.parentElement) : null;
    const picked = from && row?.contains(from) ? from.closest<HTMLElement>("[data-line]")?.dataset.line : undefined;
    const lines = linesOf(m.body).filter((l) => !l.quoted);
    const line = lines.find((l) => b.brief.open.some((q) => q.key === lineKey(m.id, l))) ?? lines[0];
    const key = picked ?? (line && lineKey(m.id, line));
    if (key) b.answer(key);
  };
  // Pressing must not drop the selection it is about.
  // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps the selection; the buttons inside are what act
  return <span class="brief-reply" onMouseDown={(e) => e.preventDefault()}>
    {keep && <KeepButton m={m} names={names} today={b.today} keep={keep} went={b.went} open={isOpen} bots={bots} who={whoText(m.from, names, me)} />}
    {bots && own && ownKey && !bots.given.has(ownKey) && <GiveChip quiet at={ownKey} words={previewText(own.text, names, 200)} job="do" m={m} who={whoText(m.from, names, me)} names={names} bots={bots} />}
    {canAnswer && <Button size="sm" title="Reply to this message, or to the words you selected in it" onClick={press}>Reply</Button>}
  </span>;
}

/** The words of a message, line by line, with a way to answer each open question and the answers each line has. */
function Noted({ b, m, margin, keep, bots, could, names, me, canAnswer, onDm, onAnswer }: {
  b: BriefThread; m: Message; margin?: boolean; keep?: Keeper; bots?: BotLines; could?: ReadonlyMap<string, CouldKind>; names: Names; me: Address; canAnswer: boolean; onDm?: (a: Address) => void; onAnswer: BriefItemsProps["onAnswer"];
}) {
  const lines = useMemo(() => linesOf(m.body), [m.body]);
  const box = useRef<HTMLDivElement>(null);
  const parts: ComponentChildren[] = [];
  // Notes about lines of the paragraph being written out: they follow it, so an answer is never a long letter away from its question.
  const row: ComponentChildren[] = [];
  let at = 0, notes = 0;
  const between = (text: string, key: number) => {
    const end = row.length ? text.indexOf("\n") : -1;
    if (end < 0) { if (text) parts.push(text); return; }
    if (end) parts.push(text.slice(0, end));
    parts.push(...row.splice(0), <span key={`${key}:n`} class="brief-break">{"\n"}</span>, text.slice(end + 1));
  };
  for (const l of lines) {
    const key = lineKey(m.id, l);
    const got = b.answers.get(key);
    const open = l.question && b.brief.open.some((q) => q.key === key);
    between(m.body.slice(at, l.start), l.start);
    parts.push(
      <span key={key} data-line={key} class="brief-line" data-quoted={l.quoted ? "" : undefined} data-open={open ? "" : undefined} data-noted={(margin && got) || b.answering === key ? "" : undefined} data-lit={b.lit === key ? "" : undefined}>
        <Words text={m.body.slice(l.start, l.end)} names={names} me={me} onDm={onDm} />
      </span>);
    const as = keep?.kept.get(key);
    if (as) parts.push(" ", <KeptMark key={`${key}:k`} as={as} />);
    const g = bots?.given.get(key);
    if (bots && g) parts.push(" ", <GivenMark key={`${key}:g`} at={key} g={g} bots={bots} />);
    if (open && canAnswer && m.from !== me && b.answering !== key) parts.push(" ", <button key={`${key}:a`} type="button" class="brief-ask" aria-label={`Answer: ${short(previewText(l.text, names, 200), 80)}`} onClick={() => b.answer(key)}>Answer</button>);
    else if (got && !margin) {
      const first = got[0]?.message;
      parts.push(" ", <button key={`${key}:n`} type="button" class="brief-ask" data-done="" onClick={() => { if (first && !first.pending) b.go(first.id); }}>{got.length === 1 ? "1 answer" : `${got.length} answers`}</button>);
    }
    const fit = bots?.suggests(key) ? could?.get(key) : undefined;
    if (bots && !g && (open || fit) && m.from !== me) parts.push(" ", <GiveChip key={`${key}:b`} at={key} words={previewText(l.text, names, 200)} job={fit ? jobOfCould(fit) : usualJob(l.question)} could={fit} m={m} who={whoText(m.from, names, me)} names={names} bots={bots} />);
    if (bots && g && g.seen !== newsOf(bots.look(g.task))) {
      notes++;
      row.push(<BotNote key={`${key}:r`} at={key} g={g} bots={bots} canUse={canAnswer} onUse={(words) => {
        // Added under what is already typed; the box is opened afresh so it shows. Sending stays the person's.
        const typed = b.typed.get(key)?.trim();
        b.typed.set(key, typed ? `${typed}\n\n${words}` : words);
        bots.see(key, true);
        b.answer(null);
        requestAnimationFrame(() => b.answer(key));
      }} />);
    }
    if (b.answering === key || (margin && got)) {
      notes++;
      row.push(<Note key={`${key}:w`} b={b} m={m} line={l} answers={margin ? got : undefined} names={names} me={me} canAnswer={canAnswer} onDm={onDm} onAnswer={onAnswer} />);
    }
    at = l.end;
  }
  between(m.body.slice(at), m.body.length);
  parts.push(...row);
  useBeside(box, !!margin && notes > 0, [notes, b.answering, b.answers, bots?.given]);
  return (
    <div ref={box} class="brief-noted" data-notes={notes && margin ? "" : undefined}>
      <div class="brief-body">{parts}</div>
    </div>
  );
}

const BESIDE = 620, NOTE_GAP = 8;
/** Where there is room, stands each note level with its line, one under another where two lines are close; else each follows its paragraph. */
function useBeside(box: RefObject<HTMLDivElement>, on: boolean, deps: unknown[]) {
  const place = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const beside = on && el.clientWidth >= BESIDE;
    el.toggleAttribute("data-beside", beside);
    const notes = [...el.querySelectorAll<HTMLElement>(".brief-note")];
    if (!beside) { el.style.minHeight = ""; for (const n of notes) n.style.top = ""; return; }
    const top = el.getBoundingClientRect().top;
    let next = 0;
    for (const n of notes) {
      const line = el.querySelector<HTMLElement>(`[data-line="${CSS.escape(n.dataset.for ?? "")}"]`);
      const level = (line?.getClientRects()[0]?.top ?? top) - top - NOTE_GAP;
      const y = Math.max(next, level, 0);
      n.style.top = `${Math.round(y)}px`;
      // The lead is drawn only while it points at the note's own line.
      n.toggleAttribute("data-level", Math.abs(y - level) < NOTE_GAP);
      next = y + n.offsetHeight + NOTE_GAP;
    }
    el.style.minHeight = `${Math.round(next)}px`;
  }, [box, on]);
  useLayoutEffect(place, [place, ...deps]);
  useEffect(() => {
    const el = box.current;
    if (!el || !on || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(place);
    seen.observe(el);
    for (const n of el.querySelectorAll(".brief-note")) seen.observe(n);
    return () => seen.disconnect();
  }, [place, on, ...deps]);
}

/** The talk about one line: the answers it has, and a box for one more. */
function Note({ b, m, line, answers, names, me, canAnswer, onDm, onAnswer }: {
  b: BriefThread; m: Message; line: Line; answers?: readonly Answer[]; names: Names; me: Address; canAnswer: boolean; onDm?: (a: Address) => void; onAnswer: BriefItemsProps["onAnswer"];
}) {
  const key = lineKey(m.id, line);
  const words = previewText(line.text, names, 200);
  const writing = b.answering === key;
  return (
    <aside class="brief-note" data-for={key} data-lit={answers && b.lit === key ? "" : undefined} aria-label={`About: ${short(words, 80)}`}>
      <p class="brief-about ell" title={words}>{words}</p>
      {answers?.map(({ message: a, words: said }) => (
        <div key={rowKey(a)} class="brief-reply-row">
          <Face from={a.from ?? me} names={names} me={me} size={20} />
          <div>
            <span class="brief-note-who">{a.from ? firstName(a.from, names, me) : "You"} {a.pending ? <span class="muted">{isHeld(a) ? "Sending" : "Waiting to send"}</span> : <time class="num muted" dateTime={new Date(a.at).toISOString()}>{when(a.at)}</time>}</span>
            <p><Words text={said} names={names} me={me} onDm={onDm} /></p>
          </div>
        </div>
      ))}
      {writing ? <AnswerBox b={b} at={key} words={words} onSend={(text) => onAnswer(m, line, text)} />
        : canAnswer && <button type="button" class="brief-more" onClick={() => b.answer(key)}>Reply</button>}
    </aside>
  );
}

function AnswerBox({ b, at, words, onSend }: { b: BriefThread; at: string; words: string; onSend: (text: string) => Promise<boolean> }) {
  const [text, paint] = useState(() => b.typed.get(at) ?? "");
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const here = useRef(true);
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }); field.current?.scrollIntoView?.({ block: "nearest" }); return () => { here.current = false; }; }, []);
  // An answer that came ready written shows whole. Measured, because WebKit's own field-sizing can stop a line short in this narrow box.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    if (el.scrollHeight) el.style.height = `${el.scrollHeight + 2}px`;
  }, [text]);
  const type = (v: string) => { b.typed.set(at, v); paint(v); };
  // Closed, the keyboard is back on this line's button. Sent, it is on the next question's, so a letter is answered top to bottom.
  const close = (sent = false) => {
    const row = field.current?.closest<HTMLElement>("[data-id]");
    b.answer(null);
    if (!row) return;
    row.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (row.ownerDocument.activeElement !== row) return;
      const line = `[data-line="${CSS.escape(at)}"]`, own = row.querySelector<HTMLElement>(`${line} + .brief-ask, .brief-note[data-for="${CSS.escape(at)}"] > .brief-more`);
      const next = sent ? [...row.querySelectorAll<HTMLElement>(".brief-ask")].find((x) => row.querySelector(line)?.compareDocumentPosition(x) === Node.DOCUMENT_POSITION_FOLLOWING) : null;
      (next ?? own)?.focus({ preventScroll: true });
    });
  };
  const send = async () => {
    const say = text.trim();
    if (!say || busy) return;
    setBusy(true);
    const ok = await onSend(say);
    if (ok) b.typed.delete(at);
    if (!here.current) return;
    setBusy(false);
    if (ok) close(true);
  };
  return (
    <form class="brief-box" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <textarea ref={field} rows={1} class="inp" aria-label={`Your answer to: ${short(words, 120)}`} placeholder="Write your answer" value={text} readOnly={busy}
        onInput={(e) => type(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
          else if (e.key === "Enter" && !e.shiftKey && !e.altKey) { e.preventDefault(); void send(); }
        }} />
      <div class="brief-box-acts">
        <Button size="sm" onClick={() => close()}>Close</Button>
        <Button size="sm" type="submit" kind="primary" disabled={!text.trim() || busy}>{busy ? "Sending…" : "Send answer"}</Button>
      </div>
    </form>
  );
}
