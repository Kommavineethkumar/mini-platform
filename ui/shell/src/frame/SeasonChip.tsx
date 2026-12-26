// Seasons (labs.seasons): the chip in the top bar that always says which season is on, with why behind it. Its menu
// changes season by hand, takes or leaves the schedule's offer, goes back one step, and opens the editor. The name always
// shows: colour is never the only cue. Nothing changes until a press.
import { useState } from "preact/hooks";
import { Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { labSeasons } from "../state/labs";
import { offerWords, scheduleText } from "../state/seasons";
import { chipSeasonOffer } from "../state/nextThingStore";
import { WORDS, activeSeason, backTo, goBackSeason, notNowSeason, seasonOffer, seasonWhyNow, seasonsClock, seasonsState, turnOnSeason } from "../state/seasonsStore";
import { openCore } from "../state/store";
import "./seasons.css";

export function SeasonChip() {
  // When the chip disappears, its menu and anchor belong to that retired visit.
  if (!labSeasons.value || !seasonsState.value.seasons.length) return null;
  return <AvailableSeasonChip />;
}

function AvailableSeasonChip() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const st = seasonsState.value;
  const season = activeSeason.value;
  const offer = seasonOffer.value;
  const said = chipSeasonOffer.value; // on the chip itself: never beside another suggestion on the start page
  const why = seasonWhyNow.value;
  const back = backTo.value;
  const label = season ? season.name : "No season";
  const close = () => setAt(null);
  const offerSaid = offer ? offerWords(offer, seasonsClock.value, WORDS) : null;
  return (
    <>
      <button type="button" class="tb-chip tb-season-chip nodrag" data-testid="season-chip" data-offer={said ? "" : undefined} aria-haspopup="menu" aria-expanded={at ? "true" : "false"}
        title={`${why.title}. ${why.because}${said && offerSaid ? ` ${offerSaid.because}` : ""}`} aria-label={`Season: ${label}. ${why.because}${said ? ` Mini offers ${said.season.name}.` : ""}`}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: r.right - 300, y: r.bottom + 6 }); }}>
        <Icon name="cal" size={12} /><span class="t">{label}</span>{said && <span class="tb-season-next" aria-hidden="true">· {said.season.name}?</span>}
      </button>
      {at && (
        <Popover x={at.x} y={at.y} width={300} onClose={close} label="Seasons">
          <div class="season-pop-head">
            <b>{why.title}</b>
            <span>{why.because}</span>
          </div>
          {offer && offerSaid && (
            <>
              <div class="season-pop-offer">{offerSaid.because}</div>
              <MenuItem icon="check" onClick={() => { close(); void turnOnSeason(offer.season.id, "schedule"); }}>Change to {offer.season.name}</MenuItem>
              <MenuItem icon="x" onClick={() => { close(); notNowSeason(offer); }}>Not now</MenuItem>
            </>
          )}
          <MenuSep />
          {st.seasons.map((s) => (
            <MenuItem key={s.id} icon="cal" check={season?.id === s.id} sub={scheduleText(s, WORDS.clock)} onClick={() => { close(); if (season?.id !== s.id) void turnOnSeason(s.id, "hand"); }}>{s.name}</MenuItem>
          ))}
          {back !== undefined && (
            <>
              <MenuSep />
              <MenuItem icon="undo" sub="Puts back what the last change changed" onClick={() => { close(); void goBackSeason(); }}>Go back to {back ? back.name : "no season"}</MenuItem>
            </>
          )}
          <MenuSep />
          <MenuItem icon="gear" onClick={() => { close(); openCore("seasons"); }}>Edit seasons…</MenuItem>
        </Popover>
      )}
    </>
  );
}
