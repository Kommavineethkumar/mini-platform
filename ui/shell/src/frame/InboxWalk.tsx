// "Go through them": the inbox one card at a time, over the window (state/inboxWalk.ts has what the presses do). A card says who, what,
// where, when and until when, has what they wrote in full with what was said around it, and offers the answers its row offers, by the
// same parts (InboxAnswer.tsx, InboxAccess.tsx, InboxEveryone.tsx). What an agent asks is not among them: that is answered in its review.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Chip, Dialog, Empty, Icon, IconButton, Kbd, ProgressLine, StatePanel, Tile, useExit, useScrollEdges } from "@mini/kit";
import { agentInbox, openAgentsInbox } from "../state/agentAttention";
import { needsCount } from "../state/agentAttentionLogic";
import { connectToTeam, inboxBack, inboxError, inboxLoading, inboxTeam, refreshInbox } from "../state/inbox";
import { answerAt, askedIn, openAnswer, readAround } from "../state/inboxAnswer";
import { saidIn } from "../state/inboxAnswerLogic";
import type { InboxView } from "../state/inboxLogic";
import { listed } from "../state/inboxMuteLogic";
import { untilChoices, type Until } from "../state/inboxSnoozeLogic";
import { answering, cardOf, closeWalk, frontStop, frontUnread, goAgain, leftNow, markDone, openFront, skip, snoozeFront, undoWalk, undoable, walk, walkCovered, walkShown, walkWay, type Card } from "../state/inboxWalk";
import { partDone, placeWords, sumWords, type Did, type Stop } from "../state/inboxWalkLogic";
import { isAppNotification } from "@mini/types";
import { noteWords } from "../state/itemDiscussions";
import { openAsk, type EveryoneAsk } from "../state/inboxEveryone";
import { InboxAccess } from "./InboxAccess";
import { InboxAppAsk } from "./InboxAppAsk";
import { InboxAnswer, InboxPicks, answerable, offersAnswer } from "./InboxAnswer";
import { Coming, Picks, Times, askWords } from "./InboxEveryone";
import "./inbox.css";
import "./inboxWalk.css";

const DID: Record<Did, string> = { read: "Marked read", answered: "Answered", snoozed: "Snoozed", out: "Taken out" };
const KEYS: readonly (readonly [string, readonly string[]])[] = [
  ["Open it", ["Enter"]], ["Mark read", ["E", "M"]], ["Reply", ["R"]], ["Snooze, then pick a time by its number", ["S"]], ["Undo", ["U", "Z"]],
  ["Skip it", ["→", "J"]], ["Go back", ["←", "K"]], ["Show these keys", ["?"]], ["Close", ["Esc"]],
];

/** The card has the keyboard, so every key works without a press first. */
const focusCard = () => document.querySelector<HTMLElement>(".inbox-walk [data-walk-front]")?.focus({ preventScroll: true });

export function InboxWalk() {
  const { stops, over } = walk.value, front = frontStop.value, card = front ? cardOf(front) : null, team = inboxTeam.value, covered = walkCovered.value;
  const [choosing, setChoosing] = useState(false), [keys, setKeys] = useState(false);
  const choices = choosing ? untilChoices(Date.now()) : [], row = card?.row, can = !!front && !front.did;
  const id = front?.id ?? (over ? "over" : "");
  // Another card: its own choices, and the keyboard on it. Not while the person is somewhere else in the window.
  useLayoutEffect(() => { setChoosing(false); }, [id]);
  useEffect(() => { const on = document.activeElement; if (!on || on === document.body || on.closest(".inbox-walk")) focusCard(); }, [id, keys, covered]);
  const until = (u: Until) => { setChoosing(false); void snoozeFront(u); };
  const reply = () => { if (row && can && frontUnread.peek() && answerable(row.item).reply) openAnswer(row.item.key); };

  const press = useRef<(e: KeyboardEvent) => void>(() => {});
  press.current = (e) => {
    const t = e.target as HTMLElement;
    // A box somebody writes in answers its own keys, and so does what is opened over the cards.
    if (t.closest("form, input, textarea, select") || (t !== document.body && !t.closest(".inbox-walk"))) return;
    const take = (run: () => void) => { e.preventDefault(); e.stopPropagation(); run(); };
    if (e.key === "Escape") { if (keys) take(() => setKeys(false)); else if (choosing) take(() => { setChoosing(false); focusCard(); }); return; }
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z") { take(() => void undoWalk()); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "?") { take(() => setKeys(!keys)); return; }
    if (keys || covered || !stops.length) return;
    // The box is open and the keyboard is still on the card: what is typed is meant for the box, and does nothing to the card.
    const box = document.querySelector<HTMLElement>(".walk-answers form:not([data-exit] *) textarea:not(:disabled)");
    if (box && e.key.length === 1) { box.focus(); return; }
    const key = e.key.toLowerCase(), n = Number(key) - 1;
    if (key === "u" || key === "z") take(() => void undoWalk());
    else if (key === "arrowright" || key === "j") take(() => { if (!over) skip(1); });
    else if (key === "arrowleft" || key === "k") take(() => skip(-1));
    else if (over || !front || e.repeat) { /* the end has no card to act on, and a key held down acts once */ }
    else if (choosing && choices[n]) take(() => until(choices[n]));
    else if (key === "e" || key === "m") take(markDone);
    else if (key === "r") take(reply);
    else if (key === "s") take(() => { if (can && row) setChoosing(!choosing); });
    else if (key === "enter" && !t.closest("button, a")) take(() => openFront());
    else if (key === "arrowdown" || key === "arrowup") take(() => document.querySelector(".walk-card > .walk-body")?.scrollBy({ top: key === "arrowdown" ? 60 : -60 }));
  };
  // Before the dialog's own Escape, which closes it.
  useEffect(() => { const on = (e: KeyboardEvent) => press.current(e); window.addEventListener("keydown", on, true); return () => window.removeEventListener("keydown", on, true); }, []);

  const last = undoable.value.at(-1), behind = front ? Math.min(2, stops.length - 1 - walk.value.at) : 0;
  const footer = !stops.length || covered ? undefined
    : keys ? <Button onClick={() => setKeys(false)}>Back to the card</Button>
    : over ? <EndActions />
      : choosing ? (
        <fieldset class="walk-until" aria-label="Snooze it">
          <span class="walk-until-name" aria-hidden="true">Snooze</span>
          {choices.map((u, i) => <Button key={u.id} size="sm" label={`Snooze: ${u.words}${u.at ? `, ${u.at}` : ""}`} shortcut={String(i + 1)} {...(u.at ? { title: u.at } : {})} onClick={() => until(u)}><Kbd silent>{i + 1}</Kbd>{u.words}</Button>)}
          <Button size="sm" kind="ghost" onClick={() => { setChoosing(false); focusCard(); }}>Cancel</Button>
        </fieldset>
      ) : (
        <>
          <span class="walk-move">
            <IconButton icon="left" label="Go back" shortcut="ArrowLeft" disabled={walk.value.at === 0} onClick={() => skip(-1)} />
            <IconButton icon="right" label="Skip" shortcut="ArrowRight" onClick={() => skip(1)} />
            {last && <Button kind="ghost" icon="undo" shortcut="U" onClick={() => void undoWalk()}>Undo</Button>}
          </span>
          {can && row && <Button icon="clock" shortcut="S" expanded={false} onClick={() => setChoosing(true)}>Snooze</Button>}
          <Button shortcut="Enter" label={row?.openLabel ?? "Open"} title={row?.openLabel} onClick={() => openFront()}>Open</Button>
          {can && <Button kind="primary" icon="check" shortcut="E" onClick={markDone}>{card?.ask ? "Take out" : "Mark read"}</Button>}
        </>
      );
  return (
    <Dialog title="Go through your inbox" width={660} class="inbox-walk" first="[data-walk-front]" canEscape={() => !document.activeElement?.closest("[data-own-escape]")} onClose={closeWalk} footer={footer} still>
      {stops.length > 0 && !covered && (
        <div class="walk-head">
          <ProgressLine value={partDone(walk.value)} color="var(--sys-accent)" label="How far you are" />
          <span class="walk-n num" role={over ? undefined : "status"}>{over ? "Done" : placeWords(walk.value)}</span>
          <IconButton icon="keyboard" size={15} label="Keys" pressed={keys} shortcut="?" onClick={() => setKeys(!keys)} />
        </div>
      )}
      {covered ? (
        <div class="walk-state" tabIndex={-1} data-walk-front=""><Empty icon="eyeoff" title="Hidden while others may be looking" sub="What people wrote to you is large here." action={<Button onClick={() => { walkShown.value = true; }}>Show it</Button>} /></div>
      ) : !stops.length ? (
        <div class="walk-state" tabIndex={-1} data-walk-front=""><Nothing team={!!team} /></div>
      ) : (
        <div class="walk-stage" data-way={walkWay.value} data-behind={keys ? 0 : behind}>
          <span class="walk-peek" aria-hidden="true" /><span class="walk-peek" aria-hidden="true" />
          {keys ? <Keys /> : over || !front ? <End /> : card ? <Front key={front.id} s={front} card={card} /> : <Gone key={front.id} />}
        </div>
      )}
    </Dialog>
  );
}

/** Nothing to go through: still being read, not to be read, or nothing unread. */
function Nothing({ team }: { team: boolean }) {
  if (!team) return <Empty icon="users" title="No team yet" sub="What teammates send you shows here once you are connected to one." action={<Button onClick={() => { closeWalk(); connectToTeam(); }}>Connect to a team</Button>} />;
  if (inboxLoading.value) return <StatePanel kind="loading" title="Loading your inbox" rows={3} />;
  if (inboxError.value) return <StatePanel kind="error" title="Mini cannot load your inbox" message={inboxError.value} action={{ label: "Try again", onClick: () => { void refreshInbox(); } }} />;
  return <Empty icon="check" title="Nothing is unread" sub="What your team sends you next shows here." action={<Button onClick={closeWalk}>Close</Button>} />;
}

function Shell({ label, children, lead }: { label: string; lead?: ComponentChildren; children: ComponentChildren }) {
  const el = useRef<HTMLElement>(null);
  useExit(el); // it leaves toward where it goes (inboxWalk.css, by the stage's `data-way`)
  return <article ref={el} class="walk-card" tabIndex={-1} data-walk-front="" aria-label={label}>{lead}{children}</article>;
}

/** The scrolling part of a card: long words fade at its edge, and the arrow keys and Tab reach them. */
function Body({ children, k }: { children: ComponentChildren; k: unknown }) {
  const el = useRef<HTMLDivElement>(null);
  useScrollEdges(el, k);
  return <div ref={el} class="walk-body mini-scroll-fade">{children}</div>;
}

const Fact = ({ icon, children, late, title }: { icon: "folder" | "clock" | "cal" | "bell"; children: ComponentChildren; late?: boolean; title?: string }) =>
  <span class="walk-fact" data-late={late ? "" : undefined} title={title}><Icon name={icon} size={13} />{children}</span>;

function Front({ s, card }: { s: Stop; card: Card }) {
  return card.ask ? <Asked s={s} a={card.ask} /> : <Row s={s} v={card.row} />;
}

/** What became of a card that is done, when the person goes back to it. */
function Became({ s }: { s: Stop }) {
  if (!s.did) return null;
  return (
    <p class="walk-did"><Icon name="check" size={14} />{DID[s.did]}
      {undoable.value.includes(s.id) && <Button size="sm" kind="ghost" onClick={() => void undoWalk(s.id)}>Undo</Button>}
    </p>
  );
}

function Row({ s, v }: { s: Stop; v: InboxView }) {
  const it = v.item, n = it.note, fresh = !s.did && frontUnread.value, a = answerAt(it.key);
  useEffect(() => { void readAround(it.key); }, [it.key]);
  const me = noteWords.me?.(it.account);
  const said = (fresh ? askedIn(it) : undefined) ?? (isAppNotification(n) ? undefined : saidIn(n, me, undefined, true));
  const around = (a.lines ?? []).filter((l) => !l.here), at = new Date(n.createdAt).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" });
  return (
    <Shell label={`${placeWords(walk.peek())}. ${v.label}`}>
      <header class="walk-who">
        <span aria-hidden="true"><Avatar name={v.who} size={40} /></span>
        <div class="walk-by"><span class="walk-line"><b>{v.by}</b> {v.what}</span><h3 class="walk-title">{listed(v.title)}</h3></div>
      </header>
      <Body k={`${said}|${around.length}|${a.open}`}>
        <p class="walk-facts">
          {v.yours && fresh && <Chip tone="progress">Waiting on you</Chip>}
          {v.due && <Fact icon="cal" late={v.due.late}>{v.due.words}</Fact>}
          <Fact icon="folder">{v.where}</Fact>
          <Fact icon="clock" title={at}>{inboxBack.value.has(v.id) ? "Back from snooze" : v.when}</Fact>
          {v.count > 1 && <Fact icon="bell">{v.count} updates</Fact>}
        </p>
        {said && <blockquote class="walk-said">{said}</blockquote>}
        {v.also && !around.length && <section class="walk-around" aria-label="Also said there"><h4>Also said there</h4><ul><li><b>{v.also.who}</b> {v.also.words}</li></ul></section>}
        {a.about && <section class="walk-around" aria-label="What the task says"><h4>What the task says</h4><p>{a.about}</p></section>}
        {around.length > 0 && (
          <section class="walk-around"><h4 id="walk-around">Also said there</h4>
            <ul aria-labelledby="walk-around">{around.map((l) => <li key={l.id}><b>{l.who}</b> {l.words}</li>)}</ul>
          </section>
        )}
        {!fresh && !s.did && <p class="walk-did"><Icon name="check" size={14} />Read already</p>}
        <Became s={s} />
      </Body>
      {!s.did && (offersAnswer(it) || a.phase !== "idle" || fresh) && (
        <div class="walk-answers">
          <InboxPicks it={it} who={v.who} fresh={fresh} says follow={answering} back={focusCard} />
          <InboxAccess it={it} fresh={fresh} />
          <InboxAppAsk it={it} fresh={fresh} />
          <InboxAnswer it={it} who={v.who} fresh={fresh} follow={answering} back={focusCard} />
        </div>
      )}
    </Shell>
  );
}

function Asked({ s, a }: { s: Stop; a: EveryoneAsk }) {
  const { by, line, title, where, when, more } = askWords(a);
  return (
    <Shell label={`${placeWords(walk.peek())}. ${by} ${line}: ${title}. ${[...more, where, when].join(". ")}.`}>
      <header class="walk-who">
        <span aria-hidden="true">{a.rule ? <Tile icon="zap" size={40} /> : <Avatar name={a.by} size={40} />}</span>
        <div class="walk-by"><span class="walk-line"><b>{by}</b> {line}</span><h3 class="walk-title">{title}</h3></div>
      </header>
      <Body k={title}>
        <p class="walk-facts">{more.map((m) => <Fact key={m} icon="cal">{m}</Fact>)}<Fact icon="folder">{where}</Fact><Fact icon="clock">{when}</Fact></p>
        <Became s={s} />
      </Body>
      {!s.did && <div class="walk-answers">
        {a.kind === "poll" ? <Picks a={a} question={a.poll.poll.question} follow={answering} /> : a.kind === "invite" ? <Coming a={a} follow={answering} /> : a.kind === "times" ? <Times a={a} times={a.times.times} follow={answering} />
          : <div class="inbox-answers"><Button size="sm" label={`Write how it went: ${title}`} onClick={() => { closeWalk(); void openAsk(a); }}>Write…</Button></div>}
      </div>}
    </Shell>
  );
}

/** The task or the place went while its card was in front. */
function Gone() {
  return <Shell label="This is no longer in your inbox"><div class="walk-state"><Empty icon="info" title="This is no longer in your inbox" sub="It was taken away, or you can no longer see where it is." /></div></Shell>;
}

function Keys() {
  return (
    <section class="walk-card walk-keys" tabIndex={-1} data-walk-front="" aria-label="Keys">
      <h3 class="walk-title">Keys</h3>
      <dl>{KEYS.map(([does, caps]) => <div key={does}><dt>{does}</dt><dd>{caps.map((k) => <Kbd key={k}>{k}</Kbd>)}</dd></div>)}</dl>
    </section>
  );
}

/** What was done, as it stands: something taken back is not in it, and what was skipped is said. */
function End() {
  const sum = sumWords(walk.value), left = leftNow.value, asks = needsCount(agentInbox.value);
  return (
    <section class="walk-card walk-end" tabIndex={-1} data-walk-front="" aria-label={`You are at the end. ${sum ? `${sum}. ` : ""}${left ? `${left} still unread.` : ""}`}>
      <span class="walk-tick" data-left={left ? "" : undefined} aria-hidden="true"><Icon name={left ? "clock" : "check"} size={26} /></span>
      <h3 class="walk-title">{left ? "You are at the end" : "That is everything"}</h3>
      <p class="walk-sum num">{sum ? `${sum}.` : "Nothing was changed."}</p>
      {left > 0 && <p class="walk-left">{left === 1 ? "1 is still unread." : `${left} are still unread.`}</p>}
      {asks > 0 && <p class="walk-left">{asks === 1 ? "An agent waits for your review." : `${asks} requests from agents wait for your review.`} <Button size="sm" onClick={() => { closeWalk(); openAgentsInbox(); }}>See agents</Button></p>}
    </section>
  );
}
function EndActions() {
  const left = leftNow.value;
  return (
    <>
      <span class="walk-move">
        <IconButton icon="left" label="Go back" shortcut="ArrowLeft" onClick={() => skip(-1)} />
        {undoable.value.length > 0 && <Button kind="ghost" icon="undo" shortcut="U" onClick={() => void undoWalk()}>Undo</Button>}
      </span>
      {left > 0 && <Button onClick={goAgain}>{left === 1 ? "Go to the one left" : `Go through the ${left} left`}</Button>}
      <Button kind="primary" onClick={closeWalk}>Close</Button>
    </>
  );
}
