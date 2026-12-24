// The sheet at the window's right edge for a shared item's discussion (docs/design/collaboration-framework.md, "Discussions"): its
// messages, writing one, resolving it, handing the item to a teammate, and the list of a workspace's discussions. What comes of a
// comment (a decision, a task) is ItemOutcomes.tsx, a question with answers is ItemQuestion.tsx. Loaded when
// first opened. It is no modal: the app beside it stays in view and in use, and Escape closes it. Message text is drawn as
// text, with mentions, links to items and web addresses picked out of it; nothing in a message is ever markup.
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AppIcon, Avatar, Button, Empty, ErrorNote, Icon, IconButton, ListRow, Radio, Segmented, StatePanel, ago, markWords, useExit, useFocusScope, useOverlayHold, useScrollEdges } from "@mini/kit";
import { mentionPeople, mentionQuery, segments, suggest, type Person } from "@mini/sdk/conversations";
import { parseAddress, type Message } from "@mini/types";
import { api } from "../api/client";
import { itemLinkParts } from "@mini/types/itemLink";
import { announce } from "../state/announce";
import { closeDiscussions, discussionSheet, entryOf, indexOf, loadIndex, openDiscussion, openItemOf, readSeq, titleOf, yoursIn, type DiscussionSheet } from "../state/itemDiscussions";
import { listRows, unreadIn, withWords, type Decision, type DiscussedItem, type DiscussionEntry, type ListFilter, resolvedWords } from "../state/itemDiscussionsLogic";
import { parseQuestion } from "../state/itemQuestionLogic";
import { askDraft, followPicks, keepAsk } from "../state/itemQuestions";
import { draftOf, followThread, handOver, keepDraft, loadOlder, mark, nameFor, newClientId, openThread, reach, refOf, sendComment, thread, type Draft, type Thread } from "../state/itemThread";
import { HANDOVER_SUBJECT, continuesRun, linkParts, saidAt, viaWords, withMention } from "../state/itemThreadLogic";
import { openUrl } from "../state/openUrl";
import { findPeople } from "../state/sharedLayouts";
import { viewsOnShow } from "../state/sharedItems";
import { appById, connection, toast } from "../state/store";
import { agoWords } from "../state/teamActivityLogic";
import "./teamSheet.css";
import { ItemLinkChip } from "./ItemLinkChip";
import { CommentMenu, DecidedRows, Decisions, TaskForm, TaskMade } from "./ItemOutcomes";
import { AskForm, QuestionCard, WaitingQuestion } from "./ItemQuestion";
import { StatusHint } from "./StatusHint";
import { TellMe } from "./TellMe";
import { coverFor } from "../state/teamStatus";
import { openWord, wordsIn } from "../state/teamWordsStore";
import "./itemDiscussion.css";

/** What takes the keyboard first: the message box, the search for a person, the list's first row. */
const FIRST = ["textarea:not([disabled])", 'input[type="search"]', ".idisc-list .mini-lr", "button"];
const appName = (id: string): string => appById.value.get(id)?.manifest.name ?? "an app that is not here";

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
  // The mention list answers Escape first (Composer), and so do the forms for a task and a question.
  useFocusScope(box, { onEscape: closeDiscussions, canEscape: () => !box.current?.querySelector('[role="combobox"][aria-expanded="true"]') && !document.activeElement?.closest(".idisc-task"), trap: false, first: FIRST });
  useOverlayHold("sheet");
  useExit(box);
  return (
    <aside ref={box} tabIndex={-1} role="dialog" aria-labelledby={id} class="mini-sheet idisc">
      {s.mode === "list" ? <List s={s} titleId={id} title={label} /> : <Item key={refOf(s.item)} s={s} titleId={id} title={label} />}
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
  const [asking, setAsking] = useState(false);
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
    if (s.hand || s.mention) { setTask(null); setAsking(false); }
    if (!s.mention) return;
    keepDraft(ref, withMention(draftOf(ref), { address: `user:${s.mention.id}`, name: s.mention.name }));
    setPut((n) => n + 1);
  }, [s]);

  const t = thread.value?.ref === ref ? thread.value : null;
  const entry = entryOf(item), me = item.scope.self?.id;
  const app = appName(item.appId);
  const onShow = viewsOnShow.value.some((v) => refOf(v) === ref);
  const canWrite = t?.status === "ready" && t.canWrite;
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
  const closeTask = () => {
    const id = task?.id;
    toComment.current = true;
    setTask(null);
    requestAnimationFrame(() => [...document.querySelectorAll<HTMLElement>(".idisc-msg")].find((x) => x.dataset.id === id)?.querySelector<HTMLElement>(".idisc-more")?.focus());
  };
  const closeHand = () => { setHand(false); requestAnimationFrame(() => handButton.current?.querySelector<HTMLElement>("button")?.focus()); };

  return (
    <>
      <Head titleId={titleId} title={title} sub={app} back={s.back ? () => { discussionSheet.value = { mode: "list", scope: item.scope }; } : undefined}>
        {entry?.with && <div class="idisc-with"><Icon name="users" size={13} /><span>{withWords(entry.with, me)}</span></div>}
        {entry?.resolved && <div class="idisc-with"><Icon name="check" size={13} /><span>{resolvedWords(entry.resolved, me)}</span></div>}
        <div class="idisc-acts" ref={handButton}>
          {canWrite && !hand && <Button size="sm" icon="users" onClick={() => { setTask(null); setAsking(false); setHand(true); }}>Hand to a teammate…</Button>}
          {canWrite && entry?.with && (entry.with.to.id === me || entry.with.by.id === me) && <Button size="sm" disabled={busy} onClick={() => void act("done")} label={entry.with.to.id === me ? "Done, it is no longer with you" : `Take back from ${entry.with.to.name}`}>{entry.with.to.id === me ? "Done" : "Take back"}</Button>}
          {canWrite && t.conversation && entry && <Button size="sm" disabled={busy} onClick={() => void act(entry.resolved ? "reopen" : "resolve")}>{entry.resolved ? "Reopen" : "Resolve"}</Button>}
          {t?.status === "ready" && <TellMe item={item} />}
          {!onShow && appById.value.get(item.appId)?.enabled && <Button size="sm" onClick={() => { openItemOf(item, item.scope); }}>{`Open in ${app}`}</Button>}
        </div>
      </Head>
      {failed && <div class="idisc-note"><ErrorNote error={failed} /></div>}
      {t?.status === "ready" && <WaitingQuestion t={t} nameOf={(a) => nameOf(t, a)} onGo={(m) => void goTo(m)} />}
      {t && entry?.decided && <Decisions t={t} decided={entry.decided} nameOf={(a) => nameOf(t, a)} onGo={(d) => void goTo(d)} />}
      <Body t={t} item={item} decided={entry?.decided} lit={lit} onLeft={() => setLit(null)} onTask={(m) => { setHand(false); setAsking(false); setTask(m); }} />
      {t?.status === "ready" && (t.canWrite
        ? task ? <TaskForm key={task.id} t={t} item={item} title={title} m={task} nameOf={(a) => nameOf(t, a)} onDone={closeTask} /> : hand ? <Hand t={t} item={item} onDone={closeHand} />
          : asking ? <AskForm key={ref} t={t} title={titleOf(item) || item.title} onDone={() => { toComment.current = false; setAsking(false); }} /> : <Composer key={ref} t={t} item={item} still={toComment.current} put={put} onAsk={() => setAsking(true)} />
        : <p class="idisc-foot idisc-quiet">You can read this discussion but not write in it.</p>)}
    </>
  );
}

/** What the log is told of what comes of its comments. */
interface Outcomes { decided?: readonly Decision[]; lit: { id: string } | null; onLeft: () => void; onTask: (m: Message) => void }

function Body({ t, item, ...out }: { t: Thread | null; item: DiscussedItem } & Outcomes) {
  const again = () => void openThread(item);
  if (!t || t.status === "loading") return <div class="db"><StatePanel kind="loading" title="Loading the discussion" rows={4} /></div>;
  if (t.status === "outside") return <div class="db"><Empty icon="chat" title="You are not in this discussion yet" sub="You can read it once a teammate mentions you here." /></div>;
  if (t.status === "failed") {
    return <div class="db">{connection.value === "online"
      ? <StatePanel kind="error" title="Mini cannot load this discussion" message={t.error} action={{ label: "Try again", onClick: again }} />
      : <StatePanel kind="offline" title="You are offline" message="The discussion shows again when Mini is connected." action={{ label: "Try again", onClick: again }} />}</div>;
  }
  if (!t.messages.length) return <div class="db"><Empty icon="chat" title="No comments yet" sub="Say something about this, or mention a teammate with @." /></div>;
  return <Log t={t} again={again} {...out} />;
}

/** Close enough to the foot to count as being there. */
const NEAR = 48;

function Log({ t, again, decided, lit, onLeft, onTask }: { t: Thread; again: () => void } & Outcomes) {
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
  useLayoutEffect(() => { if (atFoot.current || t.messages.at(-1)?.from === `user:${t.item.scope.self?.id}`) toFoot(); else setBelow(true); }, [last]);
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
  const more = async () => {
    setOlder("busy");
    try { await loadOlder(); setOlder(""); } catch { setOlder("failed"); }
  };
  return (
    <div class="idisc-log">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long comments scroll, so the keyboard must reach them */}
      <div class="db" ref={box} tabIndex={0} role="log" aria-label="Comments" onScroll={(e) => {
        const el = e.currentTarget;
        atFoot.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR;
        if (atFoot.current && below) setBelow(false);
      }}>
        {t.error && <div class="sheet-old" role="status"><span>{`This may not be up to date. ${t.error}`}</span><Button size="sm" onClick={again}>Try again</Button></div>}
        {t.more && <div class="idisc-old">
          {older === "failed" && <span class="idisc-quiet" role="alert">Older comments did not load.</span>}
          <Button size="sm" kind="ghost" busy={older === "busy"} disabled={older === "busy"} onClick={() => void more()}>{older === "failed" ? "Try again" : "Show older comments"}</Button>
        </div>}
        <ol class="idisc-msgs" onKeyDown={onKey}>
          {t.messages.map((m, i) => <Comment key={m.id} m={m} run={continuesRun(t.messages[i - 1], m)} t={t} now={now} decided={decided?.find((d) => d.id === m.id)}
            lit={lit?.id === m.id} stop={stopAt === m.id} onStop={setStop} onLeft={onLeft} onTask={onTask} />)}
        </ol>
      </div>
      {below && <Button class="idisc-new" size="sm" icon="down" onClick={toFoot}>New comments</Button>}
    </div>
  );
}

/** Whoever cannot be named here has left, or is still being looked up. */
const nameOf = (t: Thread, address: string): string => (address === `user:${t.item.scope.self?.id}` ? t.item.scope.self?.name : undefined) || nameFor(t.names, address) || "Someone";

function Comment({ m, run, t, now, decided, lit, stop, onStop, onLeft, onTask }: {
  m: Message; run: boolean; t: Thread; now: number; decided: Decision | undefined; lit: boolean; stop: boolean; onStop: (id: string) => void; onLeft: () => void; onTask: (m: Message) => void;
}) {
  const who = nameOf(t, m.from), via = viaWords(m.via), q = parseQuestion(m);
  return (
    <li class="idisc-msg" data-id={m.id} data-run={run ? "" : undefined} data-lit={lit ? "" : undefined} tabIndex={lit ? -1 : undefined}
      onBlur={lit ? (e) => { if (e.target === e.currentTarget) onLeft(); } : undefined} onFocusCapture={(e) => { if ((e.target as HTMLElement).classList.contains("idisc-more")) onStop(m.id); }}>
      <span class="idisc-face">{!run && <Avatar name={who} size={24} />}</span>
      <div class="idisc-said">
        {run ? <span class="sr-only">{who}</span> : <div class="idisc-meta"><span class="idisc-who">{who}</span>{via && <span class="idisc-via">via {via}</span>}<time dateTime={new Date(m.at).toISOString()}>{saidAt(m.at, now)}</time>{m.subject === HANDOVER_SUBJECT && <span>handed this over</span>}{q && <span>asks</span>}</div>}
        {q ? <QuestionCard m={m} q={q} t={t} decided={!!decided} nameOf={(a) => nameOf(t, a)}><Words body={q.text} t={t} /></QuestionCard> : <p class="idisc-text"><Words body={m.body} t={t} /></p>}
        {decided && <div class="idisc-made"><Icon name="check" size={13} /><span>Decided</span></div>}
        <TaskMade m={m} t={t} />
      </div>
      {t.canWrite && <CommentMenu m={m} t={t} decided={decided} who={who} stop={stop} nameOf={(a) => nameOf(t, a)} onTask={onTask} />}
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

// ---------------------------------------------------------------- finding a person

const whereOf = (item: DiscussedItem) => ({ account: item.scope.account ?? "", org: item.scope.orgId ?? "", me: item.scope.self?.id ?? "" });

/** The organisation's people for what is typed, a moment after the typing stops. Null `q` asks nothing. */
function usePeople(item: DiscussedItem, q: string | null): { people: Person[]; status: "idle" | "busy" | "ready" | "failed" } {
  const [got, setGot] = useState<{ people: Person[]; status: "idle" | "busy" | "ready" | "failed" }>({ people: [], status: "idle" });
  useEffect(() => {
    if (q === null) return;
    let live = true;
    setGot((g) => ({ ...g, status: "busy" }));
    const wait = setTimeout(() => {
      findPeople(q, whereOf(item)).then(
        (p) => { if (live) setGot({ people: p.map((x) => ({ address: `user:${x.userId}` as Person["address"], name: x.name })), status: "ready" }); },
        () => { if (live) setGot({ people: [], status: "failed" }); },
      );
    }, 150);
    return () => { live = false; clearTimeout(wait); };
  }, [q, refOf(item)]);
  return got;
}

// ---------------------------------------------------------------- writing

function Composer({ t, item, still, put, onAsk }: { t: Thread; item: DiscussedItem; still: boolean; /** Counts up when the draft was changed from outside. */ put: number; onAsk: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(t.ref));
  const [at, setAt] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const id = useId();
  const found = usePeople(item, at ? at.query : null);
  const options = useMemo(() => {
    if (!at) return [];
    const here = [...new Set(t.messages.flatMap((m) => [m.from, ...m.mentions]))].map(parseAddress).filter((a) => a !== null);
    return suggest(mentionPeople(here, t.names, found.people, `user:${item.scope.self?.id}`), at.query);
  }, [at, found.people, t.messages, t.names]);
  const open = options.length > 0;
  const on = Math.min(active, options.length - 1);

  // The box comes once the discussion has loaded: the keyboard goes to it from wherever the opening sheet had to put it, never
  // out of the app beside it.
  useEffect(() => {
    const on = document.activeElement;
    if (still) return;
    if (!on || on === document.body || (on.closest(".idisc") && !on.matches("input, textarea"))) field.current?.focus({ preventScroll: true });
  }, []);
  const drawn = useRef(put);
  useEffect(() => {
    if (drawn.current === put) return;
    drawn.current = put;
    const d = draftOf(t.ref);
    caret.current = d.text.length;
    setDraft(d);
    field.current?.focus({ preventScroll: true });
  }, [put]);
  const change = (d: Draft) => { setDraft(d); keepDraft(t.ref, d); };
  const look = (el: HTMLTextAreaElement) => { const q = mentionQuery(el.value, el.selectionStart); setAt(q); if (q?.query !== at?.query) setActive(0); };
  useLayoutEffect(() => {
    if (caret.current === null) return;
    field.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [draft.text]);
  const pick = (p: Person) => {
    if (!at) return;
    const head = `${draft.text.slice(0, at.start)}@${p.name} `;
    caret.current = head.length;
    change({ ...draft, text: head + draft.text.slice(at.start + 1 + at.query.length), picked: [...draft.picked.filter((x) => x.address !== p.address), p] });
    setAt(null);
    field.current?.focus();
  };
  const send = async () => {
    if (sending || !draft.text.trim()) return;
    setSending(true); setFailed(null); setAt(null);
    const r = await sendComment({ ...t, item: { ...item, title: titleOf(item) || item.title } }, draft);
    setSending(false);
    if (!r.ok) { setDraft(draftOf(t.ref)); setFailed(r.message); } else setDraft({ text: "", picked: [] });
    if (r.ok && r.warning) toast(r.warning, { icon: "warn" });
    field.current?.focus();
  };
  // What is written already is the question. One begun before is kept, and so is the comment then.
  const toQuestion = () => {
    if (!askDraft(t.ref) && draft.text.trim()) { keepAsk(t.ref, { text: draft.text, people: draft.picked, answers: ["", ""], several: false }); keepDraft(t.ref, { text: "", picked: [] }); }
    onAsk();
  };
  const onKey = (e: KeyboardEvent) => {
    // Enter that ends a composition writes the word, it does not send.
    if (e.isComposing || e.keyCode === 229) return;
    if (open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive((on + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { const p = options[on]; if (p) { e.preventDefault(); pick(p); return; } }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setAt(null); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) { e.preventDefault(); void send(); }
  };

  return (
    <form class="idisc-foot" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {failed && <div class="idisc-failed"><ErrorNote error={`Not sent. ${failed}`} /><Button size="sm" onClick={() => void send()}>Try again</Button></div>}
      <div class="idisc-write">
        {open && (
          <div class="idisc-people" id={`${id}-people`} role="listbox" aria-label="People to mention">
            {options.map((p, i) => (
              <div key={p.address} id={`${id}-p${i}`} role="option" tabIndex={-1} aria-selected={i === on} onMouseDown={(e) => { e.preventDefault(); pick(p); }}><Avatar name={p.name} size={20} /><span class="idisc-cut">{p.name}</span></div>
            ))}
          </div>
        )}
        <textarea ref={field} class="inp" rows={2} aria-label="Comment" placeholder="Comment, or mention a teammate with @" value={draft.text} readOnly={sending}
          role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? `${id}-people` : undefined} aria-activedescendant={open ? `${id}-p${on}` : undefined}
          onInput={(e) => { change({ ...draft, text: e.currentTarget.value }); look(e.currentTarget); }}
          onKeyDown={onKey} onClick={(e) => { if (at) look(e.currentTarget); }} onBlur={() => setAt(null)} />
      </div>
      <StatusHint scope={item.scope} item={item} people={draft.picked.filter((p) => draft.text.includes(`@${p.name}`)).map((p) => ({ id: p.address.slice(5), name: p.name }))} />
      <div class="idisc-send">
        <Button class="idisc-ask" size="sm" kind="ghost" disabled={sending} onClick={toQuestion}>Ask with answers</Button>
        <Button type="submit" kind="primary" size="sm" busy={sending} disabled={sending || !draft.text.trim()}>Send</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- handing it over

const PEOPLE_SHOWN = 8;

function Hand({ t, item, onDone }: { t: Thread; item: DiscussedItem; onDone: () => void }) {
  const [q, setQ] = useState("");
  const [who, setWho] = useState<Person | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const clientId = useRef({ words: "", id: "" });
  const id = useId();
  const found = usePeople(item, q);
  // The person picked stays in the list while another name is looked for, so the choice is always in view.
  const people = who && !found.people.some((p) => p.address === who.address) ? [who, ...found.people] : found.people;
  // Somebody who is away may have said who looks after things until then.
  const covers = who ? coverFor(item.scope, who.address.slice(5)) : undefined;
  useEffect(() => { search.current?.focus(); }, []);
  const go = async () => {
    if (!who || busy) return;
    setBusy(true); setFailed(null);
    // The same person and note again is the same message: a retry never tells them twice.
    const words = `${who.address} ${note}`;
    if (clientId.current.words !== words) clientId.current = { words, id: newClientId() };
    const r = await handOver({ ...t, item: { ...item, title: titleOf(item) || item.title } }, { id: who.address.slice(5), name: who.name }, note, clientId.current.id);
    setBusy(false);
    if (!r.ok) { setFailed(r.message); return; }
    if (r.warning) toast(r.warning, { icon: "warn" }); else announce(`Handed to ${who.name}.`);
    onDone();
  };
  return (
    <form class="idisc-foot idisc-hand" aria-labelledby={`${id}-t`} onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <h3 id={`${id}-t`}>Hand to a teammate</h3>
      <input ref={search} class="inp" type="search" aria-label="Find a person" placeholder="Name or email" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
      <div class="idisc-pick" role="radiogroup" aria-label="People" aria-busy={found.status === "busy"}>
        {people.slice(0, PEOPLE_SHOWN).map((p) => <Radio key={p.address} name={`${id}-who`} checked={who?.address === p.address} onChange={() => setWho(p)} label={p.name} />)}
        {!people.length && <p class="idisc-quiet" role="status">{found.status === "failed" ? "Mini cannot look people up right now. Check the connection and type the name again." : found.status === "ready" ? "No one found." : "Looking for people"}</p>}
        {people.length > PEOPLE_SHOWN && <p class="idisc-quiet">Type a name to find someone else.</p>}
      </div>
      <StatusHint scope={item.scope} item={item} people={who ? [{ id: who.address.slice(5), name: who.name }] : []} />
      {covers && <div><Button size="sm" label={`Hand it to ${covers.name}, who covers for ${who?.name}`} disabled={busy} onClick={() => setWho({ address: `user:${covers.id}`, name: covers.name })}>Choose {covers.name} instead</Button></div>}
      <textarea class="inp" rows={2} aria-label="Note" placeholder="Add a note (optional)" value={note} onInput={(e) => setNote(e.currentTarget.value)} />
      {failed && <ErrorNote error={`Not handed over. ${failed}`} />}
      <p class="idisc-quiet">{who ? `${who.name} gets a notification, and everyone here sees it is with them.` : "They get a notification, and everyone here sees who it is with."}</p>
      <div class="idisc-send">
        <Button size="sm" onClick={onDone}>Cancel</Button>
        <Button type="submit" kind="primary" size="sm" busy={busy} disabled={busy || !who}>Hand over</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- the list

const ROWS_SHOWN = 30;

function List({ s, titleId, title }: { s: Extract<DiscussionSheet, { mode: "list" }>; titleId: string; title: string }) {
  const [filter, setFilter] = useState<ListFilter | "yours" | "decided">("open");
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useScrollEdges(box);
  const index = indexOf(s.scope), me = s.scope.self?.id;
  const yours = yoursIn(s.scope);
  const rows = !index || filter === "decided" ? [] : filter === "yours" ? yours.rows : listRows(index.entries.values(), filter, me);
  const decided = index ? [...index.entries.values()].filter((e) => e.decided?.length) : [];
  const total = filter === "decided" ? decided.length : rows.length;
  const now = Date.now();
  const place = (s.scope.kind === "project" ? s.scope.label.project : undefined) ?? s.scope.label.workspace;
  const openRow = (e: DiscussionEntry) => {
    openItemOf({ appId: e.app, key: e.key, viewId: e.view }, s.scope);
    openDiscussion({ appId: e.app, viewId: e.view, key: e.key, title: e.title, scope: s.scope }, { back: true });
  };
  const again = () => void loadIndex(s.scope);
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
            : filter === "decided" ? decided.length ? <DecidedRows entries={decided} max={all ? undefined : ROWS_SHOWN} me={me} now={now} appName={appName} onOpen={openRow} />
              : <Empty icon="check" title="No decisions" sub="Choose Mark as decided on a comment, and it is kept here with its item." />
            : !rows.length ? filter === "yours" ? <Empty icon="bell" title="Nothing here is yours now" sub="What you comment on, what is handed to you, and what you choose Tell me what is new for shows here." />
              : (filter === "open"
              ? <Empty icon="chat" title="No open discussions" sub={`Open something in ${place} and choose Discuss from its View options menu.`} />
              : <Empty icon="check" title="Nothing resolved yet" sub="Discussions you or a teammate resolve are kept here." />)
              : <ul class="team-list">{rows.slice(0, all ? undefined : ROWS_SHOWN).map((e) => <Row key={e.id} e={e} unread={unreadIn(e, readSeq(s.scope, e.conversation), me)} me={me} now={now} onOpen={() => openRow(e)} />)}</ul>}
        {!all && total > ROWS_SHOWN && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show all ${total}`}</Button>}
      </div>
    </>
  );
}

/** The choice's name, with how many of them have comments not read yet. */
function Yours({ fresh }: { fresh: number }) {
  return <>Yours{fresh > 0 && <><span class="idisc-fresh" aria-hidden="true">{fresh}</span><span class="sr-only">{`, ${fresh} with new comments`}</span></>}</>;
}

function Row({ e, unread, me, now, onOpen }: { e: DiscussionEntry; unread: number; me: string | undefined; now: number; onOpen: () => void }) {
  return (
    <li>
      <ListRow size="lg" lead={<AppIcon src={appById.value.has(e.app) ? api.iconUrl(e.app) : ""} size={18} fallback="chat" />} title={e.title} onClick={onOpen}
        sub={<>
          {e.with && <span class="sheet-line" data-me={e.with.to.id === me ? "" : undefined}>{withWords(e.with, me)}</span>}
          <span class="sheet-line">{`${appName(e.app)}, ${e.last.id === me ? "you" : e.last.name}, ${agoWords(ago(e.lastAt, now))}`}</span>
        </>}
        trail={<>
          {unread > 0 && <span class="idisc-dot" aria-hidden="true" />}
          <span class="idisc-n"><Icon name="chat" size={13} /><span aria-hidden="true">{e.count}</span><span class="sr-only">{`, ${e.count} ${e.count === 1 ? "comment" : "comments"}${unread ? `, ${unread} unread` : ""}`}</span></span>
        </>} />
    </li>
  );
}
