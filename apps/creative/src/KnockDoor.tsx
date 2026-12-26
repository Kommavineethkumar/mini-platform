// Knock first (part of Invite people, Labs; door.ts): the host's side (who is at the door, Let in, Not now, Let everyone
// in) and the side of someone outside (a door with a little window onto who is inside, and a Knock button).
//
// The motion carries the meaning: a knock shakes the door three times, as knuckles would, and sends a ripple through
// the host's chip with the same rhythm; being let in swings the door open on its left hinge onto the board.
import type { JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { LiveSession } from "@mini/sdk";
import { Button, Portal, peerHue, peerInitials, useFocusScope, type CollabPeerLike } from "@mini/kit";
import { liveExtra, setLiveExtra } from "./liveExtra";
import {
  atTheDoor, atTheDoorMany, closeDoor, DOOR_BACK, DOOR_GUEST, DOOR_KEY, DOOR_KNOCK, DOOR_NOT_NOW, DOOR_WAITING, doorHere, doorSide,
  doorTitle, isGuest, KNOCK_KEY, knocking, LET_EVERYONE_IN, LET_IN, LET_IN_YOU, letIn, letInSaid, NOT_NOW, notNow,
  type Door, type DoorSide, type Knock,
} from "./door";
import "./door.css";

type LiveLike = Readonly<Record<string, unknown>> | null | undefined;
export type DoorPeer = Pick<CollabPeerLike, "id" | "name" | "hue" | "role"> & { live?: LiveLike };

/** The part of a room the door reads: who is here and what they share for the moment. */
export interface DoorRoom {
  presence(): DoorPeer[];
  subscribe(type: "presence", cb: () => void): () => void;
}

export interface DoorState {
  side: DoorSide;
  /** My closed door, while I keep it. */
  mine: Door | null;
  /** Who is knocking at my door, first first. */
  knocks: (DoorPeer & { knock: Knock })[];
  /** Everyone else here (for the window onto who is inside). */
  inside: DoorPeer[];
  setClosed(closed: boolean): void;
  letIn(ids: readonly string[]): void;
  notNow(id: string): void;
  knock(): void;
}

const OPEN: DoorSide = { kind: "open" };

/** Share `value` under `key`, or take it down, but only when that changes what this window shares. */
function share(live: LiveSession, key: string, value: unknown): void {
  const had = liveExtra(live, key);
  if ((value ?? undefined) === undefined && had === undefined) return;
  if (value === had) return;
  setLiveExtra(live, key, value);
}

/** The door for this window. `on` is the lab: off, I share nothing and keep nothing, but a door someone else closed is still honoured. */
export function useDoor(live: LiveSession | null, room: DoorRoom | null, me: string, on: boolean): DoorState {
  const [people, setPeople] = useState<DoorPeer[]>([]);
  const [mine, setMine] = useState<Door | null>(null);
  const [myKnock, setMyKnock] = useState<Knock | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!room) { setPeople([]); return; }
    // Only what the door reads, and only when it changes: a reaction, a pointer or a heartbeat must not redraw the
    // session (Session.tsx holds this hook, and a crowd sends many of them).
    let last = "";
    const read = () => {
      const now = room.presence().map((p) => ({
        id: p.id, name: p.name, hue: p.hue, role: p.role,
        live: p.live?.[DOOR_KEY] || p.live?.[KNOCK_KEY] ? { [DOOR_KEY]: p.live?.[DOOR_KEY], [KNOCK_KEY]: p.live?.[KNOCK_KEY] } : null,
      }));
      const sig = JSON.stringify(now);
      if (sig === last) return;
      last = sig;
      setPeople(now);
    };
    read();
    return room.subscribe("presence", read);
  }, [room]);

  // What I share follows my state; it all goes when the window closes, the lab goes off or the session changes.
  // Nothing is sent until there is something to share or to take down: most sessions never close a door.
  useEffect(() => { if (live) share(live, DOOR_KEY, on ? mine : null); }, [live, mine, on]);
  useEffect(() => { if (live) share(live, KNOCK_KEY, myKnock); }, [live, myKnock]);
  useEffect(() => () => { if (live) { share(live, DOOR_KEY, null); share(live, KNOCK_KEY, null); } }, [live]);
  useEffect(() => { if (!on) setMine(null); }, [on]);

  const others = useMemo(() => people.filter((p) => p.id !== me), [people, me]);
  const side = live ? doorSide(me, on ? mine : null, myKnock, others, now) : OPEN;
  // "Not now" runs out by itself: look again when it does.
  const until = side.kind === "outside" ? side.notNowUntil : null;
  useEffect(() => {
    if (!until) return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, until - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [until]);
  // Once in, the knock has done its work.
  useEffect(() => { if (side.kind !== "outside" && myKnock) setMyKnock(null); }, [side.kind, myKnock]);

  const knocks = useMemo(() => (mine ? knocking(mine, me, others) : []), [mine, me, others]);

  const setClosed = useCallback((closed: boolean) => {
    setMine(closed ? closeDoor(me, others.map((p) => p.id), Date.now()) : null);
  }, [me, others]);
  const doLetIn = useCallback((ids: readonly string[]) => { setMine((d) => (d ? letIn(d, ids) : d)); }, []);
  const doNotNow = useCallback((id: string) => { setMine((d) => (d ? notNow(d, id, Date.now()) : d)); }, []);
  const knock = useCallback(() => { const t = Date.now(); setNow(t); setMyKnock({ at: t }); }, []);

  return { side, mine: on ? mine : null, knocks, inside: others, setClosed, letIn: doLetIn, notNow: doNotNow, knock };
}

/** A small face: initials in the person's presence colour, with their shape for anyone who cannot tell colours apart. */
function Face({ peer, i = 0 }: { peer: Pick<CollabPeerLike, "name" | "hue">; i?: number }) {
  return (
    <span class="door-face" aria-hidden="true" data-peer-hue={peerHue(peer.hue)} style={{ "--i": i } as JSX.CSSProperties}>
      {peerInitials(peer.name)}
    </span>
  );
}

// ---------------------------------------------------------------- the host's side

/** Who is at my door, as a chip under the header. One person: their face knocks. More: a short stack and a count. */
export function DoorKnocks({ door, onSaid }: { door: DoorState; onSaid: (text: string) => void }) {
  const { knocks } = door;
  const first = knocks[0];
  if (!door.mine || !first) return null;
  const many = knocks.length > 1;
  const let1 = () => { door.letIn([first.id]); onSaid(letInSaid([first.name])); };
  const letAll = () => { door.letIn(knocks.map((k) => k.id)); onSaid(letInSaid(knocks.map((k) => k.name))); };
  return (
    <section class="door-knocks" aria-label="At the door">
      {/* A new knock restarts the knuckle rhythm: the key is the knock's time. */}
      <span class="door-knocks-faces" key={knocks.map((k) => k.knock.at).join(",")}>
        {knocks.slice(0, 3).map((k, i) => <Face key={k.id} peer={k} i={i} />)}
      </span>
      <span class="door-knocks-text" role="status">
        {many ? atTheDoorMany(knocks.length) : atTheDoor(first.name)}
        {!many && isGuest(first) && <span class="door-guest"><span class="sr-only">, </span>Guest</span>}
      </span>
      {many
        ? <Button size="sm" kind="primary" onClick={letAll}>{LET_EVERYONE_IN}</Button>
        : <>
            <Button size="sm" kind="ghost" onClick={() => door.notNow(first.id)}>{NOT_NOW}</Button>
            <Button size="sm" kind="primary" onClick={let1}>{LET_IN}</Button>
          </>}
      {many && <Button size="sm" kind="ghost" onClick={let1}>{`${LET_IN} ${first.name}`}</Button>}
    </section>
  );
}

// ---------------------------------------------------------------- the side of someone outside

/** The door. Shown while I am outside; when I am let in it swings open on its hinge and goes. */
export function DoorScreen({ door, guest, onBack }: { door: DoorState; guest: boolean; onBack: () => void }) {
  const outside = door.side.kind === "outside" ? door.side : null;
  const [shown, setShown] = useState(outside);
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    if (outside) { setShown(outside); setOpening(false); return; }
    // Let in (or the door opened): swing it, then go. Under reduced motion the swing is a single frame (motion tokens).
    if (shown) setOpening(true);
  }, [outside?.keeper.id, outside?.knocked, outside?.notNowUntil, !!outside]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!shown) return null;
  return <DoorView door={door} side={outside ?? shown} opening={opening} guest={guest} onBack={onBack} onGone={() => { setShown(null); setOpening(false); }} />;
}

function DoorView({ door, side, opening, guest, onBack, onGone }: {
  door: DoorState; side: Extract<DoorSide, { kind: "outside" }>; opening: boolean; guest: boolean; onBack: () => void; onGone: () => void;
}) {
  const [rap, setRap] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useFocusScope(box, { trap: true, onEscape: onBack, first: ".door-knock" });
  // The swing ends the door. If nothing animates (no motion at all), it still goes.
  useEffect(() => {
    if (!opening) return;
    const t = setTimeout(onGone, 900);
    return () => clearTimeout(t);
  }, [opening]); // eslint-disable-line react-hooks/exhaustive-deps
  const held = side.notNowUntil !== null;
  // Capture focus before the render disables Knock and the browser drops it.
  const stage = box.current;
  const doc = stage?.ownerDocument;
  const active = doc?.activeElement;
  const heldFocus = held && doc?.hasFocus() && active && stage?.contains(active) && active.matches(".door-knock:not(:disabled)") ? active : null;
  useLayoutEffect(() => {
    if (!heldFocus || !stage?.contains(heldFocus) || !heldFocus.matches(":disabled") || !doc?.hasFocus()) return;
    const focused = doc.activeElement;
    if (focused === heldFocus || focused === doc.body || focused === doc.documentElement) {
      // Land on a passive heading so a still-held activation key cannot press Back.
      stage.querySelector<HTMLElement>("#door-title")?.focus({ preventScroll: true });
    }
  }, [heldFocus]);
  const line = held ? DOOR_NOT_NOW : side.knocked ? DOOR_WAITING : "";
  const inside = door.inside.slice(0, 5);
  const doKnock = () => { setRap((n) => n + 1); door.knock(); };
  return (
    <Portal>
      <div class={`door-scrim${opening ? " opening" : ""}`} onAnimationEnd={(e) => { if (opening && (e.target as HTMLElement).classList.contains("door")) onGone(); }}>
        <div ref={box} class="door-stage" role="dialog" aria-modal="true" aria-labelledby="door-title">
          <div class="door" key={rap} data-rap={rap > 0 ? "" : undefined}>
            <div class="door-window" aria-hidden="true">
              {inside.map((p, i) => <Face key={p.id} peer={p} i={i} />)}
            </div>
            <span class="door-knob" aria-hidden="true" />
          </div>
          <div class="door-words">
            <h2 id="door-title" tabIndex={-1}>{opening ? LET_IN_YOU : doorTitle(side.keeper.name)}</h2>
            <p class="muted">{doorHere(door.inside.length)}</p>
            {guest && <p class="door-guest-line"><span class="door-guest">Guest</span> {DOOR_GUEST}</p>}
            <p class="door-said" role="status">{opening ? LET_IN_YOU : line}</p>
            <div class="door-actions">
              <Button kind="ghost" icon="left" onClick={onBack}>{DOOR_BACK}</Button>
              <Button kind="primary" class="door-knock" icon="hand" disabled={held || opening} onClick={doKnock}>{side.knocked ? `${DOOR_KNOCK} again` : DOOR_KNOCK}</Button>
            </div>
          </div>
        </div>
      </div>
    </Portal>
  );
}
