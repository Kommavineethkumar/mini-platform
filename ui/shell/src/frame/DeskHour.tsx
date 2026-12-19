// The desk at this hour (labs.deskhour; docs/design/mini-vision/start.html#desk). The first empty pane as a quiet desk in
// the light of the hour, a skin of The next thing: the scene is drawn here with tokens, SVG and CSS (no pictures, nothing
// loaded), and its light follows this device's clock (state/deskHour.ts). The things on the desk are real and each opens
// with one press (state/deskHourStore.ts); the plain start page (Open something here and the app buttons) stays on the
// wall, so nothing that was there is lost. The plant, the mug and the sticky notes are drawn in CSS shapes only (no
// pictures): the plant's leaves take the Agent's mood, the mug steams, the sticky notes lean. Reduced motion keeps the
// light still and the steam and leaves at rest; increased contrast and forced colours flatten the scene so the objects read
// as plain buttons.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { presenting } from "../state/audience";
import { lengthWords, MOOD_WORD, objectLabel, PHASE_WORDS, stickyLabel, WINDOW_H, WINDOW_W, type DeskObject } from "../state/deskHour";
import { deskScene, openDeskObject } from "../state/deskHourStore";
import { doWords } from "../state/nextThing";
import { notNowNextThing } from "../state/nextThingStore";
import { RIM_ICON, RIM_WORD } from "../state/rim";
import "./deskHour.css";

/** After a press that changed nothing on screen, keep the keyboard in the empty pane, not on the page body. */
const keepFocus = (desk: HTMLElement | null, current?: () => boolean) => setTimeout(() => {
  if (!desk?.isConnected || current?.() === false) return;
  const doc = desk.ownerDocument;
  if (doc.activeElement && doc.activeElement !== doc.body) return;
  const next = desk.querySelector<HTMLElement>(".dh-objects button") ?? desk.querySelector<HTMLElement>(".apps .btn");
  next?.focus();
}, 0);

const press = (o: DeskObject, column: number, from: HTMLElement) => {
  const desk = from.closest<HTMLElement>(".dh-room");
  void openDeskObject(o, column).then((ok) => { if (!ok || o.kind === "mug") keepFocus(desk); });
};

/** The window, the sky of the hour, the sun or moon, the light falling on the desk, the lamp and the dusk. Decoration only. */
function Backdrop() {
  return (
    <div class="dh-backdrop" aria-hidden="true">
      <div class="dh-beam" />
      <svg class="dh-window" viewBox={`0 0 ${WINDOW_W} ${WINDOW_H}`} focusable="false" aria-hidden="true">
        <defs>
          <linearGradient id="dh-sky" x1="0" y1="0" x2="0" y2="1">
            <stop class="dh-sky-top" offset="0" />
            <stop class="dh-sky-low" offset="1" />
          </linearGradient>
          <clipPath id="dh-pane"><rect x="6" y="6" width={WINDOW_W - 12} height={WINDOW_H - 12} rx="3" /></clipPath>
        </defs>
        <g clip-path="url(#dh-pane)">
          <rect class="dh-sky" x="0" y="0" width={WINDOW_W} height={WINDOW_H} fill="url(#dh-sky)" />
          <g class="dh-stars">
            <circle cx="34" cy="30" r="1.4" /><circle cx="78" cy="22" r="1" /><circle cx="120" cy="44" r="1.5" />
            <circle cx="60" cy="62" r="1" /><circle cx="168" cy="70" r="1.2" />
          </g>
          <circle class="dh-sun" cx="0" cy="0" r="13" />
          <circle class="dh-moon" cx="0" cy="0" r="9" />
          <path class="dh-hills" d={`M0 ${WINDOW_H - 30} Q50 ${WINDOW_H - 52} 100 ${WINDOW_H - 34} T${WINDOW_W} ${WINDOW_H - 40} V${WINDOW_H} H0Z`} />
        </g>
        <rect class="dh-frame" x="5" y="5" width={WINDOW_W - 10} height={WINDOW_H - 10} rx="4" />
        <path class="dh-bars" d={`M${WINDOW_W / 2} 5V${WINDOW_H - 5}M5 ${WINDOW_H / 2}H${WINDOW_W - 5}`} />
      </svg>
      <div class="dh-glow" />
      <svg class="dh-lamp" viewBox="0 0 60 90" focusable="false" aria-hidden="true">
        <path class="dh-lamp-arm" d="M40 88V40L22 28" />
        <path class="dh-lamp-shade" d="M2 22l26-12 9 20-26 12z" />
        <rect class="dh-lamp-foot" x="26" y="84" width="28" height="6" rx="2" />
      </svg>
      <div class="dh-dusk" />
    </div>
  );
}

function Thing({ o, column }: { o: DeskObject; column: number }) {
  const label = objectLabel(o);
  switch (o.kind) {
    case "plant":
      return (
        <button type="button" class="dh-thing dh-plant" data-mood={o.mood} aria-label={label} onClick={(e) => press(o, column, e.currentTarget)}>
          <span class="dh-plant-art" aria-hidden="true"><i class="dh-leaf" /><i class="dh-leaf" /><i class="dh-leaf" /><i class="dh-pot" /></span>
          <span class="dh-kicker">Agent</span>
          <span class="dh-sub">{MOOD_WORD[o.mood]}</span>
        </button>
      );
    case "stickies":
      return (
        <ul class="dh-stickies" aria-label={label}>
          {o.notes.map((t) => (
            <li key={t.eventId}>
              <button type="button" class="dh-thing dh-sticky" data-private={t.private ? "" : undefined} aria-label={stickyLabel(t)}
                onClick={(e) => press(o, column, e.currentTarget)}>
                <span class="dh-kicker">Due today</span>
                <span class="dh-title">{t.title}</span>
                <span class="dh-sub">{t.when}</span>
              </button>
            </li>
          ))}
        </ul>
      );
    case "mug":
      return (
        <button type="button" class="dh-thing dh-mug" data-why={o.why} aria-label={label} onClick={(e) => press(o, column, e.currentTarget)}>
          <span class="dh-mug-art" aria-hidden="true"><i class="dh-steam" /><i class="dh-steam" /><i class="dh-cup" /></span>
          <span class="dh-kicker">Break</span>
          <span class="dh-sub">{o.why === "focus" ? `after ${lengthWords(o.minutes)} of focus` : `after ${lengthWords(o.minutes)}`}</span>
        </button>
      );
    case "note":
      return (
        <div class="dh-note" data-next={o.thing.kind}>
          <button type="button" class="dh-thing dh-note-main" aria-label={label} title={o.thing.because} onClick={(e) => press(o, column, e.currentTarget)}>
            <span class="dh-kicker">The next thing</span>
            <span class="dh-title">{o.thing.title}</span>
            <span class="dh-sub">{doWords(o.thing)}</span>
          </button>
          <Button size="sm" kind="ghost" onClick={(e) => { const target = e.currentTarget; const desk = target instanceof HTMLElement ? target.closest<HTMLElement>(".dh-room") : null; notNowNextThing(o.thing); keepFocus(desk); }}>Not now</Button>
        </div>
      );
    case "event":
      return (
        <button type="button" class="dh-thing dh-card" data-private={o.private ? "" : undefined} aria-label={label} onClick={(e) => press(o, column, e.currentTarget)}>
          <span class="dh-kicker">Next today</span>
          <span class="dh-title">{o.title}</span>
          <span class="dh-sub">{o.when}</span>
        </button>
      );
    case "stone":
      return (
        <button type="button" class="dh-thing dh-stone" aria-label={label} onClick={(e) => press(o, column, e.currentTarget)}>
          <span class="dh-kicker">Kept</span>
          <span class="dh-title">{o.title}</span>
          <span class="dh-sub">{o.app}</span>
        </button>
      );
    case "calendar":
      return (
        <button type="button" class="dh-thing dh-cal" aria-label={label} onClick={(e) => press(o, column, e.currentTarget)}>
          <span class="dh-kicker">{o.day}</span>
          <span class="dh-title">{o.season}</span>
        </button>
      );
    case "laptop":
      return (
        <button type="button" class="dh-thing dh-laptop" data-rim={o.rim} aria-label={label} onClick={(e) => press(o, column, e.currentTarget)}>
          <span class="dh-screen"><Icon name={RIM_ICON[o.rim]} size={12} /><span class="dh-title">{o.app}</span></span>
          <span class="dh-sub">{RIM_WORD[o.rim]}</span>
        </button>
      );
  }
}

/** If Presenting removes the keyboard's desk object, the launchers in that same pane remain usable. */
function DeskObjects({ objects, column }: { objects: readonly DeskObject[]; column: number }) {
  const ref = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => () => {
    // Inspect focus while the objects are still attached, then yield to any newer focus.
    const list = ref.current;
    if (!presenting.peek() || !list?.contains(list.ownerDocument.activeElement)) return;
    keepFocus(list.closest<HTMLElement>(".dh-room"), () => presenting.peek());
  }, []);
  return (
    <ul class="dh-objects" ref={ref}>
      {objects.map((o) => <li key={o.kind}><Thing o={o} column={column} /></li>)}
    </ul>
  );
}

/**
 * The scene around the start page's own content (`children`, kept on the wall), for the empty pane in `column`. With the
 * lab off it is only the children.
 */
export function DeskHour({ column, children }: { column: number; children: ComponentChildren }) {
  const s = deskScene.value;
  if (!s) return <>{children}</>;
  const vars = { "--dh-x": String(s.light.x), "--dh-y": String(s.light.y), "--dh-sx": String(s.still.x), "--dh-sy": String(s.still.y) };
  return (
    <div class="dh-room" data-phase={s.phase} data-body={s.light.body} data-still-body={s.still.body} style={vars}>
      <Backdrop />
      <div class="dh-wall">{children}</div>
      <section class="dh-desk" aria-label={s.sentence}>
        <p class="dh-caption">{PHASE_WORDS[s.phase]} · {s.time}</p>
        {s.objects.length > 0 && <DeskObjects objects={s.objects} column={column} />}
      </section>
    </div>
  );
}
