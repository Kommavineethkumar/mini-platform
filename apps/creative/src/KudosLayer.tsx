// Kudos (Labs, kudos.ts): give someone a lasting thank-you during a session, and watch it land.
//
// One small mount in the session header, which draws:
// - the session's kudos chip ("3 kudos"), which opens the session's kudos: who was thanked, and every note, with Give kudos;
// - the give sheet: who it is for (fixed when it came from a card, with the card's words on the note), a stamp, a line of
//   your own, and the note itself as it will look, tinted by its stamp while you choose;
// - the landing: every kudos given after the session opened drifts in as a paper note and settles into the chip. For the
//   person thanked it is warm and slower: a glow rises from the screen's edges in the stamp's colour, the stamp is pressed
//   onto the note with a small thunk, and "Keep it" sends it to their wall. The card it was for glows once on the board.
// Under reduced motion the notes only fade; with motion off they simply appear and go. Every landing is also said once to a
// screen reader, in words.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MutableRef } from "preact/hooks";
import { Button, Dialog, Icon, motionLevel, peerHue, peerInitials, Portal, Select, type CollabPeerLike } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Entry, Item, Person } from "./model";
import { useRoom, type Room } from "./rooms";
import {
  arrivals, creditsOf, KUDOS_ROOM, kudosCount, kudosId, kudosIn, kudosLab, kudosOf, LAND_MAX, landedText, NOTE_MAX, onWall, STAMP_ICON,
  STAMP_TEXT, STAMPS, thankable, tiltOf, validWall, type Kudos, type Stamp, type WallKudos,
} from "./kudos";
import { hashOf, huesByName } from "./lightUp";
import "./kudos.css";

/** Creative's `labsKudos` setting, followed live; off when Creative is not hosted. */
export function useKudosSwitch(): boolean {
  const [on, setOn] = useState(() => { try { return kudosLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(kudosLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** What a card hands the give sheet: the card, its words and who wrote it. */
export interface KudosFor { card: string; text: string; to: Person }
/** How the board opens the give sheet: for a card, or with nobody chosen yet. Null while the lab is off. */
export type KudosOpener = (about?: KudosFor) => void;

/** How long the person thanked has to keep their note before it goes to their wall by itself. */
const MINE_HOLD_MS = 6500;
/** How long everyone else sees a note before it settles into the chip. */
const SEEN_HOLD_MS = 2600;
/** Kudos older than this when they first appear are not played: they came with the room, not just now. */
const FRESH_MS = 15_000;

const NO_HUES: ReadonlyMap<string, number> = new Map();

/** A person's small face, in their colour here, or a steady colour of their own. */
function Face({ p, hues }: { p: Person; hues: ReadonlyMap<string, number> }) {
  const hue = hues.get(p.name.trim()) ?? peerHue(hashOf(p.id));
  return <span class="peer-chip kd-face" data-peer-hue={hue} aria-hidden="true">{peerInitials(p.name)}</span>;
}

/** The note itself: stamp, the card's words, the line, and from whom to whom. */
export function KudosNote({ id, k, me, hues = NO_HUES, title, inert = false }: { id: string; k: Kudos; me: string; hues?: ReadonlyMap<string, number>; title?: string; inert?: boolean }) {
  const from = k.by.id === me ? "You" : k.by.name;
  const to = k.to.id === me ? "you" : k.to.name;
  return (
    <figure class={`kd-note kd-s-${k.stamp}`} style={{ "--kd-tilt": `${tiltOf(id)}deg` } as Record<string, string>} aria-label={inert ? undefined : landedText(k, me)}>
      <span class="kd-stamp"><Icon name={STAMP_ICON[k.stamp]} size={14} /><span>{STAMP_TEXT[k.stamp]}</span></span>
      {k.quote && <blockquote class="kd-quote">{`“${k.quote}”`}</blockquote>}
      {k.note && <p class="kd-words">{k.note}</p>}
      <figcaption class="kd-who">
        <Face p={k.by} hues={hues} /><span class="kd-name">{from}</span>
        <Icon name="right" size={12} />
        <Face p={k.to} hues={hues} /><span class="kd-name">{to}</span>
        {title && <span class="kd-where">{title}</span>}
      </figcaption>
    </figure>
  );
}

type Motion = ReturnType<typeof motionLevel>;
const motion = (): Motion => { try { return motionLevel(); } catch { return "full"; } };
const finished = (a: Animation | undefined): Promise<void> => (a ? a.finished.then(() => undefined, () => undefined) : Promise.resolve());

/** The card a kudos was for glows once on the board, in the stamp's colour. */
function haloCard(card: string | undefined, stamp: Stamp): void {
  if (!card) return;
  const el = document.querySelector<HTMLElement>(`[data-card="${CSS.escape(card)}"]`);
  if (!el) return;
  el.classList.remove("kd-halo", ...STAMPS.map((s) => `kd-s-${s}`));
  void el.offsetWidth;
  el.classList.add("kd-halo", `kd-s-${stamp}`);
  el.addEventListener("animationend", () => el.classList.remove("kd-halo", `kd-s-${stamp}`), { once: true });
}

/**
 * One kudos landing. It plays in, waits (longer, with "Keep it", for the person thanked), then flies into the chip and calls
 * `onDone`. The motion is the kit's motion level: full, reduced (fades only) or off (no movement at all).
 */
function Landing({ entry, me, hues, chip, onDone }: { entry: Entry<Kudos>; me: string; hues: ReadonlyMap<string, number>; chip: MutableRef<HTMLElement | null>; onDone: () => void }) {
  const k = entry.value;
  const mine = k.to.id === me;
  const note = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  const keep = useRef<() => void>(() => {});
  const done = useRef(onDone);
  done.current = onDone;

  useLayoutEffect(() => {
    const el = note.current;
    if (!el) return;
    const level = motion();
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stamp = el.querySelector<HTMLElement>(".kd-stamp");
    const tilt = `${tiltOf(entry.id)}deg`;
    haloCard(k.card, k.stamp);

    // In.
    if (level === "full") {
      if (mine) glow.current?.animate([{ opacity: 0 }, { opacity: 1, offset: 0.4 }, { opacity: 0.75 }], { duration: 1400, easing: "ease-out", fill: "forwards" });
      el.animate(
        mine
          ? [{ opacity: 0, transform: "translateY(48px) scale(.7) rotate(-7deg)" }, { opacity: 1, transform: `translateY(-8px) scale(1.04) rotate(${tilt})`, offset: 0.7 }, { opacity: 1, transform: `translateY(0) scale(1) rotate(${tilt})` }]
          : [{ opacity: 0, transform: "translateY(36px) rotate(5deg)" }, { opacity: 1, transform: `translateY(-4px) rotate(${tilt})`, offset: 0.75 }, { opacity: 1, transform: `translateY(0) rotate(${tilt})` }],
        { duration: mine ? 640 : 480, easing: "cubic-bezier(.2,.8,.3,1.15)", fill: "both" },
      );
      if (mine && stamp) {
        // The stamp is pressed on a beat later; the note gives a little under it.
        const press = stamp.animate(
          [{ opacity: 0, transform: "scale(2.3) rotate(-16deg)" }, { opacity: 1, transform: "scale(.92) rotate(-6deg)", offset: 0.75 }, { opacity: 1, transform: "scale(1) rotate(-6deg)" }],
          { duration: 380, delay: 520, easing: "cubic-bezier(.6,0,.9,.4)", fill: "both" },
        );
        void finished(press).then(() => { if (!gone) el.animate([{ translate: "0 0" }, { translate: "0 3px" }, { translate: "0 0" }], { duration: 160, easing: "ease-out" }); });
      }
    } else if (level === "reduced") {
      if (mine) glow.current?.animate([{ opacity: 0 }, { opacity: 0.6 }], { duration: 400, fill: "forwards" });
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, fill: "both" });
    } else if (mine && glow.current) glow.current.style.opacity = "0.6";

    // Out: into the chip, which gives a small bump as it takes the note.
    const leave = () => {
      if (gone) return;
      gone = true;
      if (timer) clearTimeout(timer);
      const target = chip.current?.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      const out: Animation[] = [];
      if (level === "full" && target && target.width > 0) {
        const dx = target.left + target.width / 2 - (box.left + box.width / 2);
        const dy = target.top + target.height / 2 - (box.top + box.height / 2);
        out.push(el.animate(
          [{ opacity: 1, transform: `translate(0,0) scale(1) rotate(${tilt})` }, { opacity: 0.9, transform: `translate(${dx * 0.35}px, ${dy * 0.2 - 24}px) scale(.6) rotate(-4deg)`, offset: 0.4 }, { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(.08) rotate(0deg)` }],
          { duration: 620, easing: "cubic-bezier(.55,0,.7,.4)", fill: "forwards" },
        ));
        const c = chip.current;
        if (c) setTimeout(() => c.animate([{ transform: "scale(1)" }, { transform: "scale(1.18)" }, { transform: "scale(1)" }], { duration: 300, easing: "cubic-bezier(.3,1.6,.5,1)" }), 560);
      } else if (level !== "off") {
        out.push(el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "forwards" }));
      }
      if (mine && glow.current && level !== "off") out.push(glow.current.animate([{ opacity: getComputedStyle(glow.current).opacity }, { opacity: 0 }], { duration: level === "full" ? 700 : 200, fill: "forwards" }));
      void Promise.all(out.map(finished)).then(() => done.current());
    };
    keep.current = leave;
    timer = setTimeout(leave, mine ? MINE_HOLD_MS : SEEN_HOLD_MS);
    return () => { gone = true; if (timer) clearTimeout(timer); };
  }, [entry.id]);

  return (
    <Portal>
      <div class={`kd-land${mine ? " kd-land-mine" : ""}`}>
        {mine && <div ref={glow} class={`kd-glow kd-s-${k.stamp}`} aria-hidden="true" />}
        <div ref={note} class="kd-fly">
          <KudosNote id={entry.id} k={k} me={me} hues={hues} inert />
          {mine && (
            <div class="kd-keep">
              <Button kind="primary" size="sm" icon="check" onClick={() => keep.current()}>Keep it</Button>
            </div>
          )}
        </div>
      </div>
    </Portal>
  );
}

/** The give sheet: who, which stamp, a line, and the note as it will look. */
function GiveSheet({ me, people, about, hues, busy, problem, onGive, onClose }: {
  me: Person; people: readonly Person[]; about: KudosFor | null; hues: ReadonlyMap<string, number>; busy: boolean;
  /** Why the last try did not go through; the sheet stays open with what was written. */
  problem: string | null;
  onGive: (to: Person, stamp: Stamp, note: string) => void; onClose: () => void;
}) {
  const [to, setTo] = useState<string>(() => about?.to.id ?? people[0]?.id ?? "");
  const [stamp, setStamp] = useState<Stamp>("thanks");
  const [note, setNote] = useState("");
  const who = about ? about.to : people.find((p) => p.id === to) ?? null;
  const preview = who ? kudosOf(me, who, stamp, note, Date.now(), about ? { id: about.card, text: about.text } : undefined) : null;
  const give = () => { if (who && preview && !busy) onGive(who, stamp, note); };
  // The stamps are native radios in one fieldset, so arrow keys move between them as in any set of choices.
  const group = useId();
  return (
    <Dialog
      title={who ? `Kudos for ${who.name}` : "Give kudos"}
      sub="A thank-you that stays: everyone here sees it land, and it goes on their kudos wall in Creative."
      width={460}
      onClose={onClose}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" icon="sun" disabled={!preview || busy} busy={busy} onClick={give}>Give kudos</Button>
      </>}
    >
      <div class="kd-give">
        {!about && (people.length > 0
          ? <Select label="For" value={to} options={people.map((p) => ({ value: p.id, label: p.name }))} onChange={setTo} />
          : <p class="kd-empty">Kudos are for someone else. When other people join or write cards, you can thank them here.</p>)}
        <fieldset class="kd-stamps">
          <legend class="sr-only">Stamp</legend>
          {STAMPS.map((s) => (
            <label key={s} class={`kd-stamp-pick kd-s-${s}`} data-stamp={s}>
              <input class="sr-only" type="radio" name={group} value={s} checked={stamp === s} onChange={() => setStamp(s)} />
              <Icon name={STAMP_ICON[s]} size={16} /><span>{STAMP_TEXT[s]}</span>
            </label>
          ))}
        </fieldset>
        <label class="kd-line">
          <span class="lbl">A line of your own (optional)</span>
          <input class="inp" value={note} maxLength={NOTE_MAX} placeholder="What made the difference?"
            onInput={(e) => setNote((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); give(); } }} />
        </label>
        {problem && <p class="kd-problem" role="alert"><Icon name="warn" size={12} /><span>{problem}</span></p>}
        {preview && <div class="kd-preview" aria-hidden="true"><KudosNote id={`preview:${to}`} k={preview} me={me.id} hues={hues} inert /></div>}
      </div>
    </Dialog>
  );
}

/** The session's kudos: who was thanked, and every note, newest first. */
function SessionKudos({ kudos, me, hues, canGive, onGive, onClose }: { kudos: readonly Entry<Kudos>[]; me: string; hues: ReadonlyMap<string, number>; canGive: boolean; onGive: () => void; onClose: () => void }) {
  const credits = useMemo(() => creditsOf(kudos), [kudos]);
  return (
    <Dialog
      title="Kudos in this session"
      sub={kudos.length ? `${kudosCount(kudos.length)} so far. Each one is also on the kudos wall of the person thanked.` : "Nobody has been thanked yet. Be the first."}
      width={620}
      onClose={onClose}
      footer={<>
        <Button onClick={onClose}>Close</Button>
        {canGive && <Button kind="primary" icon="sun" onClick={onGive}>Give kudos</Button>}
      </>}
    >
      {credits.length > 0 && (
        <ul class="kd-credits" aria-label="Who was thanked">
          {credits.map((c) => (
            <li key={c.person.id} class="kd-credit">
              <Face p={c.person} hues={hues} />
              <span class="kd-name">{c.person.id === me ? "You" : c.person.name}</span>
              <span class="kd-count">{kudosCount(c.count)}</span>
              <span class="kd-credit-stamps">
                <span class="sr-only">{c.stamps.map((s) => STAMP_TEXT[s]).join(", ")}</span>
                {c.stamps.slice(0, 3).map((s) => <span key={s} class={`kd-mini kd-s-${s}`} aria-hidden="true"><Icon name={STAMP_ICON[s]} size={12} /></span>)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {kudos.length > 0 && (
        <ul class="kd-wall" aria-label="Notes">
          {kudos.map((e) => <li key={e.id}><KudosNote id={e.id} k={e.value} me={me} hues={hues} /></li>)}
        </ul>
      )}
    </Dialog>
  );
}

/**
 * Kudos in a session: the chip, the sheets and the landings. Mount it only while the lab is on; `opener` is set while it is
 * mounted, so the board can open the give sheet from a card.
 */
export function KudosLayer({ room, entries, me, peers, session, title, readonly, opener }: {
  room: Room<Item>; entries: readonly Entry<Item>[]; me: Person; peers: readonly CollabPeerLike[]; session: string; title: string; readonly: boolean;
  opener: MutableRef<KudosOpener | null>;
}) {
  const { room: wall } = useRoom<WallKudos>(KUDOS_ROOM, validWall);
  const kudos = useMemo(() => kudosIn<Kudos>(entries as readonly Entry<unknown>[]), [entries]);
  const hues = useMemo(() => huesByName(peers), [peers]);
  const people = useMemo(() => {
    const here = peers.filter((p) => p.id).map((p) => ({ id: p.id as string, name: p.name }));
    const writers: Person[] = [];
    for (const e of entries) if (e.value.t === "card" && e.value.by) writers.push(e.value.by);
    return thankable(here, writers, me.id);
  }, [peers, entries, me.id]);

  const [give, setGive] = useState<{ about: KudosFor | null } | null>(null);
  const [list, setList] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const chip = useRef<HTMLButtonElement | null>(null);

  // The board opens the give sheet through this, from a card's menu.
  useEffect(() => {
    if (readonly) { opener.current = null; return; }
    opener.current = (about) => { setList(false); setProblem(null); setGive({ about: about ?? null }); };
    return () => { opener.current = null; };
  }, [opener, readonly]);

  // Landings: kudos that come in after the session opened, one after another; more than a few at once are told together.
  const opened = useRef(Date.now());
  const seen = useRef<Set<string> | null>(null);
  const [queue, setQueue] = useState<Entry<Kudos>[]>([]);
  useEffect(() => {
    if (seen.current === null) { seen.current = new Set(kudos.map((e) => e.id)); return; }
    const fresh = arrivals(kudos, seen.current).filter((e) => e.value.at >= opened.current - FRESH_MS);
    for (const e of kudos) seen.current.add(e.id);
    if (fresh.length === 0) return;
    setQueue((q) => {
      const room = Math.max(0, LAND_MAX - q.length);
      const play = fresh.slice(0, room);
      const rest = fresh.length - play.length;
      // Said once each, in words, whether or not it is shown.
      setSaid(fresh.map((e) => landedText(e.value, me.id)).join(". ") + (rest > 0 ? `. And ${kudosCount(rest)} more` : ""));
      return [...q, ...play];
    });
  }, [kudos, me.id]);
  const landed = useCallback(() => setQueue((q) => q.slice(1)), []);

  const giveNow = async (to: Person, stamp: Stamp, note: string) => {
    const about = give?.about ?? null;
    const k = kudosOf(me, to, stamp, note, Date.now(), about ? { id: about.card, text: about.text } : undefined);
    if (!k) return;
    const id = kudosId(me.id, k.at, Math.random());
    setBusy(true);
    setProblem(null);
    try {
      await room.update(id, k);
    } catch {
      setBusy(false);
      setProblem(`Your kudos for ${to.name} did not go through. Try again.`);
      return;
    }
    setBusy(false);
    setGive(null);
    // The wall keeps it beyond the session. If that write fails, the kudos still stands in the session.
    try { if (!wall) throw new Error("no wall"); await wall.update(id, onWall(k, session, title)); }
    catch { setTimeout(() => setSaid(`Your kudos is in the session, but it could not be put on ${to.name}'s wall just now.`), 0); }
  };

  return (
    <>
      <button ref={chip} type="button" class={`kd-chip${kudos.length ? " kd-chip-has" : ""}`} aria-haspopup="dialog"
        aria-label={kudos.length ? `${kudosCount(kudos.length)} in this session. Show them` : "Kudos: thank someone"}
        title={kudos.length ? `${kudosCount(kudos.length)} in this session` : "Give kudos"}
        onClick={() => { setGive(null); setList(true); }}>
        <Icon name="sun" size={14} />
        <span>{kudos.length ? kudos.length : "Kudos"}</span>
      </button>
      <span class="kd-said" role="status" aria-live="polite">{said}</span>
      {queue[0] && <Landing key={queue[0].id} entry={queue[0]} me={me.id} hues={hues} chip={chip} onDone={landed} />}
      {list && <SessionKudos kudos={kudos} me={me.id} hues={hues} canGive={!readonly} onGive={() => { setList(false); setProblem(null); setGive({ about: null }); }} onClose={() => setList(false)} />}
      {give && <GiveSheet me={me} people={people} about={give.about} hues={hues} busy={busy} problem={problem} onGive={(to, s, n) => { void giveNow(to, s, n); }} onClose={() => setGive(null)} />}
    </>
  );
}
