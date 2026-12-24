// Day layout (direction 06): today on a time spine with a red Now line; earlier hours folded into one row; snoozed
// entries under "Later" (Tonight / Tomorrow / Mon 9:00).
import { buildDay, keyOf, type SbEntry } from "../../state/sidebarModel";
import { closedRows, sidebarLayoutEntries as entries, folded, now, toggleFold } from "../../state/sidebar";
import { closedToday } from "../../state/sidebarHistory";
import { EntryIcon, EntryRow, MoreItems, Moon, type MenuAt } from "./rows";
import { ClosedToday } from "./ClosedTabs";

export function DayHeader() {
  const d = buildDay([], now.value);
  return (
    <div class="sb-dayh">
      <div class="d1">{d.title}</div>
      <div class="d2">{d.date}</div>
    </div>
  );
}

const row = (e: SbEntry, onMenu: (m: MenuAt) => void, dim?: boolean, sibs = "day") => <EntryRow key={keyOf(e)} node={{ entry: e, children: [] }} onMenu={onMenu} snooze dim={dim} sibs={sibs} />;

export function DayList({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  const d = buildDay(entries.value, now.value);
  // TAB-33: today's closed tabs fold in with the earlier hours, after them; a click reopens one.
  const closed = closedToday(closedRows.value, now.value);
  const fold = d.folded ?? (closed.length ? { label: "Earlier today", time: "", entries: [] as SbEntry[] } : null);
  const foldOpen = !folded.value.has("day:folded");
  const empty = !fold && !d.slots.length && !d.current.length && !d.more.length;
  const n = fold ? fold.entries.length : 0;
  const noun = fold?.entries.every((e) => e.kind === "tab") ? (n === 1 ? "tab" : "tabs") : (n === 1 ? "item" : "items");
  const shut = closed.length ? `${closed.length} closed` : "";
  const count = [n ? `${n} ${noun}` : "", shut].filter(Boolean).join(", ");
  const said = [n ? `${n} items` : "", shut].filter(Boolean).join(", ");
  return (
    <>
      {fold && (
        <div class="sb-slot">
          <div class="tm">{fold.time}</div>
          <div class="bd">
            <div class="sb-item">
              <button type="button" class="sb-r" aria-expanded={foldOpen} onClick={() => toggleFold("day:folded")} aria-label={`${fold.label}, ${said}`}>
                <span class="sb-fstack">{[...fold.entries, ...closed].slice(0, 3).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>
                <span class="t" style={{ color: "var(--sb-label2)" }}>{fold.label}</span>
                <span class="sb-right"><span class="sb-meta num">{count}</span></span>
              </button>
            </div>
            {foldOpen && fold.entries.map((e) => row(e, onMenu, true, "day:folded"))}
            {foldOpen && <ClosedToday list={closed} />}
          </div>
        </div>
      )}
      {d.slots.map((s) => (
        <div class="sb-slot" key={s.hour}>
          <div class="tm">{s.label}</div>
          <div class="bd">{s.entries.map((e) => row(e, onMenu, false, `day:${s.hour}`))}</div>
        </div>
      ))}
      <div class="sb-now" role="img" aria-label={`Now, ${d.now.label}`}>
        <div class="tm">{d.now.label}</div>
        <div class="ln" />
      </div>
      {d.current.length > 0 && (
        <div class="sb-slot">
          <div class="tm" />
          <div class="bd">{d.current.map((e) => row(e, onMenu, false, "day:now"))}</div>
        </div>
      )}
      <MoreItems count={d.more.length}>{() => d.more.map((e) => row(e, onMenu, true, "day:more"))}</MoreItems>
      {empty && <div class="sb-empty">Nothing yet today. What you open shows up here, by the hour.</div>}
      {d.later.length > 0 && (
        <>
          <div class="sb-secrow"><div class="sb-sechead static"><Moon size={13} /><span class="grow" style={{ marginLeft: 3 }}>Later</span><span class="sb-meta num">{d.later.length}</span></div></div>
          {d.later.map((l) => <EntryRow key={keyOf(l.entry)} node={{ entry: l.entry, children: [] }} onMenu={onMenu} dim sibs="later" metaLabel={`Snoozed until ${l.label}`} meta={<span class="sb-meta hx">{l.label}</span>} />)}
        </>
      )}

    </>
  );
}
