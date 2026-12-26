// Shared chats: the page with what the team shared, newest first, and the one that is picked beside it (narrow, one or the
// other), and the dialog that shares or updates one. Both stand on one open room. docs/design/agent-shared-chats.md
import { ago, Avatar, Banner, Button, Dialog, EmptyPanel, Field, Icon, IconButton, inShell, LinkButton, SettingRow, Spinner, Toggle, useListMotion, Waiting } from "@mini/kit";
import { NO_SHARED_INFO, type SharedInfo } from "@mini/types/sharedItem";
import { Fragment } from "preact";
import { memo } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { isAskKey } from "../../core/team/asks";
import { answerMark, type Checks, namesOf } from "../../core/team/checks";
import { shareWords } from "../../core/team/jobs";
import type { Hit } from "../../core/team/search";
import { filterChats, isOver, messages, type SharedChat, type SharedCopy, type SharedTurn } from "../../core/team/shared";
import type { Part } from "../../core/team/parts";
import type { Tip } from "../../core/team/tips";
import { MAX_TOLD } from "../../core/team/watch";
import type { Controller } from "../controller";
import { BY_KEY, messageBox } from "../keyFocus";
import { Markdown } from "../markdown";
import { quoteText } from "../MessageMenu";
import { useActedSettle } from "../motion";
import { AskPane, AskRow, Unsent } from "./Asks";
import { type AskDesk, askTitle, useTeamAsks } from "./askDesk";
import { CatchUp } from "./CatchUp";
import { AnswerActs, type Checking, WrongDialog } from "./Checks";
import type { Door, DoorState } from "./door";
import { useInside } from "./inside";
import { askIs, chatIs, emptyOnly, type Only, OnlyChips } from "./Only";
import { DoneDialog, PartLine } from "./Parts";
import { endDay, ShareChat } from "./ShareChat";
import { TellDialog } from "./Tell";
import { Stands } from "./Stands";
import { SuggestDialog, TipList } from "./Tips";
import { type OwnState, type TeamHost, useTeamChats } from "./useTeamChats";
import "./team.css";

/** A time in the middle of a sentence. */
const when = (at: number, now: number) => { const words = ago(at, now); return /^(Just|Yes)/.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : / ago$/.test(words) ? words : `on ${words}`; };
const NARROW = 680;
/** With this many on the list, there is a search over it. */
const SEARCH_FROM = 4;

export interface TeamChatsProps {
  c: Controller;
  door: DoorState;
  /** The page is on screen. The dialog can be open without it. */
  page: boolean;
  onOpenChat: (id?: string) => void;
}

export function TeamChats({ c, door, page, onOpenChat }: TeamChatsProps) {
  const host = useTeamChats(c, door.door?.scope, page, page, true, true, true);
  const [pick, setPick] = useState<string | undefined>(door.asked?.id);
  useEffect(() => { if (door.asked) setPick(door.asked.id); }, [door.asked?.n]);
  // Another workspace has other chats.
  const key = host?.scopeKey, last = useRef(key);
  useEffect(() => { if (last.current !== undefined && key !== undefined && last.current !== key) setPick(undefined); last.current = key; }, [key]);
  return <>
    {page && (host && door.door ? <Page key={key} c={c} host={host} door={door.door} pick={pick} again={door.asked?.n ?? 0} onPick={setPick} onOpenChat={onOpenChat} onUpdate={(id) => door.door?.share(id)} onTold={door.noted} />
      : <div class="ag-scroll"><EmptyPanel fill icon="users" title="Shared chats are for teams" body="This workspace is only yours. Switch to a team workspace or project in Mini's sidebar to see the chats shared there." /></div>)}
    {host && door.sharing && <ShareChat key={`${door.sharing} ${door.answer ?? ""}`} host={host} chatId={door.sharing} {...(door.answer === undefined ? {} : { answer: door.answer })} onClose={door.closeSharing} onDone={(chat, updated, missed) => {
      door.closeSharing();
      setPick((now) => page ? chat.id : now);
      try { c.mini.ui.toast(updated ? `Updated “${chat.title}”` : `Shared “${chat.title}” with ${host.team}`); if (missed) c.mini.ui.toast(missed); } catch { /* outside the shell */ }
    }} />}
  </>;
}

function useNarrow(ref: { current: HTMLElement | null }): boolean {
  const [narrow, setNarrow] = useState(() => window.innerWidth < NARROW);
  useLayoutEffect(() => {
    const measure = () => setNarrow((ref.current?.clientWidth || window.innerWidth) < NARROW);
    measure();
    if (!ref.current || typeof ResizeObserver === "undefined") { window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure); }
    const watch = new ResizeObserver(measure);
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return narrow;
}

function Page({ c, host, door, pick, again, onPick, onOpenChat, onUpdate, onTold }: { c: Controller; host: TeamHost; door: Door; pick: string | undefined; /** Goes up when a link names a chat, also the one on screen. */ again: number; onPick: (id: string | undefined) => void; onOpenChat: (id?: string) => void; onUpdate: (chatId: string) => void; onTold: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(box);
  const [hosted] = useState(inShell);
  const [query, setQuery] = useState("");
  const now = Date.now();
  const { rows, state } = host;
  const desk: AskDesk = useTeamAsks(c, door.scope), { asks } = desk;
  const [only, setOnly] = useState<Only>();
  const kept = only ? rows.filter((r) => chatIs(only, host, r)) : rows, keptAsks = only ? asks.filter((a) => askIs(only, desk, a)) : asks;
  const shown = filterChats(kept, query);
  // What only the messages hold comes under the names, so a name that fits never moves while they are read.
  const inside = useInside(host, query);
  const within = kept.filter((r) => inside.hits.has(r.id) && !shown.includes(r));
  const q = query.trim().toLowerCase();
  // A search goes by what fits, so nothing stands above it then.
  const above = q ? [] : [...host.top.keys()].flatMap((id) => shown.filter((r) => r.id === id)), below = above.length ? shown.filter((r) => !host.top.has(r.id)) : shown;
  const questions = q ? keptAsks.filter((a) => `${a.text}\n${a.by.name}`.toLowerCase().includes(q)) : keptAsks;
  const ask = asks.find((a) => a.id === pick), asked = pick !== undefined && isAskKey(pick);
  const chat = rows.find((r) => r.id === pick);
  // What was picked, kept so its going away can be said instead of the pane just emptying.
  const was = useRef<{ id: string; title: string; until?: number }>();
  if (chat) was.current = chat;
  else if (ask) was.current = { id: ask.id, title: askTitle(ask) };
  // Someone who writes about a chat keeps their words when it is no longer shared, and closes them by hand.
  const [writing, setWriting] = useState<SharedChat>();
  const read = chat ?? (writing?.id === pick ? writing : undefined);
  const typed = useRef<{ id: string; text: string }>(), left = typed.current?.id === pick ? typed.current?.text : undefined;
  const busy = rows.filter((r) => host.doing(r)?.is === "working").length;
  const known = state === "live" || state === "offline";
  const some = rows.length + asks.length > 0, asksKnown = desk.state === "live" || desk.state === "offline" || desk.state === "failed";
  const over = !chat && was.current?.id === pick && isOver(was.current ?? {}, Date.now());
  const gone = known && pick !== undefined && (asked ? asksKnown && !ask : !chat);
  const list = useRef<HTMLUListElement>(null);
  const pane = useRef<HTMLElement>(null);
  const jump = useRef<"pane" | "row">();
  const from = useRef<string>();
  useListMotion(list, [...questions, ...above, ...below, ...within].map((r) => r.id), { ready: known && asksKnown });
  // Another one was picked: it settles beside the list, and narrow, where it takes the list's place, so does the list on the way back.
  const side = useRef<HTMLDivElement>(null);
  useActedSettle(narrow && pick === undefined ? side : pane, pick);

  // Mini shows who else reads this one, and keeps its discussion. Only what its owner shared is ever named here.
  const shared = c.mini.shared;
  const item = chat ? { key: chat.id, title: chat.title } : ask && { key: ask.id, title: askTitle(ask) };
  useEffect(() => { shared?.show?.(item ?? null); }, [shared, item?.key, item?.title]);
  useEffect(() => () => shared?.show?.(null), [shared]);

  const choose = (id: string | undefined) => {
    // Narrow, the other side takes the whole page, so the keyboard goes with it.
    if (narrow) jump.current = id === undefined ? "row" : "pane";
    onPick(id);
  };
  useLayoutEffect(() => {
    const to = jump.current;
    jump.current = undefined;
    if (to === "pane") pane.current?.focus({ preventScroll: true });
    else if (to === "row") (list.current?.querySelector<HTMLElement>(`[data-flip-key="${from.current}"] button`) ?? list.current)?.focus({ preventScroll: true });
    if (pick !== undefined) from.current = pick;
  });
  const step = (event: KeyboardEvent) => {
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!by || event.metaKey || event.ctrlKey || event.altKey) return;
    const buttons = [...(list.current?.querySelectorAll<HTMLElement>("li > button") ?? [])], at = buttons.indexOf(document.activeElement as HTMLElement), next = buttons[at + by];
    if (at < 0 || !next) return;
    event.preventDefault();
    next.focus(BY_KEY);
  };

  const first = () => list.current?.querySelector<HTMLElement>("li > button");
  const row = (r: SharedChat, hit?: Hit) => {
    const asked = r.by.id === host.me?.id ? host.tips(r).waiting.length : 0;
    const is = host.doing(r)?.is, does = is === "working" ? "Working" : is === "waiting" ? r.by.id === host.me?.id ? "Waiting for you" : `Waiting for ${r.by.name}` : undefined;
    const down = asked ? 0 : r.by.id === host.me?.id ? host.turnedDown(r) : 0, forMe = host.asked.filter((a) => a.chat.id === r.id).length, on = host.onMe(r);
    const mark = forMe ? forMe === 1 ? "Asks you to do a step" : `Asks you to do ${forMe} steps` : asked ? asked === 1 ? "1 suggestion" : `${asked} suggestions` : down ? down === 1 ? "1 step needs someone else" : `${down} steps need someone else` : does ?? host.mark(r) ?? (on ? on === 1 ? "You are on 1 step" : `You are on ${on} steps` : carriedMark(host, r)), who = r.by.id === host.me?.id ? "You" : r.by.name;
    return <li key={r.id} data-flip-key={r.id}><button type="button" class={`tc-row${r.id === pick ? " picked" : ""}`} aria-current={r.id === pick ? "true" : undefined} onClick={() => choose(r.id)}>
      <Avatar name={r.by.name} size={28} />
      <span class="tc-row-text">
        <strong>{r.title}</strong>
        <small>{who} · {ago(r.updatedAt, now)}{mark && <> · <span class="tc-mark"><i aria-hidden="true" />{mark}</span></>}</small>
        {hit ? <span class="tc-row-hit">{hit.before}<mark>{hit.word}</mark>{hit.after}</span> : r.note && <span class="tc-row-note">{r.note}</span>}
      </span>
    </button></li>;
  };
  const nothing = !shown.length && !within.length && !questions.length;
  const looked = !q ? only && nothing ? emptyOnly(only) : "" : inside.reading ? "Looking through messages…" : [
    nothing ? `${asks.length ? "Nothing here" : "No shared chat"} matches “${query.trim()}”.` : "",
    state === "offline" ? "You are offline, so messages weren't searched." : "",
    inside.missed ? `The messages of ${inside.missed === 1 ? "1 chat" : `${inside.missed} chats`} couldn't be searched.` : "",
    inside.older && q.length > 1 ? `Messages in the ${rows.length - inside.older} newest chats were searched.` : "",
  ].filter(Boolean).join(" ");
  const detail = !!chat || !!ask || gone, back = narrow ? () => choose(undefined) : undefined;
  return <div ref={box} class={`tc-page${narrow ? " narrow" : ""}`} data-mini-region="shared" data-mini-region-label="Shared chats">
    {(!narrow || !detail) && <div class="tc-head">
      <h1 class={hosted ? "visually-hidden" : "t-head"}>Shared chats</h1>
      {known && <p>{host.team}{asks.length ? ` · ${asks.length} ${asks.length === 1 ? "question" : "questions"}` : ""}{rows.length ? ` · ${rows.length} ${rows.length === 1 ? "chat" : "chats"}` : ""}{busy > 0 && <> · <span class="tc-mark"><i aria-hidden="true" />{busy} working now</span></>}</p>}
    </div>}
    {state === "loading" ? <EmptyPanel fill kind="loading" title="Opening shared chats" />
      : state === "failed" ? <EmptyPanel fill kind="error" title="Shared chats can't be opened right now" body="Check your connection, then try again." action={{ label: "Try again", icon: "refresh", onClick: host.retry }} />
        : state === "removed" ? <EmptyPanel fill icon="lock" title="You no longer have access" body={`Ask someone in ${host.team} if you need to see its shared chats.`} />
          : <>
            {state === "offline" && <Banner tone="warn" icon="cloudoff" role="status">You are offline. You can look at this list, and open or update chats when you are back online.</Banner>}
            {!some && !gone && !asked ? <EmptyPanel fill icon="users" title="Nothing shared yet" body={host.readOnly ? `Chats that people in ${host.team} share show up here.` : `Open one of your chats, then pick “Share with ${host.team}” in its More menu. You choose which messages go.`} action={host.readOnly ? undefined : { label: "Back to your chats", onClick: () => onOpenChat() }} />
              : <div class="tc-split">
                {(!narrow || !detail) && <div ref={side} class="tc-side">
                  {(rows.length + asks.length >= SEARCH_FROM || query) && <search class="tc-find" onKeyDown={(e) => {
                    if (e.key === "ArrowDown") { const to = first(); if (to) { e.preventDefault(); to.focus(BY_KEY); } }
                    else if (e.key === "Escape" && query) { e.preventDefault(); setQuery(""); }
                  }}><Field ariaLabel={asks.length ? "Search questions and shared chats" : "Search shared chats"} icon="search" value={query} onInput={setQuery} onEnter={() => first()?.click()} placeholder="Search names, people and messages"
                    trailing={query ? <>{inside.reading && <Spinner size={12} />}<IconButton icon="x" size={12} label="Clear" onClick={() => setQuery("")} /></> : undefined} /></search>}
                  <OnlyChips host={host} desk={desk} only={only} onOnly={(next, stays) => { setOnly(next); if (!stays) list.current?.focus({ preventScroll: true }); }} />
                  <p class={inside.reading ? "visually-hidden" : "tc-quiet tc-looked"} role="status">{looked}</p>
                  {!q && <CatchUp c={c} host={host} onOpenChat={onOpenChat} />}
                  <ul ref={list} tabIndex={-1} class="tc-rows" aria-label="Shared chats" onKeyDown={step}>
                    {questions.length > 0 && <li class="tc-rows-head"><h2>Questions</h2></li>}
                    {questions.map((a) => <AskRow key={a.id} desk={desk} ask={a} now={now} picked={a.id === pick} onPick={() => choose(a.id)} />)}
                    {above.length > 0 && <li class="tc-rows-head"><h2>At the top</h2></li>}
                    {above.map((r) => row(r))}
                    {(questions.length > 0 || above.length > 0 || q) && below.length > 0 && <li class="tc-rows-head"><h2>Chats</h2></li>}
                    {below.map((r) => row(r))}
                    {within.length > 0 && <li class="tc-rows-head"><h2>In messages</h2></li>}
                    {within.map((r) => row(r, inside.hits.get(r.id)))}
                  </ul>
                </div>}
                {(!narrow || detail) && <section ref={pane} tabIndex={-1} class="tc-pane" aria-label={item?.title ?? (asked ? "Question" : "Shared chat")}>
                  {read ? <Reader key={read.id} c={c} host={host} chat={read} again={again} onWriting={setWriting} found={inside.hits.get(read.id)?.at} now={now} back={back} onUpdate={onUpdate} onOpenChat={onOpenChat} onTold={onTold} onPick={(id) => { jump.current = "pane"; onPick(id); }} />
                    : ask ? <AskPane key={ask.id} c={c} door={door} desk={desk} ask={ask} when={(at) => when(at, now)} back={back} onOpenChat={onOpenChat} onTyped={(text) => { typed.current = { id: ask.id, text }; }} />
                    : gone && asked ? <><EmptyPanel fill={!left} icon="chat" announce title="This question is no longer there" body={was.current?.id === pick ? "It was taken off the list." : "It was taken off the list, or it was asked somewhere else."} action={back ? { label: "Back to the list", icon: "left", onClick: back } : undefined} />{left && <Unsent text={left} />}</>
                    : gone ? <EmptyPanel fill icon="chat" announce title="This chat is no longer shared" body={over ? `${was.current?.title} was shared for a while, and that time is over.` : was.current?.id === pick ? `${was.current?.title} was taken off the list.` : "The person who shared it took it off the list, or it was shared somewhere else."} action={back ? { label: "Back to the list", icon: "left", onClick: back } : undefined} />
                      : asked ? <EmptyPanel fill kind="loading" title="Opening the question" /> : <EmptyPanel fill icon="chat" title={asks.length ? "Choose something to read" : "Choose a chat to read"} body={asks.length ? "Pick any question or chat in the list." : "Pick any chat in the list."} />}
                </section>}
              </div>}
          </>}
  </div>;
}

/** Someone went on with it after its last update, so there is more to read than this copy holds. */
const carriedMark = (host: TeamHost, chat: SharedChat) => { const last = host.on(chat)[0]; return last && last.at > chat.updatedAt ? `Continued by ${last.chat.by.id === host.me?.id ? "you" : last.chat.by.name}` : undefined; };

type Opened = { kind: "reading" } | { kind: "ready"; copy: SharedCopy; since: number | undefined } | { kind: "failed"; message: string };

function Reader({ c, host, chat, again, onWriting, found, now, back, onUpdate, onOpenChat, onTold, onPick }: { c: Controller; host: TeamHost; chat: SharedChat; again: number; /** Words for it are being written, or no longer. */ onWriting: (chat: SharedChat | undefined) => void; /** The message a search found. */ found: number | undefined; now: number; back?: (() => void) | undefined; onUpdate: (chatId: string) => void; onOpenChat: (id?: string) => void; onTold: () => void; onPick: (id: string) => void }) {
  const [opened, setOpened] = useState<Opened>({ kind: "reading" });
  const [turn, setTurn] = useState(0);
  const [own, setOwn] = useState<OwnState>();
  const [stopping, setStopping] = useState(false);
  const [asking, setAsking] = useState(false);
  const [writing, setWriting] = useState(false);
  const [pointing, setPointing] = useState(false);
  const [jump, setJump] = useState(0);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const mine = chat.by.id === host.me?.id, online = host.state === "live";
  const [talk, setTalk] = useState<SharedInfo>(NO_SHARED_INFO);
  useEffect(() => c.mini.shared?.onInfo?.(setTalk), [c]);

  useEffect(() => {
    const stop = new AbortController();
    // An update is read behind what is on screen, so a reader never loses their place to a spinner.
    setOpened((now) => now.kind === "ready" ? now : { kind: "reading" });
    host.read(chat, stop.signal).then((copy) => { if (!stop.signal.aborted) setOpened({ kind: "ready", copy, since: host.since(chat) }); },
      (e) => { if (!stop.signal.aborted) setOpened({ kind: "failed", message: shareWords(e) }); });
    return () => stop.abort();
  }, [chat.copy, turn, again]);
  // Back online, a copy that could not be fetched is tried again by itself.
  useEffect(() => { if (online && opened.kind === "failed") setTurn((n) => n + 1); }, [online]);
  useEffect(() => {
    if (!mine) return;
    let live = true;
    const look = () => { if (document.visibilityState !== "hidden") void host.own(chat).then((state) => { if (live) setOwn(state); }).catch(() => {}); };
    look();
    window.addEventListener("focus", look);
    return () => { live = false; window.removeEventListener("focus", look); };
  }, [mine, chat.version, host.noted]);

  const stop = async () => {
    setAsking(false);
    setError("");
    setStopping(true);
    try { await host.stop(chat); try { c.mini.ui.toast(`Stopped sharing “${chat.title}”`); } catch { /* outside the shell */ } }
    catch (e) { if (alive.current) setError(shareWords(e)); }
    finally { if (alive.current) setStopping(false); }
  };

  // The words become a chip on a new chat of this person's own. Nothing goes back to the one who shared it.
  const goOn = async (then?: string) => {
    if (opened.kind !== "ready") return;
    const ready = c.continueShared(chat, opened.copy, undefined, checks);
    onOpenChat();
    // The page goes, and what they press next is a key.
    requestAnimationFrame(() => messageBox()?.focus({ preventScroll: true }));
    await ready;
    if (then) c.usePrompt(then);
  };
  // One answer as a quote to write under. The whole chat goes along, so their agent knows the rest.
  const goOnNow = useRef(goOn);
  goOnNow.current = goOn;
  const about = useCallback((words: string) => void goOnNow.current(quoteText(words)), []);
  // One line of its checklist, in a chat of this person's own.
  const startPart = (text: string) => void goOn(`Do only this part of it: “${text}”.`);

  // Their words go in this person's own message box, after what is there. Nothing is sent.
  const use = async (tip: Tip) => {
    if (own?.kind !== "here") return;
    await host.used(tip);
    onOpenChat(own.chat);
    await c.useSuggestion(own.chat, tip.text);
  };

  const [telling, setTelling] = useState(false);
  const tell = async (on: boolean) => {
    setError("");
    setTelling(true);
    try { await host.tell(chat, on); if (alive.current) setOwn((now) => now?.kind === "here" ? { ...now, tells: on } : now); onTold(); }
    catch (e) { if (alive.current) setError(shareWords(e)); }
    finally { if (alive.current) setTelling(false); }
  };

  const followers = host.watchers(chat), place = followers.findIndex((p) => p.id === host.me?.id), watching = place >= 0, late = (watching ? place : followers.length) >= MAX_TOLD;
  const [asked, setAsked] = useState(false);
  const watch = async (on: boolean) => {
    setError("");
    setAsked(true);
    try { await host.watch(chat, on); }
    catch (e) { if (alive.current) setError(shareWords(e)); }
    finally { if (alive.current) setAsked(false); }
  };

  const top = host.top.get(chat.id);
  const keeping = useRef(false);
  const keep = async () => {
    // Not greyed out meanwhile: that would take the keyboard away from it.
    if (keeping.current) return;
    keeping.current = true;
    setError("");
    try { await host.keep(chat, !top); }
    catch (e) { if (alive.current) setError(shareWords(e)); }
    finally { keeping.current = false; }
  };

  // This one goes on from a chat this person shared: what a teammate added can go back into the chat it came from.
  const before = host.from(chat), after = host.on(chat);
  const [origin, setOrigin] = useState<string>();
  const theirs = !mine && before?.by.id === host.me?.id ? before : undefined;
  useEffect(() => {
    if (!theirs) { setOrigin(undefined); return; }
    let live = true;
    host.own(theirs).then((state) => { if (live) setOrigin(state?.kind === "here" ? state.chat : undefined); }, () => {});
    return () => { live = false; };
  }, [theirs?.id]);
  const bringBack = async () => {
    if (opened.kind !== "ready" || !origin) return;
    setError("");
    onOpenChat(origin);
    await c.continueShared(chat, opened.copy, origin, checks);
    requestAnimationFrame(() => messageBox()?.focus({ preventScroll: true }));
  };

  // Which answers someone says aren't right, so a reader of a long chat meets that first.
  const checks = host.checks(chat), copy = opened.kind === "ready" ? opened.copy : undefined;
  const wrongs = useMemo(() => checks.size && copy ? copy.turns.flatMap((t, at) => { const by = t.who === "agent" ? (checks.get(answerMark(t.text)) ?? []).filter((k) => k.is === "wrong") : []; return by.length ? [{ at, by }] : []; }) : [], [checks, copy]);
  const doubters = [...new Set(wrongs.flatMap((w) => w.by).map((k) => k.by.id === host.me?.id ? "You" : k.by.name))].sort((a, b) => Number(b === "You") - Number(a === "You"));
  const [to, setTo] = useState<{ at: number }>();
  const [wrong, setWrong] = useState<string>();
  const [finished, setFinished] = useState<{ part: Part; text: string }>();
  const writes = writing || wrong !== undefined || !!finished;
  useEffect(() => { onWriting(writes ? chat : undefined); }, [writes, chat]);
  const hostNow = useRef(host);
  hostNow.current = host;
  const canCheck = !host.readOnly, checking = useMemo<Checking>(() => ({
    me: host.me?.id, can: canCheck, live: host.checksLive, onWrong: setWrong, onError: setError,
    right: (answer) => hostNow.current.check(chat, answer), back: (check) => hostNow.current.uncheck(check),
  }), [host.me?.id, canCheck, host.checksLive, chat.id]);
  const doing = host.doing(chat);
  const here = own?.kind === "here" ? own : undefined, fresh = here?.fresh ?? 0, may = !host.readOnly;
  const since = opened.kind === "ready" ? opened.since : undefined;
  return <>
    <header class="tc-title">
      {back && <IconButton icon="left" label="Back to the list" onClick={back} />}
      <div>
        <h2>{chat.title}</h2>
        <p>{mine ? "You shared this" : `Shared by ${chat.by.name}`} {when(chat.at, now)}{chat.version > 1 ? `\u00a0· updated ${when(chat.updatedAt, now)}` : ""}{"\u00a0· "}{messages(chat.turns)}{chat.until ? `\u00a0· until ${endDay(chat.until, now)}` : ""}{top ? `\u00a0· kept at the top by ${top.by.id === host.me?.id ? "you" : top.by.name}` : ""}</p>
      </div>
      {may && <IconButton icon="pin" pressed={!!top} active={!!top} label={`Keep at the top for ${host.team}`} title={top ? "Take it off the top" : `Keep at the top for everyone in ${host.team}`} disabled={!host.topLive} onClick={() => void keep()} />}
    </header>
    {chat.note && <p class="tc-why">{chat.note}</p>}
    {before && <p class="tc-note"><span>Continues {before.by.id === host.me?.id ? "a chat you shared" : `a chat from ${before.by.name}`}: <LinkButton size="sm" onClick={() => onPick(before.id)}>{before.title}</LinkButton></span></p>}
    <div class="tc-acts">
      {origin && <Button size="sm" kind="primary" icon="plus" disabled={opened.kind !== "ready"} title={`Puts it in the message box of your chat “${before?.title}”. Nothing is sent until you write.`} onClick={() => void bringBack()}>Add to my chat</Button>}
      {!mine && <Button size="sm" kind={origin ? undefined : "primary"} icon={origin ? undefined : "plus"} disabled={opened.kind !== "ready"} title="Your agent reads this chat. Nothing is sent until you write." onClick={() => void goOn()}>{origin ? "Continue in a new chat" : "Continue in my own chat"}</Button>}
      {!mine && may && <Button size="sm" haspopup="dialog" disabled={!online} onClick={() => setWriting(true)}>Suggest a message…</Button>}
      {talk.available && <Button size="sm" icon="chat" onClick={() => c.mini.shared?.discuss?.()}>{talk.comments ? `Discuss (${talk.comments.toLocaleString("en-US")})` : "Discuss"}</Button>}
      {may && <Button size="sm" haspopup="dialog" disabled={!online || stopping} onClick={() => setPointing(true)}>Tell someone…</Button>}
      {mine && here && <Button size="sm" onClick={() => onOpenChat(here.chat)}>Open my chat</Button>}
      {may && mine && here && <Button size="sm" kind={fresh ? "primary" : undefined} haspopup="dialog" disabled={!online || stopping} onClick={() => onUpdate(here.chat)}>Update…</Button>}
      {may && mine && talk.available && <Button size="sm" haspopup="dialog" disabled={!online || stopping} onClick={() => c.mini.shared?.handOver?.()}>Hand over…</Button>}
      {may && host.mayStop(chat) && <Button size="sm" haspopup="dialog" disabled={!online || stopping} onClick={() => setAsking(true)}>{stopping ? "Stopping…" : "Stop sharing…"}</Button>}
    </div>
    {may && fresh > 0 && <p class="tc-note"><Icon name="info" size={14} /><span>Your chat has {fresh === 1 ? "1 newer message" : `${fresh.toLocaleString("en-US")} newer messages`}. Teammates see them once you update this.</span></p>}
    {may && mine && own?.kind === "gone" && <p class="tc-note"><Icon name="info" size={14} /><span>Your own chat is gone, so this copy can't be updated. Teammates can still read it.</span></p>}
    {error && <Banner tone="danger" role="alert" onDismiss={() => setError("")}>{error}</Banner>}
    {!mine && doing && <p class="tc-note" role="status"><Icon name={doing.is === "working" ? "agent" : doing.is === "waiting" ? "clock" : "check"} size={14} /><span>{doing.is === "working" ? `${chat.by.name}'s agent is working on this chat now. You see what it adds once ${chat.by.name} updates this copy.`
      : doing.is === "waiting" ? `This chat waits for an answer from ${chat.by.name}.` : `${chat.by.name}'s agent finished more work on this chat ${when(doing.at, now)}. This copy is from before that.`}</span></p>}
    {may && mine && here && <SettingRow first title="Show when your agent is working" sub="Teammates see that it is working, waiting for you or finished, and none of its words." control={<Toggle on={here.tells} label="Show when your agent is working" disabled={telling || !host.tellLive} onChange={(on) => void tell(on)} />} />}
    {may && !mine && <SettingRow first title="Tell me when this is updated" sub={`${late ? `${MAX_TOLD} people who asked before you are told, and no more than that. You still see here when it is updated.` : "In your inbox, also while your Agent is closed."} People in ${host.team} can see that you follow it.`} control={<Toggle on={watching} label="Tell me when this is updated" disabled={asked || !host.watchLive} onChange={(on) => void watch(on)} />} />}
    {after.length > 0 && <section class="tc-stood" aria-label="Continued by">
      <h3>Continued by</h3>
      <ul class="tc-tips">{after.map(({ chat: next, at }) => <li key={next.id} class="tc-tip">
        <Avatar name={next.by.name} size={24} />
        <div>
          <p class="tc-who"><strong>{next.by.id === host.me?.id ? "You" : next.by.name}</strong><small>{ago(at, now)}</small></p>
          <LinkButton onClick={() => onPick(next.id)}>{next.title}</LinkButton>
        </div>
      </li>)}</ul>
    </section>}
    <TipList host={host} chat={chat} now={now} mine={mine} checks={checks} canUse={!!here} onUse={use} onError={setError} />
    {opened.kind === "ready" ? <>
      {opened.copy.stands && <section class="tc-stood" aria-label="Where it stands"><h3>Where it stood {when(chat.updatedAt, now)}</h3><Stands items={opened.copy.stands} under={(item) => item.state === "done" ? null : <PartLine host={host} chat={chat} item={item} mine={mine} now={now} onStart={startPart} onDone={(part, text) => setFinished({ part, text })} onError={setError} />} /></section>}
      {since !== undefined && <p class="tc-note"><Icon name="chat" size={13} /><span>{fewer(opened.copy.turns.length - since)} since you read it. <LinkButton size="sm" onClick={() => setJump((n) => n + 1)}>Show what's new</LinkButton></span></p>}
      {wrongs.length > 0 && <p class="tc-note"><Icon name="warn" size={13} /><span>{namesOf(doubters)} {doubters.length === 1 && doubters[0] !== "You" ? "says" : "say"} {wrongs.length === 1 ? "an answer here isn't" : `${wrongs.length} answers here aren't`} right. <LinkButton size="sm" onClick={() => setTo((was) => ({ at: (wrongs.find((w) => w.at > (was?.at ?? -1)) ?? wrongs[0])?.at ?? 0 }))}>{wrongs.length === 1 ? "Show it" : "Show the next one"}</LinkButton></span></p>}
      <Turns turns={opened.copy.turns} by={mine ? "You" : chat.by.name} found={found} since={since} jump={jump} to={to} checks={checks} checking={checking} onAsk={mine ? undefined : about} />
    </>
      : opened.kind === "reading" ? <Waiting class="tc-wait" role="status"><Spinner /><p>Opening the chat…</p></Waiting>
        : <EmptyPanel size="compact" kind="error" title="This chat can't be opened" body={opened.message} action={{ label: "Try again", icon: "refresh", onClick: () => setTurn((n) => n + 1) }} />}
    {wrong !== undefined && <WrongDialog host={host} chat={chat} answer={wrong} mine={mine} onClose={() => setWrong(undefined)} onDone={() => { setWrong(undefined); setTo({ at: copy?.turns.findIndex((t) => t.who === "agent" && t.text === wrong) ?? 0 }); }} />}
    {finished && <DoneDialog host={host} chat={chat} part={finished.part} text={finished.text} onClose={() => setFinished(undefined)} />}
    {pointing && <TellDialog host={host} chat={chat} onClose={() => setPointing(false)} />}
    {writing && <SuggestDialog host={host} chat={chat} onClose={() => setWriting(false)} onDone={() => { setWriting(false); try { c.mini.ui.toast(`${chat.by.name} can see your suggestion`); } catch { /* outside the shell */ } }} />}
    {asking && <Dialog title="Stop sharing this chat?" sub={chat.title} width={440} onClose={() => setAsking(false)}
      footer={<><Button onClick={() => setAsking(false)}>Cancel</Button><Button kind="danger" disabled={!online} onClick={() => void stop()}>Stop sharing</Button></>}>
      <p class="tc-says" data-tells>{mine ? "Teammates can no longer open it here. Your own chat stays as it is." : `${chat.by.name} shared this. No one can open it here after that. ${chat.by.name} keeps their own chat.`}</p>
    </Dialog>}
  </>;
}

/** The messages. What a person typed is shown as typed; an answer keeps its headings, lists and code, and can act on nothing here. */
const fewer = (n: number) => n === 1 ? "1 new message" : `${n.toLocaleString("en-US")} new messages`;

const Turns = memo(function Turns({ turns, by, found, since, jump, to, checks, checking, onAsk }: { turns: SharedTurn[]; by: string; found: number | undefined; /** The first message that is new to the reader. */ since: number | undefined; /** Counts the presses that ask to see it. */ jump: number; /** A message to go to, again for each new object. */ to: { at: number } | undefined; checks: Checks; checking: Checking; /** Ask their own agent about these words. */ onAsk: ((words: string) => void) | undefined }) {
  const fresh = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const it = fresh.current, side = it?.closest(".tc-pane");
    if (!jump || !it || !side) return;
    side.scrollTop += it.getBoundingClientRect().top - side.getBoundingClientRect().top - 24;
    it.focus({ preventScroll: true });
  }, [jump]);
  const all = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const it = to && all.current?.querySelector<HTMLElement>(`[data-turn="${to.at}"]`), side = it?.closest(".tc-pane");
    if (!it || !side) return;
    // What is said about a long answer stands at its end, so the end is what comes into view.
    const box = it.getBoundingClientRect(), view = side.getBoundingClientRect();
    side.scrollTop += box.height + 48 > view.height ? box.bottom - view.bottom + 24 : box.top - view.top - 24;
    it.tabIndex = -1;
    it.focus({ preventScroll: true });
  }, [to]);
  const at = useRef<HTMLLIElement>(null);
  // Only this side scrolls: `scrollIntoView` would also move the page round it, and its header out of sight.
  useEffect(() => {
    const it = at.current, side = it?.closest(".tc-pane");
    if (found === undefined || !it || !side) return;
    const top = it.getBoundingClientRect().top - side.getBoundingClientRect().top;
    if (top < 0 || top + it.offsetHeight > side.clientHeight) side.scrollTop += top - 24;
  }, [found]);
  return <ol ref={all} class="tc-turns">{turns.map((t, i) => <Fragment key={i}>{i === since && <li ref={fresh} tabIndex={-1} class="tc-since"><span>New since you read it</span></li>}<li ref={i === found ? at : undefined} data-turn={i} class={`tc-turn ${t.who}${i === found ? " found" : ""}`}>
    <p class="tc-who"><strong>{t.who === "person" ? by : "Agent"}</strong>{i === found && <small class="tc-mark"><i aria-hidden="true" />Found here</small>}</p>
    {t.who === "person" ? <p class="tc-plain">{t.text}</p> : <><Markdown text={t.text} inert /><AnswerActs text={t.text} said={checks.size ? checks.get(answerMark(t.text)) : undefined} checking={checking} onAsk={onAsk} /></>}
  </li></Fragment>)}</ol>;
});
