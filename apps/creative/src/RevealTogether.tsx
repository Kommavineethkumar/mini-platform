// Reveal together (Labs, reveal.ts): who is writing and who is done during a writing round, the shared "3, 2, 1" before
// the cards turn over, and the cards that turned out to say the same thing, lit together for a moment.
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, motionLevel, peerHue, peerInitials } from "@mini/kit";
import { mini, type LiveSession } from "@mini/sdk";
import { liveExtra, setLiveExtra } from "./liveExtra";
import type { Entry, Item, Person } from "./model";
import { roomNow } from "./roomClock";
import type { Room } from "./rooms";
import type { Round } from "./round";
import {
  allDone, countAt, DRAFT_KEY, draftPeople, echoesOf, echoesSaid, echoText, ECHO_MS, ghostText, personText, revealLab, stripText,
  type Draft, type DraftPerson, type Echo, type Present,
} from "./reveal";
import "./reveal.css";

/** Creative's `labsReveal` setting, followed live; off when Creative is not hosted. */
export function useRevealLab(): boolean {
  const [on, setOn] = useState(() => { try { return revealLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(revealLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** The lane whose add field holds words, the focused one first; null when every field is empty. */
function laneWithWords(host: HTMLElement | null): string | null {
  if (!host) return null;
  const fields = [...host.querySelectorAll<HTMLTextAreaElement>(".lane-add textarea")];
  const active = fields.find((f) => f === document.activeElement && f.value.trim() !== "");
  const field = active ?? fields.find((f) => f.value.trim() !== "");
  return field?.closest<HTMLElement>("section.lane[data-lane]")?.dataset.lane ?? null;
}

/**
 * What this window shares while a round is on: the lane being written in (read from the lanes' add fields, so no lane
 * has to tell it) and whether this person said they are done. Starting to write again takes "done" back. Nothing is
 * shared when `round` is null.
 */
export function useMyDraft(live: LiveSession | null, lanes: RefObject<HTMLElement>, round: Round | null): {
  mine: Draft | null; done: boolean; setDone: (done: boolean) => void;
} {
  const starts = round?.starts ?? null;
  const [lane, setLane] = useState<string | null>(null);
  const [done, setDoneState] = useState(false);
  // A new round starts everyone at "not done".
  useEffect(() => { setDoneState(false); setLane(null); }, [starts]);
  useEffect(() => {
    if (starts === null) return;
    const host = lanes.current;
    if (!host) return;
    let soon: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      const l = laneWithWords(lanes.current);
      setLane(l);
      if (l !== null) setDoneState(false);
    };
    // A card added with Enter clears its field without an input event, so every key and focus move checks again shortly.
    const later = () => { if (soon) clearTimeout(soon); soon = setTimeout(check, 80); };
    host.addEventListener("input", check);
    host.addEventListener("keydown", later);
    host.addEventListener("focusout", later);
    host.addEventListener("submit", later);
    const every = setInterval(check, 2000);
    return () => {
      host.removeEventListener("input", check);
      host.removeEventListener("keydown", later);
      host.removeEventListener("focusout", later);
      host.removeEventListener("submit", later);
      clearInterval(every);
      if (soon) clearTimeout(soon);
    };
  }, [starts, lanes]);
  const mine = useMemo<Draft | null>(() => (starts === null ? null : { r: starts, lane, done: done && lane === null }), [starts, lane, done]);
  // Shared only while there is something to share: a window with the lab off, or between rounds, never touches presence.
  useEffect(() => {
    if (!live || (mine === null && liveExtra(live, DRAFT_KEY) === undefined)) return;
    setLiveExtra(live, DRAFT_KEY, mine);
  }, [live, mine]);
  useEffect(() => () => { if (live && liveExtra(live, DRAFT_KEY) !== undefined) setLiveExtra(live, DRAFT_KEY, null); }, [live]);
  return { mine, done: mine?.done ?? false, setDone: setDoneState };
}

/** Everyone here and where they are in the round, followed live; empty when `round` is null. */
export function useDraftPeople(room: Room<Item> | null, me: Person, mine: Draft | null, round: Round | null): DraftPerson[] {
  const [present, setPresent] = useState<Present[]>([]);
  useEffect(() => {
    if (!room || !round) { setPresent([]); return; }
    // Whoever can only look writes nothing: nobody waits for them to be done.
    const read = () => setPresent(room.presence().filter((p) => p.role !== "viewer").map((p) => ({ id: p.id, name: p.name, hue: p.hue, live: (p as { live?: unknown }).live })));
    read();
    return room.subscribe("presence", read);
  }, [room, round?.starts]);
  return useMemo(() => (round ? draftPeople(present, me, mine, round) : []), [present, me, mine, round]);
}

/** How many faces the strip shows; the rest are counted. */
const FACES = 8;

/** The strip under the round's line: a face for each person here, lit by what they are doing, and "I'm done".
 *  `nameless`, while names are off: how many write and how many are done, and no face but your own. */
export function DraftStrip({ people, done, nameless = false, onDone }: { people: readonly DraftPerson[]; done: boolean; nameless?: boolean; onDone: (done: boolean) => void }) {
  const all = allDone(people);
  const faces = nameless ? people.filter((p) => p.me) : people;
  const shown = faces.slice(0, FACES);
  const more = faces.length - shown.length;
  return (
    <section class={`draft-strip${all ? " all-done" : ""}`} aria-label="Who is writing">
      <ul class="draft-faces">
        {shown.map((p) => (
          <li key={p.id} class={`draft-face ${p.state}`} title={personText(p)} aria-label={personText(p)}
            data-peer-hue={p.hue === null ? undefined : peerHue(p.hue)}>
            <span class="draft-initials" aria-hidden="true">{p.me ? "You" : peerInitials(p.name)}</span>
            {p.state === "writing" && <span class="draft-pen" aria-hidden="true"><i /><i /><i /></span>}
            {p.state === "done" && <span class="draft-tick" aria-hidden="true"><Icon name="check" size={10} /></span>}
          </li>
        ))}
        {more > 0 && <li class="draft-more muted">+{more}</li>}
      </ul>
      <span class="draft-words muted" aria-live="polite">{all ? "Everyone is done. Turning over…" : stripText(people)}</span>
      <span class="grow" />
      {done
        ? <Button size="sm" kind="ghost" onClick={() => onDone(false)}>Still writing</Button>
        : <Button size="sm" icon="check" onClick={() => onDone(true)}>I'm done</Button>}
    </section>
  );
}

/** A lane's ghost while other people write in it: a card outline with a pen that moves, and no words of theirs. */
export function WritingGhost({ n }: { n: number }) {
  const text = ghostText(n);
  return (
    <div class="writing-ghost" role="note" aria-label={text}>
      <span class="writing-dots" aria-hidden="true"><i /><i /><i /></span>
      <span class="muted">{text}</span>
    </div>
  );
}

/** The longest a timer may wait: a browser fires a longer one at once. */
const MAX_WAIT = 2 ** 31 - 1;

/** The shared count over the board in a round's last three seconds. Everyone counts to the stored end, so the numbers
 *  change together on every screen. */
export function RevealCount({ round }: { round: Round }) {
  const [now, setNow] = useState(() => roomNow());
  const n = countAt(round, now);
  useEffect(() => {
    const left = round.ends - roomNow();
    if (left <= 0) return;
    // Sleep until the count starts, then wake a few times a second until the end.
    const wait = n === null ? Math.min(MAX_WAIT, Math.max(0, left - 3000)) : 100;
    const t = setTimeout(() => setNow(roomNow()), wait);
    return () => clearTimeout(t);
  }, [round, now, n]);
  if (n === null) return null;
  return (
    <div class="reveal-count" aria-hidden="true">
      <span key={n} class="reveal-num">{n}</span>
    </div>
  );
}

/**
 * The cards that say the same thing, worked out when a round ends while this window watches, and kept for a few
 * seconds after the cards have turned over. A round that was already over when the board loaded shows none.
 */
export function useEchoes(active: boolean, round: Round | null, live: boolean, entries: readonly Entry<Item>[]): Echo[] {
  const [echoes, setEchoes] = useState<Echo[]>([]);
  const was = useRef<boolean | null>(null);
  const latest = useRef(entries);
  latest.current = entries;
  useEffect(() => {
    if (!active) { was.current = null; setEchoes([]); return; }
    const before = was.current;
    was.current = live;
    if (before !== true || live || !round) return;
    const found = echoesOf(latest.current, round);
    if (found.length === 0) return;
    // They light once the cards have mostly turned over.
    const start = setTimeout(() => setEchoes(found), motionLevel() === "full" ? 1600 : 0);
    const stop = setTimeout(() => setEchoes([]), (motionLevel() === "full" ? 1600 : 0) + ECHO_MS);
    return () => { clearTimeout(start); clearTimeout(stop); };
  }, [active, live]);
  return echoes;
}

/** The line that names the echoes, and the light on their cards: each card gets a `data-echo` mark for as long as the
 *  line shows, so no card has to know about this lab. */
export function EchoLine({ echoes, me, host }: { echoes: readonly Echo[]; me: string; host: RefObject<HTMLElement> }) {
  useEffect(() => {
    const root = host.current;
    if (!root || echoes.length === 0) return;
    const lit: HTMLElement[] = [];
    echoes.forEach((e, i) => {
      for (const id of e.cards) {
        const el = root.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
        if (!el) continue;
        el.dataset.echo = String(i % 3);
        lit.push(el);
      }
    });
    return () => { for (const el of lit) delete el.dataset.echo; };
  }, [echoes, host]);
  if (echoes.length === 0) return null;
  return (
    <section class="echo-line" aria-label="Same ideas">
      <span class="echo-spark" aria-hidden="true"><Icon name="star" size={14} /></span>
      <ul class="echo-list">
        {echoes.map((e, i) => <li key={e.cards.join()} data-echo={String(i % 3)}>{echoText(e, me)}</li>)}
      </ul>
      <span class="sr-only" role="status">{echoesSaid(echoes)}</span>
    </section>
  );
}
