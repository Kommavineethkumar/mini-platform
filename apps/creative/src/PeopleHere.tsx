// Who is here, as one quiet row in the session header: up to four overlapping initials and "+N" for the rest, read out
// as "5 people here", with every full name in the row's title. It draws the kit's own chips (`.presence-stack`,
// `.peer-chip`, `.presence-more`), so it looks like the kit's PresenceStack; what it adds is the count in words, the
// names on hover and the coming and going: a person who joins eases in, a person who leaves fades out in place.
// Newcomers take the left end of the row (the row runs right to left from the controls beside it), so nobody already
// there moves. Under reduced motion people simply appear and go.
// The Doorway lab draws its own stack (kit doorway.tsx) and does not use this.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { motionLevel, peerHue, peerInitials, peerName, peerShape, type CollabPeerLike } from "@mini/kit";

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

export function PeopleHere({ peers, max = PEOPLE_MAX, onOverflow }: { peers: CollabPeerLike[]; max?: number; onOverflow?: () => void }) {
  const [rows, setRows] = useState<HereRow[]>(() => peopleRow(null, peers, max));
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    setRows((prev) => peopleRow(prev, peers, max, motionLevel() === "full"));
  }, [peers, max]);
  const fading = rows.some((r) => r.state === "leaving");
  useEffect(() => {
    if (!fading) return;
    const t = setTimeout(() => setRows((prev) => prev.filter((r) => r.state !== "leaving")), LEAVE_MS);
    return () => clearTimeout(t);
  }, [rows, fading]);

  if (!peers.length && !fading) return null;
  const more = Math.max(0, peers.length - Math.max(0, Math.floor(max)));
  return (
    <ul class="presence-stack people-here" aria-label={peopleHereText(peers.length)} title={peopleNames(peers) || undefined}>
      {rows.map((r) => (
        <li key={r.key} data-here={r.state === "here" ? undefined : r.state} aria-hidden={r.state === "leaving" ? "true" : undefined}>
          <span class="peer-chip" data-peer-hue={peerHue(r.peer.hue)} role="img" aria-label={peerName(r.peer)}>
            <span class="peer-glyph" aria-hidden="true">{peerShape(r.peer.hue)}</span>
            <span aria-hidden="true">{peerInitials(r.peer.name)}</span>
          </span>
        </li>
      ))}
      {more > 0 && (
        <li class="people-more">
          <button type="button" class="presence-more" aria-haspopup="dialog" aria-label={`${more} more ${more === 1 ? "person" : "people"}, show everyone here`} onClick={onOverflow}>+{more}</button>
        </li>
      )}
    </ul>
  );
}
