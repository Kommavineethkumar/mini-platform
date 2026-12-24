// "Ask the team…" (../teamAsks.ts): the button and the answers under a text input of a recipe's run form, the dialog that shows
// the question before it goes, the questions on the Shared tab, and the sheet where teammates read and answer one. What teammates
// wrote is only ever plain text, and goes into the input only when the person who asked presses "Use these answers".
import { Button, Dialog, Icon, LinkButton, Sheet, TextArea } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Recipe, RecipeInput } from "../core";
import { maskSecrets } from "../readable";
import { ANSWER_MOST, ASKS_MOST, QUESTION_MOST, type TeamAnswer, type TeamAsk, answersInto, askedFor, askingRoom, canAskFor, cleanQuestion } from "../teamAsks";
import { cleanText, secretIn } from "../teamResults";
import { useHeld } from "./drafts";
import { useFocusStays } from "./focus";
import { DiscussButton } from "./parts";
import { SecretNote, when } from "./Results";
import type { Discuss } from "./sharedItem";
import { useTrying } from "./Suggest";
import type { Team } from "./useTeam";

const answersWord = (n: number): string => (n === 0 ? "No answers yet" : n === 1 ? "1 answer" : `${n} answers`);
const tooLong = (over: number): string | undefined => (over > 0 ? `This is ${over.toLocaleString()} ${over === 1 ? "character" : "characters"} too long. Shorten it first.` : undefined);
const Waits = ({ children }: { children: ComponentChildren }) => <div class="rf-note quiet" role="status"><Icon name="cloudoff" size={13} /><span>{children}</span></div>;
const Warns = ({ children }: { children: ComponentChildren }) => <div class="rf-note" role="status"><Icon name="warn" size={13} /><span class="rt-say">{children}</span></div>;

/** So many answers are in sight before the rest is asked for. */
const FIRST = 5;

function AnswerRows({ answers, offline }: { answers: readonly TeamAnswer[]; offline: boolean }) {
  const [all, setAll] = useState(false);
  return <>
    {(all ? answers : answers.slice(0, FIRST)).map((a) => (
      <div key={a.key} class="ta-answer">
        <div class="rc-sub"><bdi class="ta-who">{a.mine ? "You" : a.by}</bdi>, {when(a.at)}{offline && a.waiting && ", waiting for a connection"}</div>
        <div class="rv-text" dir="auto">{a.text}</div>
      </div>
    ))}
    {answers.length > FIRST && <div><LinkButton expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${answers.length} answers`}</LinkButton></div>}
  </>;
}

// ---------------------------------------------------------------- asking, on the run form

/** Just what goes, before it goes. */
function AskDialog({ team, recipe, input, onHeld, onDone }: { team: Team; recipe: Recipe; input: RecipeInput; onHeld: (held: boolean) => void; onDone: () => void }) {
  const [start] = useState(() => cleanQuestion(input.label));
  const [text, setText] = useState(start);
  const { busy, trying, error } = useTrying();
  useHeld(text !== start, onHeld);
  const secret = secretIn(text), over = [...text.trim()].length - QUESTION_MOST, old = askingRoom(team.asks);
  const ask = () => trying(async () => {
    await team.ask(recipe, input, text, old);
    mini.ui.toast(team.offline ? `${team.name} will see your question once you are back online` : `Asked ${team.name}. The answers show up here`);
    onDone();
  });
  const cancel = () => { if (!busy) onDone(); };
  return (
    <Dialog title={`Ask ${team.name}`} label="Ask the team" width={440} onClose={cancel}
      sub={`Everyone in ${team.name} can read the question and the answers. Only the question goes, with your name: nothing else of your recipe or what you typed.`}
      footer={<><Button onClick={cancel} disabled={busy}>Cancel</Button><Button kind="primary" icon="users" onClick={() => void ask()} disabled={busy || !!secret || over > 0 || !cleanQuestion(text)}>{busy ? "Asking…" : "Ask"}</Button></>}>
      <div class="rf">
        <TextArea label="Question" value={text} onInput={setText} rows={3} error={tooLong(over)} />
        <SecretNote secret={secret} what="sent" onHide={() => setText(maskSecrets(text))} />
        {old.length > 0 && <Warns>You already ask {ASKS_MOST} questions, the most one person can. This one closes your oldest, with its answers: {old.map((a) => `“${a.text}”`).join(", ")}.</Warns>}
        {error}
      </div>
    </Dialog>
  );
}

/** Closing a question takes away what others wrote, so it asks first. */
function StopAsking({ team, ask, onDone }: { team: Team; ask: TeamAsk; onDone: (did: boolean) => void }) {
  const { busy, trying, error } = useTrying();
  // It leaves the list before the portal has answered.
  const n = (team.asks.find((a) => a.key === ask.key) ?? ask).answers.length;
  const stop = () => trying(async () => {
    await team.stopAsking(ask);
    mini.ui.toast(team.offline ? "Your question will be closed once you are back online" : "Closed your question");
    onDone(true);
  });
  const cancel = () => { if (!busy) onDone(false); };
  return (
    <Dialog title="Stop asking?" width={420} onClose={cancel}
      sub={`${n === 0 ? "Your question goes away" : `Your question and its ${answersWord(n)} go away`} for everyone in ${team.name}.${n === 0 ? "" : " Answers you put in your recipe’s form stay there."}`}
      footer={<><Button onClick={cancel} disabled={busy}>Keep asking</Button><Button kind="danger" onClick={() => void stop()} disabled={busy}>{busy ? "Stopping…" : "Stop asking"}</Button></>}>
      {error}
    </Dialog>
  );
}

const inputBox = (name: string): HTMLElement | null => document.querySelector<HTMLElement>(`.ta-in[data-input="${CSS.escape(name)}"]`);

/** The team's part in a recipe's run form. Null rows in a personal workspace, and for an input that takes no free text. */
export function useAsking(recipe: Recipe, values: Record<string, string>, team: Team | null | undefined, onFill: (name: string, value: string) => void): {
  after: (i: RecipeInput) => ComponentChildren; dialog: ComponentChildren;
  /** A question is being written. */
  held: boolean;
  /** Which inputs hold teammates' words. */
  filled: (values: Readonly<Record<string, string>>) => string[];
} {
  // A question asked in one workspace is not answered in another.
  const [open, setOpen] = useState<{ team: string; input: RecipeInput; close?: TeamAsk } | null>(null);
  const [held, setHeld] = useState(false);
  /** By input: the answers that went in, by their keys, as they were then. */
  const [used, setUsed] = useState<Record<string, Record<string, string>>>({});
  const [full, setFull] = useState<{ name: string; left: number } | null>(null);
  // An input that was emptied holds nobody's words.
  useEffect(() => {
    if (Object.keys(used).some((n) => !values[n]?.trim())) setUsed(Object.fromEntries(Object.entries(used).filter(([n]) => values[n]?.trim())));
  }, [values, used]);
  // What was pressed goes away with the press: on in the input that was filled, or at what took the button's place.
  const next = useRef<{ name: string; what: string } | null>(null);
  useLayoutEffect(() => {
    if (open || !next.current) return;
    const { name, what } = next.current;
    next.current = null;
    inputBox(name)?.querySelector<HTMLElement>(what)?.focus({ preventScroll: true });
  });
  const now = open && team?.id === open.team ? open : null;
  const done = () => { if (open) next.current = { name: open.input.name, what: "button" }; setOpen(null); };
  const filled = (of: Readonly<Record<string, string>>) => Object.keys(used).filter((n) => of[n]?.trim());

  const after = (i: RecipeInput) => {
    if (team?.phase !== "open" || !canAskFor(recipe, i)) return null;
    const on = askedFor(recipe, i), ask = team.asks.find((a) => a.mine && a.on === on);
    if (!ask) return team.canWrite ? <div><Button size="sm" kind="ghost" icon="users" label={`Ask the team: ${i.label}`} onClick={() => setOpen({ team: team.id, input: i })}>Ask the team…</Button></div> : null;
    const had = used[i.name], fresh = ask.answers.filter((a) => had?.[a.key] !== a.text);
    const use = () => {
      const { value, took } = answersInto(i, values[i.name] ?? "", fresh);
      setFull(took.length < fresh.length ? { name: i.name, left: fresh.length - took.length } : null);
      if (!took.length) return;
      setUsed({ ...used, [i.name]: { ...had, ...Object.fromEntries(took.map((a) => [a.key, a.text])) } });
      next.current = { name: i.name, what: "textarea, input" };
      onFill(i.name, value);
    };
    return (
      <section class="rc-group" aria-label={`What the team answers: ${i.label}`}>
        <div class="rt-line">
          <span class="rt-say">You asked {team.name}: “<bdi>{ask.text}</bdi>”</span>
          {team.canWrite && <Button size="sm" kind="ghost" onClick={() => setOpen({ team: team.id, input: i, close: ask })}>Stop asking…</Button>}
        </div>
        {team.offline && ask.waiting ? <Waits>{team.name} can see it once you are back online.</Waits> : <div class="lbl rf-lbl" role="status">{answersWord(ask.answers.length)}</div>}
        <AnswerRows answers={ask.answers} offline={team.offline} />
        {fresh.length > 0 && <div><Button size="sm" icon="check" onClick={use}>{had ? (fresh.length === 1 ? "Add the new answer" : `Add the ${fresh.length} new answers`) : "Use these answers"}</Button></div>}
        {full?.name === i.name && fresh.length > 0 && <Warns>{full.left === 1 ? "1 answer does" : `${full.left} answers do`} not fit. Shorten the text above, then add {full.left === 1 ? "it" : "them"}.</Warns>}
        {had && recipe.mode === "full" && !!recipe.prompt.trim() && <div class="rc-sub">With teammates’ words in it, the agent asks you before it sends or deletes anything.</div>}
      </section>
    );
  };
  return {
    after, held: !!now && held, filled,
    dialog: now && team && (now.close ? <StopAsking team={team} ask={now.close} onDone={done} /> : <AskDialog team={team} recipe={recipe} input={now.input} onHeld={setHeld} onDone={done} />),
  };
}

// ---------------------------------------------------------------- the Shared tab

export const askMatches = (a: TeamAsk, words: string): boolean => `${a.text} ${a.by}`.toLowerCase().includes(words);
const mayAnswer = (team: Team, a: TeamAsk): boolean => team.canWrite && !a.mine;
const answerWord = (a: TeamAsk): string => (a.answers.some((x) => x.mine) ? "Change your answer…" : "Answer…");

/** What people ask the team. It invites: it says how many answered, and never who did not. */
export function AskedOfTeam({ team, asks, view, onOpen }: { team: Team; asks: readonly TeamAsk[]; /** What was searched for. */ view: string; onOpen: (key: string, answer?: boolean) => void }) {
  const [all, setAll] = useState(false);
  useFocusStays(asks.map((a) => a.key).join(" "), ".rc-tab button");
  return asks.length === 0 ? null : (
    <section class="rc-sec" aria-labelledby="rc-sec-asks">
      <div class="rc-sec-h"><h2 id="rc-sec-asks">Asked of the team</h2></div>
      <div class="rc-group">
        {(all || view ? asks : asks.slice(0, FIRST)).map((a) => (
          <div key={a.key} class="rt-line">
            <span class="rt-say"><bdi>{a.text}</bdi> <span class="rc-sub"><bdi>{a.mine ? "You" : a.by}</bdi>, {when(a.at)}{a.answers.length > 0 && `, ${answersWord(a.answers.length)}`}{team.offline && a.waiting && ", waiting for a connection"}</span></span>
            <Button size="sm" kind="ghost" label={`Open the question: ${a.text}`} onClick={() => onOpen(a.key)}>Open</Button>
            {mayAnswer(team, a) && <Button size="sm" label={`${answerWord(a)} ${a.text}`} onClick={() => onOpen(a.key, true)}>{answerWord(a)}</Button>}
          </div>
        ))}
        {!view && asks.length > FIRST && <div><LinkButton expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${asks.length} questions`}</LinkButton></div>}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- reading and answering one

export function AskSheet({ itemKey, answer, team, recipes, discuss, onHeld, onRecipe, onClose }: {
  itemKey: string; /** Opened to answer it. */ answer?: boolean; team: Team; recipes: readonly Recipe[]; discuss?: Discuss; onHeld: (held: boolean) => void;
  /** Open one of the person's own recipes. */
  onRecipe: (id: string) => void; onClose: () => void;
}) {
  const live = team.asks.find((a) => a.key === itemKey), last = useRef(live);
  if (live) last.current = live;
  const a = last.current;
  const [doing, setDoing] = useState<"answer" | "stop" | null>(answer && a && mayAnswer(team, a) ? "answer" : null);
  if (!a) return null;
  const gone = !live && team.phase === "open";
  const own = a.mine ? recipes.find((r) => r.inputs.some((i) => canAskFor(r, i) && askedFor(r, i) === a.on)) : undefined;
  return (
    <>
      <Sheet title={a.mine ? "Your question" : <>A question from <bdi>{a.by}</bdi></>} label={a.mine ? "Your question" : `A question from ${a.by}`} sub={`For everyone in ${team.name}, ${when(a.at)}`} width={460} onClose={onClose}
        footer={<div class="rc-foot">{a.mine && team.canWrite && !gone && <Button kind="ghost" onClick={() => setDoing("stop")}>Stop asking…</Button>}<div>
          {!gone && <DiscussButton discuss={discuss} />}
          {!gone && mayAnswer(team, a) ? <Button kind="primary" icon="edit" onClick={() => setDoing("answer")}>{answerWord(a)}</Button>
            : !gone && own ? <Button kind="primary" onClick={() => onRecipe(own.id)}>Open the recipe</Button> : <Button onClick={onClose}>Close</Button>}
        </div></div>}>
        <div class="rf">
          {gone && <Warns>{a.mine ? "You" : <bdi>{a.by}</bdi>} stopped asking this.</Warns>}
          <div class="rv-text rs-text" dir="auto">{a.text}</div>
          {!gone && <>
            {a.waiting && team.offline && <Waits>{team.name} can see it once you are back online.</Waits>}
            <section class="rc-group" aria-label="Answers">
              <div class="lbl rf-lbl" role="status">{answersWord(a.answers.length)}</div>
              <AnswerRows answers={a.answers} offline={team.offline} />
            </section>
            {own && <div class="rc-sub rv-text">You asked this for “{own.title}”. Open it to use the answers.</div>}
          </>}
        </div>
      </Sheet>
      {doing === "answer" && <AnswerDialog team={team} ask={a} gone={gone} onHeld={onHeld} onDone={() => setDoing(null)} />}
      {doing === "stop" && <StopAsking team={team} ask={a} onDone={(did) => { setDoing(null); if (did) onClose(); }} />}
    </>
  );
}

function AnswerDialog({ team, ask, gone, onHeld, onDone }: { team: Team; ask: TeamAsk; /** The question was closed: the words stay, to copy. */ gone: boolean; onHeld: (held: boolean) => void; onDone: () => void }) {
  const [before] = useState(() => ask.answers.find((a) => a.mine)?.text ?? "");
  const [text, setText] = useState(before);
  const { busy, trying, error } = useTrying();
  useHeld(text !== before, onHeld);
  const clean = cleanText(text), secret = secretIn(clean), over = clean.length - ANSWER_MOST;
  const send = () => trying(async () => {
    await team.reply(ask, text);
    mini.ui.toast(team.offline ? `${ask.by} gets your answer once you are back online` : before ? "Changed your answer" : `Sent your answer to ${ask.by}`);
    onDone();
  });
  const takeBack = () => trying(async () => {
    await team.takeBack(ask);
    mini.ui.toast(team.offline ? "Your answer will be taken back once you are back online" : "Took back your answer");
    onDone();
  });
  const cancel = () => { if (!busy) onDone(); };
  return (
    <Dialog title={before ? "Change your answer" : `Answer ${ask.by}`} width={440} onClose={cancel}
      sub={`Everyone in ${team.name} can read it, with your name. ${ask.by} can put it in a recipe and run that.`}
      footer={<>{before && !gone && <Button kind="ghost" onClick={() => void takeBack()} disabled={busy}>Take it back</Button>}<Button onClick={cancel} disabled={busy}>Cancel</Button><Button kind="primary" icon="check" onClick={() => void send()} disabled={busy || gone || !!secret || over > 0 || !clean || text === before}>{busy ? "Sending…" : before ? "Change answer" : "Send answer"}</Button></>}>
      <div class="rf">
        {gone && !busy && <Warns><bdi>{ask.by}</bdi> stopped asking this, so your answer can’t be sent.</Warns>}
        <div class="rv-text" dir="auto">{ask.text}</div>
        <TextArea label="Your answer" value={text} onInput={setText} rows={6} resizable error={tooLong(over)} />
        <SecretNote secret={secret} what="sent" onHide={() => setText(maskSecrets(clean))} />
        {error}
      </div>
    </Dialog>
  );
}
