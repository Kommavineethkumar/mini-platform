// How it went, for the host (Labs; hostNotes.ts): the dialog the host opens from the recap once a live session has ended,
// and the small hooks that follow the lab and keep who was here while this person hosts. A kit Dialog, so Tab stays
// inside, Escape closes it and the keyboard goes back to the recap.
import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type LiveSession } from "@mini/sdk";
import { Button, Dialog, Icon, motionLevel, peerHue, peerInitials } from "@mini/kit";
import { hashOf } from "./lightUp";
import { copyText } from "./rooms";
import type { Kind, Person } from "./model";
import { addSeen, HOST_NOTES_SUB, HOST_NOTES_TITLE, hostNotesLab, loadSeen, notesText, openingLine, saveSeen, type HostNotes as Notes } from "./hostNotes";
import "./hostNotes.css";

/** Creative's own `labsHostNotes` setting, followed live. */
export function useHostNotesLab(): boolean {
  const [on, setOn] = useState(() => { try { return hostNotesLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(hostNotesLab(s))); } catch { return undefined; } }, []);
  return on;
}

/**
 * Who was here while I host `session`, kept on this device only and read back once it ends. Nothing is kept while the
 * lab is off, while someone else hosts or while the session is not running.
 */
export function useSeenWhileHosting(live: LiveSession | null, session: string, on: boolean): readonly Person[] {
  const [seen, setSeen] = useState<readonly Person[]>(() => (on ? loadSeen(session) : []));
  const seenRef = useRef(seen);
  useEffect(() => { const s = on ? loadSeen(session) : []; seenRef.current = s; setSeen(s); }, [session, on]);
  useEffect(() => {
    if (!live || !on) return;
    const sync = () => {
      const snap = live.snapshot();
      if (snap?.phase !== "live" || !snap.me.host) return;
      const next = addSeen(seenRef.current, snap.people.map((p) => ({ id: p.id, name: p.name })));
      if (next === seenRef.current) return;
      seenRef.current = next;
      saveSeen(session, next);
      setSeen(next);
    };
    sync();
    return live.subscribe(sync);
  }, [live, session, on]);
  return seen;
}

const full = (): boolean => motionLevel() === "full";
const delay = (i: number): JSX.CSSProperties => ({ "--i": i } as JSX.CSSProperties);

/** The people who took part, as faces in the order they first joined in, each a little larger for what they brought. */
function Weave({ notes, hues }: { notes: Notes; hues: ReadonlyMap<string, number> }) {
  const names = notes.takers.map((t) => t.name);
  return (
    <div class="hn-weave">
      <p class="sr-only">{`Taking part: ${names.join(", ")}.`}</p>
      <ul class="hn-faces" aria-hidden="true">
        {notes.takers.map((t, i) => (
          <li key={t.id} class={`hn-face${t.weight === 0 ? " watched" : ""}`} title={t.name} data-peer-hue={hues.get(t.name) ?? peerHue(hashOf(t.name))}
            style={{ ...delay(i), "--w": t.weight.toFixed(2) } as JSX.CSSProperties}>
            <span>{peerInitials(t.name)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A small beam that settles level, or leans, by how evenly the cards came from the people here. */
function Beam({ tilt }: { tilt: number }) {
  // The beam starts level and settles at its tilt once drawn, so the lean is felt; under reduced motion it is simply there.
  const [at, setAt] = useState(() => (full() ? 0 : tilt));
  useEffect(() => {
    if (!full()) { setAt(tilt); return; }
    const f = requestAnimationFrame(() => setAt(tilt));
    return () => cancelAnimationFrame(f);
  }, [tilt]);
  return (
    <svg class="hn-beam" viewBox="0 0 96 40" width="96" height="40" aria-hidden="true">
      <path class="hn-beam-stand" d="M48 20 L40 36 H56 Z" />
      <g class="hn-beam-arm" style={{ transform: `rotate(${at}deg)` }}>
        <rect x="8" y="17" width="80" height="4" rx="2" />
        <circle class="hn-pan heavy" cx="12" cy="13" r="5" />
        <circle class="hn-pan" cx="84" cy="13" r="5" />
      </g>
    </svg>
  );
}

/** How it flowed: one bar per slice of the session, cards in the session's colour, votes and reactions softer on top. */
function Tide({ notes }: { notes: Notes }) {
  const top = Math.max(1, ...notes.bars.map((b) => b.cards + b.votes));
  return (
    <div class="hn-tide" aria-hidden="true">
      {notes.bars.map((b, i) => (
        // The bars are fixed slices of time, always the same number of them, so their place is their key.
        <span key={i} class="hn-bar" style={{ ...delay(i), "--c": (b.cards / top).toFixed(3), "--v": (b.votes / top).toFixed(3) } as JSX.CSSProperties}>
          <span class="hn-bar-v" />
          <span class="hn-bar-c" />
        </span>
      ))}
      <span class="hn-tide-ends"><span>Start</span><span>{`${notes.minutes} min`}</span></span>
    </div>
  );
}

/** The host's notes on a session that has ended. */
export function HostNotesDialog({ title, kind, notes, hues, onClose }: { title: string; kind: Kind; notes: Notes; hues: ReadonlyMap<string, number>; onClose: () => void }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    if (copied === null) return;
    const t = setTimeout(() => setCopied(null), 2400);
    return () => clearTimeout(t);
  }, [copied]);
  const text = useMemo(() => notesText(title, notes), [title, notes]);
  const copy = async () => { const ok = await copyText(text, () => alive.current); if (alive.current) setCopied(ok); };
  return (
    <Dialog title={HOST_NOTES_TITLE} sub={HOST_NOTES_SUB} class={`creative-host-notes ${kind}`} width={560} onClose={onClose}
      footer={<>
        <span class={`hn-said${copied === false ? " bad" : ""}`} role="status">{copied === null ? "" : copied ? "Copied" : "Could not copy here."}</span>
        <span class="grow" />
        <Button icon={copied ? "check" : "copy"} onClick={() => { void copy(); }}>Copy notes</Button>
        <Button kind="primary" onClick={onClose}>Close</Button>
      </>}>
      <div class="hn-body">
        <section class="hn-part" aria-label="Who took part" style={delay(0)}>
          <p class="hn-lead">{openingLine(notes)}</p>
          {notes.before > 0 && <p class="muted">{notes.before === 1 ? "1 card was on the board before you started." : `${notes.before} cards were on the board before you started.`}</p>}
          <Weave notes={notes} hues={hues} />
        </section>
        <section class="hn-part hn-balance" aria-label="Balance" style={delay(1)} data-level={notes.balance.level}>
          <Beam tilt={notes.balance.tilt} />
          <p>{notes.balance.text}</p>
        </section>
        <section class="hn-part" aria-labelledby="hn-drew" style={delay(2)}>
          <h3 id="hn-drew">What drew people in</h3>
          {notes.drew.length === 0 ? <p class="muted">{notes.drewNote}</p> : (
            <ol class="hn-drew">
              {notes.drew.map((d, i) => (
                <li key={d.id} style={delay(i)}>
                  <span class="hn-drew-n" aria-hidden="true">{Array.from({ length: Math.min(d.people, 6) }, (_, k) => <span key={k} class="hn-dot" style={delay(k)} />)}</span>
                  <span class="hn-drew-text">{d.text}</span>
                  <span class="hn-drew-meta muted">{`${d.lane}, ${d.people === 1 ? "1 person" : `${d.people} people`}`}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
        <section class="hn-part" aria-labelledby="hn-flow" style={delay(3)}>
          <h3 id="hn-flow">How it flowed</h3>
          <Tide notes={notes} />
          <p class="hn-legend muted" aria-hidden="true"><span class="hn-key c" />Cards<span class="hn-key v" />Votes and reactions</p>
          {notes.moments.length > 0 && <ul class="hn-moments">{notes.moments.map((m) => <li key={m}>{m}</li>)}</ul>}
        </section>
        {notes.next.length > 0 && (
          <section class="hn-part hn-next" aria-labelledby="hn-next" style={delay(4)}>
            <h3 id="hn-next">For next time</h3>
            <ul>{notes.next.map((m) => <li key={m}><Icon name="zap" size={14} /><span>{m}</span></li>)}</ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}

