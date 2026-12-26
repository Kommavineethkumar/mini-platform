// The look backs of a workspace or project (docs/design/collaboration-framework.md, "A look back"): the list, the form that starts one,
// writing one's own in three short steps, and what everybody wrote side by side, with the tasks that came of it.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Avatar, Button, Dialog, Empty, ErrorNote, Field, Icon, ListRow, MenuItem, Popover, RollingTally, Select, Skeleton, StepsBar, TextArea, Waiting, agoInline, markWords } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { ABOUT_MAX, LOOKS_MAX, LOOK_OPEN_MS, NOTES_MAX, NOTE_MAX, PARTS, lineTooLong, linesOf, type Looked, type Note, type Part } from "@mini/types/lookBacks";
import { useRowMotion } from "../pages/common/hooks";
import { announce } from "../state/announce";
import { askedRoom, loadAsked, needNames, peopleKnown } from "../state/askedRoom";
import { reachedHere } from "../state/goalsStore";
import type { Actor } from "../state/itemDiscussionsLogic";
import { closeChoices, closesWords } from "../state/itemQuestionLogic";
import { canMakeTask, openTask } from "../state/itemTask";
import { LONG, changeNote, closeLook, closeLooks, draftLines, draftOf, dropLook, dropNote, hasDraft, keepDraft, looksHere, looksSheet, makeNext, mayWrite, nextMoved, STANDS, pressToo, readNext, reopenLook, sawLooks, shareNotes, sinceLast, standsOf, startLook, waitsForWords, type LookAt, type Looks } from "../state/lookBackStore";
import { writesWords } from "../state/pollWaits";
import { placeName, placeWord } from "../state/starters";
import { randomWord } from "../state/starterValues";
import { eventTaps, toast } from "../state/store";
import { openWord, wordsIn } from "../state/teamWordsStore";
import { focusFrontView } from "./focusReturn";
import { LookBackFacts } from "./LookBackFacts";
import { PlaceTask } from "./PlaceTask";
import { lookText } from "./lookBackText";
import { cameWords, some, starterWords, wroteWords } from "./lookBackWords";
import { useWhoCanAnswer } from "./useWhoCanAnswer";
import "./teamSheet.css";
import "./lookBack.css";

const PART_WORDS: Record<Part, { ask: string; head: string; hint: string }> = {
  well: { ask: "What went well?", head: "Went well", hint: "We agreed on the plan in the first week" },
  hard: { ask: "What did not go well?", head: "Did not go well", hint: "We found out about the deadline too late" },
  change: { ask: "What should we change next time?", head: "Change next time", hint: "Agree on who reviews before we start" },
};
const cut = (v: string, max: number): string => [...v].slice(0, max).join("");

export function LookBackDialog() {
  const it = looksSheet.value;
  return it ? <Sheet key={it.scope.key} scope={it.scope} how={it} /> : null;
}

type View = { at: "list" } | { at: "start" } | { at: "one"; id: string } | { at: "write"; id: string; step: number } | { at: "words"; id: string; note: Note } | { at: "task"; id: string; note: Note | null };
const same = (text: string): string => cut(text, ABOUT_MAX).trim().replace(/\s+/g, " ").toLowerCase();
/** The open one about these very words: a finished project or a reached goal gets one look back, not one from each person who presses. */
const openAbout = (all: Looks | null, words: string): Looked | undefined => (words.trim() ? all?.open.find((l) => same(l.look.about) === same(words)) : undefined);
/** Where one that is there opens: at its questions for somebody who has not written yet. */
const into = (l: Looked, scope: CollabScope): View => (waitsForWords(l, scope) ? { at: "write", id: l.look.id, step: 0 } : { at: "one", id: l.look.id });
/** Where it opens: at what was pressed, else at the only one there is. */
const first = (how: LookAt, all: Looks | null, may: boolean, scope: CollabScope): View => {
  if (how.start !== undefined && may) { const there = openAbout(all, how.start); return there ? into(there, scope) : { at: "start" }; }
  if (how.at) return how.write && may && all?.open.some((l) => l.look.id === how.at) ? { at: "write", id: how.at, step: 0 } : { at: "one", id: how.at };
  return all && all.open.length === 1 && !all.over.length ? { at: "one", id: all.open[0].look.id } : { at: "list" };
};
const copyText = (text: string, said: string): void => { navigator.clipboard.writeText(text).then(() => toast(said, { icon: "copy" }), () => toast("Mini could not copy that.", { icon: "warn" })); };
/** What has the keyboard, when what was pressed is gone. */
const BOX = "box", WORDS = "textarea, input";

function Sheet({ scope, how }: { scope: CollabScope; how: LookAt }) {
  const place = placeName(scope), word = placeWord(scope), may = mayWrite(scope), all = looksHere(scope);
  const [view, setView] = useState<View>(() => first(how, all, may, scope)), [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>(), [read, setRead] = useState("");
  const live = useRef(true), box = useRef<HTMLDivElement>(null), go = useRef(view.at === "start" || view.at === "write" ? WORDS : view.at === "list" ? "" : BOX), goIn = useRef(view);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // Not before the view it is meant for is drawn: what teammates write draws the one before once more.
  useEffect(() => { if (go.current && goIn.current === view && box.current) { const el = go.current === BOX ? box.current : box.current.querySelector<HTMLElement>(go.current); if (el && !el.matches(":disabled")) { go.current = ""; el.focus(); } } });
  const show = (to: View, focus = to.at === "one" || to.at === "list" ? BOX : WORDS) => { setError(undefined); go.current = focus; goIn.current = to; setView(to); };
  /** Do something; the reason stands in the dialog when it did not get in. */
  const act = async (what: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try { await what(); } catch (e) { if (live.current) setError((e as Error).message); else toast((e as Error).message, { icon: "warn" }); } finally { if (live.current) setBusy(false); }
  };
  const there = "id" in view ? [...(all?.open ?? []), ...(all?.over ?? [])].find((x) => x.look.id === view.id) : undefined, had = useRef(there);
  if (there) had.current = there;
  // What somebody is writing stays up when a teammate closes the look back or takes it out: sending it says what happened.
  const writing = view.at === "words" || view.at === "task" || (view.at === "write" && hasDraft(scope, view.id)), l = there ?? (writing && all && had.current?.look.id === view.id ? had.current : undefined);

  // The tasks as the board has them: read when there are any, and again when one moves.
  const tasks = (all ? [...all.open, ...all.over] : []).flatMap((x) => x.next.map((n) => n.task)).join(" ");
  useEffect(() => { if (tasks) void readNext(scope); }, [scope.key, tasks]);
  useEffect(() => { eventTaps.add(nextMoved); return () => { eventTaps.delete(nextMoved); }; }, []);
  // What came of them is on screen now, so Home need not say it.
  const ended = view.at === "list" ? (all?.over ?? []) : view.at === "one" && l && !l.open ? [l] : [];
  useEffect(() => { if (ended.length) sawLooks(scope, ended); }, [ended.map((x) => x.look.key + x.look.seq).join(" ")]);

  const shut = busy ? undefined : closeLooks, parts = { scope, busy, act, show, error, box, shut };
  if (view.at === "start" && may) return <Start {...parts} words={how.start ?? ""} place={place} all={all} />;
  if (view.at === "write" && l && may && (l.open || hasDraft(scope, l.look.id))) return <Write {...parts} l={there ?? { ...l, open: false }} step={view.step} place={place} />;
  if (view.at === "words" && l && may) return <Words {...parts} l={l} note={view.note} />;
  if (view.at === "task" && l && may) return <NextForm {...parts} l={l} note={view.note} place={place} />;

  const failed = askedRoom.value?.scope.key === scope.key && askedRoom.value.status === "failed", more = all ? all.open.length + all.over.length : 0;
  const old = failed && all && <div class="sheet-old" role="status"><span>What people wrote may not be up to date.</span><Button size="sm" onClick={() => void loadAsked(scope)}>Try again</Button></div>;
  if (view.at !== "list" && l && all) return <One read={read === l.look.id} onRead={() => { setRead(l.look.id); go.current = BOX; }} {...parts} l={l} all={all} may={may} place={place} more={more > 1} old={old} />;
  const full = (all?.open.length ?? 0) >= LOOKS_MAX;
  return (
    <Dialog title={`Look back at the work in ${place}`} sub="What went well, what did not, and what to change next time." width={520} onClose={shut} footer={<>
      <Button onClick={closeLooks} disabled={busy}>Close</Button>
      {may && all && <Button kind="primary" icon="plus" disabled={busy || full} title={full ? `${LOOKS_MAX} look backs are the most at one time` : undefined} onClick={() => show({ at: "start" })}>Start a look back</Button>}
    </>}>
      {!all ? (failed
        ? <Empty icon="warn" title={`Mini could not read this ${word}`} sub="Check your connection, then try again." action={<Button onClick={() => void loadAsked(scope)}>Try again</Button>} />
        : <Waiting class="look-form" role="status" aria-label={`Reading the look backs in ${place}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
      ) : (
        <div ref={box} class="look-lists" tabIndex={-1}>
          {old}
          {view.at !== "list" && <p class="look-line" role="status">That look back is not here any more.</p>}
          {all.open.length ? <Rows label="Open look backs" list={all.open} scope={scope} onOpen={(id) => show({ at: "one", id })} />
            : <Empty icon="history" title={all.over.length ? "No look back is open" : "No look backs yet"} sub={may ? "Start one when a piece of work is done, and everyone writes how it went." : `Someone who can change this ${word} can start one.`} />}
          {full && may && <p class="look-line">{LOOKS_MAX} look backs are the most at one time.</p>}
          {all.over.length > 0 && <section class="look-sec" aria-labelledby="look-over"><h3 id="look-over">Closed</h3><Rows list={all.over} scope={scope} onOpen={(id) => show({ at: "one", id })} /></section>}
          <ErrorNote error={error} />
        </div>
      )}
    </Dialog>
  );
}
interface Parts { scope: CollabScope; busy: boolean; act: (what: () => Promise<unknown>) => Promise<void>; show: (to: View, focus?: string) => void; error: string | undefined; box: { current: HTMLDivElement | null }; shut: (() => void) | undefined }

function Rows({ list, label, scope, onOpen }: { list: readonly Looked[]; label?: string; scope: CollabScope; onOpen: (id: string) => void }) {
  return (
    <ul class="team-list look-rows" aria-label={label}>
      {list.map((l) => (
        <li key={l.look.key}><ListRow size="lg" wrap icon={l.open ? "history" : "check"} title={l.look.about} onClick={() => onOpen(l.look.id)}
          sub={l.open ? `${waitsForWords(l, scope) ? "Waits for what you think. " : ""}${wroteWords(l.people.length)}${l.look.until ? `. ${closesWords(l.look.until, Date.now())}` : ""}` : `Closed ${agoInline(l.ended ?? l.look.at)}. ${l.notes.length ? cameWords(l) : "Nobody wrote"}`} /></li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ starting one

function Start({ scope, busy, act, show, error, box, shut, words, place, all }: Parts & { words: string; place: string; all: Looks | null }) {
  const [now] = useState(() => Date.now()), [id] = useState(() => randomWord(12)), times = closeChoices(now);
  const [about, setAbout] = useState(() => cut(words, ABOUT_MAX)), [closes, setCloses] = useState(times.at(-1)?.id ?? "");
  const there = busy ? undefined : openAbout(all, about);
  const ideas = [...new Set([...reachedHere(scope).map((g) => cut(g.title, ABOUT_MAX)), ...(scope.kind === "project" ? [place] : [])])].slice(0, 3);
  const start = () => act(async () => {
    await startLook(scope, about, scope.self?.name || "A teammate", times.find((c) => c.id === closes)?.until, id);
    toast(`Everyone in ${place} can write now`, { action: "Undo", undo: true, onAction: () => { dropLook(scope, id).then(() => announce("The look back is taken out."), (e: Error) => toast(e.message, { icon: "warn" })); } });
    show({ at: "write", id, step: 0 });
  });
  return (
    <Dialog title="Start a look back" sub="Everyone answers three short questions in their own time." width={520} onClose={shut} footer={<>
      <Button disabled={busy} onClick={() => show({ at: "list" })}>Back</Button>
      <Button kind="primary" busy={busy} disabled={busy || !about.trim()} onClick={() => void start()}>Start</Button>
    </>}>
      <div ref={box} class="look-form">
        <div class="look-about">
          <Field label="What do you want to look back on?" value={about} disabled={busy} placeholder="The spring launch" onInput={(v) => setAbout(cut(v, ABOUT_MAX))} onEnter={() => { if (about.trim()) void start(); }} />
          {!about.trim() && ideas.length > 0 && <div class="look-ideas">{ideas.map((i) => <Button key={i} size="sm" label={`Look back on ${i}`} disabled={busy} onClick={() => { setAbout(i); box.current?.querySelector("input")?.focus(); }}>{i}</Button>)}</div>}
          <div role="status" class="look-there">{there && <p class="look-line">{there.look.by === scope.self?.id ? "You" : there.look.byName || "A teammate"} already started a look back on this. <Button size="sm" kind="ghost" onClick={() => show(into(there, scope))}>Open it</Button></p>}</div>
        </div>
        <Select label="Closes" value={closes} disabled={busy} onChange={setCloses} options={[...times.map((c) => ({ value: c.id, label: c.label })), { value: "", label: "When I close it" }]} />
        <p class="look-line" data-tells>Everyone in {place} sees who wrote what.</p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ writing one's own

function Write({ scope, busy, act, show, error, box, shut, l, step, place }: Parts & { l: Looked; step: number; place: string }) {
  const id = l.look.id, part = PARTS[step], w = PART_WORDS[part], last = step === PARTS.length - 1;
  const [draft, setDraft] = useState(() => draftOf(scope, id)), n = draftLines(draft), mine = l.notes.filter((x) => x.by === scope.self?.id).length, over = mine + n > NOTES_MAX, long = lineTooLong(draft.text[part]), ended = !l.open;
  const change = (text: string) => { const next = { ...draft, text: { ...draft.text, [part]: text } }; setDraft(next); keepDraft(scope, id, next); };
  const back = () => show(step ? { at: "write", id, step: step - 1 } : { at: "one", id });
  const share = () => act(async () => {
    await shareNotes(scope, id, draft, scope.self?.name || "A teammate");
    keepDraft(scope, id, null);
    announce(`Shared with everyone in ${place}.`);
    show({ at: "one", id });
  });
  // It closed while they were writing: the words are theirs to keep, and nobody else sees them.
  const copy = () => copyText(PARTS.flatMap((p) => { const of = linesOf(draft.text[p]); return of.length ? [[PART_WORDS[p].head, ...of.map((x) => `- ${x}`)].join("\n")] : []; }).join("\n\n"), "What you wrote is copied.");
  const on = () => { if (busy || long) return; if (ended) copy(); else if (!last) show({ at: "write", id, step: step + 1 }); else if (n && !over) void share(); };
  return (
    <Dialog title={w.ask} sub={l.look.about} width={520} onClose={shut} footer={<>
      <Button disabled={busy} onClick={back}>Back</Button>
      <Button kind="primary" busy={busy} disabled={busy || (ended ? !n : long || (last && (!n || over)))} onClick={on}>{ended ? "Copy" : last ? "Share with everyone" : "Next"}</Button>
    </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys are those of the text field in it */}
      <div ref={box} class="look-form" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); on(); } }}>
        <StepsBar done={step} current={step} total={PARTS.length} label={`Question ${step + 1} of ${PARTS.length}`} />
        <TextArea key={part} ariaLabel={w.ask} rows={6} value={draft.text[part]} disabled={busy} placeholder={w.hint} hint="One thing on each line. Leave it empty if nothing comes to mind." onInput={change} />
        <p class="look-line" role="status">{ended ? "This look back closed before you shared this, so only you have it. Copy it to keep it." : long ? LONG : over ? `${NOTES_MAX} lines are the most for one person. Take ${some(mine + n - NOTES_MAX, "line")} out.` : last ? `Everyone in ${place} sees who wrote what.` : "Nobody sees this until you share it."}</p>
        {!ended && <LookBackFacts scope={scope} asked={l.look.asked} />}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
function Words({ scope, busy, act, show, error, box, shut, l, note }: Parts & { l: Looked; note: Note }) {
  const [text, setText] = useState(note.text), id = l.look.id, back = () => show({ at: "one", id }, `[data-note="${note.key}"]`);
  const save = () => act(async () => { await changeNote(scope, id, note, text); announce("Changed."); show({ at: "one", id }); });
  return (
    <Dialog title="Change what you wrote" sub={PART_WORDS[note.part].ask} width={520} typed={text} onClose={shut} footer={<>
      <Button disabled={busy} onClick={back}>Back</Button>
      <Button kind="primary" busy={busy} disabled={busy || !text.trim()} onClick={() => void save()}>Save</Button>
    </>}>
      <div ref={box} class="look-form">
        <TextArea ariaLabel="What you wrote" rows={4} value={text} disabled={busy} onInput={(v) => setText(cut(v, NOTE_MAX))} />
        {note.too.length > 0 && <p class="look-line">Whoever said “Me too” said it of the old words, so it starts at none again.</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ a next step, on the board

function NextForm({ scope, busy, act, show, error, box, shut, l, note, place }: Parts & { l: Looked; note: Note | null; place: string }) {
  // The tasks there were when this came up: one that a teammate makes of the note meanwhile is said before a second one is made.
  const id = l.look.id, [seen] = useState(() => ({ l, told: new Set<string>() }));
  const make = (title: string, who: Actor | null) => act(async () => {
    const why = await makeNext(scope, seen.l, note, title, who, seen.told);
    if (why) throw new Error(`Not made. ${why}`);
    announce(who ? `Task made for ${who.name}.` : "Task made.");
    show({ at: "one", id }, "#look-next");
  });
  return <PlaceTask scope={scope} place={place} words={note?.text ?? ""} hint="Agree on who reviews before we start" busy={busy} error={error} box={box} shut={shut}
    onBack={() => show({ at: "one", id }, note ? `[data-note="${note.key}"]` : "#look-next")} onMake={(title, who) => void make(title, who)} />;
}

// ------------------------------------------------------------------ what everybody wrote

function One({ scope, busy, act, show, error, box, shut, l, all, may, place, more, old, read, onRead }: Parts & { l: Looked; all: Looks; may: boolean; place: string; more: boolean; old: ComponentChildren; read: boolean; onRead: () => void }) {
  const id = l.look.id, me = scope.self?.id, own = may && l.look.by === me, waits = waitsForWords(l, scope), t = Date.now();
  const others = l.notes.some((n) => n.by !== me), held = waits && others && !read, board = canMakeTask(scope), last = sinceLast(all, l, scope);
  const names = peopleKnown(scope), who = [...new Set(l.notes.flatMap((n) => n.too))].join(" ");
  useEffect(() => { if (who) needNames(scope, who.split(" ")); }, [scope.key, who]);
  // While it is open a note stays where it is; once it is closed, what most people say comes first.
  const notes = (p: Part) => { const of = l.notes.filter((n) => n.part === p); return l.open ? of : of.sort((a, b) => b.too.length - a.too.length); };
  const cols = useRef<HTMLDivElement>(null);
  useRowMotion(cols, held ? undefined : PARTS.flatMap((p) => notes(p).map((n) => n.key)));
  const undo = (what: () => Promise<unknown>, said: string) => () => { what().then(() => announce(said), (e: Error) => toast(e.message, { icon: "warn" })); };
  const close = () => act(async () => { await closeLook(scope, id); toast("The look back is closed.", { action: "Undo", undo: true, onAction: undo(() => reopenLook(scope, id), "The look back is open again.") }); show({ at: "one", id }); });
  const again = () => act(async () => { await reopenLook(scope, id); announce("The look back is open again."); show({ at: "one", id }); });
  const drop = () => act(async () => { const { undo: back } = await dropLook(scope, id); toast("The look back is taken out.", { action: "Undo", undo: true, onAction: undo(back, "The look back is back.") }); show({ at: "list" }); });
  const out = (n: Note) => act(async () => { const { undo: back } = await dropNote(scope, n); toast("Your note is taken out.", { action: "Undo", undo: true, onAction: undo(back, "Your note is back.") }); show({ at: "one", id }); });
  const open = (task: string, title: string) => { if (openTask(scope, task)) { closeLooks(); focusFrontView(); } else toast(`“${title}” could not be opened here`, { icon: "warn" }); };
  const copies = !held && l.notes.length > 0, heads = Object.fromEntries(PARTS.map((p) => [p, PART_WORDS[p].head])) as Record<Part, string>;
  const copy = () => copyText(lookText(l, place, heads, (n) => { const s = standsOf(n, scope); return { title: s.title, stands: STANDS[s.is] }; }), "The look back is copied.");
  const old30 = t - l.look.asked >= LOOK_OPEN_MS;
  const asked = useWhoCanAnswer(scope, own && l.open), wait = own && writesWords(l, asked, me);
  return (
    <Dialog class="look" title={l.look.about} sub={`${starterWords(l, scope)} asked how it went ${agoInline(l.look.asked)}. ${l.open ? (l.look.until ? closesWords(l.look.until, t) : "") : `Closed ${agoInline(l.ended ?? l.look.at)}.`}`} width={820} onClose={shut} footer={<>
      {more && <Button class="look-aside" kind="ghost" disabled={busy} onClick={() => show({ at: "list" })}>All look backs</Button>}
      <Button onClick={closeLooks} disabled={busy}>Close</Button>
      {may && l.open && <Button kind={waits ? "primary" : ""} disabled={busy} onClick={() => show({ at: "write", id, step: 0 })}>{hasDraft(scope, id) ? "Go on writing" : waits ? "Write yours" : "Write more"}</Button>}
      {may && !l.open && hasDraft(scope, id) && <Button disabled={busy} onClick={() => show({ at: "write", id, step: 0 })}>What you had written</Button>}
    </>}>
      <div ref={box} class="look-lists" tabIndex={-1}>
        {old}
        {last && <p class="look-last"><Icon name={last.done === last.total ? "check" : "history"} size={14} /><span>From “{last.l.look.about}”, {last.done === last.total ? (last.total === 1 ? "the next step is done." : `all ${last.total} next steps are done.`) : last.done ? `${last.done} of ${some(last.total, "next step")} ${last.done === 1 ? "is" : "are"} done.` : `${last.total === 1 ? "the next step is" : `all ${last.total} next steps are`} still open.`}</span><Button size="sm" kind="ghost" label={`See the next steps of ${last.l.look.about}`} onClick={() => show({ at: "one", id: last.l.look.id }, "#look-next")}>See them</Button></p>}
        {!l.notes.length ? <Empty icon="history" title={l.open ? "Nobody has written yet" : "Nobody wrote"} sub={waits ? "Three short questions. Everyone sees who wrote what." : undefined} />
          : held ? (
            <div class="look-first">
              <div class="look-faces" aria-hidden="true">{l.people.slice(0, 5).map((p) => <Avatar key={p} size={28} name={l.notes.find((n) => n.by === p)?.byName ?? "?"} />)}</div>
              <p><strong>{wroteWords(l.people.length)}.</strong> Write yours first, so that you say what you saw yourself.</p>
              <Button size="sm" onClick={onRead}>Read them now</Button>
            </div>
          ) : (
            <div ref={cols} class="look-cols">
              {PARTS.map((p) => { const of = notes(p); return (
                <section key={p} class="look-col" data-part={p} aria-labelledby={`look-${p}`}>
                  <h3 id={`look-${p}`}>{PART_WORDS[p].head}{of.length > 0 && <span>{of.length}</span>}</h3>
                  {of.length ? <ul>{of.map((n) => <NoteRow key={n.key} n={n} l={l} scope={scope} busy={busy} may={may} task={l.next.find((x) => x.ref === n.ref) ? "On the board" : null}
                    nameOf={(u) => (u === me ? "You" : names.get(u) ?? "A teammate")} onTask={may && board ? () => show({ at: "task", id, note: n }) : undefined} onChange={() => show({ at: "words", id, note: n })} onOut={() => void out(n)} />)}</ul>
                    : <p class="look-line">Nothing here{l.open ? " yet" : ""}.</p>}
                </section>
              ); })}
            </div>
          )}
        {!held && (l.notes.length > 0 || l.next.length > 0) && (
          <section class="look-sec" aria-labelledby="look-next">
            <h3 id="look-next" tabIndex={-1}>Next steps</h3>
            {l.next.length > 0 ? <ul class="team-list look-rows">{l.next.map((n) => { const s = standsOf(n, scope), can = s.is !== "gone"; return (
              <li key={n.key} data-done={s.is === "done" ? "" : undefined}><ListRow size="lg" wrap icon={s.is === "done" ? "check" : "kanban"} title={s.title} sub={STANDS[s.is]} {...(can && board ? { onClick: () => open(n.task, s.title) } : {})} /></li>
            ); })}</ul> : <p class="look-line">{may && board ? "Pick what to change first, and make it a task that somebody does." : "None yet."}</p>}
            {may && board && <Button size="sm" kind="ghost" icon="plus" disabled={busy} onClick={() => show({ at: "task", id, note: null })}>Add a next step</Button>}
          </section>
        )}
        {wait && <p class="look-line" data-look-waits="">{wait}</p>}
        {(own || copies) && (
          <div class="look-acts">
            {copies && <Button size="sm" kind="ghost" icon="copy" onClick={copy}>Copy</Button>}
            {own && <>{l.open ? <Button size="sm" kind="ghost" disabled={busy} onClick={() => void close()}>Close the look back</Button> : !old30 && <Button size="sm" kind="ghost" disabled={busy || all.open.length >= LOOKS_MAX} onClick={() => void again()}>Open again</Button>}
            <Button size="sm" kind="ghost" disabled={busy} onClick={() => void drop()}>Take out</Button></>}
          </div>
        )}
        {!may && l.open && <p class="look-line">Only people who can make changes in {place} can write.</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

const MENU_W = 208;
function NoteRow({ n, l, scope, busy, may, task, nameOf, onTask, onChange, onOut }: { n: Note; l: Looked; scope: CollabScope; busy: boolean; may: boolean; task: string | null; nameOf: (user: string) => string; onTask?: () => void; onChange: () => void; onOut: () => void }) {
  const me = scope.self?.id, own = n.by === me, said = n.too.includes(me ?? ""), k = n.too.length, can = may && l.open && !own, [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [failed, setFailed] = useState<string | null>(null);
  const run = (f: () => void) => () => { setMenu(null); f(); }, who = n.too.map(nameOf).join(", "), change = own && may && l.open;
  const press = async () => { setFailed(null); const why = await pressToo(scope, l.look.id, n.ref); if (why) setFailed(`Not changed. ${why}`); };
  return (
    <li class="look-note" data-note={n.key} data-flip-key={n.key} tabIndex={-1}>
      <p>{markWords(n.text, wordsIn(scope), openWord)}</p>
      <div class="look-by">
        <Avatar size={18} name={n.byName} /><span class="look-who">{own ? "You" : n.byName}{n.via && ` via ${n.via}`}{task && <span class="look-made" title={task}><Icon name="kanban" size={14} /><span class="sr-only">. {task}</span></span>}</span>
        {can ? <Button size="sm" kind="ghost" class="look-too" pressed={said} label={`Me too${k ? `, ${k} so far` : ""}: ${n.text}`} title={k ? who : undefined} onClick={() => void press()}>Me too{k > 0 && <RollingTally value={k} />}</Button>
          : k > 0 && <span class="look-too" title={who}>Me too <span>{k}</span><span class="sr-only">: {who}</span></span>}
        {(onTask || change) && <Button size="sm" kind="ghost" icon="more" label={`Options for: ${n.text}`} haspopup="menu" expanded={!!menu} disabled={busy}
          onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, b.right - MENU_W), y: b.bottom + 4 }); }} />}
      </div>
      {failed && <ErrorNote error={failed} />}
      {menu && <Popover x={menu.x} y={menu.y} width={MENU_W} onClose={() => setMenu(null)} label="Options for this note">
        {onTask && <MenuItem icon="kanban" onClick={run(onTask)}>Make a task…</MenuItem>}
        {change && <MenuItem icon="edit" onClick={run(onChange)}>Change…</MenuItem>}
        {change && <MenuItem icon="trash" onClick={run(onOut)}>Take out</MenuItem>}
      </Popover>}
    </li>
  );
}
