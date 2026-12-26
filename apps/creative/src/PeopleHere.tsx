// Who is here, as one quiet row in the session header: up to four overlapping initials and "+N" for the rest, read out
// as "5 people here", with every full name in the row's title. It draws the kit's own chips (`.presence-stack`,
// `.peer-chip`, `.presence-more`), so it looks like the kit's PresenceStack; what it adds is the count in words, the
// names on hover and the coming and going: a person who joins eases in, a person who leaves fades out in place.
// Newcomers take the left end of the row (the row runs right to left from the controls beside it), so nobody already
// there moves. Under reduced motion people simply appear and go.
// The Doorway lab draws its own stack (kit doorway.tsx) and does not use this.
// With Faces on (Labs, faces.ts) the faces are pebbles (faces.css), a newcomer drops in with a ripple in their colour and
// a "Ben is here" tag under the row, and a person who leaves rolls away rather than fading. Someone who has stepped away
// (away.ts) has a settled, quiet pebble with a moon; coming back, it hops up and the row says "Ben is back". Resting the
// pointer on a pebble opens its face card: a bigger pebble, the name, Host when they host, and what they are doing now
// ("Looking at “Dark mode”", "Away for 3 min"). The card is for the eye; the pebble's own name says the same in words.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { motionLevel, peerHue, peerInitials, peerName, peerShape, type CollabPeerLike } from "@mini/kit";
import { awayFor, awayOf, BACK_MS, backLine } from "./away";
import { addHello, FACE_LEAVE_MS, type FaceInfo, faceLine, HELLO_MS, helloLine, type Hello } from "./faces";
import "./faces.css";

/** At most this many faces; the rest are "+N". */
export const PEOPLE_MAX = 4;
/** How long a person who left stays while they fade (the kit's exit duration plus a little room). */
export const LEAVE_MS = 200;

/** "1 person here", "5 people here". */
export function peopleHereText(n: number): string {
  return n <= 0 ? "No one else here" : n === 1 ? "1 person here" : `${n} people here`;
}

/** Every full name, in plain words: "Asha", "Asha and Ben", "Asha, Ben and Cleo". */
export function peopleNames(peers: readonly Pick<CollabPeerLike, "name">[]): string {
  const names = peers.map((p) => p.name.trim()).filter(Boolean);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export type HereState = "here" | "arriving" | "leaving";
export interface HereRow { key: string; peer: CollabPeerLike; state: HereState }

const keyOf = (p: CollabPeerLike): string => p.session ?? p.id;
/** What a peer shares for the moment (presence `live`), when the room passes it on. */
const liveOf = (p: CollabPeerLike): Readonly<Record<string, unknown>> | undefined => (p as { live?: Readonly<Record<string, unknown>> }).live;

/**
 * The people who just came back: drawn now and not away, but away the last time we looked. `wasAway` (the keys of those
 * away last time) is updated in place.
 */
export function cameBack(rows: readonly HereRow[], wasAway: Set<string>): CollabPeerLike[] {
  const out: CollabPeerLike[] = [];
  const drawn = new Set<string>();
  for (const r of rows) {
    if (r.state === "leaving") continue;
    drawn.add(r.key);
    const away = awayOf(liveOf(r.peer)) !== null;
    if (away) wasAway.add(r.key);
    else if (wasAway.delete(r.key)) out.push(r.peer);
  }
  for (const k of [...wasAway]) if (!drawn.has(k)) wasAway.delete(k);
  return out;
}

/**
 * The faces to draw. The first time (`prev` null) everyone is simply here. After that a face that was not shown before is
 * arriving, and, when `fade` is on, a face that was shown and whose person left stays where it was, leaving. A face that
 * only moved into "+N" goes at once: that person is still here.
 */
export function peopleRow(prev: readonly HereRow[] | null, peers: readonly CollabPeerLike[], max = PEOPLE_MAX, fade = true): HereRow[] {
  const shown = peers.slice(0, Math.max(0, Math.floor(max)));
  const before = new Map((prev ?? []).map((r) => [r.key, r]));
  const next: HereRow[] = shown.map((peer) => {
    const key = keyOf(peer);
    const was = before.get(key);
    const state: HereState = prev === null ? "here" : was && was.state !== "leaving" ? was.state : "arriving";
    return { key, peer, state };
  });
  if (!prev || !fade) return next;
  const present = new Set(peers.map(keyOf));
  const taken = new Set(next.map((r) => r.key));
  prev.forEach((r, i) => {
    if (present.has(r.key) || taken.has(r.key)) return;
    next.splice(Math.min(i, next.length), 0, { ...r, state: "leaving" });
    taken.add(r.key);
  });
  return next;
}

/**
 * The newcomers to greet: faces now arriving that have not been greeted since they last came. `greeted` is updated in
 * place: a face that is no longer drawn is forgotten, so coming back later is greeted again.
 */
export function toGreet(rows: readonly HereRow[], greeted: Set<string>): CollabPeerLike[] {
  const drawn = new Set(rows.filter((r) => r.state !== "leaving").map((r) => r.key));
  for (const k of [...greeted]) if (!drawn.has(k)) greeted.delete(k);
  const out: CollabPeerLike[] = [];
  for (const r of rows) {
    if (r.state !== "arriving" || greeted.has(r.key)) continue;
    greeted.add(r.key);
    out.push(r.peer);
  }
  return out;
}

export function PeopleHere({ peers, max = PEOPLE_MAX, onOverflow, faces = false, info }: {
  peers: CollabPeerLike[]; max?: number; onOverflow?: () => void; faces?: boolean;
  /** With Faces on: what each person's face card says beyond their name (whether they host, the card they are on). */
  info?: (peer: CollabPeerLike) => FaceInfo | null;
}) {
  const [rows, setRows] = useState<HereRow[]>(() => peopleRow(null, peers, max));
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    setRows((prev) => peopleRow(prev, peers, max, motionLevel() === "full"));
  }, [peers, max]);
  const fading = rows.some((r) => r.state === "leaving");
  useEffect(() => {
    if (!fading) return;
    const t = setTimeout(() => setRows((prev) => prev.filter((r) => r.state !== "leaving")), faces ? FACE_LEAVE_MS : LEAVE_MS);
    return () => clearTimeout(t);
  }, [rows, fading, faces]);

  // Faces: "Ben is here" under the row for a moment, folded with anyone else who arrives meanwhile.
  const greeted = useRef(new Set<string>());
  const [hello, setHello] = useState<Hello | null>(null);
  useEffect(() => {
    const fresh = toGreet(rows, greeted.current);
    if (!faces || !fresh.length) return;
    setHello((h) => addHello(h, fresh.map((p) => ({ name: p.name, hue: p.hue })), Date.now()));
  }, [rows, faces]);
  // Faces: someone back from being away hops up for a moment, and the row says "Ben is back".
  const wasAway = useRef(new Set<string>());
  const [hopping, setHopping] = useState<ReadonlyMap<string, number>>(() => new Map());
  useEffect(() => {
    if (!faces) { wasAway.current.clear(); return; }
    const back = cameBack(rows, wasAway.current);
    if (!back.length) return;
    const now = Date.now();
    setHopping((h) => new Map([...h, ...back.map((p) => [keyOf(p), now] as const)]));
    setHello((h) => addHello(h, back.map((p) => ({ name: p.name, hue: p.hue })), now, HELLO_MS, true));
  }, [rows, faces]);
  useEffect(() => {
    if (!hopping.size) return;
    const due = Math.min(...hopping.values()) + BACK_MS;
    const t = setTimeout(() => setHopping((h) => new Map([...h].filter(([, at]) => at + BACK_MS > Date.now()))), Math.max(0, due - Date.now()));
    return () => clearTimeout(t);
  }, [hopping]);
  useEffect(() => {
    if (!hello) return;
    const t = setTimeout(() => setHello(null), Math.max(0, hello.since + HELLO_MS - Date.now()));
    return () => clearTimeout(t);
  }, [hello]);

  if (!peers.length && !fading) return null;
  const more = Math.max(0, peers.length - Math.max(0, Math.floor(max)));
  const awayCount = faces ? peers.filter((p) => awayOf(liveOf(p)) !== null).length : 0;
  const list = (
    <ul class="presence-stack people-here" aria-label={awayCount ? `${peopleHereText(peers.length)}, ${awayCount} away` : peopleHereText(peers.length)} title={peopleNames(peers) || undefined}>
      {rows.map((r) => {
        const away = faces ? awayOf(liveOf(r.peer)) : null;
        const about = faces && r.state !== "leaving" ? info?.(r.peer) ?? null : null;
        const line = faces ? faceLine(about, away === null ? null : awayFor(away, Date.now())) : "";
        const said = !faces ? peerName(r.peer) : away !== null || about?.looking ? `${peerName(r.peer)}, ${line.charAt(0).toLowerCase()}${line.slice(1)}` : peerName(r.peer);
        return (
        <li key={r.key} data-here={r.state === "here" ? undefined : r.state} aria-hidden={r.state === "leaving" ? "true" : undefined}
          data-away={away !== null ? "" : undefined} data-back={faces && hopping.has(r.key) ? "" : undefined}>
          <span class="peer-chip" data-peer-hue={peerHue(r.peer.hue)} role="img" aria-label={said}>
            <span class="peer-glyph" aria-hidden="true">{peerShape(r.peer.hue)}</span>
            <span aria-hidden="true">{peerInitials(r.peer.name)}</span>
          </span>
          {faces && r.state === "arriving" && <span class="face-ripple" data-peer-hue={peerHue(r.peer.hue)} aria-hidden="true" />}
          {away !== null && <span class="face-moon" aria-hidden="true" />}
          {faces && r.state !== "leaving" && (
            <span class="face-card" data-peer-hue={peerHue(r.peer.hue)} data-away={away !== null ? "" : undefined} aria-hidden="true">
              <span class="face-card-pebble">{peerInitials(r.peer.name)}</span>
              <span class="face-card-name">{r.peer.name}{about?.host && <span class="face-card-host">Host</span>}</span>
              <span class="face-card-line">{line}</span>
            </span>
          )}
        </li>
        );
      })}
      {more > 0 && (
        <li class="people-more">
          <button type="button" class="presence-more" aria-label={`${more} more ${more === 1 ? "person" : "people"}, show everyone here`} onClick={onOverflow}>+{more}</button>
        </li>
      )}
    </ul>
  );
  if (!faces) return list;
  // The tag is for the eye: the people row's own name already says how many are here, and the People list says who.
  return (
    <span class="faces-row">
      {list}
      {hello && <span key={hello.since} class="face-hello" data-peer-hue={hello.hue} data-back={hello.back ? "" : undefined} aria-hidden="true">{hello.back ? backLine(hello.names) : helloLine(hello.names)}</span>}
    </span>
  );
}
