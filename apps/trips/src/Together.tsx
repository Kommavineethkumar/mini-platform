// A trip that a team plans together: sharing it, taking it back, and the lines under its name that say who it is shared with and who is going.
import { AskForAccess, Avatar, BusyButton, Button, Checkbox, Dialog, ErrorNote, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useState } from "preact/hooks";
import type { SharedRow, TripRow } from "./core";
import type { Seat } from "./leaving";
import { useSaving } from "./parts";
import { names } from "./people";
import { attempt, type Desk, leaveToOthers, type Sharing } from "./shared";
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
      <p class="muted tr-shared"><Icon name="users" size={13} /><span>{`Shared with ${s.with} by ${s.mine ? "you" : s.by}${more ? `. ${more}` : ""}`}{desk.fixed && !sharing.offline && <>{" "}<AskForAccess collab={mini.collab} /></>}</span></p>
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
        <p data-tells>{`Everyone in ${sharing.place} sees ${toDo ? "the plan, what to do before you go and the bookings" : "the plan and the bookings"}, with their notes. Everyone who can edit there can add to them and change them.`}</p>
        <p>Your packing list stays yours alone. You can stop sharing whenever you like.</p>
        {has && <Checkbox checked={codes} onChange={setCodes} label="Share booking codes and phone numbers too" />}
        {has && <p class="hint">{codes ? "With a code, someone can often change or cancel a booking." : "The others see that you have the code, not the code itself."}</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

/** `theirs`: what they said that they do for the trip, from `stillTheirs`. */
export function NotGoing({ trip, theirs, sharing, onDone, onClose }: { trip: TripRow; theirs: readonly { id: string; does: string; what: string }[]; sharing: Sharing; onDone: (left: { left: number; key: string } | null, seats: readonly Seat[], failed?: unknown) => void; onClose: () => void }) {
  const [leave, setLeave] = useState(true);
  const { busy, error, save } = useSaving(async () => {
    const r = leave ? await leaveToOthers(trip.id, theirs.map((t) => t.id)) : null;
    // What was handed over can be taken back also when the rest does not go through.
    let seats: readonly Seat[];
    try { seats = await sharing.going(false); } catch (e) { if (!r) throw e; onDone(r, [], e); return; }
    onDone(r, seats);
  }), one = theirs.length === 1;
  return (
    <Dialog title={`Not going to “${trip.name}”?`} width={440} typed={[leave]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>I’m not going</BusyButton></>}>
      <div class="tr-form">
        <p>{`You said that you do ${one ? "this" : "these"} for the trip:`}</p>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul role="list" class="tr-card mini-home-list tr-theirs">{theirs.map((t) => <li key={t.id}><span class="muted">{t.does}</span> <span>{t.what}</span></li>)}</ul>
        <Checkbox checked={leave} onChange={setLeave} label={one ? "Leave it to the others" : "Leave them to the others"} sub={leave ? `They see that nobody does ${one ? "it" : "them"} yet.` : `The others still count on you for ${one ? "it" : "them"}.`} />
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
