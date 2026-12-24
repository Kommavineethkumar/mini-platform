// On Home, while somebody is away (state/cover.ts): the one who covers sees for whom and until when, what they should know, what is due
// meanwhile, and writes down what the other should know; the one who is away says "I am back" and then reads it. Work, not a guess of
// Mini's, and up for days, so it is quiet and nothing waits behind it.
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Avatar, Button, ErrorNote, TextArea, ago, markWords } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { api } from "../api/client";
import { BACK_MAX, type Back } from "../state/cover";
import { amBack, awayNow, backs, coverCame, coverTitle, covering, gotBack, keepBack, lookCover, openAway, openDue, type Covering } from "../state/coverStore";
import { teamPlace } from "../state/homeTeamStore";
import { STARTER_APPS } from "../state/starterApps";
import { dayFromKey } from "../state/starterSets";
import { connection, eventTaps } from "../state/store";
import { statusClock, statusScope } from "../state/teamStatus";
import { statusWords, untilWords } from "../state/teamStatusLogic";
import { openWord, wordsIn } from "../state/teamWordsStore";
import { canWriteTo, writeTo } from "../state/whoToAskStore";
import { focusFrontView } from "./focusReturn";
import { keepHomeFocus } from "./NextThingCard";
import "./cover.css";

/** `quiet`: names and words are held back, because Mini is locked or the person is presenting. */
export function CoverCard({ quiet }: { quiet: boolean }) {
  const place = teamPlace(), online = connection.value === "online", mine = awayNow.value, said = backs.value, all = covering.value;
  const whom = all.map((a) => `${a.id}@${a.status.day}`).join();
  useEffect(() => { void lookCover(); }, [place, online, whom]);
  useEffect(() => { eventTaps.add(coverCame); return () => { eventTaps.delete(coverCame); }; }, []);
  if (quiet) return null;
  return <>
    {mine && <Mine />}
    {said?.backs.map((b) => <Said key={b.id} scope={said.scope} back={b} />)}
    {all.map((a) => <Cover key={a.id} a={a} />)}
  </>;
}

function Mine() {
  const s = awayNow.value, [busy, setBusy] = useState(false);
  if (!s) return null;
  return (
    <section class="cover" aria-labelledby="cover-mine">
      <div class="cover-top">
        <Avatar name={s.cover.name} size={28} />
        <div class="cover-head"><h2 id="cover-mine">{s.cover.name} covers for you</h2><p>Your team sees: {statusWords(s, statusClock.value)}</p></div>
      </div>
      <div class="cover-acts">
        <Button size="sm" kind="primary" busy={busy} disabled={busy} onClick={() => { setBusy(true); void amBack().then((ok) => { if (ok) keepHomeFocus(); else setBusy(false); }); }}>I am back</Button>
        <Button size="sm" kind="ghost" disabled={busy} onClick={openAway}>Change…</Button>
      </div>
    </section>
  );
}

function Said({ scope, back }: { scope: CollabScope; back: Back }) {
  const [busy, setBusy] = useState(false), title = `cover-${back.id}`;
  return (
    <section class="cover" aria-labelledby={title}>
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
function Cover({ a }: { a: Covering }) {
  const [all, setAll] = useState(false), [open, setOpen] = useState(false), title = `cover-for-${a.id}`, shown = all ? a.due : a.due.slice(0, SHOWN), note = a.status.cover?.note;
  const until = untilWords({ ...a.status, text: "" }, statusClock.value);
  return (
    <section class="cover" aria-labelledby={title}>
      <div class="cover-top">
        <Avatar name={a.name} size={28} />
        <div class="cover-head"><h2 id={title}>{coverTitle(a, statusClock.value)}</h2><p>{a.due.length ? `${a.due.length === 1 ? "1 task is" : `${a.due.length} tasks are`} due before then` : until ? "Nothing of theirs is due before then" : a.status.text}</p></div>
      </div>
      {note && <p class="cover-words">{markWords(note, wordsIn(statusScope.value), openWord)}</p>}
      {!!a.due.length && (
        <ul class="home-list cover-things" aria-label={`Due while ${a.name} is away`}>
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
      {open ? <Write a={a} onDone={() => setOpen(false)} /> : <>
        {a.said && <div class="cover-words"><small>For {a.name} when they are back{a.said.via && `, written via ${a.said.via}`}</small>{a.said.words}</div>}
        <div class="cover-acts">
          {a.due.length > SHOWN && <Button size="sm" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${a.due.length}`}</Button>}
          <Button size="sm" onClick={() => setOpen(true)}>{a.said ? "Add to your note…" : `Note something for ${a.name}…`}</Button>
          {canWriteTo.value && <Button size="sm" kind="ghost" label={`Write to ${a.name}`} onClick={() => { if (writeTo(a)) focusFrontView(); }}>Write a message</Button>}
        </div>
      </>}
    </section>
  );
}

function Write({ a, onDone }: { a: Covering; onDone: () => void }) {
  const [words, setWords] = useState(a.said?.words ?? ""), [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.querySelector("textarea")?.focus(); }, []);
  const save = async () => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try { await keepBack(a.id, words, a.said); onDone(); keepHomeFocus(); } catch (e) { setError((e as Error).message); setBusy(false); }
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
