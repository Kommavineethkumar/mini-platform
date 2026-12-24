// The person's own row in "Here now" (PeopleHere.tsx): what they say of how things are with them, for how long, and clearing it. The
// same row as a teammate's, with one button until they press it. Once they have said that they are away, "Before you go" stands under it
// (BeforeYouGo.tsx), when something waits on them. State is in state/teamStatus.ts, the rules in teamStatusLogic.ts.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Avatar, Button, Chip, ChipGroup, ErrorNote, Field, Select } from "@mini/kit";
import { announce } from "../state/announce";
import { openAway } from "../state/coverStore";
import { showOpen } from "../state/peopleHere";
import { activeTeamScope } from "../state/itemDiscussions";
import { portalTarget } from "../state/sharedLayouts";
import { beforeGo, canSay, clearStatus, myStatus, sayStatus, statusClock, statusForm, toldWho } from "../state/teamStatus";
import { READY, STATUS_MAX, dayAfter, endOn, inAnHour, isAway, statusWords, tomorrow, type End } from "../state/teamStatusLogic";
import { lazyComponent } from "./lazy";

const BeforeYouGo = lazyComponent(() => import("./BeforeYouGo").then((m) => m.BeforeYouGo));

type Until = "hour" | "tomorrow" | "clear" | "day";
const UNTIL: { value: Until; label: string }[] = [
  { value: "hour", label: "For an hour" }, { value: "tomorrow", label: "Until tomorrow" }, { value: "clear", label: "Until I clear it" }, { value: "day", label: "Until a day I pick" },
];
/** Where the choice starts when a status is changed: at the kind of end it has. */
const untilOf = (s: End | undefined, now: number): Until => (!s ? "hour" : s.until === undefined ? "clear" : !s.day ? "hour" : s.day === dayAfter(now, 1) ? "tomorrow" : "day");

export function MyStatus({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLElement>(null);
  const open = statusForm.value, mine = myStatus.value;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // The button that was pressed is gone: the keyboard goes to what took its place.
  const view = open ? "form" : mine ? "said" : "none", was = useRef(open ? "" : view);
  useEffect(() => {
    if (was.current === view) return;
    const held = view === "form" || !document.activeElement || document.activeElement === document.body || was.current === "form";
    was.current = view;
    if (held) box.current?.querySelector<HTMLElement>(view === "form" ? "input" : "button")?.focus({ preventScroll: true });
  }, [view]);
  if (!canSay.value) return null;
  const go = beforeGo.value;
  const clear = async () => {
    beforeGo.value = null;
    setBusy(true);
    const why = await clearStatus();
    setBusy(false); setFailed(why && `Not cleared. ${why}`);
    if (!why) announce("Your status is cleared.", { key: "my-status" });
  };
  return (
    <section class="people-me" aria-label="Your status" ref={box}>
      {open ? <Form onDone={() => { setFailed(null); statusForm.value = false; }} /> : (
        <div class="people-me-row">
          <span class="inbox-lead" aria-hidden="true"><Avatar name={portalTarget.value?.myName ?? "You"} size={28} /></span>
          <div class="inbox-text">
            <div class="people-name">You</div>
            {mine && <div class="people-status">{statusWords(mine, statusClock.value)}</div>}
          </div>
          <div class="inbox-actions">
            {mine ? (
              <>
                <Button size="sm" kind="ghost" label="Change your status" onClick={() => { if (mine.cover) { onClose(); openAway(); } else { beforeGo.value = null; statusForm.value = true; } }}>Change</Button>
                <Button size="sm" kind="ghost" label="Clear your status" busy={busy} disabled={busy} onClick={() => void clear()}>Clear</Button>
              </>
            ) : <Button size="sm" kind="ghost" onClick={() => { statusForm.value = true; }}>Say how you are</Button>}
          </div>
        </div>
      )}
      {!open && <ErrorNote error={failed} />}
      {!open && mine && go && <BeforeYouGo key={go.scope.key} scope={go.scope} />}
    </section>
  );
}

function Form({ onDone }: { onDone: () => void }) {
  const [was] = useState(() => myStatus.peek());
  const [now] = useState(() => Date.now());
  const [text, setText] = useState(was?.text ?? "");
  const [until, setUntil] = useState<Until>(() => untilOf(was, now));
  const [day, setDay] = useState(was?.day ?? dayAfter(now, 2));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [wrongDay, setWrongDay] = useState<string | undefined>();
  const who = useId();
  const typed = !!text.trim();

  const say = async (words: string, end: End) => {
    if (busy) return;
    setBusy(true); setFailed(null);
    const why = await sayStatus(words, end);
    setBusy(false);
    if (why) { setFailed(`Not saved. ${why}`); return; }
    announce(`Your status is ${words}.`, { key: "my-status" });
    const at = activeTeamScope.peek();
    beforeGo.value = isAway(end) && at?.self && at.capabilities.canWrite ? { scope: at, up: false } : null;
    onDone();
  };
  const save = () => {
    if (!typed) return;
    const at = Date.now();
    const end = until === "clear" ? {} : until === "tomorrow" ? tomorrow(at) : until === "day" ? endOn(day, at) : inAnHour(at);
    if (!end) { setWrongDay("Pick a day after today, within a year."); return; }
    void say(text.trim(), end);
  };
  // Escape leaves the form, as Cancel does; the list stays open (`data-own-escape`).
  const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onDone(); } };

  return (
    <form class="people-me-form" data-own-escape aria-describedby={who} onKeyDown={onKeyDown} onSubmit={(e) => { e.preventDefault(); save(); }}>
      <Field label="Your status" value={text} placeholder="In a few words" onInput={(v) => setText([...v].slice(0, STATUS_MAX).join(""))} disabled={busy} />
      {typed ? (
        <>
          <Select label="Show it" value={until} options={UNTIL} onChange={(v) => { setUntil(v); setWrongDay(undefined); }} disabled={busy} />
          {until === "day" && <Field label="Until" type="date" value={day} onInput={(v) => { setDay(v); setWrongDay(undefined); }} error={wrongDay} hint="It goes by itself as that day begins." disabled={busy} />}
        </>
      ) : (
        <ChipGroup label="Ready ones">
          {READY.map((r) => <Chip key={r.text} size="sm" label={`${r.text}, ${r.ends}`} title={`${r.text}, ${r.ends}`} disabled={busy} onClick={() => void say(r.text, r.end(Date.now()))}>{r.text}</Chip>)}
        </ChipGroup>
      )}
      <ErrorNote error={failed} />
      <p class="people-me-who" id={who}>{toldWho.value}{showOpen.value === false && " They see it although you do not show what you have open."}</p>
      <div class="people-me-do">
        <Button size="sm" kind="ghost" onClick={onDone} disabled={busy}>Cancel</Button>
        <Button type="submit" size="sm" kind="primary" busy={busy} disabled={busy || !typed}>Save status</Button>
      </div>
    </form>
  );
}
