// Seasons (start.html#seasons): the editor. Name a few seasons of your week; each brings a room, the rooms at the top of
// the Rooms list, a start page and Do Not Disturb, and has a schedule. Opened from the season chip, Settings › General and
// the palette. Behind the Seasons lab (Settings › Labs). Everything here is kept on this device.
import { useEffect, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Empty, Field, Icon, IconButton, PageHead, Select, Toggle } from "@mini/kit";
import { labSeasons } from "../../state/labSignals";
import { rooms as roomList } from "../../state/roomsStore";
import { DAY_MIN, MAX_SEASONS, MAX_SLOTS, WEEKDAYS, WEEKDAYS_SHORT, clockValue, parseClock, scheduleText, type Season, type SeasonSlot } from "../../state/seasons";
import {
  WORDS, activeSeason, addSeasonFromNow, addStarterSeasons, backTo, brings, deleteSeason, goBackSeason, moveSeasonBy, seasonOffer, seasonWhyNow, seasonsState,
  setSeasonsAsk, turnOnSeason, updateSeason, wireSeasons,
} from "../../state/seasonsStore";
import { startOptions } from "../../state/startPage";
import { activeWorkspaceId, launchable } from "../../state/store";
import { Body, Page } from "../common/ui";
import { MoreOptions } from "../settings/SettingsUi";
import type { PageProps } from "../common/shell";
import "./seasons.css";

/** Monday first, the way a week is usually read. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

export function SeasonsPage(props: PageProps) {
  useEffect(() => { if (labSeasons.value) wireSeasons(); }, [labSeasons.value]);
  if (!labSeasons.value) {
    return (
      <Page><Body max={760}>
        <PageHead icon="cal" title="Seasons" />
        <Empty level={2} icon="cal" title="Seasons is a lab" sub="Turn it on in Settings › Advanced › Labs, to name a few seasons of your week and let Mini change between them."
          action={<Button onClick={() => props.navigate("settings", { section: "labs" })}>Open Labs</Button>} />
      </Body></Page>
    );
  }
  const st = seasonsState.value;
  const why = seasonWhyNow.value;
  const back = backTo.value;
  const offer = seasonOffer.value;
  const full = st.seasons.length >= MAX_SEASONS;
  return (
    <Page><Body max={860}>
      <PageHead icon="cal" title="Seasons" sub="A few modes of your week. Each brings its own room, the rooms at the top of your list, a start page and how quiet Mini is. Mini changes season on your schedule or when you say. Everything here stays on this device." />
      <div class="ss-now" role="status" aria-live="polite">
        <span class="ss-now-t"><b>{why.title}.</b> {why.because}</span>
        <span class="ss-now-acts">
          {offer && <Button size="sm" kind="primary" onClick={() => void turnOnSeason(offer.season.id, "schedule")}>Change to {offer.season.name}</Button>}
          {back !== undefined && <Button size="sm" kind="ghost" icon="undo" onClick={() => void goBackSeason()}>Go back to {back ? back.name : "no season"}</Button>}
        </span>
      </div>
      <div class="ss-ask">
        <Toggle label="Change season on schedule without asking" on={!st.ask} onChange={(v) => setSeasonsAsk(!v)} />
        <span class="ss-ask-t">
          <b>Change season on schedule without asking</b>
          <span>{st.ask ? "Off: when a season's time comes, Mini offers it and changes only when you press Change." : "On: Mini changes season when its time comes and says so, with Go back."} A season you choose by hand stays until the schedule's next change.</span>
        </span>
      </div>
      {st.seasons.length === 0 ? (
        <Empty icon="cal" title="No seasons yet" sub="Start with Work on weekdays and Weekend from Friday evening, or make one from what is on screen now: the room you are in, the rooms at the top of your list and Do Not Disturb as it is."
          action={<span class="ss-start"><Button kind="primary" onClick={() => addStarterSeasons()}>Start with Work and Weekend</Button><Button onClick={() => addSeasonFromNow()}>New season from now</Button></span>} />
      ) : (
        <>
          <p class="ss-fine"><Icon name="info" size={13} /> Where two seasons' times overlap, the one higher in the list wins.</p>
          <ol class="ss-list">
            {st.seasons.map((s, i) => <SeasonEditor key={s.id} s={s} index={i} count={st.seasons.length} on={activeSeason.value?.id === s.id} />)}
          </ol>
          <div class="ss-foot">
            <Button icon="plus" disabled={full} onClick={() => addSeasonFromNow()}>New season from now</Button>
            {full && <span class="ss-fine">Mini keeps {MAX_SEASONS} seasons. Delete one to add another.</span>}
          </div>
        </>
      )}
    </Body></Page>
  );
}

function SeasonEditor({ s, index, count, on }: { s: Season; index: number; count: number; on: boolean }) {
  const [name, setName] = useState(s.name);
  useEffect(() => setName(s.name), [s.name]);
  const ws = activeWorkspaceId.value;
  const here = s.workspace === ws;
  const rooms = roomList.value;
  const starts = startOptions(launchable.value.map((a) => ({ id: a.id, name: a.manifest.name })));
  const titleId = `ss-${s.id}`;
  const pins = s.pins ?? [];
  const togglePin = (id: string) => updateSeason(s.id, { pins: pins.includes(id) ? pins.filter((x) => x !== id) : [...pins, id] });
  const setSlot = (i: number, slot: SeasonSlot | null) => {
    const slots = [...s.slots];
    if (slot) slots[i] = slot; else slots.splice(i, 1);
    updateSeason(s.id, { slots });
  };
  return (
    <li class="ss-season" data-on={on ? "" : undefined} aria-labelledby={titleId} data-rest-scope="">
      <div class="ss-head">
        <h3 class="ss-name" id={titleId}>{s.name}</h3>
        {on ? <span class="ss-badge">On now</span> : <Button size="sm" onClick={() => void turnOnSeason(s.id, "hand")}>Turn on now</Button>}
        {/* Order and Delete rest until the season is hovered or focused (frame/quiet.css); they stay in the tab order. */}
        <span class="ss-head-acts" data-rest="hover">
          <IconButton icon="up" size={14} label={`Move ${s.name} up`} disabled={index === 0} onClick={() => moveSeasonBy(s.id, -1)} />
          <IconButton icon="down" size={14} label={`Move ${s.name} down`} disabled={index === count - 1} onClick={() => moveSeasonBy(s.id, 1)} />
          <IconButton icon="trash" size={14} label={`Delete ${s.name}`} onClick={() => deleteSeason(s.id)} />
        </span>
      </div>
      <div class="ss-grid">
        <Field label="Name" value={name} onInput={(v) => { setName(v); if (v.trim()) updateSeason(s.id, { name: v }); }} width="100%" />
        {here ? (
          <Select label="Room it opens" value={s.room && rooms.some((r) => r.id === s.room) ? s.room : ""} width="100%"
            options={[{ value: "", label: "Leave the panes as they are" }, ...rooms.map((r) => ({ value: r.id, label: r.name }))]}
            onChange={(v) => updateSeason(s.id, { room: v || null })} hint={rooms.length ? undefined : "Save a room in the sidebar's Rooms first."} />
        ) : (
          <div class="ss-other">
            <span>This season's rooms are in another workspace.</span>
            <Button size="sm" onClick={() => updateSeason(s.id, { workspace: ws, room: null, pins: null })}>Use this workspace's rooms</Button>
          </div>
        )}
        <Select label="Start page" value={s.start && starts.some((o) => o.value === s.start) ? s.start : ""} width="100%"
          options={[{ value: "", label: "Leave it as it is" }, ...starts]} onChange={(v) => updateSeason(s.id, { start: v || null })}
          hint="What Mini opens when it starts, while this season is on. Not changed where your organisation sets it." />
      </div>
      <fieldset class="ss-sched">
        <legend>Schedule: {scheduleText(s, WORDS.clock)}</legend>
        {s.slots.map((slot, i) => <SlotRow key={i} slot={slot} name={s.name} onChange={(x) => setSlot(i, x)} />)}
        <Button size="sm" kind="ghost" icon="plus" disabled={s.slots.length >= MAX_SLOTS} onClick={() => updateSeason(s.id, { slots: [...s.slots, { days: [1, 2, 3, 4, 5], from: 9 * 60, to: 17 * 60 }] })}>Add a time</Button>
      </fieldset>
      {/* Rooms at the top and Do Not Disturb wait under one fold, which opens by itself when either is set. "What it brings"
          below says in words what the season does either way. */}
      <MoreOptions name={`season-${s.id}`} open={s.pins !== null || s.quiet}>
        <div class="ss-more">
          {here && (
            <div class="ss-row">
              <Toggle label={`Keep ${s.name}'s own rooms at the top of Rooms`} on={s.pins !== null} onChange={(v) => updateSeason(s.id, { pins: v ? pins : null })} />
              <div class="ss-row-t">
                <b>Rooms at the top of the list</b>
                {s.pins === null ? <span>Off: the Rooms list stays as you arranged it.</span> : rooms.length ? (
                  <ChipGroup label={`Rooms ${s.name} puts at the top`}>
                    {rooms.map((r) => <Chip key={r.id} pressed={pins.includes(r.id)} onClick={() => togglePin(r.id)}>{r.name}</Chip>)}
                  </ChipGroup>
                ) : <span>No rooms here yet.</span>}
              </div>
            </div>
          )}
          <div class="ss-row">
            <Toggle label={`Do Not Disturb while ${s.name} is on`} on={s.quiet} onChange={(v) => updateSeason(s.id, { quiet: v })} />
            <div class="ss-row-t">
              <b>Do Not Disturb while it is on</b>
              <span>Only urgent alerts come through. Mini turns it off again when this season ends, unless you turned it on yourself.</span>
            </div>
          </div>
        </div>
      </MoreOptions>
      <ul class="ss-brings" aria-label={`What ${s.name} brings`}>{brings(s).map((b) => <li key={b}>{b}</li>)}</ul>
    </li>
  );
}

/** One time on the schedule: weekdays, from, to. A change that would leave no day, or the same from and to, is not made. */
function SlotRow({ slot, name, onChange }: { slot: SeasonSlot; name: string; onChange: (s: SeasonSlot | null) => void }) {
  const set = (patch: Partial<SeasonSlot>) => {
    const next = { ...slot, ...patch };
    if (next.days.length && next.from !== next.to) onChange(next);
  };
  return (
    <div class="ss-slot">
      <ChipGroup label={`Days for ${name}`}>
        {WEEK.map((d) => {
          const has = slot.days.includes(d);
          return <Chip key={d} size="sm" pressed={has} label={WEEKDAYS[d]} disabled={has && slot.days.length === 1} onClick={() => set({ days: has ? slot.days.filter((x) => x !== d) : [...slot.days, d].sort((a, b) => a - b) })}>{WEEKDAYS_SHORT[d]}</Chip>;
        })}
      </ChipGroup>
      <span class="ss-times">
        <Field ariaLabel={`${name} from`} type="time" value={clockValue(slot.from)} width={120} onInput={(v) => { const m = parseClock(v); if (m !== null && m < DAY_MIN) set({ from: m }); }} />
        <span aria-hidden="true">to</span>
        <Field ariaLabel={`${name} until`} type="time" value={clockValue(slot.to)} width={120} onInput={(v) => { const m = v === "00:00" ? DAY_MIN : parseClock(v); if (m !== null && m > 0) set({ to: m }); }} />
        <IconButton icon="x" size={14} label={`Remove this time from ${name}`} onClick={() => onChange(null)} />
      </span>
    </div>
  );
}
