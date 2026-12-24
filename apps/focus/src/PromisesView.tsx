// "Finishing in this block" (promises.ts), under the timer: while a block together runs, who wants to finish what, and the person's own
// words, shared with one press; once it is over, one question, and one line of what came of it. What others do is never announced.
import { Button, Chip, LinkButton } from "@mini/kit";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { timeOfDay } from "./BarDryRun";
import { NoteField } from "./FocusNotesView";
import { people } from "./inFocus";
import { HOWS, HOW_WORDS, promiseWords, PROMISE_MAX, type CamePart, type PromiseLine } from "./promises";
import type { Promises } from "./usePromises";

/** How many lines show before "Show 3 more". */
const FEW = 5;
const Names = ({ me = false, names }: { me?: boolean; names: string[] }) => <>{people({ me, names }).map((p, i) => (p.name ? <bdi key={i}>{p.text}</bdi> : p.text.replace("You", "you")))}</>;

/** Whether anything of it is on the page. */
export const showsPromises = (p: Promises | undefined, active: boolean): boolean =>
  !!p && (active ? !!p.on && (p.on.lines.length > 0 || p.mayWrite) : !!p.came || (!!p.ended && (p.mayWrite ? !p.ended.skipped || !!p.ended.how : false)));

/** Who sees it: said beside every button that shares something. */
function Audience({ names, place, over }: { names: string[]; place: string; over?: boolean }) {
  const it = over ? "your answer" : "it";
  return <>{names.length ? <><Names names={names} /> {names.length > 1 ? "see" : "sees"} {it}, with your name, and so does anyone {over ? "else who was in this block" : "who joins this block"}.</> : <>Whoever {over ? "was" : "is"} in this block sees {it}, with your name.</>} Others in <bdi>{place}</bdi> could read it too.</>;
}

/** "you and Asha finished, Rico partly" */
const Came = ({ parts }: { parts: CamePart[] }) => <>{parts.map((p, i) => <span key={p.how}>{i > 0 && ", "}<Names me={p.me} names={p.names} /> {HOW_WORDS[p.how].toLowerCase()}</span>)}</>;

function WordsForm({ draft, names, place, onChange, onSend, onClose }: {
  draft: { text: string; problem?: string }; names: string[]; place: string;
  onChange: (text: string) => void; onSend: (text: string) => void; onClose: () => void;
}) {
  const id = useId(), input = useRef<HTMLInputElement>(null), composing = useRef(false);
  // Before the button that opened it is missed.
  useLayoutEffect(() => { input.current?.focus(); }, []);
  const send = () => {
    const text = input.current?.value ?? draft.text;
    if (composing.current) return;
    if (promiseWords(text)) onSend(text); else input.current?.focus();
  };
  return <fieldset class="note-box" aria-label="What you want to finish"
    onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !composing.current) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    <NoteField input={input} label="What you want to finish in this block" placeholder="In a few words" describedBy={`${id}-d`} text={draft.text} composing={composing} max={PROMISE_MAX} near={20} onChange={onChange} onSend={send} />
    <p id={`${id}-d`} class="note-line"><Audience names={names} place={place} /></p>
    {draft.problem && <p role="alert" class="note-line note-problem">{draft.problem}</p>}
    <div class="note-acts"><Button size="sm" onClick={send}>Share</Button><LinkButton tone="muted" onClick={onClose}>Cancel</LinkButton></div>
  </fieldset>;
}

export function PromisesView({ promises: p, active, title, onCarry, onLost }: {
  promises: Promises;
  /** A block of the person's own is on. */
  active: boolean;
  /** What the running block is called, when that can be shared as it is; "" otherwise. */
  title: string;
  /** Make these words what the next block is about. */
  onCarry: (words: string) => void;
  /** The keyboard was here, and nothing here can take it. */
  onLost: () => void;
}) {
  const id = useId();
  const { on, ended, came, place, mayWrite } = p;
  const [draft, setDraft] = useState<{ key: string; text: string; problem?: string }>(), [said, setSaid] = useState(""), [lost, setLost] = useState("");
  const [again, setAgain] = useState(false), [all, setAll] = useState(false);
  const written = useRef(draft);
  written.current = draft;
  // Each block begins with nothing said of the one before.
  const key = active ? on?.key : ended?.key;
  useEffect(() => { setAgain(false); setAll(false); setLost(""); setSaid(""); }, [active, key]);

  // A button here goes with what it did, or when somebody else's line changes. The next one here gets the keyboard, but when a block began
  // or ended: then the same key would do something else, so the timer card takes it.
  const section = useRef<HTMLElement>(null), held = useRef<HTMLElement | null>(null), phase = useRef(active);
  useLayoutEffect(() => {
    const was = held.current, turned = phase.current !== active;
    phase.current = active;
    if (!was || was.isConnected) return;
    held.current = null;
    if (!document.hasFocus() || (document.activeElement && document.activeElement !== document.body)) return;
    const next = turned ? null : section.current?.querySelector<HTMLElement>(".in-block-open button") ?? section.current?.querySelector<HTMLElement>("button:not(:disabled)");
    if (next) next.focus(); else onLost();
  });

  const begin = () => { setLost(""); setSaid(""); };
  const share = async (text: string) => {
    if (!on) return;
    begin(); setDraft(undefined);
    if (await p.share(text)) { setSaid("Shared with this block."); return; }
    if (written.current) setLost("Your words were not shared. Try again."); else setDraft({ key: on.key, text, problem: "Your words were not shared. Try again." });
  };
  const takeBack = async () => { begin(); if (await p.takeBack()) setSaid("Your words are taken back."); else setLost("Your words could not be taken back. Try again."); };
  const answer = async (how: (typeof HOWS)[number]) => {
    begin(); setAgain(false);
    if (await p.answer(how)) setSaid("Your answer is shown beside your words."); else setLost("Your answer was not saved. Try again.");
  };

  if (!showsPromises(p, active)) return null;
  const mine = on?.lines.find((l) => l.me), shown = all ? on?.lines ?? [] : on?.lines.slice(0, FEW) ?? [], more = (on?.lines.length ?? 0) - shown.length;
  const form = active && on && mayWrite && draft?.key === on.key ? <WordsForm draft={draft} names={on.people} place={place} onChange={(text) => setDraft({ key: on.key, text })} onSend={(text) => void share(text)} onClose={() => setDraft(undefined)} /> : null;
  const write = (text: string) => { begin(); if (on) setDraft({ key: on.key, text }); };
  const words = on?.words ?? title;
  const asks = !active && ended && mayWrite && (again || (!ended.how && !ended.skipped)) ? ended : undefined;
  const carry = !active && !asks && ended?.how && ended.how !== "done" ? ended.words : "";

  const line = (l: PromiseLine) => <li key={l.id}>
    <span class="in-block-who">{l.me ? "You" : <bdi>{l.name}</bdi>}</span>
    {l.me && form ? form : <div class="in-block-what">
      <p class="note-text"><bdi>{l.words}</bdi></p>
      {l.how && <p class="note-line">{HOW_WORDS[l.how]}</p>}
      {l.me && l.waiting && p.offline && <p class="note-line">The others see this when Mini can reach <bdi>{place}</bdi> again.</p>}
      {l.me && mayWrite && <div class="note-line note-acts">
        <span class="in-block-open"><LinkButton tone="muted" label="Change what you want to finish" onClick={() => write(l.words)}>Change</LinkButton></span>
        <LinkButton tone="muted" label="Take back what you want to finish" onClick={() => void takeBack()}>Take it back</LinkButton>
      </div>}
    </div>}
  </li>;

  return <section ref={section} class="in-block" aria-label={active ? "Finishing in this block" : "Your block together"} data-mini-region="in-block" data-mini-region-label="This block together"
    onFocusIn={(e) => { held.current = e.target as HTMLElement; }}
    onFocusOut={(e) => { const el = e.target as HTMLElement; queueMicrotask(() => { if (held.current === el && el.isConnected) held.current = null; }); }}>
    <p class="sr-only" role="status">{said}</p>
    {active && on && <>
      {on.lines.length > 0 && <>
        <h2 id={`${id}-h`}>Finishing in this block</h2>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
        <ul role="list" aria-labelledby={`${id}-h`}>{shown.map(line)}</ul>
        {more > 0 && <LinkButton tone="muted" onClick={() => setAll(true)}>Show {more} more</LinkButton>}
      </>}
      {!mine && (form ?? (mayWrite && (words
        ? <>
          <p class="note-text">Share “<bdi>{words}</bdi>” as what you want to finish?</p>
          <div class="note-acts">
            <Chip size="sm" label={`Share “${words}”`} describedBy={`${id}-a`} onClick={() => void share(words)}>Share</Chip>
            <span class="in-block-open"><LinkButton tone="muted" onClick={() => write(words)}>Other words</LinkButton></span>
          </div>
          <p id={`${id}-a`} class="note-line"><Audience names={on.people} place={place} /></p>
        </>
        : <span class="in-block-open"><LinkButton tone="muted" onClick={() => write("")}>Say what you want to finish</LinkButton></span>)))}
    </>}
    {asks && <fieldset aria-labelledby={`${id}-q`} aria-describedby={`${id}-a`} class="in-block-ask">
      <p id={`${id}-q`} class="note-text">How did “<bdi>{asks.words}</bdi>” go?</p>
      <div class="note-acts">
        {HOWS.map((how) => <Chip key={how} size="sm" {...(asks.how ? { pressed: asks.how === how } : {})} onClick={() => void answer(how)}>{HOW_WORDS[how]}</Chip>)}
        <LinkButton tone="muted" {...(again ? {} : { label: "Skip, say nothing of how it went" })} onClick={() => { begin(); if (again) setAgain(false); else p.skip(); }}>{again ? "Cancel" : "Skip"}</LinkButton>
        {again && <LinkButton tone="muted" label="Take back your words and your answer" onClick={() => { setAgain(false); void takeBack(); }}>Take it back</LinkButton>}
      </div>
      <p id={`${id}-a`} class="note-line"><Audience names={asks.people} place={place} over /></p>
    </fieldset>}
    {!active && came && <p class="note-line in-block-came">In your block until {timeOfDay(came.end)}{new Date(came.end).toDateString() === new Date().toDateString() ? "" : " yesterday"}, <Came parts={came.parts} />.</p>}
    {!active && !asks && ended?.how && mayWrite && <div class="note-line note-acts">
      {carry && <LinkButton tone="muted" label={`Carry it on, make “${carry}” what your next block is about`} onClick={() => { begin(); onCarry(carry); }}>Carry it on</LinkButton>}
      <LinkButton tone="muted" onClick={() => { begin(); setAgain(true); }}>Change your answer</LinkButton>
    </div>}
    {!active && ended?.how && p.offline && <p class="note-line">The others see your answer when Mini can reach <bdi>{place}</bdi> again.</p>}
    {lost && <p role="alert" class="note-line note-problem">{lost}</p>}
  </section>;
}
