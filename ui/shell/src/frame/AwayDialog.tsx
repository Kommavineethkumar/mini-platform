// Going away (docs/design/project-starters.md, "While you are away"): the day you are back, who covers until then, and what they should
// know. It is said as a status, so everybody reads it wherever they look for you, and it goes by itself on the day.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Select, TextArea } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { NOTE_MAX, cleanLines, dueWords, type DueTask } from "../state/cover";
import { awayNow, awaySheet, closeAway, goAway, readCoverers, readMyDue } from "../state/coverStore";
import { canHand, openHand } from "../state/handWorkStore";
import { placeName } from "../state/starters";
import { toast } from "../state/store";
import { amAway, myStatus } from "../state/teamStatus";
import { STATUS_MAX, endOn, monday, statusSays } from "../state/teamStatusLogic";
import "./cover.css";

export function AwayDialog() {
  const it = awaySheet.value;
  return it?.scope.self ? <Away key={it.scope.key} scope={it.scope} /> : null;
}

const NOBODY = "";
const SHOWN = 4;
function Away({ scope }: { scope: CollabScope }) {
  const [was] = useState(() => awayNow.peek()), [now] = useState(() => Date.now());
  const [words, setWords] = useState(was?.text ?? (amAway.peek() ? myStatus.peek()?.text : undefined) ?? "Away"), [day, setDay] = useState(was?.day ?? myStatus.peek()?.day ?? monday(now).day ?? "");
  const [who, setWho] = useState(was?.cover.id ?? NOBODY), [note, setNote] = useState(was?.cover.note ?? "");
  const [people, setPeople] = useState<{ id: string; name: string }[] | null>(null), [unread, setUnread] = useState(false), [due, setDue] = useState<DueTask[]>([]);
  const [first] = useState(() => !amAway.peek()), [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>(), [turn, setTurn] = useState(0);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { setUnread(false); readCoverers(scope).then((p) => { if (live.current) setPeople(p); }, () => { if (live.current) setUnread(true); }); }, [turn]);
  const end = endOn(day, now);
  // What falls due before that day is read again for each day that is picked; the last one asked for counts.
  useEffect(() => {
    if (!end) { setDue([]); return; }
    let mine = true;
    const wait = setTimeout(() => { readMyDue(scope, day).then((d) => { if (mine) setDue(d); }, () => { if (mine) setDue([]); }); }, 200);
    return () => { mine = false; clearTimeout(wait); };
  }, [day]);

  const known = people?.find((p) => p.id === who) ?? (was && was.cover.id === who ? { id: was.cover.id, name: was.cover.name } : null);
  const gone = people && known && !people.some((p) => p.id === known.id);
  const save = async () => {
    if (busy) return;
    if (!words.trim()) { setError("Say in a word or two that you are away."); return; }
    const until = endOn(day, Date.now());
    if (!until) { setError("Pick the day you are back: a day after today, within a year."); return; }
    setBusy(true); setError(undefined);
    const about = cleanLines(note, NOTE_MAX), why = await goAway(scope, words, until, known ? { id: known.id, name: known.name, ...(about ? { note: about } : {}) } : null);
    if (!live.current) { if (why) toast(`Not saved. ${why}`, { icon: "warn" }); return; }
    setBusy(false);
    if (why) { setError(`Not saved. ${why}`); return; }
    closeAway();
    toast(known ? `${known.name} covers for you, and finds it on Home` : `Your team sees that you are away`, { icon: "check" });
    if (first) void import("../state/beforeYouGo").then((m) => m.offerGoing()).catch(() => {});
  };

  return (
    <Dialog class="going-away" title={was ? "Change your time away" : "Going away"} sub={`Everyone in ${placeName(scope)} sees this wherever they look for you. It goes by itself on the day you are back.`} width={520} onClose={busy ? undefined : closeAway} footer={<>
      <Button onClick={closeAway} disabled={busy}>Cancel</Button>
      <Button kind="primary" busy={busy} disabled={busy} onClick={() => void save()}>{was ? "Save changes" : known ? `Ask ${known.name} to cover` : "Say you are away"}</Button>
    </>}>
      <div class="going-away-two">
        <Field label="Back on" type="date" value={day} disabled={busy} onInput={(v) => { setDay(v); setError(undefined); }} />
        <Field label="In a few words" value={words} placeholder="Away" disabled={busy} onInput={(v) => { setWords([...v].slice(0, STATUS_MAX).join("")); setError(undefined); }} />
      </div>
      {unread ? <><ErrorNote error="Mini could not read who is here, so nobody else can be chosen yet." /><div><Button size="sm" onClick={() => setTurn(turn + 1)}>Try again</Button></div></> : (
        <Select label="Who covers for you" value={who} disabled={busy || !people} onChange={(v) => { setWho(v); setError(undefined); }}
          hint={people && !people.length ? "Nobody else here can change things in this workspace yet." : undefined}
          options={[{ value: NOBODY, label: people ? "Nobody" : "Looking for people" }, ...(gone ? [{ value: known.id, label: `${known.name} (not here any more)` }] : []), ...(people ?? [])
            .map((p) => ({ value: p.id, label: p.name }))]} />
      )}
      {known && <TextArea label={`What should ${known.name} know?`} rows={3} value={note} maxLength={NOTE_MAX} disabled={busy} onInput={setNote} placeholder="What may come up, who is waiting, where to look" hint={`Everyone in ${placeName(scope)} can read it.`} />}
      {!!due.length && (
        <div class="going-away-due">
          <p>{dueWords(due.length)}{known ? `. ${known.name} sees ${due.length === 1 ? "it" : "them"}, and ${due.length === 1 ? "it stays" : "they stay"} yours.` : "."}</p>
          <ul>{due.slice(0, SHOWN).map((t) => <li key={t.id}>{t.title}{t.project && <small> · {t.project.name}</small>}</li>)}{due.length > SHOWN && <li>and {due.length - SHOWN} more</li>}</ul>
          {canHand.value && <Button class="flush" size="sm" kind="ghost" disabled={busy} onClick={() => { closeAway(); openHand(); }}>Hand over your work instead…</Button>}
        </div>
      )}
      {end && !!words.trim() && <p class="going-away-seen">Teammates read: “{statusSays(scope.self?.name || "You", { text: words.trim(), ...end, ...(known ? { cover: known } : {}) }, now)}”</p>}
      <ErrorNote error={error} />
    </Dialog>
  );
}
