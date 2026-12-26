// Find a time with a teammate (docs/design/project-starters.md, "Meet your team"): the next times when neither is busy, in the usual
// hours of both, and an event in the workspace's Schedule. Nothing is written until "Invite", and the notice takes it back.
import * as MINI from "@mini/types/appIds";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Field, Radio, Segmented, Skeleton, Waiting } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import type { Teammate } from "../state/aboutPeople";
import { aboutOf } from "../state/aboutStore";
import { dropEvent, putEvent, readTimes, readTimesAgain } from "../state/firstDayStore";
import { helloEvent, helloTimes, type Slot } from "../state/firstDayTimes";
import { appById, toast } from "../state/store";
import "./firstDay.css";
import "./meetTeam.css";

/** Where a meeting can be held in Mini itself. */
const MEETS_IN = MINI.creative;
const LENGTHS = [{ value: "15", label: "15 minutes" }, { value: "30", label: "30 minutes" }, { value: "60", label: "1 hour" }] as const;
type Length = (typeof LENGTHS)[number]["value"];
/** Schedule keeps a title under 200 characters. */
const TITLE_MAX = 120;

export function FindTimeDialog({ scope, m, onBack, onClose }: { scope: CollabScope; m: Teammate; onBack: () => void; onClose: () => void }) {
  const place = scope.label.workspace, me = { id: scope.self?.id ?? "", name: scope.self?.name || "A teammate" };
  const [read, setRead] = useState<Awaited<ReturnType<typeof readTimes>> & { now: number } | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [length, setLength] = useState<Length>("30"), [about, setAbout] = useState(""), [start, setStart] = useState<number | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>(), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { setFailed(false); readTimes(scope).then((r) => { if (live.current) setRead({ ...r, now: Date.now() }); }, () => { if (live.current) setFailed(true); }); }, [turn]);

  const mine = aboutOf(me.id)?.hours, theirs = m.about?.hours;
  const timesIn = (r: { events: { id: string; value: unknown }[]; busy: NonNullable<typeof read>["busy"]; missing: boolean; now: number }) => helloTimes({ ...r, me: { ...me, hours: mine }, them: { id: m.id, name: m.name, hours: theirs }, minutes: Number(length) });
  const times = useMemo(() => (read ? timesIn(read) : null), [read, length, mine, theirs]);
  const slot = times?.slots.find((s) => s.start === start);

  const invite = async (at: Slot) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      // The times were read when this opened: somebody may have taken this one since.
      const now = read && { ...(await readTimesAgain(scope, read)), now: read.now };
      if (!now || at.start <= Date.now() || !timesIn(now).slots.some((s) => s.start === at.start)) {
        if (live.current) { setRead(now && { ...now, now: Date.now() }); setStart(null); setError("That time is taken now. Choose another one."); setBusy(false); }
        return;
      }
      const event = await putEvent(scope, helloEvent({ me, them: { id: m.id, name: m.name }, slot: { start: at.start, end: at.end }, words: "", title: about.trim() || `${m.name.slice(0, 50)} and ${me.name.slice(0, 50)}`, live: appById.peek().get(MEETS_IN)?.enabled === true }));
      toast(`${m.name} is invited in Schedule: ${at.label}`, { action: "Undo", undo: true, onAction: () => { void takeBack(scope, event); } });
      if (live.current) onClose();
    } catch (e) {
      const why = e instanceof Error && e.message ? e.message : "Mini lost the connection to your team. Try again when you are connected.";
      if (live.current) { setError(why); setBusy(false); } else toast(why, { icon: "warn" });
    }
  };

  return (
    <Dialog class="meet-team" title={`Find a time with ${m.name}`} sub={`The event goes in Schedule, where everyone in ${place} can see it.`} width={520} typed={[about]} onClose={busy ? undefined : onClose} footer={<>
      <Button disabled={busy} onClick={onBack}>Back to the team</Button>
      <Button kind="primary" disabled={busy || !slot} onClick={() => { if (slot) void invite(slot); }}>{busy ? "Saving…" : `Invite ${m.name}`}</Button>
    </>}>
      {failed && !read ? <Empty icon="warn" title="Mini could not read the times" sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
        : !times ? <Waiting class="meet-team-wait" role="status" aria-label="Looking for times"><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
        : <div class="meet-team-form">
          <Field label="What it is about" value={about} placeholder={`${m.name} and ${me.name}`} disabled={busy} autoFocus onInput={(v) => { setAbout([...v].slice(0, TITLE_MAX).join("")); setError(undefined); }} />
          <Segmented kind="choice" label="How long" items={[...LENGTHS]} value={length} onChange={(v) => { if (!busy) { setLength(v); setStart(null); } }} />
          <fieldset class="first-day-pick" disabled={busy}>
            <legend class="lbl">When you are both free</legend>
            {times.slots.length ? <>
              <div class="first-day-times">
                {times.slots.map((s) => <Radio key={s.start} name="find-time" checked={s.start === slot?.start} onChange={() => { setStart(s.start); setError(undefined); }} label={s.label} sub={s.theirs} disabled={busy} />)}
              </div>
              <p>{times.goes}</p>
            </> : <p>No open time of this length was found in the next days. Try a shorter one, or set one in Schedule.</p>}
          </fieldset>
        </div>}
      <ErrorNote error={error} />
    </Dialog>
  );
}

async function takeBack(scope: CollabScope, event: { id: string; seq: number }): Promise<void> {
  try { toast((await dropEvent(scope, event)) ? "Taken back" : "Somebody has changed it since, so it stays in Schedule"); }
  catch { toast("Mini cannot reach your team right now, so nothing was taken back. Try again when you are connected.", { icon: "warn" }); }
}
