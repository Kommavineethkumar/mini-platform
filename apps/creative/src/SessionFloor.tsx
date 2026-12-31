// Give the floor (Labs, floor.ts): the host's "Give the floor" menu, the banner everyone sees while someone has it, the
// room going quiet while they speak, and the saved-up reactions let go for them together when they hand it back.
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, LIVE_REACTION_MARKS, MenuItem, Popover, peerHue, useLiveSession } from "@mini/kit";
import { mini, type LiveSession } from "@mini/sdk";
import { firstName, floorHolder, floorLab, floorSaid, floorText, giving, handedBack, heldFor, savedKinds, savedText, type Floor } from "./floor";
import type { Person } from "./model";
import { roomNow } from "./roomClock";
import "./SessionFloor.css";

/** Creative's `labsGiveFloor` setting, followed live; off when Creative is not hosted. */
export function useGiveFloorLab(): boolean {
  const [on, setOn] = useState(() => { try { return floorLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(floorLab(s))); } catch { return undefined; } }, []);
  return on;
}

type Kind = keyof typeof LIVE_REACTION_MARKS;
/** The saved-up reactions being let go for someone, for a few seconds. */
interface Wave { key: number; who: Person; mine: boolean; kinds: [Kind, number][]; count: number }

const WAVE_MS = 4200;

/** The time now, once a second while `on`. */
function useSecond(on: boolean): number {
  const [now, setNow] = useState(() => roomNow());
  useEffect(() => {
    if (!on) return;
    setNow(roomNow());
    const t = setInterval(() => setNow(roomNow()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

export interface FloorControlsProps {
  live: LiveSession;
  floor: Floor | null;
  me: Person;
  /** Write the floor into the session's room (Session keeps the failure line). */
  write: (floor: Floor) => void;
}

/**
 * Under the live bar: for the host, "Give the floor" (raised hands first); for everyone while someone has the floor, a
 * banner in that person's colour with how long they have had it. Drawn only while the live session runs.
 */
export function FloorControls({ live, floor, me, write }: FloorControlsProps): JSX.Element | null {
  const snap = useLiveSession(live);
  const running = snap?.phase === "live";
  const hostId = snap?.state?.host?.id ?? null;
  const hosting = !!snap?.canControl;
  const holder = running ? floorHolder(floor, hostId) : null;
  const mine = !!holder && holder.id === me.id;
  const quiet = !!holder && !!floor?.quiet;
  const now = useSecond(!!holder);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [quietNext, setQuietNext] = useState(true);
  const anchor = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState("");

  // The room is quiet while someone has the floor: the floating reactions rest (SessionFloor.css), but they are counted.
  useEffect(() => {
    const app = box.current?.closest<HTMLElement>(".creative-app") ?? null;
    if (!app) return;
    if (quiet) app.setAttribute("data-floor-quiet", "");
    else app.removeAttribute("data-floor-quiet");
    return () => app.removeAttribute("data-floor-quiet");
  }, [quiet]);

  const seenBursts = useRef<Set<string> | null>(null);
  const saved = useRef(new Map<Kind, number>());
  const bursts = snap?.bursts;
  useEffect(() => {
    if (!bursts) return;
    const keys = new Set(bursts.map((b) => b.key));
    const before = seenBursts.current;
    seenBursts.current = keys;
    if (!before || !quiet || !holder) return;
    for (const b of bursts) {
      if (before.has(b.key) || b.id === holder.id) continue;
      const k = b.kind as Kind;
      saved.current.set(k, (saved.current.get(k) ?? 0) + 1);
    }
  }, [bursts]);

  // When the floor changes hands: said once, and the saved-up reactions are let go for whoever had it.
  const [wave, setWave] = useState<Wave | null>(null);
  const lastHolder = useRef<Person | null | undefined>(undefined);
  useEffect(() => {
    const before = lastHolder.current;
    lastHolder.current = holder;
    if (before === undefined || before?.id === holder?.id) return;
    // A hand that was up has been answered, so it goes down by itself.
    if (mine && snap?.me?.hand) live?.raiseHand(false);
    setSaid("");
    const text = floorSaid(holder, mine, before ?? null);
    const t = setTimeout(() => setSaid(text), 0);
    if (before) {
      const count = [...saved.current.values()].reduce((a, b) => a + b, 0);
      if (count > 0) setWave({ key: Date.now(), who: before, mine: before.id === me.id, kinds: savedKinds(saved.current), count });
    }
    saved.current = new Map();
    return () => clearTimeout(t);
  }, [holder?.id]);
  useEffect(() => {
    if (!wave) return;
    const t = setTimeout(() => setWave(null), WAVE_MS);
    return () => clearTimeout(t);
  }, [wave?.key]);

  if (!running) return null;
  const people = (snap?.people ?? []).filter((p) => !p.host);
  const give = (p: Person) => { setMenu(null); write(giving(p, quietNext, me, roomNow())); };
  const back = () => write(handedBack(floor, me, roomNow()));
  const openMenu = () => {
    const r = anchor.current?.getBoundingClientRect();
    setMenu(menu ? null : { x: r?.left ?? 8, y: (r?.bottom ?? 8) + 4 });
  };
  const hue = holder ? snap?.people.find((p) => p.id === holder.id)?.hue ?? null : null;
  const here = holder ? !!snap?.people.some((p) => p.id === holder.id) : false;
  const status = <span class="sr-only" role="status">{said}{wave ? ` ${savedText(wave.count, wave.who, wave.mine)}.` : ""}</span>;

  return (
    <div class="floor-row" ref={box}>
      {holder ? (
        <div key={holder.id} class={`floor-bar${mine ? " mine" : ""}`} data-peer-hue={hue === null ? undefined : peerHue(hue)}>
          <span class="floor-dot" aria-hidden="true" />
          <strong class="floor-who">{floorText(holder, mine)}</strong>
          <span class="floor-time">{heldFor(now - (floor?.since ?? now))}</span>
          {!here && !mine && <span class="floor-note">away for now</span>}
          {quiet && <span class="floor-note"><Icon name="speaker" size={12} /> The room is quiet</span>}
          {(mine || hosting) && (
            <Button size="sm" kind="ghost" onClick={back} title={mine ? "Hand the floor back to the host" : `Take the floor back from ${firstName(holder.name)}`}>
              {mine ? "Pass it back" : "Take it back"}
            </Button>
          )}
        </div>
      ) : hosting ? (
        <span ref={anchor} class="floor-anchor">
          <Button size="sm" kind="ghost" icon="hand" haspopup="menu" expanded={menu !== null} onClick={openMenu} disabled={people.length === 0}
            title={people.length === 0 ? "Nobody else is here yet" : "Choose who speaks next"}>
            Give the floor
          </Button>
        </span>
      ) : null}
      {wave && (
        <div key={wave.key} class="floor-wave" aria-hidden="true">
          <span class="floor-wave-marks">
            {wave.kinds.map(([k, n], i) => (
              <span key={k} class="floor-wave-mark" style={{ "--i": i } as JSX.CSSProperties}>
                {LIVE_REACTION_MARKS[k]?.glyph}{n > 1 && <small>{n}</small>}
              </span>
            ))}
          </span>
          <span class="floor-wave-words">{savedText(wave.count, wave.who, wave.mine)}</span>
        </div>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={240} label="Give the floor" onClose={() => setMenu(null)}>
          {people.map((p) => (
            <MenuItem key={p.id} icon={p.hand !== null ? "hand" : "user"} onClick={() => give(p)}>
              {p.me ? "You" : p.name}{p.hand !== null ? " (hand up)" : ""}
            </MenuItem>
          ))}
          <hr class="floor-menu-rule" />
          <MenuItem check selected={quietNext} onClick={() => setQuietNext((q) => !q)}>Quiet the room while they speak</MenuItem>
        </Popover>
      )}
      {status}
    </div>
  );
}
