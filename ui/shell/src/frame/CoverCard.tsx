// On Home, while somebody is away (state/cover.ts): the one who covers sees for whom and until when, what they should know, what is due
// meanwhile, and writes down what the other should know; the one who is away says "I am back" and then reads it. Work, not a guess of
// Mini's, and up for days, so it is quiet and nothing waits behind it.
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Avatar, Button, ErrorNote, TextArea, ago, markWords } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { api } from "../api/client";
import { askWords, begun, begunWords, notNow, sayDays, type Days } from "../state/awayDays";
import { BACK_MAX, type Back } from "../state/cover";
import { addedSince, amBack, awayNow, backs, coverCame, coverTitle, covering, gotBack, keepBack, lookCover, openAway, openDue, saidFor, type Covering } from "../state/coverStore";
import { teamPlace } from "../state/homeTeamStore";
import { STARTER_APPS } from "../state/starterApps";
import { dayFromKey } from "../state/starterSets";
import { connection } from "../state/store";
import { statusClock, statusScope } from "../state/teamStatus";
import { statusWords, untilWords } from "../state/teamStatusLogic";
import { openWord, wordsIn } from "../state/teamWordsStore";
import { canWriteTo, writeTo } from "../state/whoToAskStore";
import { focusFrontView } from "./focusReturn";
import { useMoreRows } from "../pages/common/hooks";
import { useHomeCards } from "./homeMoves";
import { keepHomeFocus } from "./NextThingCard";
import { useHomeTaps } from "./useHomeTaps";
import "./cover.css";

/** `quiet`: names and words are held back, because Mini is locked or the person is presenting. */
export function CoverCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", mine = awayNow.value, said = backs.value, all = covering.value;
  useHomeTaps(place, coverCame);
  const whom = all.map((a) => `${a.id}@${a.status.day}`).join();
  useEffect(() => { void lookCover(); }, [place, online, whom]);
  // A note that is being written stays up when the other is back meanwhile, or names somebody else: it can still be kept for them.
  const at = statusScope.value?.key, [writing, setWriting] = useState<readonly { at: string | undefined; a: Covering }[]>([]);
  const over = writing.filter((w) => w.at === at && !all.some((a) => a.id === w.a.id)).map((w) => w.a);
  const write = (a: Covering, on: boolean) => setWriting((now) => [...now.filter((w) => w.a.id !== a.id), ...(on ? [{ at, a }] : [])]);
  useEffect(() => { setWriting([]); }, [at]);
  const days = begun.value;
  useHomeCards("cover", quiet ? null : [...(days ? ["days"] : []), ...(mine ? ["mine"] : []), ...(said?.backs.map((b) => `back ${b.id}`) ?? []), ...[...all, ...over].map((a) => `for ${a.id}`)]);
  if (quiet) return null;
  return <>
    {days && <Begun d={days} />}
    {mine && <Mine />}
    {said?.backs.map((b) => <Said key={b.id} scope={said.scope} back={b} />)}
    {[...all, ...over].map((a) => <Cover key={`${at} ${a.id}`} a={a} over={over.includes(a)} open={writing.some((w) => w.at === at && w.a.id === a.id)} onOpen={(on) => write(a, on)} />)}
  </>;
}

/** Their days away have begun and only Schedule knows (state/awayDays.ts): one press asks whoever they named. */
function Begun({ d }: { d: Days }) {
  return (
    <section class="cover" data-home-card="cover" data-flip-key="days" aria-labelledby="cover-days">
      <div class="cover-top">
        {d.cover && <Avatar name={d.cover.name} size={28} />}
        <div class="cover-head"><h2 id="cover-days">Your days away have begun</h2><p>{begunWords(d)}</p></div>
      </div>
      <div class="cover-acts">
        <Button size="sm" kind="primary" onClick={() => sayDays(d)}>{askWords(d)}</Button>
        <Button size="sm" kind="ghost" onClick={() => { notNow(); keepHomeFocus(); }}>Not now</Button>
      </div>
    </section>
  );
}

function Mine() {
  const s = awayNow.value, [busy, setBusy] = useState(false);
  if (!s) return null;
  return (
    <section class="cover" data-home-card="cover" data-flip-key="mine" aria-labelledby="cover-mine">
      <div class="cover-top">
        <Avatar name={s.cover.name} size={28} />
        <div class="cover-head"><h2 id="cover-mine">{s.cover.name} covers for you</h2><p>Your team sees: {statusWords(s, statusClock.value)}</p></div>
      </div>
      <div class="cover-acts">
        <Button size="sm" kind="primary" busy={busy} disabled={busy} onClick={() => { setBusy(true); void amBack().then((ok) => { if (ok) keepHomeFocus(); else setBusy(false); }); }}>I am back</Button>
        <Button size="sm" kind="ghost" disabled={busy} onClick={() => openAway()}>Change…</Button>
      </div>
    </section>
  );
}

function Said({ scope, back }: { scope: CollabScope; back: Back }) {
  const [busy, setBusy] = useState(false), title = `cover-${back.id}`;
  return (
    <section class="cover" data-home-card="cover" data-flip-key={`back ${back.id}`} aria-labelledby={title}>
      <div class="cover-top">
        <Avatar name={back.by.name} size={28} />
        <div class="cover-head"><h2 id={title}>{back.by.name} covered for you</h2><p>Written {ago(back.at)}{back.via && ` via ${back.via}`}</p></div>
      </div>
      <p class="cover-words">{markWords(back.words, wordsIn(scope), openWord)}</p>
      <div class="cover-acts">
        {canWriteTo.value && <Button size="sm" label={`Write to ${back.by.name}`} onClick={() => { if (writeTo(back.by)) focusFrontView(); }}>Write a message</Button>}
        <Button size="sm" kind="ghost" disabled={busy} label={`Got it: what ${back.by.name} wrote`} onClick={() => { setBusy(true); void gotBack(scope, back).then((ok) => { if (ok) keepHomeFocus(); else setBusy(false); }); }}>Got it</Button>
      </div>
    </section>
  );
}

const SHOWN = 3;
const day = (key: string): string => { const at = dayFromKey(key); return at ? new Date(at).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : key; };
/** `over`: this person does not cover for them any more, and was writing something down. `open`: they are writing. */
function Cover({ a, over, open, onOpen }: { a: Covering; over: boolean; open: boolean; onOpen: (on: boolean) => void }) {
  const [all, setAll] = useState(false), title = `cover-for-${a.id}`, due = over ? [] : a.due, shown = all ? due : due.slice(0, SHOWN), note = over ? undefined : a.status.cover?.note;
  const list = useRef<HTMLUListElement>(null);
  useMoreRows(list, all, SHOWN);
  const until = untilWords({ ...a.status, text: "" }, statusClock.value);
  return (
    <section class="cover" data-home-card="cover" data-flip-key={`for ${a.id}`} aria-labelledby={title}>
      <div class="cover-top">
        <Avatar name={a.name} size={28} />
        <div class="cover-head"><h2 id={title}>{over ? `You no longer cover for ${a.name}` : coverTitle(a, statusClock.value)}</h2><p>{over ? "What you are writing can still be kept for them" : a.due.length ? `${a.due.length === 1 ? "1 task is" : `${a.due.length} tasks are`} due before then` : until ? "Nothing of theirs is due before then" : a.status.text}</p></div>
      </div>
      {note && <p class="cover-words">{markWords(note, wordsIn(statusScope.value), openWord)}</p>}
      {!!due.length && (
        <ul ref={list} class="home-list cover-things" aria-label={`Due while ${a.name} is away`}>
          {shown.map((t) => (
            <li key={t.id}>
              <button type="button" class="home-row" onClick={() => { if (openDue(t)) focusFrontView(); }}>
                <span class="home-row-icon"><AppIcon src={api.iconUrl(STARTER_APPS.task.id)} size={18} fallback="check" /></span>
                <span class="home-row-text"><span class="home-row-title">{t.title}</span><span class="home-row-sub">{[`Due ${day(t.due)}`, t.project?.name].filter(Boolean).join(" · ")}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open ? <Write a={a} onDone={() => onOpen(false)} /> : <>
        {a.said && <div class="cover-words"><small>For {a.name} when they are back{a.said.via && `, written via ${a.said.via}`}</small>{a.said.words}</div>}
        <div class="cover-acts">
          {a.due.length > SHOWN && <Button size="sm" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${a.due.length}`}</Button>}
          <Button size="sm" onClick={() => onOpen(true)}>{a.said ? "Add to your note…" : `Note something for ${a.name}…`}</Button>
          {canWriteTo.value && <Button size="sm" kind="ghost" label={`Write to ${a.name}`} onClick={() => { if (writeTo(a)) focusFrontView(); }}>Write a message</Button>}
        </div>
      </>}
    </section>
  );
}

function Write({ a, onDone }: { a: Covering; onDone: () => void }) {
  const [words, setWords] = useState(a.said?.words ?? ""), [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  const form = useRef<HTMLFormElement>(null), over = useRef<Back | null>(a.said);
  useEffect(() => { form.current?.querySelector("textarea")?.focus(); }, []);
  const save = async () => {
    if (busy) return;
    // What was added below can make it longer than the box lets anybody write.
    if ([...words.trim()].length > BACK_MAX) { setError(`A note holds ${BACK_MAX} characters. Make it shorter, then keep it again.`); return; }
    setBusy(true); setError(undefined);
    try { await keepBack(a.id, words, over.current); onDone(); keepHomeFocus(); } catch (e) {
      // It is not the note these words were written over any more: what came to it is shown before it is kept again.
      const now = saidFor(a.id), more = addedSince(over.current, now, words);
      over.current = now;
      if (more) setWords(`${words.trimEnd()}\n${more}`);
      setError(more ? "More was added to this note while you were writing. It now stands below your words. Read it, then keep the note again." : (e as Error).message); setBusy(false);
    }
  };
  return (
    <form ref={form} class="cover-write" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <TextArea label={`What should ${a.name} know when they are back?`} rows={4} value={words} maxLength={BACK_MAX} disabled={busy} onInput={setWords} placeholder="What came up, what you decided, what still waits for them" hint="They find it on Home. Everyone in this workspace can read it." />
      <ErrorNote error={error} />
      <div class="cover-acts">
        <Button type="submit" size="sm" kind="primary" busy={busy} disabled={busy || (!words.trim() && !a.said)}>Keep it for {a.name}</Button>
        <Button size="sm" kind="ghost" disabled={busy} onClick={() => { onDone(); keepHomeFocus(); }}>Cancel</Button>
      </div>
    </form>
  );
}
