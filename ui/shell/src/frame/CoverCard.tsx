// On Home, while somebody is away (state/cover.ts): the one who covers sees for whom and until when, what they should know, what is due
// meanwhile, and writes down what the other should know; the one who is away says "I am back" and then reads it. Work, not a guess of
// Mini's, and up for days, so it is quiet and nothing waits behind it.
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Avatar, Button, ErrorNote, TextArea, agoInline, markWords } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { dashboard } from "@mini/types/appIds";
import { api } from "../api/client";
import { askWords, begun, begunWords, notNow, sayDays, type Days } from "../state/awayDays";
import { cameWords } from "../state/awayHandedLogic";
import { BACK_MAX, cameCounts, type Back } from "../state/cover";
import { thingsWords, type Thing } from "../state/coverThings";
import { addedSince, amBack, awayNow, backs, boardHere, coverCame, coverTitle, covering, gotBack, gotCame, keepBack, lookCover, openAway, openBackToWork, openThing, returned, saidFor, saidYes, sayYes, type Covering, type Returned } from "../state/coverStore";
import { teamPlace } from "../state/homeTeamStore";
import { STARTER_APPS } from "../state/starterApps";
import { dayFromKey } from "../state/starterSets";
import { connection } from "../state/store";
import { amAway, canSay, statusClock, statusFailed, statusScope } from "../state/teamStatus";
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
  const place = teamPlace(), online = connection.value === "online", mine = awayNow.value, written = backs.value, all = covering.value, came = returned.value;
  useHomeTaps(place, coverCame);
  const whom = all.map((a) => `${a.id}@${a.status.day}`).join();
  useEffect(() => { void lookCover(); }, [place, online, whom, amAway.value, statusFailed.value]);
  // What came of the tasks and what the same person wrote is one card.
  const note = came ? written?.backs.find((b) => b.by.id === came.cover.id) ?? null : null, said = written && { ...written, backs: written.backs.filter((b) => b !== note) };
  // A note that is being written stays up when the other is back meanwhile, or names somebody else: it can still be kept for them.
  const at = statusScope.value?.key, [writing, setWriting] = useState<readonly { at: string | undefined; a: Covering }[]>([]);
  const over = writing.filter((w) => w.at === at && !all.some((a) => a.id === w.a.id)).map((w) => w.a);
  const write = (a: Covering, on: boolean) => setWriting((now) => [...now.filter((w) => w.a.id !== a.id), ...(on ? [{ at, a }] : [])]);
  useEffect(() => { setWriting([]); }, [at]);
  const days = begun.value;
  useHomeCards("cover", quiet ? null : [...(days ? ["days"] : []), ...(mine ? ["mine"] : []), ...(came ? ["came"] : []), ...(said?.backs.map((b) => `back ${b.id}`) ?? []), ...[...all, ...over].map((a) => `for ${a.id}`)]);
  if (quiet) return null;
  return <>
    {days && <Begun d={days} />}
    {mine && <Mine />}
    {came && <Came scope={came.scope} r={came} note={note} />}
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
        <div class="cover-head"><h2 id="cover-mine">{s.cover.name} covers for you</h2><p>{saidYes.value ? "They said yes" : "They have not answered yet"}. Your team sees: {statusWords(s, statusClock.value)}</p></div>
      </div>
      <div class="cover-acts">
        <Button size="sm" kind="primary" busy={busy} disabled={busy} onClick={() => { setBusy(true); void amBack().then((ok) => { if (ok) keepHomeFocus(); else setBusy(false); }); }}>I am back</Button>
        <Button size="sm" kind="ghost" disabled={busy} onClick={() => openAway()}>Change…</Button>
      </div>
    </section>
  );
}

/** Back again: what came of the tasks that were due meanwhile, and what whoever covered wrote. */
function Came({ scope, r, note }: { scope: CollabScope; r: Returned; note: Back | null }) {
  const [busy, setBusy] = useState(false), who = r.cover;
  return (
    <section class="cover" data-home-card="cover" data-flip-key="came" aria-labelledby="cover-came">
      <div class="cover-top">
        <Avatar name={who.name} size={28} />
        <div class="cover-head"><h2 id="cover-came">{who.name} covered for you</h2><p>{cameCounts(r.came)}</p></div>
      </div>
      <p class="cover-words">{cameWords(r.came)}</p>
      {note && <div class="cover-words"><small>{who.name} wrote {agoInline(note.at)}{note.via && ` via ${note.via}`}</small>{markWords(note.words, wordsIn(scope), openWord)}</div>}
      <div class="cover-acts">
        {boardHere() && r.came.some((c) => c.kind !== "still") && <Button size="sm" onClick={() => { if (openBackToWork(r)) focusFrontView(); }}>Back to work…</Button>}
        {canWriteTo.value && <Button size="sm" kind="ghost" label={`Write to ${who.name}`} onClick={() => { if (writeTo(who)) focusFrontView(); }}>Write a message</Button>}
        <Button size="sm" kind="ghost" disabled={busy} label="Got it: what came of your tasks" onClick={() => { setBusy(true); void gotCame(scope, r, note).then((ok) => { if (ok) keepHomeFocus(); else setBusy(false); }); }}>Got it</Button>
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
        <div class="cover-head"><h2 id={title}>{back.by.name} covered for you</h2><p>Written {agoInline(back.at)}{back.via && ` via ${back.via}`}</p></div>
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
const at = (ms: number): string => new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const APP_OF = { task: STARTER_APPS.task.id, meeting: STARTER_APPS.event.id, duty: dashboard } as const, GLYPH = { task: "check", meeting: "cal", duty: "user" } as const;
/** What a row says under its name. */
const under = (t: Thing): string => (t.kind === "task" ? [`Due ${day(t.day)}`, t.task.project?.name] : t.kind === "meeting" ? [`They run it ${at(t.start)}`, t.more && `${t.more} more ${t.more === 1 ? "time" : "times"} after that`, t.project?.name]
  : [`On duty ${day(t.day)}${t.to === t.day ? "" : ` to ${day(t.to)}`}`]).filter(Boolean).join(" · ");
const day = (key: string): string => { const at = dayFromKey(key); return at ? new Date(at).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : key; };
/** `over`: this person does not cover for them any more, and was writing something down. `open`: they are writing. */
function Cover({ a, over, open, onOpen }: { a: Covering; over: boolean; open: boolean; onOpen: (on: boolean) => void }) {
  const [all, setAll] = useState(false), [busy, setBusy] = useState(false), title = `cover-for-${a.id}`, things = over ? [] : a.things, shown = all ? things : things.slice(0, SHOWN), can = canSay.value, note = over ? undefined : a.status.cover?.note;
  const list = useRef<HTMLUListElement>(null);
  useMoreRows(list, all, SHOWN);
  const until = untilWords({ ...a.status, text: "" }, statusClock.value);
  return (
    <section class="cover" data-home-card="cover" data-flip-key={`for ${a.id}`} aria-labelledby={title}>
      <div class="cover-top">
        <Avatar name={a.name} size={28} />
        <div class="cover-head"><h2 id={title}>{over ? `You no longer cover for ${a.name}` : coverTitle(a, statusClock.value)}</h2><p>{over ? "What you are writing can still be kept for them" : `${things.length ? thingsWords(things) : until ? "Nothing of theirs is due before then" : a.status.text}${a.yes ? ". You said yes" : ""}`}</p></div>
      </div>
      {note && <p class="cover-words">{markWords(note, wordsIn(statusScope.value), openWord)}</p>}
      {!!things.length && (
        <ul ref={list} class="home-list cover-things" aria-label={`What is yours while ${a.name} is away`}>
          {shown.map((t) => (
            <li key={t.key}>
              <button type="button" class="home-row" onClick={() => { if (openThing(t)) focusFrontView(); }}>
                <span class="home-row-icon"><AppIcon src={api.iconUrl(APP_OF[t.kind])} size={18} fallback={GLYPH[t.kind]} /></span>
                <span class="home-row-text"><span class="home-row-title">{t.title}</span><span class="home-row-sub">{under(t)}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open ? <Write a={a} onDone={() => onOpen(false)} /> : <>
        {a.said && <div class="cover-words"><small>For {a.name} when they are back{a.said.via && `, written via ${a.said.via}`}</small>{a.said.words}</div>}
        <div class="cover-acts">
          {can && !a.yes && a.status.day && !over && <Button size="sm" kind="primary" busy={busy} disabled={busy} onClick={() => { setBusy(true); void sayYes(a).then((ok) => { setBusy(false); if (ok) keepHomeFocus(); }); }}>I’ll cover</Button>}
          {things.length > SHOWN && <Button size="sm" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${things.length}`}</Button>}
          {can && <Button size="sm" onClick={() => onOpen(true)}>{a.said ? "Add to your note…" : `Note something for ${a.name}…`}</Button>}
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
