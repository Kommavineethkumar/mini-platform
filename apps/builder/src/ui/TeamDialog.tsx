// The maker's side of showing an app to the team (docs/design/builder-team-apps.md): what the team gets and a question for them
// before the first time; after it what they said. A newer version, another question and stopping are each a step of their own from there.
import { mini } from "@mini/sdk";
import { Banner, Button, Checkbox, Dialog, Field, Radio, Select, TextArea, LinkButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { MAX_CHANGED, MAX_QUESTION, type TeamAnswer, type TeamApp, type TeamComment } from "../core/teamApps";
import { tablesOf } from "../core/app/records";
import { names } from "../core/teamAsks";
import { MAX_HAND_NOTE, type TeamHand } from "../core/teamHand";
import { otherVersions, pickLines, type TeamPick } from "../core/teamPicks";
import { askedSince, openComments } from "../core/teamTodo";
import { answeredByUse } from "../core/teamWork";
import type { AppDraft } from "../core/types";
import { StopShowing } from "./StopShowing";
import { TeamAnswers, TeamComments, TeamPicked } from "./TeamComments";
import { TeamSuggested } from "./TeamSuggested";
import { agoInside } from "./when";
import "./TeamApps.css";

export interface TeamDialogProps {
  /** The app, the workspace or project, and the version that is open here. */
  name: string;
  team: string;
  number: number;
  /** The app as the team has it. Absent: it is not shown yet. */
  shown?: TeamApp;
  /** The open version is not the one that the team has. */
  behind: boolean;
  /** What was asked for since the version that the team has, as a first word on what is new. */
  since?: string;
  /** The app itself, for which comments were asked for since the version that the team has. */
  app?: AppDraft;
  comments: readonly TeamComment[];
  answers: readonly TeamAnswer[];
  /** Which of the two versions they prefer, where the team has two. */
  picks?: readonly TeamPick[];
  /** The versions of it that teammates suggest. */
  suggested: readonly TeamApp[];
  /** This app is a copy of a teammate's, which is shown here: it can be suggested for that one. `note` is what was asked for since; `behind` the version of it that this copy has, when the teammate shows a newer one. */
  origin?: { app: TeamApp; note: string; behind?: number };
  /** The comments on that app that the person said they would do. */
  doing?: readonly TeamComment[];
  /** Where the app stands, once the person hands it over; and the app that this one carries on from: who made that, and their note. */
  hand?: TeamHand;
  carries?: { by: string; note: string };
  /** People have it as an app of their own, added or shared: that one is handed over in Mini, not here. */
  given?: boolean;
  /** Say that someone else can carry on with it, with a note for them; and take that back. */
  onHand?: (note: string) => Promise<void>;
  onKeep?: () => Promise<void>;
  /** The teammates who asked for this app and wait for it (core/teamAsks.ts). */
  waiting?: readonly string[];
  /** False for someone who may only look: everything can be read and nothing changed. */
  canWrite: boolean;
  /** A change is being made: the version on screen is about to be another one, so nothing is shown until it is done. */
  busy: boolean;
  /** `suggest`: for the app that this one is a copy of, not as an app of its own. `changed`: what is new in this version; `answered`: the comments that are done with it;
   *  `beside`: the turn of the version that stands beside it, for the team to choose. */
  onShow: (question: string, suggest: boolean, changed: string, answered: string[], beside?: number) => Promise<string | undefined>;
  /** Goes to the version that this turn made. */
  onGoTo?: (turn: number) => void;
  onTry: (a: TeamApp) => void;
  /** Shows the app as the team has it, with the comments marked on it; `together`: to try it with them, on the same records. */
  onSee?: (together?: boolean) => void;
  /** The team can build it with the person: starts that, or shows who does. `building`: it is started. */
  onBuild?: () => Promise<void>;
  building?: boolean;
  /** Hands the app to one teammate, in Mini. Absent where Mini has no way to. */
  onTell?: () => void;
  onStop: () => Promise<void>;
  /** Puts these in the box, as one change to ask for. */
  onChange: (list: TeamComment[]) => void;
  /** Puts the words that a comment suggests into the app; and the comments whose words it has. */
  onWords: (c: TeamComment) => Promise<void>;
  worded?: ReadonlySet<string>;
  onDone: (c: TeamComment, done: boolean) => Promise<void>;
  onReply: (c: TeamComment, text: string) => Promise<void>;
  onClose: () => void;
}

export function TeamDialog({ name, team, number, shown, behind, since = "", app, comments, answers, picks = [], suggested, origin, doing = [], hand, carries, given = false, onHand, onKeep, waiting = [], canWrite, busy: making, onShow, onGoTo, onTry, onSee, onBuild, building, onTell, onStop, onChange, onWords, worded, onDone, onReply, onClose }: TeamDialogProps) {
  // Suggested or shown: chosen before the first time, and kept while the team has it.
  const [suggest, setSuggest] = useState(Boolean(origin));
  const forApp = shown ? Boolean(shown.of) : suggest && Boolean(origin);
  const maker = origin?.app.by ?? "The maker";
  const [note, setNote] = useState(shown?.of ? shown.question : origin?.note ?? "");
  const [plain, setPlain] = useState(shown && !shown.of ? shown.question : "");
  const question = forApp ? note : plain, setQuestion = forApp ? setNote : setPlain;
  // What is on screen once the app is shown: what they said, or one thing to do about it.
  const [view, setView] = useState<"read" | "version" | "question" | "hand" | "build" | "stop">("read"), [word, setWord] = useState("");
  // Until the person writes it themselves, what is new follows the app.
  const [news, setNews] = useState<string>();
  const telling = Boolean(shown) && behind && !forApp, changed = telling ? news ?? since : shown?.changed ?? "";
  // The same for the comments that it answers: ticked where they were asked for, until the person says otherwise.
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const open = openComments(comments);
  // For a suggested version these are the ones that the person said they would do, on the app that it is for.
  const answering = !forApp ? (telling ? open : []) : !shown || view === "version" ? doing : [];
  const asked = !answering.length ? new Set<string>() : forApp ? askedSince(app, { number: 1, version: "" }, answering) : new Set(shown ? [...askedSince(app, shown, answering), ...answeredByUse(app, answering)] : []);
  const isTicked = (c: TeamComment) => ticks[c.id] ?? (asked.has(c.id) || Boolean(c.work?.mine && c.work.made)), ticked = answering.filter(isTicked).map((c) => c.id);
  const whichAnswered = answering.length > 0 && (
    <fieldset class="bd-team-how">
      <legend class="lbl">Which comments does {forApp && !shown ? "it" : `version ${number}`} answer?</legend>
      {answering.map((c) => <Checkbox key={c.id} checked={isTicked(c)} onChange={(v) => setTicks((t) => ({ ...t, [c.id]: v }))} label={c.text} sub={c.part ? `${c.by}, on ${c.part.label}` : c.by} />)}
    </fieldset>
  );
  // The other of two versions: the one that the team has with this one, until the person picks another or none.
  const others = forApp ? [] : otherVersions(app), had = shown?.other && !behind ? others.find((v) => v.version === shown.other?.version) : undefined;
  const [pair, setPair] = useState<string>();
  const beside = others.find((v) => v.version === (pair ?? had?.version ?? ""));
  // What did not go along with a version that the team has by now: said where that is said, and not as if the version had not gone.
  const [left, setLeft] = useState<string>();
  const show = () => run(async () => setLeft((await onShow(question, forApp, changed, ticked, beside?.index)) || undefined), () => { setNews(undefined); setTicks({}); setPair(undefined); setView("read"); });
  const [busy, setBusy] = useState(false);
  const at = useRef<HTMLDivElement>(null), screen = shown ? view : "first", seen = useRef<string>(screen);
  useEffect(() => {
    if (seen.current === screen) return;
    seen.current = screen; setError(undefined);
    // The button that was pressed is gone: the keyboard goes to what there is to write, or to the window itself, which says its name.
    const to = view === "version" || view === "question" || view === "hand" ? at.current?.querySelector<HTMLElement>("textarea, input") : null;
    (to ?? at.current?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]'))?.focus({ preventScroll: true });
  }, [screen]);
  const [error, setError] = useState<string>();
  const run = async (work: () => Promise<void>, then?: () => void): Promise<boolean> => {
    let went = false;
    setBusy(true); setError(undefined);
    try { await work(); went = true; then?.(); } catch (e) { setError(e instanceof Error ? e.message : "That didn't work. Try again in a moment."); }
    setBusy(false);
    return went;
  };
  const ask = (
    <Field label={forApp ? "What did you change? (optional)" : "What do you want to know? (optional)"} value={question} onInput={(v) => setQuestion(v.slice(0, MAX_QUESTION))} autoFocus={!shown}
      placeholder={forApp ? "For example: the list is easier to read" : "For example: is the first screen clear?"} onEnter={() => { if (!busy && !making && canWrite) void show(); }} />
  );
  const which = others.length > 0 && canWrite && (
    <Select label="Ask which version they prefer (optional)" value={beside?.version ?? ""} onChange={setPair}
      options={[{ value: "", label: `Only version ${number}` }, ...others.map((v) => ({ value: v.version, label: `Version ${number} or version ${v.number}${v.ask ? `: ${v.ask.length > 60 ? `${v.ask.slice(0, 59).trimEnd()}…` : v.ask}` : ""}` }))]} />
  );
  const newer = origin?.behind !== undefined && (
    <div class="bd-team-newer"><p class="muted small">{maker} shows version {origin.app.number} of {origin.app.name}. Your copy has version {origin.behind}.</p><Button size="sm" onClick={() => onTry(origin.app)}>See version {origin.app.number}</Button></div>
  );
  const carried = carries && <p>You carry on with the app that {carries.by === "You" ? "you" : carries.by} made.{carries.note && <> <b>{carries.by === "You" ? "You" : carries.by} wrote</b> {carries.note}</>}</p>;
  const problem = (error || (left && view === "read")) && <Banner tone="warn" role="alert" title={error || left || ""} />;
  if (!shown) {
    return (
      <Dialog title={forApp ? `Suggest your version to ${maker}` : `Show ${name} to ${team}`} width={460} onClose={onClose} sub={forApp ? `${maker} can try it beside ${origin?.app.name} and use it there. Nothing in their app changes until they do.` : `Everyone there can try version ${number} and comment on it.`}
        footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || making || !canWrite} onClick={() => void show()}>{forApp ? "Suggest it" : "Show it"}</Button></>}>
        <div class="bd-team-dialog">
          {problem}
          {newer}
          {carried}
          {carried && <p class="muted small">Yours takes the place of theirs in the list, and the comments that are still open come along.</p>}
          {waiting.length > 0 && !forApp && <p>{names(waiting)} asked for this app. {waiting.length === 1 ? "They find" : "They all find"} it with what they asked for.</p>}
          {origin && (
            <div class="bd-team-how" role="radiogroup" aria-label="How the team gets it">
              <Radio name="bd-team-how" checked={suggest} onChange={() => setSuggest(true)} label={`Suggest it to ${maker}`} sub={`As a version of ${origin.app.name}`} />
              <Radio name="bd-team-how" checked={!suggest} onChange={() => setSuggest(false)} label="Show it as an app of your own" sub={`Beside the other apps in ${team}`} />
            </div>
          )}
          {whichAnswered}
          {ask}
          {which}
          <p class="muted small" data-tells>{forApp ? `Others in ${team} can try it too. ` : ""}It isn't added to anyone's Mini, and nobody sees what you kept in it or your chat with Builder. Words and examples written into the app itself go along, so check them first.</p>
          {!canWrite && <p class="muted small">You can only look at what {team} has. <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></p>}
        </div>
      </Dialog>
    );
  }
  if (view === "stop") {
    return <StopShowing name={name} said={comments.length > 0} suggested={suggested.length > 0} kept onStop={onStop} onStopped={onClose} onClose={() => setView("read")} />;
  }
  if (view === "hand") {
    return (
      <Dialog title={`Hand ${name} over`} width={460} onClose={() => setView("read")} sub={`Everyone in ${team} is asked whether they can carry on with it. The first who does makes it from version ${shown.number}, which the team has, with the comments that are open.`}
        footer={<><Button onClick={() => setView("read")}>Back</Button><Button kind="primary" disabled={busy} onClick={() => void run(async () => { await onHand?.(word); }, () => setView("read"))}>Ask the team</Button></>}>
        <div class="bd-team-dialog" ref={at}>
          {problem}
          <TextArea label="What should they know? (optional)" value={word} rows={3} maxLength={MAX_HAND_NOTE} onInput={setWord} placeholder="For example: the export is half done, and Chen waits for it" />
          {behind && <p class="muted small">You are on version {number}. They don't get that one unless you show it first.</p>}
          <p class="muted small">Your own app and your chat with Builder stay with you.{app && tablesOf(app.html).length > 0 ? " If the team shares records in this app, the next one opens the same ones." : ""}</p>
          {given && <p class="muted small">Whoever carries on here makes an app of their own. To pass on the one people have, choose Hand over or retire in Share.</p>}
        </div>
      </Dialog>
    );
  }
  if (view === "build") {
    return (
      <Dialog title={`Build ${name} together`} width={460} onClose={() => setView("read")} sub={`Everyone who can add to ${team} can change this app with you, each in their own Builder.`}
        footer={<><Button onClick={() => setView("read")}>Back</Button><Button kind="primary" disabled={busy || making} onClick={() => void run(async () => { await onBuild?.(); }, onClose)}>Build it together</Button></>}>
        <div class="bd-team-dialog" ref={at}>
          {problem}
          <p>You start from version {number}, the one you have open. From then on each of you sees what the others make and what they asked for, before it is in the app.</p>
          <p>Nothing changes in your app until you bring it in. Where two of you change the same, you choose, and Undo goes back.</p>
          <p class="muted small">Nobody sees what you kept in the app or the rest of your chat with Builder. You can stop at any time.</p>
        </div>
      </Dialog>
    );
  }
  const asks = forApp ? "note" : "question", has = shown.question || shown.other;
  if (view === "version" || view === "question") {
    const newVersion = view === "version", reworded = question.trim() !== shown.question || (!forApp && beside?.version !== had?.version);
    return (
      <Dialog title={newVersion ? (forApp ? `Suggest version ${number} to ${maker}` : `Show version ${number} to ${team}`) : has ? `Change the ${asks}` : `Add a ${asks}`} width={460} onClose={() => setView("read")}
        sub={newVersion ? (forApp ? `${maker} has version ${shown.number} now.` : `Whoever has version ${shown.number} open is told, and goes on when they are ready.`) : `It goes with version ${shown.number}, which ${forApp ? maker : team} has now.`}
        footer={<><Button onClick={() => setView("read")}>Back</Button><Button kind="primary" disabled={busy || making || (newVersion ? !behind : !reworded)} onClick={() => void show()}>{newVersion ? `${forApp ? "Suggest" : "Show"} version ${number}` : `Save the ${asks}`}</Button></>}>
        <div class="bd-team-dialog" ref={at}>
          {problem}
          {telling && <TextArea label={`What is ${number < shown.number ? "different" : "new"} in version ${number}? (optional)`} value={changed} rows={2} maxLength={MAX_CHANGED} onInput={setNews} placeholder="For example: the list can be sorted" />}
          {whichAnswered}
          {ask}
          {which}
        </div>
      </Dialog>
    );
  }
  const next = hand?.next;
  const together = Boolean(onSee && app);
  // What a teammate does is left to them.
  const free = open.filter((c) => !c.work && !worded?.has(c.id)), placed = open.some((c) => c.part && c.version === shown.version);
  // Most of them prefer the version that is not the one here.
  const best = pickLines(picks)[0], back = best && best.version === shown.other?.version ? had : undefined;
  return (
    <Dialog title={`${name} in ${team}`} width={520} onClose={onClose}
      sub={`${forApp ? `${maker} has your version ${shown.number}, suggested` : `The team has version ${shown.number}, shown`} ${agoInside(shown.at)}.${behind ? ` You are on version ${number}.` : ""}`}
      footer={(
        <>
          {canWrite && <Button kind="ghost" onClick={() => setView("stop")}>Stop showing it…</Button>}
          {canWrite && !forApp && onHand && !hand && <Button kind="ghost" onClick={() => setView("hand")}>Hand it over…</Button>}
          {canWrite && behind && !next?.app
            ? <Button kind="primary" disabled={busy || making} onClick={() => setView("version")}>{forApp ? "Suggest" : "Show"} version {number}…</Button>
            : <Button onClick={onClose}>Close</Button>}
        </>
      )}>
      <div class="bd-team-dialog" ref={at}>
        {problem}
        {newer}
        {carried}
        {next ? (
          <div class="bd-team-newer"><p>{next.by} carries on with this app.{next.app ? " The team finds theirs in the place of yours." : ""}</p>{next.app && <Button size="sm" onClick={() => next.app && onTry(next.app)}>See theirs</Button>}{!next.app && canWrite && onKeep && <Button size="sm" disabled={busy} title={`${next.by} keeps the app they started from yours`} onClick={() => void run(onKeep)}>Keep it yourself</Button>}</div>
        ) : hand && (
          <div class="bd-team-newer">
            <p>Someone else can carry on with it. Nobody has said yes yet.</p>
            {onTell && <Button size="sm" onClick={onTell}>Ask a teammate</Button>}
            {canWrite && onKeep && <Button size="sm" disabled={busy} onClick={() => void run(onKeep)}>Keep it yourself</Button>}
          </div>
        )}
        {shown.used && <p>{maker} used it as version {shown.used.number} of {origin?.app.name ?? "their app"}.</p>}
        {(has || (canWrite && !behind)) && (
          <div class="bd-team-newer">
            <p class={has ? "" : "muted small"}>
              {shown.question && <><b>{forApp ? "You wrote" : "You asked"}</b> {shown.question}</>}
              {shown.other && <span class="bd-team-which"><b>You asked</b> Which do you prefer, version {shown.number} or version {shown.other.number}?</span>}
              {!has && (forApp ? `Tell ${maker} what you changed.` : "Ask something, so that they know what to look at.")}
            </p>
            {canWrite && !behind && <Button size="sm" onClick={() => setView("question")}>{has ? "Change" : "Add"} {has ? "the" : "a"} {asks}</Button>}
          </div>
        )}
        <TeamSuggested versions={suggested} onTry={onTry} />
        <TeamPicked picks={picks} />
        {back && onGoTo && <div class="bd-team-newer"><p class="muted small">Your app is at version {number}.</p><Button size="sm" disabled={making} onClick={() => onGoTo(back.index)}>Go to version {back.number}</Button></div>}
        <TeamAnswers answers={answers} version={shown.version} number={shown.number} />
        {((onSee && placed) || (canWrite && free.length > 1)) && (
          <div class="bd-team-newer">
            <p class="muted small">{open.length === 1 ? "1 comment is open." : `${open.length} comments are open.`}</p>
            {onSee && placed && <Button size="sm" onClick={() => onSee()}>See {open.length === 1 ? "it" : "them"} on the app</Button>}
            {canWrite && free.length > 1 && <Button size="sm" title="Puts them in the box as one change, for you to read first" onClick={() => onChange(free)}>{free.length === open.length ? "Change all" : "Change the other"} {free.length}</Button>}
          </div>
        )}
        {comments.length
          ? <TeamComments comments={comments} number={shown.number} version={shown.version} onChange={(c) => onChange([c])} onWords={(c) => void run(() => onWords(c))} {...(worded ? { worded } : {})} {...(canWrite ? { onDone: (c, done) => void run(() => onDone(c, done)), onReply: (c, text) => run(() => onReply(c, text)) } : {})} />
          : <p class="muted">{answers.length ? "No comments." : "No comments yet."} {forApp ? `The team finds it beside ${origin?.app.name ?? "the app you copied"}.` : `The team finds the app on Builder's first screen, under “Shown in ${team}”.`}</p>}
        {onBuild && canWrite && !forApp && !hand && (
          <div class="bd-team-newer">
            <p class="muted small">{building ? "You build this app together with your team." : "Let your team change it with you, each in their own Builder."}</p>
            <Button size="sm" disabled={making} onClick={() => (building ? void onBuild() : setView("build"))}>{building ? "Who builds it" : "Build it together…"}</Button>
          </div>
        )}
        {/* After what they said: that is what the person came for, and what waits for them. */}
        {!hand && ((onTell && !behind) || together) && (
          <div class="bd-team-newer">
            <p class="muted small">{onTell && !behind ? "To have someone look at it now, ask them." : "See what each of you adds to it and selects in it."}</p>
            {together && <Button size="sm" title="Live: you see what each other adds to it, and which part each other selects" onClick={() => onSee?.(true)}>Try it together</Button>}
            {onTell && !behind && <Button size="sm" onClick={onTell}>Ask a teammate to try it</Button>}
          </div>
        )}
      </div>
    </Dialog>
  );
}
