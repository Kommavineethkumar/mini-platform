// The sheet at the window's right edge for a shared item's discussion (docs/design/collaboration-framework.md, "Discussions"): its
// messages, writing one, resolving it, handing the item to a teammate, and the list of a workspace's discussions. What comes of a
// comment (a decision, a task) is ItemOutcomes.tsx, a question with answers is ItemQuestion.tsx, asking
// people for a look is ItemLook.tsx. Loaded when first opened. It is no modal: the app beside it stays in view and in use, and Escape closes it. Message text is drawn as
// text, with mentions, links to items and web addresses picked out of it; nothing in a message is ever markup.
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AppIcon, Avatar, Button, Empty, ErrorNote, Icon, IconButton, ListRow, Radio, Segmented, StatePanel, ago, markWords, useExit, useFocusScope, useOverlayHold, useScrollEdges, SETTLE_SM, personActed, settle, useMakesRoom, useSettle } from "@mini/kit";
import { segments, type Person } from "@mini/sdk/conversations";
import type { Message } from "@mini/types";
import { SaidWhenSettled } from "../pages/common/said";
import { api } from "../api/client";
import { itemLinkParts } from "@mini/types/itemLink";
import type { SharedTo } from "@mini/types/sharedItem";
import { announce } from "../state/announce";
import { decidedIn, decidedPlaces, loadDecided, openDecided, type DecidedPlace } from "../state/decidedStore";
import { closeDiscussions, discussionSheet, entryOf, indexOf, loadIndex, openDiscussion, openItemOf, readSeq, titleOf, yoursIn, type DiscussionSheet } from "../state/itemDiscussions";
import { decidedRows, doneWords, listRows, unreadIn, withWords, type DecidedRow, type Decision, type DiscussedItem, type DiscussionEntry, type ListFilter, type TaskFrom, resolvedWords } from "../state/itemDiscussionsLogic";
import { askedOf, parseQuestion } from "../state/itemQuestionLogic";
import { askDraft, followPicks, keepAsk, lookOn, lookToAnswer, picks, questionsIn } from "../state/itemQuestions";
import { draftOf, followThread, handOver, keepDraft, loadOlder, mark, nameFor, newClientId, openThread, reach, refOf, sendComment, thread, type Draft, type Thread } from "../state/itemThread";
import { HANDOVER_SUBJECT, continuesRun, linkParts, saidAt, viaWords, withInstead, withLinks, withMention } from "../state/itemThreadLogic";
import { CORE } from "../state/layout";
import { openUrl } from "../state/openUrl";
import { viewsOnShow } from "../state/sharedItems";
import { appById, connection, toast } from "../state/store";
import { agoWords } from "../state/teamActivityLogic";
import "./teamSheet.css";
import { ItemLinkChip } from "./ItemLinkChip";
import { CommentMenu, DecidedList, Decisions, TaskForm, TasksMade, commentName, placeOf } from "./ItemOutcomes";
import { AskMenu, LookForm, LookLine, type LookAsk } from "./ItemLook";
import { AskForm, QuestionCard, WaitingQuestion } from "./ItemQuestion";
import { useFirstNew } from "../pages/common/firstNew";
import { STOPS_FROM, useRowStops } from "../pages/common/rowStops";
import { LookOnly } from "./LookOnly";
import { useMentions, usePeople } from "./MentionList";
import { CoverInstead, StatusHint } from "./StatusHint";
import { useSomeBlind, useWhoReaches } from "./useWhoLooks";
import { TellMe } from "./TellMe";
import { WaitingComments } from "./WaitingComments";
import { nobodyIn } from "../state/teamSize";
import { openWord, wordsIn } from "../state/teamWordsStore";
import { isAway, waitingAt } from "../state/waitingComments";
import "./itemDiscussion.css";

/** What takes the keyboard first: the message box, the search for a person, the list's first row. */
const FIRST = ["textarea:not([disabled])", 'input[type="search"]', ".idisc-list .mini-lr", "button"];
const appName = (id: string): string => appById.value.get(id)?.manifest.name ?? "an app that is not here";
/** The same for a list that has polls in it, which are Mini's own. */
const decidedApp = (id: string): string => (id === CORE ? "Poll" : appName(id));

export function ItemDiscussion() {
  const s = discussionSheet.value;
  if (!s) return null;
  // One sheet for as long as something is shown, so going from the list to an item does not slide it out and in.
  return <SheetFrame s={s} />;
}

function SheetFrame({ s }: { s: DiscussionSheet }) {
  const box = useRef<HTMLElement>(null);
  const id = useId();
  const label = s.mode === "list" ? "Discussions" : titleOf(s.item) || "Discussion";
  // The list, an item from it, another item: the sheet stays and what it holds settles.
  const view = useRef<HTMLDivElement>(null);
  useSettle(view, s.mode === "list" ? "" : refOf(s.item), SETTLE_SM);
  // The mention list answers Escape first (Composer), and so do the forms in the composer's place.
  useFocusScope(box, { onEscape: closeDiscussions, canEscape: () => !box.current?.querySelector('[role="combobox"][aria-expanded="true"]') && !document.activeElement?.closest(".idisc-task"), trap: false, first: FIRST });
  useOverlayHold("sheet");
  useExit(box);
  return (
    <aside ref={box} tabIndex={-1} role="dialog" aria-labelledby={id} class="mini-sheet idisc">
      <div ref={view} class="idisc-view">
        {s.mode === "list" ? <List s={s} titleId={id} title={label} /> : <Item key={refOf(s.item)} s={s} titleId={id} title={label} />}
      </div>
    </aside>
  );
}

function Head({ titleId, title, sub, back, children }: { titleId: string; title: string; sub?: ComponentChildren; back?: () => void; children?: ComponentChildren }) {
  return (
    <div class="dh">
      {back && <IconButton icon="left" label="All discussions" onClick={back} />}
      <div class="idisc-name">
        <h2 class="tt" id={titleId}>{title}</h2>
        {sub && <div class="st">{sub}</div>}
        {children}
      </div>
      <IconButton icon="x" label="Close" onClick={closeDiscussions} />
    </div>
  );
}

// ---------------------------------------------------------------- one item

function Item({ s, titleId, title }: { s: Extract<DiscussionSheet, { mode: "item" }>; titleId: string; title: string }) {
  const item = s.item, ref = refOf(item);
  const [hand, setHand] = useState(!!s.hand);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [task, setTask] = useState<Message | null>(null);
  /** The form in the composer's place that asks something: a question of one's own, or for a look. */
  const [asking, setAsking] = useState<"question" | LookAsk | null>(s.look ? { people: [] } : null);
  // The comment a decision was pressed for: a new object each time, so pressing it again goes there again.
  const [lit, setLit] = useState<{ id: string } | null>(null);
  /** The box to write in comes back after a task's form, and the keyboard goes to the comment instead. */
  const toComment = useRef(false);
  const handButton = useRef<HTMLDivElement>(null);
  useEffect(() => { const stop = followThread(); void openThread(item); return stop; }, [ref]);
  useEffect(() => followPicks(item.scope), [item.scope.key]);
  // Asked again for the same item, from its menu or its app: go to the hand-over, or back to writing.
  // Somebody to mention goes into the comment being written, once for each time it was asked.
  const [put, setPut] = useState(0);
  useEffect(() => {
    setHand(!!s.hand);
    if (s.hand || s.mention || s.look || s.answer) { setTask(null); setAsking(s.look ? { people: [] } : null); }
    if (s.mention) write([{ address: `user:${s.mention.id}`, name: s.mention.name }]);
  }, [s]);
  /** Back to the composer, with these people in the comment being written. Nothing goes before Send. `words`: for a comment with nothing in it yet. */
  const write = (people: readonly Person[], words = "") => {
    setTask(null); setHand(false); setAsking(null);
    const was = draftOf(ref), draft = people.reduce(withMention, was);
    keepDraft(ref, was.text ? draft : { ...draft, text: draft.text + words });
    toComment.current = false;
    setPut((n) => n + 1);
  };

  const t = thread.value?.ref === ref ? thread.value : null;
  const entry = entryOf(item), me = item.scope.self?.id;
  const app = appName(item.appId);
  const onShow = viewsOnShow.value.some((v) => refOf(v) === ref);
  // Without a connection and never looked at here: there is a place to write, and nothing else can be done with it.
  const unread = !!t?.away && !t.messages.length;
  const canWrite = t?.status === "ready" && t.canWrite, canAct = canWrite && !unread, nobody = nobodyIn(item.scope);
  const act = async (kind: "resolve" | "reopen" | "done") => {
    if (!t) return;
    setBusy(true); setFailed(null);
    const why = await mark({ ...t, item: { ...item, title: titleOf(item) } }, kind);
    setBusy(false);
    if (why) setFailed(why); else announce(kind === "resolve" ? "Resolved." : kind === "reopen" ? "Open again." : "Done.");
  };
  const goTo = async (d: Pick<Message, "id" | "seq">) => {
    setFailed(null);
    if (await reach(ref, d)) setLit({ id: d.id }); else setFailed("Mini could not go back to that comment. Check the connection and press it again.");
  };
  // Opened to answer, or to ask again: both begin with the look there is, once it is known. Once for each time it was asked.
  const begun = useRef<typeof s | null>(null), on = t?.status === "ready" && begun.current !== s && (s.answer || s.look) ? t : null;
  const toAnswer = on && s.answer ? lookToAnswer(on, Date.now()) : null, before = on && s.look && picks.value?.scope.key === item.scope.key && picks.value.status !== "loading" ? { look: lookOn(on, Date.now()) } : null;
  useEffect(() => { if (toAnswer) { begun.current = s; void goTo(toAnswer); } }, [toAnswer?.id, s]);
  useEffect(() => {
    if (!before || !t) return;
    begun.current = s;
    const { look } = before;
    if (look?.m.from === `user:${me}`) setAsking({ people: askedOf(look.m).map((id) => ({ address: `user:${id}`, name: nameOf(t, `user:${id}`) })), instead: look });
  }, [!before, s]);
  const closeTask = () => {
    const id = task?.id;
    toComment.current = true;
    setTask(null);
    requestAnimationFrame(() => [...document.querySelectorAll<HTMLElement>(".idisc-msg")].find((x) => x.dataset.id === id)?.querySelector<HTMLElement>(".idisc-more")?.focus());
  };
  const asked = () => { toComment.current = false; setAsking(null); };
  // An app with its own place to talk opened this only to hand its item over: with nothing said here, there is nothing to go back to.
  const onlyHand = !!t && !t.messages.length && viewsOnShow.value.some((v) => refOf(v) === ref && v.discussion === "handOver");
  const closeHand = () => { setHand(false); requestAnimationFrame(() => handButton.current?.querySelector<HTMLElement>("button")?.focus()); };

  // What a press here changed about the item (who has it, that it is resolved) comes in under its name, and the comments make room.
  const facts = useRef<HTMLDivElement>(null);
  useMakesRoom(facts, [entry?.with && `with ${entry.with.to.id}`, entry?.resolved && "resolved"].filter(Boolean).join(" "));
  // Handing over, or making a task, takes the place of writing, at the foot, and gives it back.
  const foot = useRef<HTMLDivElement>(null);
  useMakesRoom(foot, task ? `task ${task.id}` : hand ? "hand" : asking === "question" ? "ask" : asking ? "look" : "write");

  return (
    <>
      <Head titleId={titleId} title={title} sub={app} back={s.back ? () => { discussionSheet.value = { mode: "list", scope: item.scope }; } : undefined}>
        <div ref={facts}>
        {entry?.with && <div class="idisc-with"><Icon name="users" size={13} /><span>{withWords(entry.with, me)}</span></div>}
        {entry && doneWords(entry, me) && <div class="idisc-with"><Icon name="check" size={13} /><span>{doneWords(entry, me)}</span></div>}
        {entry?.resolved && <div class="idisc-with"><Icon name="check" size={13} /><span>{resolvedWords(entry.resolved, me)}</span></div>}
        </div>
        <div class="idisc-acts" ref={handButton}>
          {canAct && !hand && !nobody && <Button size="sm" icon="users" onClick={() => { setTask(null); setAsking(null); setHand(true); }}>Hand to a teammate…</Button>}
          {canAct && entry?.with && (entry.with.to.id === me || entry.with.by.id === me) && <Button size="sm" disabled={busy} onClick={() => void act("done")} label={entry.with.to.id === me ? "Done, it is no longer with you" : `Take back from ${entry.with.to.name}`}>{entry.with.to.id === me ? "Done" : "Take back"}</Button>}
          {canWrite && t.conversation && entry && <Button size="sm" disabled={busy} onClick={() => void act(entry.resolved ? "reopen" : "resolve")}>{entry.resolved ? "Reopen" : "Resolve"}</Button>}
          {t?.status === "ready" && !unread && !nobody && <TellMe item={item} />}
          {!onShow && appById.value.get(item.appId)?.enabled && <Button size="sm" onClick={() => { openItemOf(item, item.scope); }}>{`Open in ${app}`}</Button>}
        </div>
      </Head>
      {failed && <div class="idisc-note"><ErrorNote error={failed} /></div>}
      {t?.status === "ready" && <WaitingQuestion t={t} nameOf={(a) => nameOf(t, a)} onGo={(m) => void goTo(m)} />}
      {t?.status === "ready" && <LookLine t={t} nameOf={(a) => nameOf(t, a)} onGo={(a) => void goTo(a.m)} onAgain={(ask) => { setTask(null); setHand(false); setAsking(ask); }} onRemind={(people) => write(people, "Can you take a look?")} />}
      {t && entry?.decided && <Decisions t={t} decided={entry.decided} nameOf={(a) => nameOf(t, a)} onGo={(d) => void goTo(d)} />}
      <Body t={t} item={item} hand={hand && !task} decided={entry?.decided} tasks={entry?.tasks} lit={lit} onLeft={() => setLit(null)} onTask={(m) => { setHand(false); setAsking(null); setTask(m); }} onWrite={write} />
      <WaitingComments list={waitingAt(ref)} onEdit={canWrite && !task && !hand && !asking ? () => setPut((n) => n + 1) : undefined} />
      <div ref={foot} class="idisc-end">{t?.status === "ready" && (t.canWrite
        ? task ? <TaskForm key={task.id} t={t} item={item} title={title} m={task} nameOf={(a) => nameOf(t, a)} onDone={closeTask} /> : hand ? <Hand key={`${s.to?.id ?? ""} ${s.note ?? ""}`} t={t} item={item} to={s.to} begun={s.note} onDone={closeHand} onCancel={onlyHand ? closeDiscussions : closeHand} />
          : asking === "question" ? <AskForm key={ref} t={t} title={titleOf(item) || item.title} onDone={asked} />
            : asking ? <LookForm key={`${ref} ${asking.instead?.m.id ?? ""}`} t={t} item={item} title={titleOf(item) || item.title} ask={asking} onDone={asked} />
              : <Composer key={ref} t={t} item={item} still={toComment.current} put={put} asks={!unread} onAsk={() => setAsking("question")} onLook={() => setAsking({ people: [] })} />
        : !unread && <LookOnly scope={item.scope} item={title} class="idisc-foot">You can read this discussion but not write in it.</LookOnly>)}</div>
    </>
  );
}

/** What the log is told of what comes of its comments. */
interface Outcomes { decided?: readonly Decision[]; tasks?: readonly TaskFrom[]; lit: { id: string } | null; onLeft: () => void; onTask: (m: Message) => void; /** Write a comment that mentions these people. */ onWrite: (people: readonly Person[]) => void }

function Body({ t, item, hand, ...out }: { t: Thread | null; item: DiscussedItem; hand: boolean } & Outcomes) {
  const again = () => void openThread(item);
  if (!t || t.status === "loading" || t.reading && t.away && !t.messages.length) return <div class="db"><StatePanel kind="loading" title="Loading the discussion" rows={4} /></div>;
  if (t.status === "outside") return <div class="db"><Empty icon="chat" title="You are not in this discussion yet" sub="You can read it once a teammate mentions you here." /></div>;
  const off = isAway(item.scope);
  if (t.status === "failed" || t.away && !t.messages.length && !off) return <div class="db"><StatePanel kind="error" title="Mini cannot load this discussion" message={t.error} action={{ label: "Try again", onClick: again }} /></div>;
  if (t.away && !t.messages.length) return <div class="db"><StatePanel kind="offline" title="You are offline" message={`The comments show when you are online again.${t.canWrite ? " What you write here goes out then." : ""}`} /></div>;
  if (!t.messages.length) return <div class="db"><Empty icon="chat" title={hand ? "No discussion yet" : "No comments yet"} sub={hand ? "The note you hand this over with starts it." : "Say something about this, or mention a teammate with @."} /></div>;
  return <Log t={t} again={again} {...out} />;
}

/** Close enough to the foot to count as being there. */
const NEAR = 48;

function Log({ t, again, decided, tasks, lit, onLeft, onTask, onWrite }: { t: Thread; again: () => void } & Outcomes) {
  const box = useRef<HTMLDivElement>(null);
  const atFoot = useRef(true);
  const [older, setOlder] = useState<"" | "busy" | "failed">("");
  const [below, setBelow] = useState(false);
  const last = t.messages.at(-1)?.seq, first = t.messages[0]?.seq;
  const seen = useRef(first), height = useRef(0);
  const now = Date.now();
  useScrollEdges(box);
  const toFoot = () => { const el = box.current; if (el) { el.scrollTop = el.scrollHeight; atFoot.current = true; setBelow(false); } };
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // Older messages came in above: what was being read stays where it is.
    if (seen.current !== undefined && first !== undefined && first < seen.current) el.scrollTop += el.scrollHeight - height.current;
    seen.current = first;
    height.current = el.scrollHeight;
  }, [first, last]);
  const msgs = useRef<HTMLOListElement>(null), drawn = useRef(false);
  useLayoutEffect(() => {
    const mine = t.messages.at(-1)?.from === `user:${t.item.scope.self?.id}`;
    if (atFoot.current || mine) toFoot(); else setBelow(true);
    // What you just sent settles into its place; what somebody else writes is simply there.
    const sent = msgs.current?.lastElementChild;
    if (drawn.current && mine && sent && personActed()) settle(sent as HTMLElement, SETTLE_SM);
    drawn.current = true;
  }, [last]);
  // A decision was pressed: its comment, in the middle and with the keyboard on it.
  useLayoutEffect(() => {
    const el = lit && [...box.current?.querySelectorAll<HTMLElement>(".idisc-msg") ?? []].find((x) => x.dataset.id === lit.id);
    if (!el) return;
    atFoot.current = false;
    el.scrollIntoView?.({ block: "center" });
    el.focus({ preventScroll: true });
  }, [lit]);
  // One menu button is a stop for Tab: the one used last, else the newest comment's. Up and Down go to the others.
  const [stop, setStop] = useState<string | null>(null);
  const stopAt = t.messages.some((m) => m.id === stop) ? stop : t.messages.at(-1)?.id;
  const onKey = (e: KeyboardEvent) => {
    const on = e.target as HTMLElement;
    if (!on.classList.contains("idisc-more") || !["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
    const all = [...box.current?.querySelectorAll<HTMLElement>(".idisc-more") ?? []], i = all.indexOf(on);
    const to = all[e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : i + (e.key === "ArrowUp" ? -1 : 1)];
    e.preventDefault();
    to?.focus();
  };
  // Comments from before are not news: the log says nothing of them as they come in, only how many there are.
  const [quiet, setQuiet] = useState(false);
  const loud = useRef<ReturnType<typeof setTimeout>>();
  // None are left to ask for, so the button goes: the comments themselves, which scroll, have the keyboard then.
  const asked = useRef(false);
  useLayoutEffect(() => {
    if (t.more || !asked.current) return;
    asked.current = false;
    const on = document.activeElement;
    if (!on || on === document.body) box.current?.focus({ preventScroll: true });
  }, [t.more]);
  useEffect(() => () => clearTimeout(loud.current), []);
  const more = async () => {
    const had = t.messages.length;
    clearTimeout(loud.current);
    asked.current = !!document.activeElement?.closest(".idisc-old");
    setOlder("busy"); setQuiet(true);
    try {
      await loadOlder();
      setOlder("");
      const now = thread.peek(), came = now?.ref === t.ref ? now.messages.length - had : 0;
      if (came > 0) announce(`${came} older ${came === 1 ? "comment" : "comments"} above.${now?.more ? "" : " That is all of them."}`);
    } catch { setOlder("failed"); }
    loud.current = setTimeout(() => setQuiet(false), 300);
  };
  return (
    <div class="idisc-log">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long comments scroll, so the keyboard must reach them */}
      <div class="db" ref={box} tabIndex={0} role="log" aria-live={quiet ? "off" : undefined} aria-label="Comments" onScroll={(e) => {
        const el = e.currentTarget;
        atFoot.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR;
        if (atFoot.current && below) setBelow(false);
      }}>
        {isAway(t.item.scope) ? <div class="sheet-old" role="status"><span>You are offline. New comments show when you are online again.</span></div> : t.error && <div class="sheet-old" role="status"><span>{`This may not be up to date. ${t.error}`}</span><Button size="sm" onClick={again}>Try again</Button></div>}
        {t.more && <div class="idisc-old">
          {older === "failed" && <span class="idisc-quiet" role="alert">Older comments did not load.</span>}
          <Button size="sm" kind="ghost" busy={older === "busy"} disabled={older === "busy"} onClick={() => void more()}>{older === "failed" ? "Try again" : "Show older comments"}</Button>
        </div>}
        <ol ref={msgs} class="idisc-msgs" onKeyDown={onKey}>
          {t.messages.map((m, i) => <Comment key={m.id} m={m} run={continuesRun(t.messages[i - 1], m)} t={t} now={now} decided={decided} tasks={tasks}
            lit={lit?.id === m.id} stop={stopAt === m.id} onStop={setStop} onLeft={onLeft} onTask={onTask} onWrite={onWrite} />)}
        </ol>
      </div>
      {below && <Button class="idisc-new" size="sm" icon="down" onClick={toFoot}>New comments</Button>}
    </div>
  );
}

/** Whoever cannot be named here has left, or is still being looked up. */
const nameOf = (t: Thread, address: string): string => (address === `user:${t.item.scope.self?.id}` ? t.item.scope.self?.name : undefined) || nameFor(t.names, address) || "Someone";

function Comment({ m, run, t, now, decided, tasks, lit, stop, onStop, onLeft, onTask, onWrite }: {
  m: Message; run: boolean; t: Thread; now: number; decided: Outcomes["decided"]; tasks: Outcomes["tasks"]; lit: boolean; stop: boolean; onStop: (id: string) => void; onLeft: () => void; onTask: (m: Message) => void; onWrite: Outcomes["onWrite"];
}) {
  const who = nameOf(t, m.from), via = viaWords(m.via), q = parseQuestion(m);
  const own = decided?.find((d) => d.id === m.id), made = tasks?.filter((x) => x.id === m.id);
  return (
    <li class="idisc-msg" data-id={m.id} data-run={run ? "" : undefined} data-lit={lit ? "" : undefined} tabIndex={lit ? -1 : undefined}
      onBlur={lit ? (e) => { if (e.target === e.currentTarget) onLeft(); } : undefined} onFocusCapture={(e) => { if ((e.target as HTMLElement).classList.contains("idisc-more")) onStop(m.id); }}>
      <span class="idisc-face">{!run && <Avatar name={who} size={24} />}</span>
      <div class="idisc-said">
        {run ? <span class="sr-only">{`${who}, ${saidAt(m.at, now)}`}</span> : <div class="idisc-meta"><span class="idisc-who">{who}</span>{via && <span class="idisc-via">via {via}</span>}<time dateTime={new Date(m.at).toISOString()}>{saidAt(m.at, now)}</time>{m.subject === HANDOVER_SUBJECT && <span>handed this over</span>}{q && <span>asks</span>}</div>}
        {q ? <QuestionCard m={m} q={q} t={t} decided={!!own} nameOf={(a) => nameOf(t, a)} onWrite={onWrite}><Words body={q.text} t={t} /></QuestionCard> : <p class="idisc-text"><Words body={m.body} t={t} /></p>}
        {own ? <div class="idisc-made"><Icon name="check" size={13} /><span>Decided</span></div>
          : decided?.some((d) => d.was?.id === m.id) && <div class="idisc-made"><span>Replaced by a newer decision</span></div>}
        {made?.length ? <TasksMade tasks={made} t={t} from={commentName(m, who, (a) => nameOf(t, a))} /> : null}
      </div>
      {t.canWrite && <CommentMenu m={m} t={t} decided={own} others={decided?.filter((d) => d.id !== m.id) ?? []} who={who} stop={stop} nameOf={(a) => nameOf(t, a)} onTask={onTask} />}
    </li>
  );
}

function Words({ body, t }: { body: string; t: Thread }) {
  const words = wordsIn(t.item.scope), seen = new Set<string>();
  return (
    <>
      {segments(body).map((s, i) => ("mention" in s
        ? <span key={i} class="idisc-at" data-me={s.mention === `user:${t.item.scope.self?.id}` ? "" : undefined}>@{nameOf(t, s.mention)}</span>
        : itemLinkParts(s.text).map((l, k) => ("link" in l
          ? <ItemLinkChip key={`${i}.${k}`} link={l.link} raw={l.raw} />
          : linkParts(l.text).map((p, j) => ("url" in p
            ? <a key={`${i}.${k}.${j}`} href={p.url} rel="noopener noreferrer" onClick={(e) => { e.preventDefault(); openUrl(p.url); }}>{p.url}</a>
            : <Fragment key={`${i}.${k}.${j}`}>{markWords(p.text, words, openWord, seen)}</Fragment>))))))}
    </>
  );
}

// ---------------------------------------------------------------- writing

function Composer({ t, item, still, put, asks, onAsk, onLook }: { t: Thread; item: DiscussedItem; still: boolean; /** Counts up when the draft was changed from outside. */ put: number; /** Something can be asked from here. */ asks: boolean; onAsk: () => void; onLook: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(t.ref));
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const change = (d: Draft) => { setDraft(d); keepDraft(t.ref, d); };
  const at = useMentions({ t, item, field, words: draft, change }), blind = useSomeBlind(item);

  // The box comes once the discussion has loaded: the keyboard goes to it from wherever the opening sheet had to put it, never
  // out of the app beside it.
  useEffect(() => {
    const on = document.activeElement;
    if (still) return;
    if (!on || on === document.body || (on.closest(".idisc") && !on.matches("input, textarea"))) {
      field.current?.focus({ preventScroll: true });
      field.current?.setSelectionRange(draft.text.length, draft.text.length);
    }
  }, []);
  const drawn = useRef(put);
  useEffect(() => {
    if (drawn.current === put) return;
    drawn.current = put;
    const d = draftOf(t.ref);
    at.caret.current = d.text.length;
    setDraft(d);
    field.current?.focus({ preventScroll: true });
  }, [put]);
  const send = async () => {
    if (sending || !draft.text.trim()) return;
    setSending(true); setFailed(null); at.close();
    const r = await sendComment({ ...t, item: { ...item, title: titleOf(item) || item.title } }, draft);
    setSending(false);
    if (!r.ok) { setDraft(draftOf(t.ref)); setFailed(r.message); } else setDraft({ text: "", picked: [] });
    if (r.ok && r.warning) toast(r.warning, { icon: "warn" });
    if (r.later) announce("Not sent yet. It goes out when you are online.");
    field.current?.focus();
  };
  // What is written already is the question. One begun before is kept, and so is the comment then.
  const toQuestion = () => {
    if (!askDraft(t.ref) && draft.text.trim()) { keepAsk(t.ref, { text: draft.text, people: draft.picked, items: draft.items, answers: ["", ""], several: false }); keepDraft(t.ref, { text: "", picked: [] }); }
    onAsk();
  };
  const onKey = (e: KeyboardEvent) => {
    // Enter that ends a composition writes the word, it does not send.
    if (e.isComposing || e.keyCode === 229) return;
    if (at.key(e)) return;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) { e.preventDefault(); void send(); }
  };

  return (
    <form class="idisc-foot" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {failed && <div class="idisc-failed"><ErrorNote error={`Not sent. ${failed}`} /><Button size="sm" onClick={() => void send()}>Try again</Button></div>}
      <div class="idisc-write">
        {at.list}
        <textarea ref={field} class="inp" rows={2} aria-label="Comment" placeholder="Comment. Type @ for a teammate, # for a team item." value={draft.text} readOnly={sending}
          onInput={(e) => { change({ ...draft, text: e.currentTarget.value }); at.look(e.currentTarget); }} onKeyDown={onKey} {...at.field} />
      </div>
      <StatusHint scope={item.scope} item={item} people={at.named.map((p) => ({ id: p.address.slice(5), name: p.name }))} />
      <CoverInstead scope={item.scope} people={at.named} does="Write to" disabled={sending} onChoose={(cover, was) => { change(withInstead(draft, was, cover)); field.current?.focus(); }} />
      {blind && <p class="idisc-quiet">{`Everyone in ${placeOf(t)} can read what is said here, also those who do not see this record.`}</p>}
      <div class="idisc-send">
        {asks && !nobodyIn(item.scope) && <AskMenu disabled={sending} onLook={onLook} onQuestion={toQuestion} />}
        <Button type="submit" kind="primary" size="sm" busy={sending} disabled={sending || !draft.text.trim()}>Send</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- handing it over

const PEOPLE_SHOWN = 8;

function Hand({ t, item, to, begun, onDone, onCancel }: { t: Thread; item: DiscussedItem; /** Whom its app has on it: chosen already once the team knows them. */ to?: SharedTo; /** What its app begins the note with. */ begun?: string; onDone: () => void; onCancel: () => void }) {
  const [q, setQ] = useState("");
  const [chosen, setWho] = useState<Person | null>(null);
  const [note, setNote] = useState<Draft>({ text: begun ?? "", picked: [] });
  const noteField = useRef<HTMLTextAreaElement>(null);
  const at = useMentions({ t, item, field: noteField, words: note, change: setNote, only: "#" });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const clientId = useRef({ words: "", id: "" });
  const id = useId();
  const found = usePeople(item, q), { looks, blind } = useWhoReaches(item);
  // Nobody is handed what they cannot open, also where that was read only after they were chosen.
  const who = chosen && !blind.has(chosen.address.slice(5)) ? chosen : null;
  // The name shown is the team's, never the app's: an id nobody here has, or somebody else's name, chooses nobody.
  const known = usePeople(item, to ? to.name : null).people.find((p) => p.address === `user:${to?.id}`);
  useEffect(() => { if (known) { setWho((w) => w ?? known); if (document.activeElement === search.current && !search.current?.value) noteField.current?.focus(); } }, [known?.address]);
  // The person picked stays in the list while another name is looked for, so the choice is always in view.
  const people = who && !found.people.some((p) => p.address === who.address) ? [who, ...found.people] : found.people;
  // The people come a moment after the press that opened this: they fade in, and the form grows up to hold them. Not while a name is typed.
  const pick = useRef<HTMLDivElement>(null);
  useMakesRoom(pick, people.length ? "people" : "");
  useEffect(() => { search.current?.focus(); }, []);
  const go = async () => {
    if (!who || busy) return;
    setBusy(true); setFailed(null);
    // The same person and note again is the same message: a retry never tells them twice.
    const said = withLinks(note.text, note.items), words = `${who.address} ${said}`;
    if (clientId.current.words !== words) clientId.current = { words, id: newClientId() };
    const r = await handOver({ ...t, item: { ...item, title: titleOf(item) || item.title } }, { id: who.address.slice(5), name: who.name }, said, clientId.current.id);
    setBusy(false);
    if (!r.ok) { setFailed(r.message); return; }
    if (r.warning) toast(r.warning, { icon: "warn" }); else announce(`Handed to ${who.name}.`);
    onDone();
  };
  const none = found.status === "failed" ? "Mini cannot look people up right now. Check the connection and type the name again." : found.status === "ready" ? "No one found." : "Looking for people";
  return (
    <form class="idisc-foot idisc-hand idisc-task" aria-labelledby={`${id}-t`} onSubmit={(e) => { e.preventDefault(); void go(); }}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
      <h3 id={`${id}-t`}>Hand to a teammate</h3>
      <input ref={search} class="inp" type="search" aria-label="Find a person" placeholder="Name or email" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
      <SaidWhenSettled text={!found.people.length ? none : q.trim() && found.status === "ready" ? `${found.people.length} found` : ""} />
      <div ref={pick} class="idisc-pick" role="radiogroup" aria-label="People" aria-busy={found.status === "busy"}>
        {people.slice(0, PEOPLE_SHOWN).map((p) => <Radio key={p.address} name={`${id}-who`} checked={who?.address === p.address} onChange={() => setWho(p)} label={p.name} disabled={blind.has(p.address.slice(5))} {...(blind.has(p.address.slice(5)) ? { sub: "Cannot see this, so cannot be handed it" } : looks.has(p.address.slice(5)) ? { sub: "Can only look here, so cannot say when it is done" } : {})} />)}
        {!people.length && <p class="idisc-quiet">{none}</p>}
        {people.length > PEOPLE_SHOWN && <p class="idisc-quiet">Type a name to find someone else.</p>}
      </div>
      <StatusHint scope={item.scope} item={item} people={who ? [{ id: who.address.slice(5), name: who.name }] : []} />
      <CoverInstead scope={item.scope} people={who ? [who] : []} not={blind} does="Hand it to" disabled={busy} onChoose={(cover) => { setWho(cover); noteField.current?.focus(); }} />
      <div class="idisc-write">
        {at.list}
        <textarea ref={noteField} class="inp" rows={begun ? 4 : 2} aria-label="Note" placeholder="Add a note (optional)" value={note.text}
          onInput={(e) => { setNote({ ...note, text: e.currentTarget.value }); at.look(e.currentTarget); }} onKeyDown={(e) => { if (!e.isComposing && e.keyCode !== 229) at.key(e); }} {...at.field} />
      </div>
      {failed && <ErrorNote error={`Not handed over. ${failed}`} />}
      <p class="idisc-quiet">{who ? `${who.name} gets a notification, and everyone here sees it is with them.` : "They get a notification, and everyone here sees who it is with."}</p>
      <div class="idisc-send">
        <Button size="sm" onClick={onCancel}>Cancel</Button>
        <Button type="submit" kind="primary" size="sm" busy={busy} disabled={busy || !who}>Hand over</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- the list

const ROWS_SHOWN = 30;
const ROWS = ".team-list > li";

function List({ s, titleId, title }: { s: Extract<DiscussionSheet, { mode: "list" }>; titleId: string; title: string }) {
  const [filter, setFilter] = useState<ListFilter | "yours" | "decided">("open");
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useScrollEdges(box);
  useEffect(() => followPicks(s.scope), [s.scope.key]);
  const index = indexOf(s.scope), me = s.scope.self?.id;
  const yours = yoursIn(s.scope);
  const rows = !index || filter === "decided" ? [] : filter === "yours" ? yours.rows : listRows(index.entries.values(), filter, me);
  // What was marked in a comment, and what meetings and polls came to (decidedStore.ts), as one list.
  useEffect(() => void loadDecided(s.scope), [s.scope.key]);
  const said = decidedIn(s.scope), places = useMemo(() => decidedPlaces(said?.things ?? []), [said?.things]);
  const decided: (DecidedRow & { thing?: DecidedPlace["thing"]; entry?: DiscussionEntry })[] = [...(index ? decidedRows(index.entries.values()).map((e) => ({ ...e, entry: e })) : []), ...places]
    .sort((a, b) => b.decided[0].at - a.decided[0].at);
  // Open and Resolved are two lists; the rest of a long one drops in under its first rows.
  const list = useRef<HTMLUListElement>(null);
  useSettle(list, filter, SETTLE_SM);
  useMakesRoom(list, all ? "all" : "", `:scope > li:nth-child(n + ${ROWS_SHOWN + 1})`);
  const now = Date.now(), questions = questionsIn(s.scope, now);
  const place = (s.scope.kind === "project" ? s.scope.label.project : undefined) ?? s.scope.label.workspace;
  const openRow = (e: DiscussionEntry) => {
    openItemOf({ appId: e.app, key: e.key, viewId: e.view }, s.scope);
    openDiscussion({ appId: e.app, viewId: e.view, key: e.key, title: e.title, scope: s.scope }, { back: true });
  };
  const openDecision = (e: (typeof decided)[number]) => { if (e.entry) openRow(e.entry); else if (e.thing) openDecided(e.thing, s.scope); };
  const again = () => void loadIndex(s.scope);
  const toNew = useFirstNew(box, ROWS);
  useRowStops(() => box.current, ROWS, (filter === "decided" ? decided : rows).length > STOPS_FROM);
  return (
    <>
      <Head titleId={titleId} title={title} sub={place}>
        <div class="idisc-acts"><Segmented kind="choice" label="Show" value={filter} onChange={(v) => { setFilter(v); setAll(false); }} items={[{ value: "open", label: "Open" }, ...(yours.rows.length || filter === "yours" ? [{ value: "yours" as const, label: <Yours fresh={yours.fresh} /> }] : []), { value: "resolved", label: "Resolved" }, ...(decided.length || filter === "decided" ? [{ value: "decided" as const, label: "Decisions" }] : [])]} /></div>
      </Head>
      <div class="db idisc-list" ref={box}>
        {!index || (index.status === "loading" && !rows.length && !decided.length) ? <StatePanel kind="loading" title="Loading discussions" rows={4} />
          : index.status === "failed" ? connection.value === "online"
            ? <StatePanel kind="error" title="Mini cannot load the discussions" message="Check the connection to your Portal, then try again." action={{ label: "Try again", onClick: again }} />
            : <StatePanel kind="offline" title="You are offline" message="The discussions show again when Mini is connected." action={{ label: "Try again", onClick: again }} />
            : filter === "decided" ? decided.length ? <>
                {said?.status === "failed" && <div class="idisc-old"><span class="idisc-quiet" role="status">What meetings and polls decided could not all be loaded.</span><Button size="sm" onClick={() => void loadDecided(s.scope)}>Try again</Button></div>}
                <DecidedList box={box} rows={decided} place={place} max={ROWS_SHOWN} me={me} now={now} appName={decidedApp} onOpen={openDecision} />
              </>
              : <Empty icon="check" title="No decisions" sub="What a meeting or a poll decides, and a comment you mark as decided, is kept here." />
            : !rows.length ? filter === "yours" ? <Empty icon="bell" title="Nothing here is yours now" sub="What you comment on, what is handed to you, and what you choose Tell me what is new for shows here." />
              : (filter === "open"
              ? <Empty icon="chat" title="No open discussions" sub={`Open something in ${place} and choose Discuss from its View options menu.`} />
              : <Empty icon="check" title="Nothing resolved yet" sub="Discussions you or a teammate resolve are kept here." />)
              : <ul ref={list} class="team-list">{rows.slice(0, all ? undefined : ROWS_SHOWN).map((e) => <Row key={e.id} e={e} question={questions.get(e.conversation)} unread={unreadIn(e, readSeq(s.scope, e.conversation), me)} me={me} now={now} onOpen={() => openRow(e)} />)}</ul>}
        {!all && rows.length > ROWS_SHOWN && <Button size="sm" kind="ghost" onClick={() => { toNew(); setAll(true); }}>{`Show all ${rows.length}`}</Button>}
      </div>
    </>
  );
}

/** The choice's name, with how many of them have comments not read yet. */
function Yours({ fresh }: { fresh: number }) {
  return <>Yours{fresh > 0 && <><span class="idisc-fresh" aria-hidden="true">{fresh}</span><span class="sr-only">{`, ${fresh} with new comments`}</span></>}</>;
}

function Row({ e, question, unread, me, now, onOpen }: { e: DiscussionEntry; /** What it says of its open questions. */ question: string | undefined; unread: number; me: string | undefined; now: number; onOpen: () => void }) {
  return (
    <li>
      <ListRow size="lg" lead={<AppIcon src={appById.value.has(e.app) ? api.iconUrl(e.app) : ""} size={18} fallback="chat" />} title={e.title} onClick={onOpen}
        sub={<>
          {e.with && <span class="sheet-line" data-me={e.with.to.id === me ? "" : undefined}>{withWords(e.with, me)}</span>}
          {question && <span class="sheet-line idisc-decw">{question}</span>}
          <span class="sheet-line">{`${appName(e.app)}, ${e.last.id === me ? "you" : e.last.name}, ${agoWords(ago(e.lastAt, now))}`}</span>
        </>}
        trail={<>
          {unread > 0 && <span class="idisc-dot" aria-hidden="true" />}
          <span class="idisc-n"><Icon name="chat" size={13} /><span aria-hidden="true">{e.count}</span><span class="sr-only">{`, ${e.count} ${e.count === 1 ? "comment" : "comments"}${unread ? `, ${unread} unread` : ""}`}</span></span>
        </>} />
    </li>
  );
}
