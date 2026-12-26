// Kick off a project (docs/design/project-starters.md): what it is for, by when it should be done, and a first meeting when everybody in it is
// free. For those who look after it. Nothing is chosen beforehand and nothing changes until the button; the notice takes it back.
import * as MINI from "@mini/types/appIds";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Field, Radio, Segmented, Skeleton, TextArea } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { aboutOf } from "../state/aboutStore";
import { names } from "../state/firstDay";
import { readTimesAgain } from "../state/firstDayStore";
import { AIM_MAX, MEET_MAX, cleanAim } from "../state/kickOff";
import { closeKick, kickOff, kickSheet, readKick, undoKick, type KickRead } from "../state/kickOffStore";
import { crewTimes, kickEvent } from "../state/kickOffTimes";
import { dayFromKey } from "../state/starterSets";
import { placeName } from "../state/starters";
import { appById, toast } from "../state/store";
import { since } from "./KickOffCard";
import "./firstDay.css";

/** Where a meeting can be held in Mini itself. */
const MEETS_IN = MINI.creative;
const LENGTHS = [{ value: "30", label: "30 minutes" }, { value: "60", label: "1 hour" }] as const;

export function KickOffDialog() {
  const scope = kickSheet.value;
  return scope ? <Kick key={scope.key} scope={scope} /> : null;
}

const pad = (n: number): string => String(n).padStart(2, "0");
const today = (): string => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

function Kick({ scope }: { scope: CollabScope }) {
  const place = placeName(scope), me = { id: scope.self?.id ?? "", name: scope.self?.name || "A teammate" };
  const [read, setRead] = useState<(KickRead & { now: number }) | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [aim, setAim] = useState<string | null>(null), [due, setDue] = useState<string | null>(null), [length, setLength] = useState<"30" | "60">("30"), [start, setStart] = useState<number | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>(), live = useRef(true), form = useRef<HTMLDivElement>(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { setFailed(false); readKick(scope).then((r) => { if (live.current) setRead({ ...r, now: Date.now() }); }, () => { if (live.current) setFailed(true); }); }, [turn]);
  // While it was reading, Cancel was the only thing to stand on: the keyboard goes on to the first question.
  useEffect(() => { const at = document.activeElement; if (read && (at === document.body || at?.closest(".df"))) form.current?.querySelector("textarea")?.focus(); }, [!!read]);

  const people = read?.people ?? [], most = Math.max(AIM_MAX, read?.about.aim.length ?? 0), text = aim ?? read?.about.aim ?? "", by = due ?? read?.about.due ?? "";
  const who = (id: string, name: string) => ({ id, name, hours: aboutOf(id)?.hours });
  const timesIn = (r: { times: KickRead["times"]; now: number }) => (r.times && people.length && people.length <= MEET_MAX ? crewTimes({ ...r.times, now: r.now, me: who(me.id, me.name), them: people.map((m) => who(m.userId, m.name)), minutes: Number(length) }) : null);
  const times = useMemo(() => (read ? timesIn(read) : null), [read, length]), slot = times?.slots.find((s) => s.start === start);
  // A day that was there already may be over: it stays until the person changes it.
  const wrongDay = due && (!dayFromKey(due) || due < today()) ? "Choose a day from today on" : undefined;
  const next = { aim: cleanAim(text, most), due: by || null }, any = !!next.aim || !!next.due || !!slot;

  const go = async () => {
    if (busy || !read || !any || wrongDay) return;
    setBusy(true); setError(undefined);
    try {
      if (slot) {
        // The times were read when this opened: somebody may have taken this one since.
        const now = { times: read.times ? await readTimesAgain(scope, read.times) : null, now: read.now };
        if (slot.start <= Date.now() || !timesIn(now)?.slots.some((s) => s.start === slot.start)) {
          if (live.current) { setRead({ ...read, times: now.times, now: Date.now() }); setStart(null); setError("That time is taken now. Choose another one."); setBusy(false); }
          return;
        }
      }
      const done = await kickOff(scope, read, next, slot ? kickEvent({ place, me, them: people.map((m) => ({ id: m.userId, name: m.name })), slot, aim: next.aim, live: appById.peek().get(MEETS_IN)?.enabled === true }) : null);
      toast(people.length ? `${place} is kicked off. Everyone in it finds that on Home` : `${place} is kicked off`, { action: "Undo", undo: true, onAction: () => { void undoKick(scope, done); } });
      if (live.current) closeKick();
    } catch (e) {
      const why = (e as Error).message;
      // What is offered next is what is there now. What was typed stays.
      if (live.current) { setAim(text); setDue(by); setStart(null); setError(why); setBusy(false); setTurn(turn + 1); } else toast(why, { icon: "warn" });
    }
  };

  return (
    <Dialog class="kick-off" title={`Kick off ${place}`} sub="Say what it is for and when you first meet. Everyone in it finds it on Home." width={560} typed={[text === (read?.about.aim ?? "") ? "" : text]} onClose={busy ? undefined : closeKick} footer={<>
      <Button onClick={closeKick} disabled={busy}>Cancel</Button>
      <Button kind="primary" onClick={() => void go()} disabled={busy || !read || !any || !!wrongDay}>{busy ? "Saving…" : slot ? "Kick it off and invite everyone" : "Kick it off"}</Button>
    </>}>
      {failed && !read ? (
        <Empty icon="warn" title="Mini could not read this project" sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
      ) : !read ? (
        <div class="first-day-pick" role="status" aria-label={`Reading what is in ${place}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></div>
      ) : <div class="first-day-pick" ref={form}>
        {read.kick && <p>{read.kick.by.id === me.id ? "You" : read.kick.by.name} kicked it off {since(read.kick.at)}. What you say now takes its place.</p>}
        <TextArea label="What is it for?" rows={4} value={text} maxLength={most} disabled={busy} onInput={(v) => { setAim(v); setError(undefined); }} placeholder="What should be different when it is done, and for whom" hint="This is the project’s description, so whoever joins later reads it too." />
        <Field label="When should it be done?" type="date" value={by} disabled={busy} error={wrongDay} hint="Leave it empty when there is no day." onInput={(v) => { setDue(v); setError(undefined); }} />
        {!read.times ? null : !people.length ? <p>Nobody else is in {place} yet. When they are, you can find a first time to meet here.</p>
          : people.length > MEET_MAX ? <p>With {people.length + 1} people in it, set the first meeting in Schedule and choose who comes.</p>
          : times && (
            <fieldset class="first-day-pick" disabled={busy}>
              <legend class="lbl">A first meeting with {names(people)}</legend>
              <Segmented kind="choice" label="How long" items={[...LENGTHS]} value={length} onChange={(v) => { if (!busy) { setLength(v); setStart(null); } }} />
              {times.slots.length ? <>
                <div class="first-day-times">
                  {times.slots.map((s) => <Radio key={s.start} name="kick-time" checked={s.start === slot?.start} onChange={() => { setStart(s.start); setError(undefined); }} label={s.label} sub={s.off} disabled={busy} />)}
                  <Radio name="kick-time" checked={!slot} onChange={() => setStart(null)} label="No meeting" disabled={busy} />
                </div>
                <p>{times.goes}</p>
              </> : <p>No open time for everybody was found in the next days. Set one in Schedule instead.</p>}
            </fieldset>
          )}
      </div>}
      <ErrorNote error={error} />
    </Dialog>
  );
}
