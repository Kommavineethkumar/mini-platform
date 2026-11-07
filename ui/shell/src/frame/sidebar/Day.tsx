// Day layout (direction 06): today on a time spine with a red Now line; earlier hours folded into one row; snoozed
// entries under "Later" (Tonight / Tomorrow / Mon 9:00); a footnote about nightly filing.
import { buildDay, keyOf, type SbEntry } from "../../state/sidebarModel";
import { entries, folded, now, toggleFold } from "../../state/sidebar";
import { EntryIcon, EntryRow, Moon, type MenuAt } from "./rows";

export function DayHeader() {
  const d = buildDay([], now.value);
  return (
    <div class="sb-dayh">
      <div class="d1">{d.title}</div>
      <div class="d2">{d.date}</div>
    </div>
  );
}

const row = (e: SbEntry, onMenu: (m: MenuAt) => void, dim?: boolean) => <EntryRow key={keyOf(e)} node={{ entry: e, children: [] }} onMenu={onMenu} snooze dim={dim} />;

export function DayList({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  const d = buildDay(entries.value, now.value);
  const foldOpen = !folded.value.has("day:folded");
  const empty = !d.folded && !d.slots.length && !d.current.length;
  return (
    <>
      {d.folded && (
        <div class="sb-slot">
          <div class="tm">{d.folded.time}</div>
          <div class="bd">
            <div class="sb-item">
              <button type="button" class="sb-r" aria-expanded={foldOpen} onClick={() => toggleFold("day:folded")} aria-label={`${d.folded.label}, ${d.folded.entries.length} items`}>
                <span class="sb-fstack">{d.folded.entries.slice(0, 3).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>
                <span class="t" style={{ color: "var(--sb-label2)" }}>{d.folded.label}</span>
                <span class="sb-right"><span class="sb-meta num">{d.folded.entries.length} {d.folded.entries.every((e) => e.kind === "tab") ? (d.folded.entries.length === 1 ? "tab" : "tabs") : (d.folded.entries.length === 1 ? "item" : "items")}</span></span>
              </button>
            </div>
            {foldOpen && d.folded.entries.map((e) => row(e, onMenu, true))}
          </div>
        </div>
      )}
      {d.slots.map((s) => (
        <div class="sb-slot" key={s.hour}>
          <div class="tm">{s.label}</div>
          <div class="bd">{s.entries.map((e) => row(e, onMenu))}</div>
        </div>
      ))}
      <div class="sb-now" role="img" aria-label={`Now, ${d.now.label}`}>
        <div class="tm">{d.now.label}</div>
        <div class="ln" />
      </div>
      {d.current.length > 0 && (
        <div class="sb-slot">
          <div class="tm" />
          <div class="bd">{d.current.map((e) => row(e, onMenu))}</div>
        </div>
      )}
      {empty && <div class="sb-empty">Nothing yet today. What you open shows up here, by the hour.</div>}
      {d.later.length > 0 && (
        <>
          <div class="sb-secrow"><div class="sb-sechead static"><Moon size={13} /><span class="grow" style={{ marginLeft: 3 }}>Later</span><span class="sb-meta num">{d.later.length}</span></div></div>
          {d.later.map((l) => <EntryRow key={keyOf(l.entry)} node={{ entry: l.entry, children: [] }} onMenu={onMenu} dim meta={<span class="sb-meta hx">{l.label}</span>} />)}
        </>
      )}
      <div class="sb-dusk"><Moon size={13} /><span>At 2 AM, today is filed into History. Tomorrow starts with just your pins and what you snoozed.</span></div>
    </>
  );
}
