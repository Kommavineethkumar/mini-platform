// The guests of an organisation, for whoever runs it (docs/design/collaboration-framework.md, "Guests"): each one, every workspace and
// project they are in, and a way to end each. The Portal keeps the lists; this reads them when it opens and after every change.
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Dialog, Empty, Field, IconButton, Skeleton, Waiting } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { SaidWhenSettled } from "../pages/common/said";
import { useMoreRows } from "../pages/common/hooks";
import { covered, endMeans, findGuests, guestSummary, placeWords, type Guest, type Stay } from "../state/guests";
import { closeGuests, endStays, guestsSheet, readGuests } from "../state/guestsStore";
import { askConfirm } from "../state/store";
import { accessTurn } from "../state/whoCanSeeStore";
import "./whoCanSee.css";
import "./guests.css";

export function GuestsDialog() {
  const scope = guestsSheet.value;
  return scope ? <Guests key={scope.orgId} scope={scope} /> : null;
}

/** Looking for a guest is offered once there are more than this; so many guests, and places of one guest, show at once. */
const LONG = 7, SHOWN = 40, PLACES = 5;

function Guests({ scope }: { scope: CollabScope }) {
  const org = scope.label.org ?? "the organisation";
  const [guests, setGuests] = useState<Guest[] | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0), [q, setQ] = useState("");
  useEffect(() => {
    let last = true;
    setFailed(false);
    readGuests(scope).then((g) => { if (last) setGuests(g); }, () => { if (last) setFailed(true); });
    return () => { last = false; };
  }, [turn, accessTurn.value]);
  const found = guests ? findGuests(guests, q) : [];
  const end = (g: Guest, ends: Stay[]) => askConfirm({ ...endMeans(g, ends, org), danger: true, run: () => endStays(scope, g, ends) });
  return (
    <Dialog class="who-can-see" title={`Guests of ${org}`} sub="What each guest can open. Guests can look, but not change anything." width={560} onClose={closeGuests} footer={<Button onClick={closeGuests}>Close</Button>}>
      {failed ? (
        <Empty icon="warn" title="Mini could not read what every guest can open" sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
      ) : !guests ? (
        <Waiting class="who-sees-wait" role="status" aria-label="Reading what guests can open"><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
      ) : !guests.length ? (
        <Empty icon="users" title={`${org} has no guests`} sub="A guest is somebody from outside whom you let look at a workspace or a project. You invite one in the Portal app." />
      ) : <>
        <p class="who-sees-sum">{guestSummary(guests, org)}</p>
        {guests.length > LONG && <Field ariaLabel="Find a guest or a place" placeholder="Find a guest or a place" icon="search" value={q} onInput={setQ} />}
        {found.slice(0, SHOWN).map((g) => <GuestCard key={g.id} g={g} onEnd={(ends) => end(g, ends)} />)}
        {found.length > SHOWN && <p class="who-sees-note">And {found.length - SHOWN} more. Type a name to find somebody.</p>}
        <SaidWhenSettled text={!q.trim() ? "" : found.length ? `${found.length} found` : `No guest or place here is called “${q.trim()}”.`} />
        {!found.length && <p class="who-sees-note">No guest or place here is called “{q.trim()}”.</p>}
      </>}
    </Dialog>
  );
}

function GuestCard({ g, onEnd }: { g: Guest; onEnd: (ends: Stay[]) => void }) {
  const [all, setAll] = useState(false), n = g.stays.length, shown = all || n <= PLACES + 1 ? g.stays : g.stays.slice(0, PLACES);
  const list = useRef<HTMLUListElement>(null);
  useMoreRows(list, all, PLACES);
  return (
    <section class="guest" aria-label={g.name}>
      <div class="guest-head">
        <Avatar name={g.name} size={28} />
        <span class="who-sees-text"><span>{g.name}</span><small>{n ? `In ${n === 1 ? "1 place" : `${n} places`}` : "In no workspace or project"}</small></span>
        {n > 1 && <Button size="sm" kind="ghost" onClick={() => onEnd(g.stays)}>Take out of everything…</Button>}
      </div>
      {n > 0 && <ul ref={list} class="guest-places">{shown.map((s) => (
        <li key={`${s.place.kind} ${s.place.id}`} data-covered={covered(g, s.place) || undefined}>
          <span class="who-sees-text"><span>{s.place.name}</span><small>{placeWords(g, s.place)}</small></span>
          {/* Taking them out of a project they see through its workspace would end nothing, so it is not offered. */}
          {!covered(g, s.place) && <IconButton icon="x" label={`Take ${g.name} out of ${s.place.name}`} onClick={() => onEnd([s])} />}
        </li>
      ))}</ul>}
      {shown.length < n && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show {n - shown.length} more places</Button>}
    </section>
  );
}
