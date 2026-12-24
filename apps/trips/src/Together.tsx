// A trip that a team plans together: sharing it, taking it back, and the lines under its name that say who it is shared with and who is going.
import { Avatar, BusyButton, Button, Checkbox, Dialog, ErrorNote, Icon } from "@mini/kit";
import { useState } from "preact/hooks";
import type { SharedRow, TripRow } from "./core";
import { useSaving } from "./parts";
import { names } from "./people";
import { attempt, type Desk, type Sharing } from "./shared";
import type { BookingOut } from "./worker";

const FACES = 5;

export const goingText = (s: SharedRow): string => {
  const all = [...(s.iGo ? ["you"] : []), ...s.going];
  if (!all.length) return "Nobody is going yet";
  const said = names(all);
  return `${said.charAt(0).toUpperCase()}${said.slice(1)} ${all.length === 1 && !s.iGo ? "is" : "are"} going`;
};

export function SharedLines({ shared: s, sharing, desk }: { shared: SharedRow; sharing: Sharing; desk: Desk }) {
  const [busy, setBusy] = useState(false);
  const join = async () => { setBusy(true); await attempt(desk, async () => { await sharing.going(true); await desk.reload(); }); setBusy(false); };
  const more = [sharing.offline && "You are offline, so this may not be the latest.", desk.fixed && !sharing.offline && "You can look at it, not change it."].filter(Boolean).join(" ");
  return (
    <div class="tr-team">
      <p class="muted tr-shared"><Icon name="users" size={13} /><span>{`Shared with ${s.with} by ${s.mine ? "you" : s.by}${more ? `. ${more}` : ""}`}</span></p>
      {!s.unread && <div class="tr-going">
        {s.going.length > 0 && <span class="tr-faces" aria-hidden="true">{s.going.slice(0, FACES).map((n, i) => <span key={`${n} ${i}`}><Avatar name={n} size={22} /></span>)}</span>}
        <p aria-live="polite">{goingText(s)}</p>
        {!s.iGo && sharing.canWrite && <BusyButton size="sm" busy={busy} busyLabel="Joining…" onClick={() => void join()}>I’m going</BusyButton>}
      </div>}
    </div>
  );
}

export function ShareTrip({ trip, bookings, toDo, sharing, onDone, onClose }: { trip: TripRow; bookings: readonly BookingOut[]; /** Something is on the list of what to do before it. */ toDo: boolean; sharing: Sharing; onDone: () => void; onClose: () => void }) {
  const [codes, setCodes] = useState(false), has = bookings.some((b) => b.code || b.phone);
  const { busy, error, save } = useSaving(async () => { await sharing.share(codes); onDone(); });
  return (
    <Dialog title={`Share “${trip.name}” with ${sharing.place}`} width={440} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Sharing…" onClick={save}>Share trip</BusyButton></>}>
      <div class="tr-form">
        <p>{`Everyone in ${sharing.place} sees ${toDo ? "the plan, what to do before you go and the bookings" : "the plan and the bookings"}, with their notes. Everyone who can edit there can add to them and change them.`}</p>
        <p>Your packing list stays yours alone. You can stop sharing whenever you like.</p>
        {has && <Checkbox checked={codes} onChange={setCodes} label="Share booking codes and phone numbers too" />}
        {has && <p class="hint">{codes ? "With a code, someone can often change or cancel a booking." : "The others see that you have the code, not the code itself."}</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

export function StopSharing({ trip, suggested, toDo, sharing, onDone, onClose }: { trip: TripRow; /** Dates are suggested, and none are set. */ suggested: boolean; /** Something is on the list of what to do before it. */ toDo: boolean; sharing: Sharing; onDone: () => void; onClose: () => void }) {
  const { busy, error, save } = useSaving(async () => { await sharing.stop(); onDone(); }), s = trip.shared;
  return (
    <Dialog title={`Stop sharing “${trip.name}”?`} width={440} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="danger" busy={busy} busyLabel="Stopping…" onClick={save}>Stop sharing</BusyButton></>}>
      <div class="tr-form">
        <p>{s && !s.mine ? `${s.by} shared this trip. You get it, with everything on its plan and its bookings, and nobody else in ${s.with} has it any more, ${s.by} included.` : `The trip is yours alone again, with everything on its plan and its bookings. It leaves everyone else in ${s?.with ?? sharing.place}.`}</p>
        <p>What the others added themselves, and what they packed, stays with them.{toDo && " All that was to be done before you go is on your list, whoever was to do it."}{suggested && " The suggested dates go away, so set the trip’s dates first if you know them."}</p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
