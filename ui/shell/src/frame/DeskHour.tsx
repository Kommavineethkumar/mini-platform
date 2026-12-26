// The desk at this hour (labs.deskhour) on the home page (frame/Home.tsx): the light of the hour behind the top of the page,
// the sun or moon on its arc beside the greeting with the time, and the day's list. The light and the arc are decoration that
// follows this device's clock (state/deskHour.ts); the rows are real and each opens with one press (state/deskHourStore.ts).
// Reduced motion keeps the light at one place for the part of the day; increased contrast and forced colours leave the light out.
import { Icon, type IconName } from "@mini/kit";
import { ARC_PATH, objectLabel, objectWords, PHASE_WORDS, SKY_GROUND, SKY_H, SKY_W, type DeskObject } from "../state/deskHour";
import { deskScene, openDeskObject } from "../state/deskHourStore";
import { RIM_ICON } from "../state/rim";
import { HomeSection } from "./HomeSection";
import "./deskHour.css";

/** After a press that changed nothing on screen, keep the keyboard on the page, not on the body. */
const keepFocus = () => setTimeout(() => {
  if (document.activeElement && document.activeElement !== document.body) return;
  document.querySelector<HTMLElement>(".dh-list button, .slot-empty .home-app")?.focus();
}, 0);

const press = (o: DeskObject, column: number) => { void openDeskObject(o, column).then((went) => { if (!went || o.kind === "break") keepFocus(); }); };

/** A wash of the hour's colour at the top of the page, under everything. */
export function HourLight() {
  const s = deskScene.value;
  if (!s) return null;
  return <div class="dh-light" data-phase={s.phase} aria-hidden="true" style={{ "--dh-at": String(s.light.x / SKY_W), "--dh-still-at": String(s.still.x / SKY_W) }} />;
}

/** The sun by day, the moon by night, where it stands on its way across, with the time under it. */
export function HourArc() {
  const s = deskScene.value;
  if (!s) return null;
  const vars = { "--dh-x": String(s.light.x), "--dh-y": String(s.light.y), "--dh-sx": String(s.still.x), "--dh-sy": String(s.still.y) };
  return (
    <div class="dh-hour" data-phase={s.phase} data-body={s.light.body} data-still-body={s.still.body} style={vars}>
      <svg class="dh-arc" width={SKY_W} height={SKY_H} viewBox={`0 0 ${SKY_W} ${SKY_H}`} focusable="false" aria-hidden="true">
        <path class="dh-path" d={ARC_PATH} />
        <path class="dh-ground" d={`M0 ${SKY_GROUND}H${SKY_W}`} />
        <circle class="dh-body dh-sun" r="4.5" />
        <circle class="dh-body dh-moon" r="4" />
      </svg>
      <p class="dh-time">{PHASE_WORDS[s.phase]} · {s.time}</p>
    </div>
  );
}

const ICON: Record<Exclude<DeskObject["kind"], "event" | "pane">, IconName> = { break: "pause", stone: "bookmark", season: "cal" };
const keyOf = (o: DeskObject) => (o.kind === "event" ? `event/${o.eventId}` : o.kind);

/** The day's list. Not drawn when there is nothing on it. */
export function DeskToday({ column }: { column: number }) {
  const s = deskScene.value;
  if (!s?.objects.length) return null;
  return (
    <HomeSection title="Today" name="today">
      <ul class="home-list dh-list">
        {s.objects.map((o) => {
          const w = objectWords(o);
          return (
            <li key={keyOf(o)}>
              <button type="button" class="home-row" data-kind={o.kind} data-private={o.kind === "event" && o.private ? "" : undefined} data-state={o.kind === "pane" ? (o.rim === "needs" ? "needs" : "working") : undefined}
                aria-label={objectLabel(o)} onClick={() => press(o, column)}>
                {o.kind === "event" ? <span class="dh-when">{o.time}</span>
                  : <span class="home-row-icon"><Icon name={o.kind === "pane" ? RIM_ICON[o.rim] : ICON[o.kind]} size={18} /></span>}
                <span class="home-row-text">
                  <span class="home-row-title">{w.title}</span>
                  {w.sub && <span class="home-row-sub">{w.sub}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </HomeSection>
  );
}
