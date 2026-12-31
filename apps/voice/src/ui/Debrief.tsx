// The debrief view: Record (explicit, with a visible "Recording" banner) or paste → editable draft, which goes to any app with "Send to…"
// or, for a person with a team, there: exact preview → share. The draft lives in a DebriefSession, in memory; until it is finished its words
// are also kept on this device (useUnfinished.ts), so closing Voice loses none of them. The recording is not.
// In a team workspace the draft can go to the workspace itself, and what the team shared there is listed under the card (Handoffs.tsx).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Checkbox, Disclosure, Field, LinkButton, Pill, SettingRow, Spinner, TextArea, Toggle, SETTLE_SM, personActed, settle } from "@mini/kit";
import { mini } from "@mini/sdk";
import { emptyVoiceSession } from "@mini/sdk/voice-session";
import type { AccessChange } from "@mini/types/accessChange";
import { libraryTarget, micTakenBanner } from "../accessTaken";
import { KEEP_MOST, pointOf } from "../core/teamHandoff";
import { isMessageKey, shortOf } from "../core/teamSay";
import { countTerm, leftOut, leftOutNote, renamedSaid, taskFor, type Line, type LineGroup, type Project } from "../core/debrief";
import { dueIn, isAllKept, keepPlan, type KeepApps, type Kept } from "../core/debriefKeep";
import { dayOf } from "../core/recent";
import { madeOf, readDebrief, type DebriefWords } from "../core/unfinished";
import { DebriefSession, teamProject, type DebriefPlatform, type DebriefState } from "../session/debrief";
import { AddLine, Group, GrowField } from "./DebriefParts";
import { HandoffList, HandoffPage, hasOpen, StillOpen } from "./Handoffs";
import { KeepDebrief, WAITS } from "./KeepDebrief";
import { Listening, notesWithNews } from "./Listening";
import { MoveLine } from "./MoveLine";
import { MessagePage, MessagesHere } from "./Said";
import { joined } from "../words/take";
import { SpeakBox } from "./SpeakBox";
import { sendTo } from "./sendTo";
import { GO_KEY, goTitle, isGo } from "./goKey";
import { tell } from "./tell";
import type { Speech } from "./useDictation";
import { useUnfinished } from "./useUnfinished";
import { useLook, useNamed, type HandoffsView } from "./useHandoffs";
import type { SaidView } from "./useSaid";
import { WhoFor } from "./WhoFor";
import "./debrief.css";

const EXAMPLE = "For example: We met the new supplier and agreed the price. Who tells the shop? Priya will write it down.";
const NOBODY: SaidView["people"] = { me: "", list: [], whole: false, ask: () => {} };
/** Where nothing listens: the box to answer in says so, and typing works. */
const NO_SPEECH: Speech = { state: emptyVoiceSession(), call: async () => undefined };

function useSession(platform: DebriefPlatform): [DebriefSession, DebriefState] {
  const session = useMemo(() => new DebriefSession(platform), [platform]);
  const [state, setState] = useState<DebriefState>(session.state);
  useEffect(() => { setState(session.state); const off = session.subscribe(() => setState(session.state)); return () => { off(); session.dispose(); }; }, [session]);
  // What it can touch (Labs): the shell says, only with that switch on, when the person took the microphone away on the map
  // or put it back (accessTaken.ts).
  useEffect(() => mini.on("access", (c: AccessChange) => session.access(c)), [session]);
  return [session, state];
}

/** The words that would be lost if Voice closed now, or null: nothing is written, or it went where it was to go. */
export function stillToDo({ phase, draft: d, sent }: Pick<DebriefState, "phase" | "draft" | "sent">, typed: string, gone: DebriefState["draft"], kept: Kept | null): DebriefWords | null {
  if (!d) return typed.trim() ? { text: typed } : null;
  // Once part of it is in a project, or may be, a draft that came back could send those lines again. A workspace takes one draft once.
  if (d === gone || sent > 0 || (phase === "publishing" && !d.project?.team)) return null;
  if (kept?.draft !== d.id) return { draft: d };
  const plan = keepPlan(d, Date.now());
  return plan && isAllKept(plan, kept) ? null : { draft: d, made: { note: kept.note, tasks: [...kept.tasks] } };
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

function ElapsedTime({ since }: { since: number | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (since === null) return;
    setNow(Date.now());
    // The timer is display only (the recording itself runs elsewhere), so a frame the shell has parked ticks nothing.
    return mini.activeInterval(() => setNow(Date.now()), 500, { resume: "always" });
  }, [since]);
  const elapsed = since === null ? 0 : Math.max(0, Math.floor((now - since) / 1000));
  return <span class="rec-time num" role="timer" aria-live="off" aria-label={`Recording time ${clock(elapsed)}`}>{clock(elapsed)}</span>;
}

/** What a finished share did. The banner that says it adds what became of the recording and the draft. `waits`: it has not gone yet. */
function sharedSaid({ project, items, handoff }: NonNullable<DebriefState["published"]>, waits: boolean): string {
  if (handoff) return waits ? `You are offline. Your handoff goes to ${project} when you are back online, and waits on this device until then.` : `Shared with everyone in ${project}.`;
  return `Shared ${items} item${items === 1 ? "" : "s"} to ${project}.`;
}

/** `went`: "Send to…" already gave it to another app. */
const discarded = (went: boolean) => (went ? "Draft closed. What you kept or sent is in the app it went to." : "Draft discarded. Nothing was shared.");
function phaseSaid(st: Pick<DebriefState, "phase" | "draft" | "published">, waits: boolean, went: boolean): string {
  switch (st.phase) {
    case "capturing": return "Recording. Only this view is recording, and only until you stop.";
    case "transcribing": return "Working on your debrief…";
    case "draft": return st.draft ? "Your draft is ready to check." : "";
    case "cancelled": return discarded(went);
    case "published": return st.published ? sharedSaid(st.published, waits) : "";
    default: return "";
  }
}

/** `messages`: what people said to the team, in the same workspace, and its phase as with `handoffs`. `handoffs`: what the team shared in this workspace; left out, or its phase "none", in a person's own. `asked`: the handoff or message Mini wants shown.
 *  `shown`: whether this page is the one in sight. `onHold`: whether there is work here that leaving this page would lose, so the page is
 *  kept while the person looks elsewhere in Voice. `sentDraft`: opened to see the draft with this id again, from the app it was sent to. */
export function Debrief({ platform, handoffs: v, messages: said, asked, onAsked, shown = true, onHold, sentDraft }: { platform: DebriefPlatform; handoffs?: HandoffsView; messages?: SaidView; asked?: string | null; onAsked?: () => void; shown?: boolean; onHold?: (hold: boolean) => void; sentDraft?: string }) {
  const [s, st] = useSession(platform);
  const [pasted, setPasted] = useState("");
  /** When these words were written: the page may stay open overnight before they become a draft. */
  const wroteAt = useRef(Date.now());
  useEffect(() => { wroteAt.current = Date.now(); }, [pasted]);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [rename, setRename] = useState({ from: "", to: "" }), [renamed, setRenamed] = useState("");
  const [more, setMore] = useState(false);
  const d = st.draft;
  const none = projects?.length === 0;
  const [speaking, setSpeaking] = useState(false), [keeping, setKeeping] = useState(false), [apps, setApps] = useState<KeepApps | null>(null), [kept, setKept] = useState<Kept | null>(null);
  const hold = speaking || pasted.trim() !== "" || ["draft", "previewing", "publishing", "publish_failed"].includes(st.phase);
  useEffect(() => { onHold?.(hold); }, [hold]);
  const [sending, setSending] = useState(false), [sent, setSent] = useState(""), [went, setWent] = useState(false);
  useEffect(() => { if (d) setWent(false); }, [d?.id]);
  useEffect(() => setSent(""), [d]);
  /** The draft as it was when it went to another app: finished, unless it is changed after that. */
  const [gone, setGone] = useState<DebriefState["draft"]>(null);
  /** The words that were here were finished or discarded in another window. */
  const [elsewhere, setElsewhere] = useState(false);
  useEffect(() => { if (d || pasted) setElsewhere(false); }, [!!d, !!pasted]);
  const unfinished = useUnfinished<DebriefWords>("debrief", stillToDo(st, pasted, gone, kept), {
    read: readDebrief,
    restore: (w) => { if ("text" in w) setPasted(w.text); else { setKept(madeOf(w)); s.restore(w.draft); } },
    leave: (there) => { setPasted(""); setKept(null); setGone(null); s.leave(); setElsewhere(!!there); },
  });
  const written = unfinished.from === null ? "" : dayOf(unfinished.from, Date.now());
  const fromBefore = unfinished.from !== null && <p class="sub">From {written === "Today" ? "" : `${written}, `}<span class="num">{new Date(unfinished.from).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span>. Kept on this device until you finish it.</p>;
  const send = async () => {
    const out = s.forSending();
    if (!out || !d || sending) return;
    setSending(true);
    const ok = await sendTo(out.title, out.text, { view: "main", params: { debrief: d.id } }).finally(() => setSending(false));
    if (ok) { setWent(true); setGone(d); }
    if (ok) setSent("Sent. The draft stays here until you discard it.");
  };
  // Read for each draft, and again when the person comes back to a draft that had no project to go to (they may have just made one in Board).
  useEffect(() => {
    if (!d) return;
    const read = () => void s.listProjects().then(setProjects).catch(() => setProjects((was) => was ?? []));
    read();
    if (!none) return;
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [d?.id, none]);
  // A debrief of one's own can end as a note and as tasks on the own board, where both are here. In a team it is shared instead.
  const alone = !v || v.phase === "none";
  useEffect(() => {
    let live = true;
    if (alone) void s.keepApps().then((a) => { if (live) setApps(a); }, () => { /* "Send to…" is still there */ }); else setApps(null);
    return () => { live = false; };
  }, [d?.id, alone]);
  // The draft's rarer parts are folded; the fold opens by itself when something sensitive is about to be shared.
  useEffect(() => { if (d?.keepTranscript || d?.excerpts.some((x) => x.flagged && !x.removed)) setMore(true); }, [d?.keepTranscript, d?.excerpts]);
  // The workspace is a place to share to once its handoffs are open and this person may add to them.
  const team = v?.canWrite && v.team ? v.team : null, hasProjects = !!projects?.length;
  /** Sharing with a team is the main way only for somebody who has one. "Send to…" always works. */
  const canShare = !!team || hasProjects;
  useEffect(() => s.setTeam(team), [s, team]);
  const keepsTasks = !!apps && !canShare && !!d?.tasks.some((t) => t.included && !leftOut(d, t));
  const resting = ["idle", "cancelled", "failed", "published", "transcribe_failed"].includes(st.phase);
  /** The handoff or message that is open, and at which question or task, and how the list was left: which one was open, and what was done to it. */
  const [open, setOpen] = useState<{ key: string; point?: string; answer?: { question: string }; /** The message is to be handed to somebody. */ hand?: true } | null>(null);
  const [left, setLeft] = useState<{ key: string; point?: string; said: string } | null>(null);
  // What became of what was just shared with the workspace is in the list; once it is not there any more, nothing is said of it.
  const shared = st.published?.handoff ? v?.list.find((h) => h.key === st.published?.handoff) : undefined;
  const published = st.published && (!st.published.handoff || shared) ? st.published : null, waits = !!shared?.waiting;
  const listed = !!v && v.phase !== "none" && resting;
  // Not while a handoff is open: the person is reading it or writing in it.
  const [back] = v?.returned ?? [];
  // Nor before what was kept here is back.
  useEffect(() => { if (back && !open && unfinished.ready && s.takeBack(back)) v?.returned.shift(); }, [back, st.phase, open, unfinished.ready]);
  // Another workspace, or its handoffs opened again: what was open here is not there.
  useLayoutEffect(() => { setOpen(null); setLeft(null); }, [v?.team]);
  // The mark on the mode switch goes at the first look; one of them stays marked until it is opened or heard.
  useLook(v, listed && shown && !open);
  useLook(said, listed && shown && !open);
  // A handoff or a message Mini asked for waits for the room, and for a recording to end. It opens over a draft, which stays as it is under it.
  const drafting = ["draft", "previewing", "publish_failed"].includes(st.phase), free = resting || drafting;
  const toMessage = !!asked && isMessageKey(asked), room = toMessage ? said : v;
  // The handoffs come first: when they open, what was open here goes.
  const ready = !!room?.team && room.status !== "loading" && room.status !== "closed" && v?.phase !== "opening";
  useEffect(() => { if (asked && shown && ready && free) { setLeft(null); setOpen({ key: asked }); onAsked?.(); } }, [asked, shown, ready, free]);
  const message = said?.team && open && free && isMessageKey(open.key) ? { key: open.key, message: said.status === "access-removed" ? undefined : said.list.find((m) => m.key === open.key) } : null;
  const page = v?.team && open && free && !isMessageKey(open.key) ? { ...open, handoff: v.status === "access-removed" ? undefined : v.list.find((h) => h.key === open.key) } : null;
  const { message: one } = message ?? {};
  useNamed(!shown ? undefined : one ? { key: one.key, title: shortOf(one.text), waiting: one.waiting } : page?.handoff);
  // Recording, the draft and its preview take each other's place, and a page that closes gives it back. A page that opens settles itself.
  const root = useRef<HTMLDivElement>(null), step = message || page ? "page" : resting ? "start" : ["publishing", "publish_failed"].includes(st.phase) ? "previewing" : st.phase, stepWas = useRef(step);
  useLayoutEffect(() => {
    if (stepWas.current === step) return;
    stepWas.current = step;
    if (root.current && step !== "page" && personActed()) settle(root.current, SETTLE_SM);
    // The button that brought it stands under a long text, so the step opens at its first line and not somewhere in its middle.
    const page = root.current, el = page?.querySelector<HTMLElement>(".deb-step");
    if (el && page && el.getBoundingClientRect().top < page.getBoundingClientRect().top) el.scrollIntoView({ block: "start" });
  }, [step]);
  const draftEl = useRef<HTMLElement>(null);
  // A press that ends a step takes its own button away. The keyboard goes to the step that came, never to a button in it: from
  // Preview it landed on Share, past the words to check, where a key still held down shared them.
  const inside = useRef(false);
  useEffect(() => {
    const on = (e: FocusEvent) => { inside.current = !!root.current?.contains(e.target as Node); };
    document.addEventListener("focusin", on);
    return () => document.removeEventListener("focusin", on);
  }, []);
  useLayoutEffect(() => {
    if (step === "page" || step === "capturing" || !inside.current || (document.activeElement && document.activeElement !== document.body)) return;
    (root.current?.querySelector<HTMLElement>(".deb-undo button") ?? root.current?.querySelector<HTMLElement>(".deb-step"))?.focus({ preventScroll: true });
  }, [step]);
  // The page went and left the draft it was opened over: the keyboard goes back into it.
  useEffect(() => { if (left && drafting) draftEl.current?.focus(); }, [left]);
  useEffect(() => setLeft(null), [d?.id]);
  const own = st.preview?.handoff ? v?.list.filter((h) => h.mine) ?? [] : [], oldest = own.length >= KEEP_MOST ? own[own.length - 1] : undefined;
  const taken = micTakenBanner(st.taken, d ? "draft" : pasted.trim() ? "typed" : null);
  const openLibrary = () => { try { mini.ui.openView(libraryTarget()); } catch { /* not hosted */ } };

  const newsFirst = useRef(true);
  const canRecord = platform.canRecord();
  // Without speech-to-text on this device a recording ends in typing it out, so the text box is the main way and says why.
  const textFirst = !st.canTranscribeHere;
  /** Said into the box like a message to the team, where Voice itself is there to listen. */
  const speech = textFirst ? said?.speech : undefined;
  const move = (from: LineGroup, id: string, to: LineGroup) => {
    s.moveLine(from, id, to);
    // The line went with the keyboard on it: it goes along to its words in the new place, the last under that heading.
    requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) [...draftEl.current?.querySelectorAll<HTMLElement>(`[data-group="${to}"] textarea`) ?? []].at(-1)?.focus(); });
  };
  const row = (group: LineGroup, l: Line) => (
    <LineRow key={l.id} group={group} due={group === "tasks" && d && (d.project ? !d.project.team : apps && !canShare) ? dueIn(d, l, Date.now())?.said ?? "" : ""} onMove={(to) => move(group, l.id, to)} text={l.text} included={l.included && !(d && leftOut(d, l))} note={d && leftOut(d, l) ? leftOutNote(d, l) : null}
      onText={(t) => s.editLine(group, l.id, { text: t })}
      onInclude={(v) => { if (v && d && leftOut(d, l) && l.from) s.setExcerptRemoved(l.from, false); s.editLine(group, l.id, { included: v }); }} />
  );

  const adding = (group: LineGroup) => <AddLine key={`${d?.id} ${group}`} group={group} onAdd={(text) => s.addLine(group, text)} />;

  // A question read aloud is answered where it stands, by speaking. The place in what is read is kept.
  const answer = (key: string, question: string) => { said?.listen.answer(); setLeft(null); setOpen((was) => ({ key, point: was?.key === key ? was.point : pointOf("question", question), answer: { question } })); };
  // Its own recording must not have the voice in it.
  const recording = st.phase === "capturing", quiet = said?.listen.pause;
  useEffect(() => { if (recording) quiet?.(); }, [recording]);
  const player = (offer: boolean, foot = false) => said && said.phase !== "none" && shown && !recording && <Listening key="listening" v={said} handoffs={v} offer={offer} foot={foot} onAnswer={answer} />;

  if (said && message) {
    return <div ref={root} class="vbody debrief"><MessagePage key={message.key} at={message.key} v={said} message={message.message} hand={open?.hand} overDraft={drafting} onBack={(what = "") => { setLeft({ key: message.key, said: what }); setOpen(null); }} />{player(false, true)}</div>;
  }
  if (v && page) {
    return (
      <div ref={root} class="vbody debrief">
        <HandoffPage key={page.key} at={page.key} v={v} people={said?.people ?? NOBODY} listen={said?.listen} speech={said?.speech ?? NO_SPEECH} handoff={page.handoff} point={page.point} answer={page.answer} overDraft={drafting} onBack={(said = "") => { setLeft({ key: page.key, point: page.point, said }); setOpen(null); }} />
        {player(false, true)}
      </div>
    );
  }

  const toDraft = () => { s.submitTranscript(pasted, unfinished.from ?? wroteAt.current); setPasted(""); };
  const share = async () => {
    const title = st.preview?.handoff?.title;
    if (await s.publish() && team && title && s.state.published?.handoff) tell(team, "shared a handoff", { key: s.state.published.handoff, title });
  };
  // Someone who may only read comes for what is in the list, so it stands first.
  const listFirst = listed && v?.phase === "open" && !v.canWrite;
  // What is new stands before the box to write in. Where it goes is settled before it shows, so it neither pushes away a box somebody writes in nor jumps later.
  if (!said || !(notesWithNews(said) || said.listen.asked)) newsFirst.current = !pasted.trim() && document.activeElement?.tagName !== "TEXTAREA";
  const playerFirst = listFirst || (listed && newsFirst.current);
  const cameFrom = left && isMessageKey(left.key) ? left : null;
  const openOne = (key: string, point?: string) => { setLeft(null); setOpen({ key, point }); };
  const messages = listed && said && said.phase !== "none" && <MessagesHere key="messages" v={said} said={cameFrom?.said ?? ""} back={cameFrom?.key ?? ""} onOpen={(key, hand) => { setLeft(null); setOpen({ key, hand }); }} />;
  // What is asked of this person stands before what is only there to read.
  const todo = listed && v && hasOpen(v) && <StillOpen key="open" v={v} back={cameFrom ? null : left} onOpen={openOne} />;
  const list = listed && v && <HandoffList key="handoffs" v={v} quiet={!!said && said.status === "offline"} reading={said?.listen.at} said={cameFrom ? "" : left?.said ?? ""} back={cameFrom ? null : left} onOpen={openOne} />;

  return (
    <div ref={root} class="vbody debrief" data-phase={st.phase}>
      {/* One sentence per step, said here only; the clock beside "Recording" is never read out as it ticks. */}
      <div class="sr-only" role="status">{phaseSaid({ ...st, published }, waits, went)}</div>
      {taken && (
        <Banner class="access-taken" tone="warn" role="status" icon="lock" title={`${taken.title}.`}
          attrs={{ "data-access-taken": "microphone" }} action={<Button size="sm" onClick={openLibrary}>Open in Library</Button>}>
          {taken.held ? <>{taken.held} {taken.body}</> : taken.body}
        </Banner>
      )}

      {asked && v?.phase === "none" && <Banner role="status" onDismiss={onAsked}>That {toMessage ? "message" : "handoff"} belongs to a team. Open the team's workspace to read it.</Banner>}
      {asked && ready && !free && <Banner role="status">{toMessage ? "The message you asked for opens when your draft is ready." : "The handoff you asked for opens when your own is ready."}</Banner>}
      {drafting && left?.said && <p class="deb-said muted" role="status">{left.said}</p>}

      {st.phase === "capturing" && (
        <section class="vcard live">
          <div class="state-row"><Pill kind="danger" dot>Recording</Pill><ElapsedTime since={st.recordingSince} /></div>
          <p class="muted">Only this view is recording, and only until you stop. Nothing is sent anywhere.</p>
          <div class="btns"><Button kind="primary" icon="stop" onClick={() => void s.stop()}>Stop and make a draft</Button><Button kind="ghost" onClick={() => s.cancel()}>Cancel</Button></div>
        </section>
      )}

      {st.phase === "transcribing" && <section class="vcard deb-step" tabIndex={-1} aria-label="Making your draft"><div class="state-row"><Spinner size={14} /><span>Working on your debrief…</span></div></section>}

      {st.error && st.error.kind !== "taken" && (
        <Banner tone={st.error.kind === "unsupported" ? "warn" : "danger"} role="alert"
          action={st.phase === "transcribe_failed" && st.canTranscribeHere ? <Button size="sm" onClick={() => void s.retryTranscription()}>Try again</Button> : undefined}>
          {st.error.message}
        </Banner>
      )}

      {playerFirst && player(true)}
      {listFirst && messages}
      {listFirst && list}
      {resting && (
        <>
          {st.phase === "published" && published && <Banner tone={waits ? "info" : "ok"} icon={waits ? "clock" : undefined} role="note">{sharedSaid(published, waits)} The recording and draft are gone.</Banner>}
          {st.phase === "cancelled" && <p class="deb-said deb-undo muted">{discarded(went)}{st.canUndo && <> <LinkButton size="inline" onClick={() => { s.undoCancel(); setLeft(null); requestAnimationFrame(() => draftEl.current?.focus()); }}>Undo</LinkButton></>}</p>}
          {elsewhere && <p class="deb-said muted" role="status">That debrief was finished or discarded in another window.</p>}
          {sentDraft && !elsewhere && st.phase === "idle" && !pasted && <p class="deb-said muted" role="note">That draft is no longer here. What you sent is in the app you sent it to.</p>}
          <section class="vcard deb-step" tabIndex={-1} aria-label="Write a debrief" onKeyDown={(e) => { if (isGo(e) && !speaking && pasted.trim() && e.target instanceof HTMLTextAreaElement) { e.preventDefault(); toDraft(); } }}>
            <div>
              <h2 class="title">Write a debrief</h2>
              <p class="sub">Say or type what happened. Voice sorts it into a summary, open questions and tasks. You check every line, then {team ? <>share it with <span dir="auto">{team.name}</span> or send it to another app.</> : apps ? "keep it as a note and tasks, or send it to another app." : "send it to another app or a team project."}</p>
            </div>
            {fromBefore}
            {speech && said ? <SpeakBox label="Debrief text" value={pasted} onText={setPasted} speech={speech} long={{ placeholder: EXAMPLE, speak: "Record a debrief" }} onStart={() => said.listen.pause()} onBusy={setSpeaking} onLeft={() => (words) => setPasted((was) => joined(was, words))}
              first={(busy, deaf) => <Button kind={(pasted.trim() || deaf) && !busy ? "primary" : ""} disabled={busy || !pasted.trim()} shortcut={GO_KEY} title={goTitle("Make a draft from this text")} onClick={toDraft}>Make a draft from this text</Button>} /> : <>
            <TextArea ariaLabel="Debrief text" rows={6} resizable value={pasted} onInput={setPasted} placeholder={EXAMPLE} />
            <div class="btns">
              <Button kind={textFirst || pasted.trim() ? "primary" : ""} disabled={!pasted.trim()} shortcut={GO_KEY} title={goTitle("Make a draft from this text")} onClick={toDraft}>Make a draft from this text</Button>
              <Button kind={textFirst || pasted.trim() ? "" : "primary"} icon="mic" disabled={!canRecord} onClick={() => void s.start()}>Record a debrief</Button>
            </div>
            {textFirst && canRecord && st.phase !== "transcribe_failed" && <p class="sub deb-hint">This device cannot turn a debrief recording into text yet, so you would type it out afterwards.</p>}
            </>}
          </section>
        </>
      )}
      {!playerFirst && player(!!listed)}
      {todo}
      {!listFirst && messages}
      {!listFirst && list}

      {d && st.phase === "draft" && (
        <section ref={draftEl} tabIndex={-1} class="vcard deb-step deb-draft" aria-label="Draft debrief">
          <h2 class="sr-only">Draft debrief</h2>
          {fromBefore}
          <Field label="Title" value={d.title} onInput={(v) => s.setTitle(v)} />

          <Group title="Summary" none={d.summary.length === 0 && "No summary lines."} foot={adding("summary")}>{d.summary.map((l) => row("summary", l))}</Group>
          <Group title="Open questions" none={d.questions.length === 0 && "No open questions."} foot={adding("questions")}>{d.questions.map((l) => row("questions", l))}</Group>
          <Group title="Proposed tasks" none={d.tasks.length === 0 && "No tasks."} foot={adding("tasks")}>
            {d.tasks.map((t) => (
              <div key={t.id} class="task-row">
                {row("tasks", t)}
                {t.included && !leftOut(d, t) && d.project?.team && (
                  <div class="task-who">
                    <WhoFor people={said?.people ?? NOBODY} name={taskFor(t)} id={taskFor(t) ? t.assignee.typedId : undefined} team={d.project.name} self onPick={(p) => s.setTaskFor(t.id, p.name, p.id)}>
                      <label class="who-name"><span class="sub">For</span><input class="inp" aria-label={`Who “${t.text}” is for`} placeholder="Anyone" maxLength={80} value={taskFor(t)} onInput={(e) => s.setTaskFor(t.id, (e.target as HTMLInputElement).value)} /></label>
                    </WhoFor>
                  </div>
                )}
                {t.included && !leftOut(d, t) && !d.project?.team && (d.project || (hasProjects && t.assignee.heard)) && (
                  <div class="task-who">
                    {d.project && <select class="inp" aria-label={`Assignee for ${t.text}`} disabled={st.projectPending} value={t.assignee.member?.id ?? ""} onChange={(e) => s.setAssignee(t.id, (e.target as HTMLSelectElement).value || null)}>
                      <option value="">Unassigned</option>
                      {d.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>}
                    {t.assignee.heard && !t.assignee.member && <p class="sub task-note" role="note">{t.assignee.note ?? `Heard "${t.assignee.heard}". Pick who it is, or leave it unassigned.`}</p>}
                  </div>
                )}
              </div>
            ))}
          </Group>

          <Disclosure class="deb-fold" title="More options" sub="Transcript lines, name fixes, full transcript" open={more} onToggle={setMore}>
            <div class="deb-more">
              {d.excerpts.length > 0 && (
                <Group title="Transcript excerpts" sub="Uncheck anything you don't want to send. Lines that look like secrets or contact details start unchecked.">
                  {d.excerpts.map((x) => (
                    <div key={x.id} class={`excerpt ${x.removed ? "removed" : ""}`}>
                      <Checkbox checked={!x.removed} onChange={(v) => s.setExcerptRemoved(x.id, !v)} label={<>{x.flagged && <><Pill kind="warn">Looks sensitive</Pill> </>}{x.text}</>} />
                    </div>
                  ))}
                </Group>
              )}

              <Group title="Fix a name">
                <form class="deb-fix" onSubmit={(e) => {
                  e.preventDefault();
                  const from = rename.from.trim(), to = rename.to.trim();
                  if (!from || !to) return;
                  const n = countTerm(d, from);
                  setRenamed(renamedSaid(n, from, to));
                  // Its button turns off with the boxes empty. A name that is not there stays, to be put right.
                  e.currentTarget.querySelector("input")?.focus();
                  if (n.draft || n.transcript) { s.renameTerm(from, to); setRename({ from: "", to: "" }); }
                }}>
                  <input class="inp" aria-label="Heard as" placeholder="Heard as" value={rename.from} onInput={(e) => { setRenamed(""); setRename({ ...rename, from: (e.target as HTMLInputElement).value }); }} />
                  <input class="inp" aria-label="Should be" placeholder="Should be" value={rename.to} onInput={(e) => setRename({ ...rename, to: (e.target as HTMLInputElement).value })} />
                  <Button type="submit" disabled={!rename.from.trim() || !rename.to.trim()}>Replace everywhere</Button>
                </form>
                <p class={renamed ? "sub" : "sr-only"} role="status">{renamed}</p>
              </Group>

              <SettingRow title="Include the transcript" sub="Adds the checked lines above to what is sent, word for word." control={<Toggle label="Include the transcript in what is sent" on={d.keepTranscript} onChange={(v: boolean) => s.setKeepTranscript(v)} />} />
            </div>
          </Disclosure>

          {team && !hasProjects ? (
            <div class="deb-field"><h3 class="deb-h">Share to</h3><p dir="auto">Everyone in {team.name}</p></div>
          ) : canShare && (
            <label class="deb-field"><span class="deb-h">{team ? "Share to" : "Team project"}</span>
              <select class="inp" aria-label={team ? "Share to" : "Project"} value={d.project?.id ?? ""} onChange={(e) => { const id = (e.target as HTMLSelectElement).value; void s.chooseProject(team?.key === id ? teamProject(team) : projects?.find((x) => x.id === id) ?? null); }}>
                {team ? <option value={team.key}>Everyone in {team.name}</option> : <option value="">Choose a project…</option>}
                {team ? <optgroup label="Projects in Board">{projects?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup> : projects?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}
          {team && <p class="sub deb-where">{d.project?.team ? "They read it here in Voice, answer its questions and take its tasks." : "The handoff and each task are added to this project in Board."}</p>}

          {st.projectPending && <p class="sub" role="status">Loading project members…</p>}
          {apps && !canShare && <KeepDebrief key={d.id} d={d} was={kept} onStep={setKept} apps={apps} ready={() => !!s.forSending()} onKept={() => setWent(true)} onBusy={setKeeping} />}
          <div class="btns">
            {canShare && <Button kind="primary" disabled={!d.project || st.projectPending} onClick={() => s.showPreview()}>Preview what will be shared</Button>}
            <Button kind={canShare || keepsTasks ? "" : "primary"} icon="send" disabled={sending || keeping} onClick={() => void send()}>Send to…</Button>
            <Button kind="ghost" disabled={keeping} onClick={() => s.cancel()}>{went ? "Close draft" : "Discard draft"}</Button>
          </div>
          <p class="sub" role="status">{sent || (none && !team && !apps ? "The ticked lines go to an app you pick. To hand them to a team, add a project in Board." : "")}</p>
        </section>
      )}

      {st.preview && ["previewing", "publishing", "publish_failed"].includes(st.phase) && (
        <section ref={draftEl} tabIndex={-1} class="vcard deb-step" aria-label="Preview">
          <div>
            <h2 class="title">{st.preview.handoff ? `Exactly what everyone in ${st.preview.project.name} will see` : `Exactly what ${st.preview.project.name} will receive`}</h2>
            <p class="sub">{st.preview.transcriptIncluded ? "The transcript text is included." : "The transcript is not included."} The recording is never shared.{st.preview.handoff && " Your name goes with it."}</p>
            {oldest && <p class="sub">You can share {KEEP_MOST} at a time, so your oldest one, “{oldest.title}”, is taken away when you share this.</p>}
          </div>
          <ol class="deb-items">{st.preview.items.map((i) => (
            <li key={i.key}>
              <div class="deb-item-h"><Pill kind={i.kind === "handoff" ? "progress" : "neutral"}>{i.kind === "handoff" ? "Handoff" : "Task"}</Pill><strong>{i.title}</strong>{i.assignee && <span class="muted">for {i.assignee.name}</span>}{i.due && <span class="muted">due {i.due.said}</span>}</div>
              {i.notes && <div class="deb-notes">{i.notes}</div>}
            </li>
          ))}</ol>
          <div class="btns">
            <Button kind="primary" busy={st.phase === "publishing"} disabled={st.phase === "publishing"} onClick={() => void share()}>{st.phase === "publishing" ? "Sharing…" : st.preview.handoff ? `Share with the ${v?.team?.noun ?? "workspace"}` : "Share"}</Button>
            <Button kind="ghost" disabled={st.phase === "publishing"} onClick={() => s.backToDraft()}>Back to the draft</Button>
          </div>
          {st.waits && <p class="sub" role="status">{WAITS}</p>}
        </section>
      )}
    </div>
  );
}

/** One line of the draft: a tick to share it and its words, in a box that grows so a long line is read whole. */
function LineRow({ group, due, onMove, text, included, note, onText, onInclude }: { group: LineGroup; /** The day the task will be due, as it is said. */ due: string; onMove: (to: LineGroup) => void; text: string; included: boolean; note: string | null; onText: (t: string) => void; onInclude: (v: boolean) => void }) {
  return (
    <div class="line-row" data-group={group} data-out={included ? undefined : ""}>
      <Checkbox checked={included} onChange={onInclude} label={<span class="sr-only">Include “{text}”</span>} />
      <div class="line-body">
        <GrowField label="Line text" value={text} onInput={onText} />
        {note ? <p class="sub">{note}</p> : due && included && <p class="sub line-due">Due {due}</p>}
      </div>
      <MoveLine from={group} text={text} onMove={onMove} />
    </div>
  );
}
