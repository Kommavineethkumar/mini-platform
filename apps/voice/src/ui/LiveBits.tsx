// Parts of Voice's Live view (ui/Main.tsx): the closing countdown (VOI-02) and the history rows, whose Replay, Keep and Stop sit in
// each row's More menu (VOI-06). Everything goes through the `voice.session` calls Voice already answers (`say`, `end`, `keep`).
import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, LinkButton, MenuItem, MenuSep, Pill, Popover, ago, arrive, personActed, useListMotion, useMakesRoom } from "@mini/kit";
import { closingSeconds, type VoiceCall, type VoiceSessionState } from "@mini/sdk/voice-session";
import { CHAT_LABEL, CLOSING_WARN_MS, COPIED, COPY_FAILED, COPY_LABEL, COPIED_START, FIX_LABEL, KEEP_LABEL, MORE_LABEL, OFTEN_KEPT, OFTEN_LABEL, PUT_BACK_FAILED, REMOVE_FAILED, REMOVE_LABEL, closingAnnouncement, historyId, mayBeCut, replayMessage, talkClock, wordsLabel } from "../core/liveBits";
import { dayOf, findRecent, isKeptRow, RECENT_SHOWN } from "../core/recent";
import { moreProblem, type AskResult } from "../core/ownCalls";
import type { Chats } from "./useChats";
import { fixFrom, type WordFix } from "../core/wordFixes";
import { FixOffer } from "./WordFixList";
import { FixWords } from "./FixWords";
import { hasOften } from "../core/often";
import { useNews } from "./motion";
import type { Often } from "./Often";
import "./history.css";

type Call = (name: VoiceCall, args?: unknown) => Promise<unknown>;

/**
 * "Closing in N s" during the last stretch of silence, with Keep listening. The number is shown, not read out every second: a polite
 * live region says when the countdown starts and at a few marks. The draining bar is left out when motion is reduced.
 */
export function ClosingCountdown({ closesAt, call, now = Date.now }: { closesAt: number | null; call: Call; now?: () => number }) {
  const [t, setT] = useState(now);
  const [said, setSaid] = useState("");
  const shown = useRef<{ at: number | null; left: number | null }>({ at: null, left: null });
  useEffect(() => {
    if (closesAt === null) return;
    setT(now());
    const id = setInterval(() => setT(now()), 250);
    return () => clearInterval(id);
  }, [closesAt]);
  const left = closingSeconds(closesAt, t);
  useEffect(() => {
    if (left === null) { shown.current = { at: null, left: null }; setSaid(""); return; }
    const first = shown.current.at !== closesAt;
    if (!first && shown.current.left === left) return;
    shown.current = { at: closesAt, left };
    const line = closingAnnouncement(left, first);
    if (line) setSaid(line);
  }, [closesAt, left]);
  // It comes by itself, so it fades in where it stands. Keep listening takes it away, and what is under it comes back up.
  const box = useRef<HTMLDivElement>(null), shows = closesAt !== null && left !== null;
  useMakesRoom(box, shows ? "closing" : "");
  useLayoutEffect(() => { const card = box.current?.firstElementChild; if (shows && card instanceof HTMLElement && !personActed()) arrive(card); }, [shows]);
  if (closesAt === null || left === null) return <div ref={box} class="vslot" />;
  const frac = Math.max(0, Math.min(1, (closesAt - t) / CLOSING_WARN_MS));
  return (
    <div ref={box} class="vslot"><section class="vcard closing" aria-label="Closing soon" data-mini-region="talk/closing" data-mini-region-label="Closing countdown">
      <div class="rowflex">
        <div class="grow">
          <div class="title num" aria-hidden="true">Closing in {left} s</div>
          <div class="sub">90 seconds of quiet ends the session.</div>
        </div>
        <Button size="sm" kind="primary" icon="mic" onClick={() => void call("keep")}>Keep listening</Button>
      </div>
      <div class="closing-bar" aria-hidden="true"><i style={{ transform: `scaleX(${frac})` }} /></div>
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{said}</span>
    </section></div>
  );
}

/**
 * A quiet pill with how long Voice has been listening ("0:07"), counted from when it is shown. The clock itself is not read out
 * every second: its accessible name says "Listening for N seconds" only when focus or a screen reader asks.
 */
export function ListenTimer({ now = Date.now }: { now?: () => number }) {
  const [start] = useState(now);
  const [t, setT] = useState(start);
  useEffect(() => {
    const id = setInterval(() => setT(now()), 500);
    return () => clearInterval(id);
  }, []);
  const clock = talkClock(t - start);
  return <span class="listen-timer num" title="Time listening" data-mini-region="talk/timer" data-mini-region-label="Time listening"><Pill kind="neutral">{clock}</Pill></span>;
}

/** How long a call has been going ("2:05"), from when it was picked up. As with `ListenTimer`, the seconds are not read out. */
export function CallClock({ since, now = Date.now }: { since: number; now?: () => number }) {
  const [t, setT] = useState(now);
  useEffect(() => {
    setT(now());
    const id = setInterval(() => setT(now()), 1000);
    return () => clearInterval(id);
  }, [since]);
  return <span class="num" title="Time on the call" aria-hidden="true">{talkClock(t - since)}</span>;
}

/** Frames to wait for a row that comes back from storage (about half a second), so the keyboard can go to it. */
const FOCUS_TRIES = 30;

/**
 * What was asked lately. Each row has one quiet More button with Replay answer (Mini's
 * answer, spoken again through the same path as any reply, `say`), Copy, Keep in Notes, Send to… and Stop this session (only on the session that is
 * still open, `end`). Open Agent is said once, on the heading row. The outcome is said politely in one place.
 *
 * A row is sent the first part of what was said; `wordsOf` gives all of it, for Copy, Keep and Fix. `fix` sends corrected words.
 * `chats` has the Agent chat of each row that has one: Open this chat goes to it, and Ask more (on the newest answer, else in the menu)
 * listens and goes on in it, so nothing has to be explained again.
 * `onRemove` takes a row out, here and from what is kept, with Undo where it was; both answer whether it worked.
 */
export function HistoryList({ s, call, pill, onOpenAgent, onKeep, onCopy, onSend, keep: keepAs, wordsOf, fix, onRemove, onPutBack, chats, onOpenChat, onMore, onKeepFix, often, empty }: { s: VoiceSessionState; call: Call; pill: (agent: string | null) => preact.ComponentChildren; onOpenAgent: () => void; onKeep?: (heard: string) => void; onCopy?: (heard: string) => Promise<boolean>; /** "Send to…": this row's words and its answer. */ onSend?: (row: { id: string; text: string; reply: string }) => void; /** Under the newest request when the Agent could not take it: what else can become of the words. */ keep?: (row: { id: string; text: string }) => preact.ComponentChildren; wordsOf?: (id: string) => Promise<string>; fix?: { who: string; send: (text: string) => Promise<AskResult | undefined> }; onRemove?: (row: { id: string; at: number }) => Promise<boolean>; onPutBack?: () => Promise<boolean>; chats?: Chats; onOpenChat?: (chat: string) => void; onMore?: (id: string) => Promise<AskResult | undefined>; /** Keeps a correction for next time. Without it none is offered. */ onKeepFix?: (fix: WordFix) => Promise<boolean>; /** Keeps a request under Ask often (ui/Often.tsx). Without it none can be kept. */ often?: Often; empty?: boolean }) {
  const [msg, setMsg] = useState("");
  const [find, setFind] = useState(""), [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  /** The answers opened up: a row shows two lines of one until then. `cut` is whether the open menu's row has more to show. */
  const [whole, setWhole] = useState<readonly string[]>([]);
  const [cut, setCut] = useState(false);
  /** Everything that was said in the row whose menu was opened last (read then, so that Copy still acts on the press itself). */
  const [said, setSaid] = useState({ id: "", text: "" });
  /** The row being corrected. */
  const [fixing, setFixing] = useState<{ id: string; words: string } | null>(null);
  const listEl = useRef<HTMLUListElement>(null);
  /** All of the words, never the part a row shows: what is in the box is what will be sent. */
  const startFixing = async (id: string, shown: string) => { setMsg(""); setFixing({ id, words: (await wordsOf?.(id).catch(() => "")) || shown }); };
  /**
   * After a press here that took its own button away, the keyboard goes to `sel` in the row at `key`, once that is drawn. The closing
   * menu may have put it on a neighbour meanwhile; a box the person has gone on to write in keeps it.
   */
  const focusIn = (key: string, sel: string, tries = FOCUS_TRIES) => requestAnimationFrame(() => {
    if (document.activeElement?.matches("input, textarea")) return;
    const to = [...listEl.current?.querySelectorAll<HTMLElement>("li") ?? []].find((li) => li.dataset.row === key)?.querySelector<HTMLElement>(sel);
    if (to) to.focus(); else if (tries > 1) focusIn(key, sel, tries - 1);
  });
  /** The one word the person just corrected, offered to be kept. */
  const [offer, setOffer] = useState<WordFix | null>(null);
  const stopFixing = (id: string, sent?: string) => { if (sent !== undefined) setOffer(onKeepFix && fixing ? fixFrom(fixing.words, sent) : null); setFixing(null); focusIn(id, ".hist-more button"); };
  /** The row just taken out, for Undo. */
  const [gone, setGone] = useState<{ id: string; at: number } | null>(null);
  const remove = async (row: { id: string; at: number }) => {
    setMsg("");
    if (!(await onRemove?.(row).catch(() => false))) { setMsg(REMOVE_FAILED); return; }
    if (fixing?.id === row.id) setFixing(null);
    setGone({ id: row.id, at: row.at });
  };
  // The row went with the keyboard on it: Undo is what comes next.
  useEffect(() => { if (gone) focusIn("gone", "button"); }, [gone]);
  // Something new was said: the line about the old one has had its time.
  useEffect(() => { setGone(null); }, [s.n]);
  const putBack = async (row: { id: string; at: number }) => {
    if (!(await onPutBack?.().catch(() => false))) { setMsg(PUT_BACK_FAILED); return; }
    setGone(null);
    focusIn(row.id, ".hist-more button");
  };
  // Nothing asked yet: one plain line under the heading says what will show here (only while idle, and only when the caller asks).
  const list = gone ? s.history.filter((h) => h.at !== gone.at) : s.history, many = list.length > RECENT_SHOWN;
  const found = many ? findRecent(list, find) : list, finding = many && find.trim() !== "", rows = all ? found : found.slice(0, RECENT_SHOWN);
  const wasAt = gone ? rows.filter((h) => h.at > gone.at).length : -1;
  // A request taken out leaves with Undo in its place, and the ones under it follow; so they do when one is opened up or corrected.
  const keys = rows.map((h) => h.id);
  if (gone) keys.splice(wasAt, 0, "gone");
  // "Show more" adds many at once: they come in under the ones that were there, which stay.
  const allWas = useRef(all), last = found[RECENT_SHOWN - 1]?.id ?? "";
  useListMotion(listEl, keys, { layout: `${whole.join()}|${fixing?.id ?? ""}|${offer ? "offer" : ""}`, still: all !== allWas.current });
  useMakesRoom(listEl, all && !finding ? "all" : "", `:scope > [data-row="${last}"] ~ li`);
  useLayoutEffect(() => { allWas.current = all; }, [all]);
  // A request that was just said, and what became of it, come by themselves.
  useNews(listEl, finding ? [] : rows.map((h) => ({ key: h.id, at: h.at, says: `${h.agent ?? ""} ${h.reply ? "answered" : ""}` })), ".a, .meta > :first-child");
  if (s.history.length === 0 && !gone) return empty && s.phase === "off"
    ? <><div class="hist-head"><h2 class="cap">Recent</h2></div><p class="hist-empty faint">Nothing yet. Tap the microphone to ask something, and it shows up here.</p></>
    : null;
  // The newest row of the session that is still open: each of its turns has one ("h4", then "h4.1").
  const openId = s.phase === "off" ? "" : s.history.find((h) => h.id === historyId(s.n) || h.id.startsWith(`${historyId(s.n)}.`))?.id;
  // One heading for each day, once there is more than one. The newest day needs none while it is today.
  const now = Date.now(), days = rows.map((h) => dayOf(h.at, now)), dated = new Set(days).size > 1 || (finding && days.length > 0);
  const removed = gone && <li key="gone" data-row="gone" data-flip-key="gone" class="msg-gone"><span role="status">Removed from Recent. Any chat in Agent stays.</span> <LinkButton size="inline" onClick={() => void putBack(gone)}>Undo</LinkButton></li>;
  const replay = async (reply: string) => {
    setMsg("Replaying…");
    const r = (await call("say", { text: reply })) as { spoken?: boolean; reason?: string } | undefined;
    setMsg(replayMessage(r));
  };
  const stop = async () => { await call("end"); setMsg("Stopped. The session is closed."); };
  const copy = async (copyIt: (heard: string) => Promise<boolean>, heard: string, cut: boolean) => {
    const ok = await copyIt(heard).catch(() => false);
    setMsg(!ok ? COPY_FAILED : cut ? COPIED_START : COPIED);
  };
  const keepOften = async (to: Often, words: string) => { setMsg(""); setMsg((await to.add(words)) || OFTEN_KEPT); };
  const askMore = async (id: string) => { setMsg(""); setMsg(moreProblem(await onMore?.(id).catch(() => undefined))); };
  const pick = (run: () => void) => () => { setMenu(null); run(); };
  return (
    <>
      <div class="hist-head"><h2 class="cap">Recent{list.length > 1 && <span class="faint num" title={`${list.length} recent requests`}> · {list.length}</span>}</h2><LinkButton onClick={onOpenAgent}>Open Agent</LinkButton></div>
      {offer && onKeepFix && <FixOffer key={`${offer.from} ${offer.to}`} fix={offer} onKeep={onKeepFix} onClose={(words) => { setOffer(null); setMsg(words); if (rows[0]) focusIn(rows[0].id, ".hist-more button"); }} />}
      {many && (
        <div class="hist-find">
          <Icon name="search" size={14} />
          <input type="search" class="hist-find-in" aria-label="Find something you said" placeholder="Find something you said" value={find} onInput={(e) => { setFind(e.currentTarget.value); setAll(false); }}
            onKeyDown={(e) => { if (e.key === "Escape" && find) { e.preventDefault(); e.stopPropagation(); setFind(""); } }} />
        </div>
      )}
      {many && <span class="sr-only" role="status">{finding ? (found.length === 1 ? "1 request" : `${found.length} requests`) : ""}</span>}
      {finding && !found.length && <p class="hist-none faint">Nothing here has “{find.trim()}”. Older requests are in Agent.</p>}
      <ul ref={listEl} class="history" aria-label="Recent requests">
        {rows.map((h, i) => {
          const keep = onKeep && h.text.trim() ? onKeep : null;
          const copyIt = onCopy && h.text.trim() ? onCopy : null;
          const send = onSend && h.text.trim() ? onSend : null;
          const open = h.id === openId;
          const shown = menu?.id === h.id;
          const fixIt = fix && h.text.trim() ? fix : null;
          const inBox = fixIt !== null && fixing?.id === h.id;
          const words = said.id === h.id && said.text ? said.text : h.text;
          const chat = onOpenChat && chats && Object.hasOwn(chats, h.id) ? chats[h.id] : undefined;
          const canMore = !!chat && !!onMore && h.agent === "done" && s.phase === "off";
          const moreHere = canMore && i === 0 && !inBox;
          /** Kept from before, and longer than what is kept. */
          const cutShort = isKeptRow(h.id) && mayBeCut(h.text);
          return (
            <Fragment key={h.id}>
            {i === wasAt && removed}
            {dated && days[i] !== days[i - 1] && <li class="hist-day"><h4 class="cap">{days[i]}</h4></li>}
            <li data-row={h.id} data-flip-key={h.id}>
              {inBox && fixIt ? <FixWords words={fixing.words} cut={cutShort} who={fixIt.who} onSend={fixIt.send} onClose={(sent) => stopFixing(h.id, sent)} /> : <div class="q">{h.text}{mayBeCut(h.text) && "…"}</div>}
              {h.reply && !inBox && <div class={`a faint${whole.includes(h.id) ? " whole" : ""}`}>{h.reply}</div>}
              <div class="meta">
                {pill(h.agent)}<span class="faint num"><span title={new Date(h.at).toLocaleString()}>{ago(h.at)}</span>{wordsLabel(h.text) && <span class="hist-words"> · {wordsLabel(h.text)}</span>}</span><span style={{ flex: 1 }} />
                {moreHere && <Button size="sm" kind="ghost" class="ask-more" icon="mic" label={`Ask more about “${h.text}”`} onClick={() => void askMore(h.id)}>{MORE_LABEL}</Button>}
                {(h.reply || keep || copyIt || send || fixIt || onRemove || open) && (
                  <span class="hist-more" data-open={shown ? "" : undefined}>
                    <IconButton icon="more" label={`More for “${h.text}”`} haspopup="menu" expanded={shown}
                      onClick={(e) => { const b = e.currentTarget as HTMLElement, r = b.getBoundingClientRect(), a = b.closest("li")?.querySelector(".a"); setCut(!!a && a.scrollHeight > a.clientHeight + 1); setMenu(shown ? null : { id: h.id, x: r.right - 200, y: r.bottom + 4 }); void wordsOf?.(h.id).then((text) => setSaid({ id: h.id, text }), () => { /* the row's own words stand */ }); }} />
                  </span>
                )}
              </div>
              {i === 0 && !inBox && keepAs && (h.agent === "error" || h.agent === "unconfirmed") && keepAs(h)}
              {shown && (
                <Popover x={menu.x} y={menu.y} width={200} label={`More for “${h.text}”`} onClose={() => setMenu(null)}>
                  {(cut || whole.includes(h.id)) && <MenuItem icon={whole.includes(h.id) ? "up" : "down"} onClick={pick(() => setWhole((w) => (w.includes(h.id) ? w.filter((x) => x !== h.id) : [...w, h.id])))}>{whole.includes(h.id) ? "Show less" : "Show more of the answer"}</MenuItem>}
                  {h.reply && <MenuItem icon="speaker" onClick={pick(() => void replay(h.reply))}>Replay answer</MenuItem>}
                  {canMore && !moreHere && <MenuItem icon="mic" onClick={pick(() => void askMore(h.id))}>{MORE_LABEL}</MenuItem>}
                  {chat && onOpenChat && <MenuItem icon="chat" onClick={pick(() => onOpenChat(chat))}>{CHAT_LABEL}</MenuItem>}
                  {copyIt && <MenuItem icon="copy" onClick={pick(() => void copy(copyIt, words, cutShort))}>{COPY_LABEL}</MenuItem>}
                  {fixIt && !inBox && <MenuItem icon="edit" onClick={pick(() => void startFixing(h.id, h.text))}>{FIX_LABEL}</MenuItem>}
                  {often && h.text.trim() && !cutShort && !hasOften(often.list, words) && <MenuItem icon="star" onClick={pick(() => void keepOften(often, words))}>{OFTEN_LABEL}</MenuItem>}
                  {keep && <MenuItem icon="note" onClick={pick(() => keep(words))}>{KEEP_LABEL}</MenuItem>}
                  {send && <MenuItem icon="send" onClick={pick(() => send(h))}>Send to…</MenuItem>}
                  {(open || onRemove) && (h.reply || keep || copyIt || send || fixIt) && <MenuSep />}
                  {onRemove && <MenuItem icon="trash" onClick={pick(() => void remove(h))}>{REMOVE_LABEL}</MenuItem>}
                  {open && <MenuItem icon="stop" onClick={pick(() => void stop())}>Stop this session</MenuItem>}
                </Popover>
              )}
            </li>
            </Fragment>
          );
        })}
        {wasAt === rows.length && removed}
      </ul>
      {rows.length < found.length && <Button size="sm" kind="ghost" class="hist-all" onClick={() => { const next = found[rows.length]; setAll(true); if (next) focusIn(next.id, ".hist-more button"); }}>Show {found.length - rows.length} more</Button>}
      <p class="hist-status faint" role="status" aria-live="polite">{msg}</p>
    </>
  );
}
