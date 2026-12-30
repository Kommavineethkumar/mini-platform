// Everyone heard (Labs, heard.ts): the host's private ring.
//
// While a live session runs, the person running it sees a small ring in the session's header: one dot per person here, in
// their colour, in the order they arrived. A dot fills in when its person adds a card (it blooms as it does), holds a small
// centre while they join in only with votes or reactions, and stays an open circle while they are quiet. The person writing
// most of the cards wears a soft halo. Nobody else sees the ring, and it never shows a count beside a name.
//
// Opening it says the same thing in a few calm sentences, with gentle ways to bring people in: give everyone a couple of
// minutes on the live timer (everyone sees "Everyone adds one card", naming nobody), wave at a quieter person (Playful
// sessions' own wave, seen by them alone), or start a writing round so everyone writes at once. The host can hide the ring
// for the rest of this session. The ring glows once when something becomes worth a look, never again for the same thing.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, motionLevel, peerHue, Popover, useLiveSession, type CollabPeerLike, type LiveSessionLike } from "@mini/kit";
import { mini, type LiveSession } from "@mini/sdk";
import {
  chipLabel, chipText, EVERYONE_MINUTES, EVERYONE_TIMER, heardHint, heardLab, heardLines, heardOf, voiceText, worthALook,
  type Heard, type HerePerson, type Voiced,
} from "./heard";
import { sendWave } from "./PlayLayer";
import "./heard.css";
import { onDevice } from "./kept";

/** Whether the Everyone heard lab is on, kept up to date as Settings change. */
export function useHeardLab(): boolean {
  const [on, setOn] = useState(() => { try { return heardLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(heardLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** How often the ring looks again, so someone who has been here a while stops being "new". */
const TICK_MS = 20_000;
/** How long a dot blooms after its person adds their first card. */
const BLOOM_MS = 1_200;
/** How many quieter people the panel offers a wave to. */
const WAVES = 3;

const hideKey = (session: string) => `creative.heard.hidden.${session}`;
const hiddenHere = (session: string): boolean => { try { return onDevice.getItem(hideKey(session)) === "1"; } catch { return false; } };

export interface HeardChipProps {
  live: LiveSessionLike | LiveSession;
  /** The session's id, for hiding the ring for this session on this device. */
  session: string;
  entries: readonly unknown[];
  /** Everyone else here, from the room's presence. */
  peers: readonly CollabPeerLike[];
  me: { id: string; name: string };
  /** Playful sessions is on: a wave can reach a quieter person. */
  wave?: boolean;
  /** Start a writing round, when one can start now. */
  onRound?: () => void;
}

/** The ring, for the host alone while the session runs. */
export function HeardChip({ live, session, entries, peers, me, wave = false, onRound }: HeardChipProps) {
  const snap = useLiveSession(live as LiveSessionLike);
  const state = snap?.state ?? null;
  const hosting = !!snap && snap.phase === "live" && snap.canControl && state !== null;
  const [hidden, setHidden] = useState(() => hiddenHere(session));
  useEffect(() => setHidden(hiddenHere(session)), [session]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!hosting) return;
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, [hosting]);
  // When this device first saw each person, so someone who just came in is "new" rather than quiet.
  const seen = useRef(new Map<string, number>());
  const here = useMemo<HerePerson[]>(() => {
    const at = Date.now();
    const list: HerePerson[] = [{ id: me.id, name: me.name, hue: null }];
    for (const p of peers) if (p.id && p.id !== me.id) list.push({ id: p.id, name: p.name, hue: p.hue });
    // Whoever is already here the first time the ring looks has been here since the start, as far as it can tell; only
    // people who come in after that count as new.
    const first = seen.current.size === 0;
    for (const p of list) if (!seen.current.has(p.id)) seen.current.set(p.id, first ? 0 : at);
    return list;
  }, [peers, me.id, me.name]);
  const since = state?.startedAt ?? 0;
  const heard = useMemo(() => heardOf({ entries, since, here, me: me.id, seen: seen.current, now: Math.max(now, Date.now()) }),
    [entries, since, here, me.id, now]);
  const [open, setOpen] = useState<{ x: number; y: number; session: string; live: HeardChipProps["live"]; actor: string; since: number } | null>(null);
  const eligible = hosting && !hidden && !heard.namesOff && heard.people.length >= 2;
  const hereOpen = eligible && open && open.session === session && open.live === live && open.actor === me.id && open.since === since ? open : null;
  // Losing the private view retires its open panel, even if the same view becomes available again.
  useLayoutEffect(() => { if (open && !hereOpen) setOpen(null); }, [open, hereOpen]);
  const chip = useRef<HTMLButtonElement>(null);

  // Blooms: a dot that has just been filled in. Glow: the ring asks for a look once each time what is worth a look changes.
  const full = motionLevel() === "full";
  const voices = useRef(new Map<string, string>());
  const [bloom, setBloom] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const fresh = new Set<string>();
    for (const p of heard.people) {
      const was = voices.current.get(p.id);
      if (was !== undefined && was !== "added" && p.voice === "added") fresh.add(p.id);
      voices.current.set(p.id, p.voice);
    }
    if (fresh.size > 0 && full) setBloom(fresh);
  }, [heard, full]);
  useEffect(() => {
    if (bloom.size === 0) return;
    const t = setTimeout(() => setBloom(new Set()), BLOOM_MS);
    return () => clearTimeout(t);
  }, [bloom]);
  const look = worthALook(heard) ? `${heard.quiet.map((p) => p.id).join(",")}|${heard.heavy?.id ?? ""}` : "";
  const looked = useRef("");
  const [glow, setGlow] = useState(0);
  useEffect(() => {
    if (look && look !== looked.current) setGlow((n) => n + 1);
    looked.current = look;
  }, [look]);

  if (!eligible) return null;
  const openPanel = () => {
    const r = chip.current?.getBoundingClientRect();
    setOpen(hereOpen ? null : { x: r ? Math.max(8, r.right - PANEL_WIDTH) : 8, y: r ? r.bottom + 4 : 8, session, live, actor: me.id, since });
  };
  return (
    <>
      <button ref={chip} type="button" class="heard-chip" aria-label={chipLabel(heard)} aria-haspopup="dialog" aria-expanded={hereOpen !== null}
        title="Everyone heard (only you see this)" data-look={look ? "" : undefined} data-glow={full && glow > 0 ? glow % 2 : undefined} onClick={openPanel}>
        <HeardRing heard={heard} bloom={bloom} size="sm" />
        <span class="heard-chip-text" aria-hidden="true">{chipText(heard)}</span>
      </button>
      {hereOpen && (
        <HeardPanel heard={heard} at={hereOpen} live={live as LiveSessionLike} timer={state?.timer !== null && state?.timer !== undefined}
          wave={wave} onRound={onRound} bloom={bloom}
          onHide={() => { try { onDevice.setItem(hideKey(session), "1"); } catch { /* private window */ } setHidden(true); setOpen(null); }}
          onClose={() => { setOpen(null); chip.current?.focus(); }} />
      )}
    </>
  );
}

const PANEL_WIDTH = 300;

/** The dots on a circle, evenly spaced in the order people arrived. */
export function HeardRing({ heard, bloom, size }: { heard: Heard; bloom: ReadonlySet<string>; size: "sm" | "lg" }) {
  const n = heard.people.length;
  const box = size === "sm" ? 24 : 88;
  const radius = size === "sm" ? (n <= 1 ? 0 : 8) : (n <= 1 ? 0 : 32);
  const dot = size === "sm" ? (n > 8 ? 2.2 : 3) : (n > 12 ? 5 : 7);
  const c = box / 2;
  return (
    <svg class="heard-ring" data-size={size} viewBox={`0 0 ${box} ${box}`} width={box} height={box} aria-hidden={size === "sm" ? "true" : undefined}
      role={size === "lg" ? "img" : undefined} aria-label={size === "lg" ? heard.people.map(voiceText).join(". ") : undefined}>
      <circle class="heard-track" cx={c} cy={c} r={radius || dot * 2} />
      {heard.people.map((p, i) => {
        const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, n);
        return <HeardDot key={p.id} p={p} x={c + radius * Math.cos(a)} y={c + radius * Math.sin(a)} r={dot} bloom={bloom.has(p.id)} titled={size === "lg"} i={i} />;
      })}
    </svg>
  );
}

function HeardDot({ p, x, y, r, bloom, titled, i }: { p: Voiced; x: number; y: number; r: number; bloom: boolean; titled: boolean; i: number }) {
  return (
    <g class="heard-dot" data-voice={p.voice} data-me={p.me ? "" : undefined} data-heavy={p.heavy ? "" : undefined} data-bloom={bloom ? "" : undefined}
      data-peer-hue={p.hue !== null ? peerHue(p.hue) : undefined} style={{ "--i": i, transformOrigin: `${x}px ${y}px` }}>
      {titled && <title>{voiceText(p)}</title>}
      {p.heavy && <circle class="heard-halo" cx={x} cy={y} r={r * 1.9} />}
      <circle class="heard-dot-ring" cx={x} cy={y} r={r} />
      {p.voice === "joining" && <circle class="heard-dot-core" cx={x} cy={y} r={r * 0.42} />}
    </g>
  );
}

interface PanelProps {
  heard: Heard;
  at: { x: number; y: number };
  live: LiveSessionLike;
  /** A live timer is already running: the room does not get a second one. */
  timer: boolean;
  wave: boolean;
  onRound?: () => void;
  bloom: ReadonlySet<string>;
  onHide: () => void;
  onClose: () => void;
}

/** The host's private panel: the ring large, a few sentences, and gentle ways to bring people in. */
function HeardPanel({ heard, at, live, timer, wave, onRound, bloom, onHide, onClose }: PanelProps) {
  const [waved, setWaved] = useState<ReadonlySet<string>>(new Set());
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lines = heardLines(heard);
  const hint = heardHint(heard);
  const quieter = [...heard.quiet, ...heard.joining].slice(0, WAVES);
  const roomFor = heard.quiet.length + heard.joining.length > 0 || (heard.heavy !== null && !heard.heavy.me);
  const giveTime = async () => {
    setBusy(true);
    const r = await live.setTimer(EVERYONE_MINUTES, EVERYONE_TIMER);
    setBusy(false);
    if (r.ok) onClose();
    else setSaid("The timer did not start. You can try again.");
  };
  return (
    <Popover x={at.x} y={at.y} width={PANEL_WIDTH} label="Everyone heard" role="dialog" onClose={onClose}>
      <div class="heard-panel">
        <div class="heard-head">
          <HeardRing heard={heard} bloom={bloom} size="lg" />
          <div>
            <p class="heard-title">Everyone heard</p>
            <p class="heard-private">Only you see this</p>
          </div>
        </div>
        {lines.map((l) => <p key={l} class="heard-line">{l}</p>)}
        {hint && <p class="heard-hint">{hint}</p>}
        {said && <p class="heard-said" role="status">{said}</p>}
        <div class="heard-acts">
          {roomFor && !timer && !heard.heavy?.me && (
            <Button kind="primary" size="sm" icon="clock" busy={busy} disabled={busy} onClick={() => { void giveTime(); }}
              title={`Everyone sees a ${EVERYONE_MINUTES} minute timer: ${EVERYONE_TIMER}`}>{`Give everyone ${EVERYONE_MINUTES} minutes`}</Button>
          )}
          {heard.heavy && !heard.heavy.me && onRound && (
            <Button size="sm" icon="edit" onClick={() => { onRound(); onClose(); }}>Start a writing round</Button>
          )}
          {wave && quieter.map((p) => (
            <Button key={p.id} kind="ghost" size="sm" icon="hand" disabled={waved.has(p.id)}
              onClick={() => { sendWave(live as unknown as LiveSession, p.id, p.name); setWaved(new Set([...waved, p.id])); setSaid(`You waved at ${p.name}. Only they see it.`); }}>
              {waved.has(p.id) ? `Waved at ${p.name}` : `Wave at ${p.name}`}
            </Button>
          ))}
        </div>
        <div class="heard-foot">
          <Button kind="ghost" size="sm" onClick={onHide}>Hide for this session</Button>
        </div>
      </div>
    </Popover>
  );
}
