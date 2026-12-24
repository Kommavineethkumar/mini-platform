// Journal layout (docs/design/mini-vision/sidebar.html#journal, a lab): the sidebar as a short diary of your day, drafted
// on this device from rooms, titles and times. Every entry is a control: Reopen, Redo, Into a note, Keep, Not this.
// Drafts are dashed and dissolve at midnight; kept lines are solid and stay their time on the ladder. Private windows
// leave a gap, never a line. As it was shows, before anything happens, a plain line saying what would open and what cannot
// be restored; only its own button reopens the desk as it was (one undo step). The model is state/journal.ts, the store
// state/journalStore.ts. Styles: journal.css.
import "./journal.css";
import { useEffect, useState } from "preact/hooks";
import { Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { KEEP_LADDER, everythingRows, splitByDay, startOfDay, type AsItWasPlan, type EverythingRow, type JournalEntry, type JournalPane, type KeepDays } from "../../state/journal";
import {
  asItWasFor, daysWord, deviceWord, draftAgainAbout, entryIntoNote, forgetJournal, journal, journalLit, journalPrefs, keepJournalEntry, notThisEntry, openJournalPane, redoEntry, reopenAsItWas, reopenEntry,
  setKeepMyEntries, setKeptFor, tidyJournal,
} from "../../state/journalStore";
import { addressLabel } from "../../state/deskTape";
import { openUrl } from "../../state/openUrl";
import { BROWSER_APP } from "../../state/labs";
import { openCore } from "../../state/store";

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
/** "11:25", or "Mon 11:25" for a kept line from another day. */
function timeLabel(t: number, now: number): string {
  if (t >= startOfDay(now)) return clock(t);
  return `${new Date(t).toLocaleDateString([], { weekday: "short" })} ${clock(t)}`;
}

export function JournalList() {
  const s = journal.value;
  const prefs = journalPrefs.value;
  const lit = journalLit.value;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // Everything (flow TAB-20): every tab and note in the entries as plain rows instead of the diary. Per sidebar, not stored.
  const [every, setEvery] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // Look again every minute, so drafts go at midnight even with the sidebar open and nothing else changing.
  useEffect(() => {
    tidyJournal();
    const t = setInterval(() => { setNow(Date.now()); tidyJournal(); }, 60_000);
    return () => clearInterval(t);
  }, []);
  const { today, earlier } = splitByDay(s.entries, now);
  const empty = !s.entries.some((e) => e.kind !== "gap");
  const where = deviceWord();

  return (
    <div class="jr-body">
      <header class="jr-head">
        <span class="jr-title">Mini · Journal</span>
        <span class="jr-pill"><Icon name="lock" size={10} />{where === "this Mac" ? "This Mac only" : "This computer only"}</span>
        <span class="grow" />
        <button type="button" class="jr-ib" aria-haspopup="menu" aria-expanded={!!menu} aria-label="Journal options" title="Journal options"
          onClick={(ev) => { const r = (ev.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 250), y: r.bottom + 4 }); }}>
          <Icon name="more" size={14} />
        </button>
      </header>
      <div class="jr-ctl">
        <button type="button" class="jr-tgl" aria-pressed={prefs.keepAll} onClick={() => setKeepMyEntries(!prefs.keepAll)}>
          <Icon name="check" size={11} />Keep my entries
        </button>
        <label class="jr-ret">Kept entries last
          <select value={String(prefs.keepFor)} onChange={(ev) => setKeptFor(Number((ev.currentTarget as HTMLSelectElement).value) as KeepDays)}>
            {KEEP_LADDER.map((d) => <option key={d} value={String(d)}>{daysWord(d)}</option>)}
          </select>
        </label>
        <button type="button" class="jr-tgl" aria-pressed={every} onClick={() => setEvery(!every)}
          title="Every tab and note in your entries as plain rows">
          <Icon name="list" size={11} />Everything
        </button>
      </div>

      {empty ? (
        <p class="jr-empty" role="status">Nothing is kept yet. Drafts are deleted at midnight.</p>
      ) : every ? (
        <Everything rows={everythingRows(s.entries)} now={now} />
      ) : (
        <>
          {today.length > 0 && <ol class="jr-list" aria-label="Today">{today.map((e) => <Entry key={e.id} e={e} now={now} lit={lit === e.id} keepFor={prefs.keepFor} />)}</ol>}
          {earlier.length > 0 && (
            <>
              <h3 class="jr-sec">Kept from earlier</h3>
              <ol class="jr-list" aria-label="Kept from earlier">{earlier.map((e) => <Entry key={e.id} e={e} now={now} lit={lit === e.id} keepFor={prefs.keepFor} />)}</ol>
            </>
          )}
        </>
      )}

      {s.quiet.length > 0 && (
        <section class="jr-quiet" aria-label="Not drafting about">
          <h3 class="jr-sec">Not drafting about</h3>
          {s.quiet.map((q) => (
            <div key={q.key} class="jr-rule">
              <span class="t">{q.name}</span>
              <button type="button" class="jr-b" onClick={() => draftAgainAbout(q.key)} aria-label={`Draft again about ${q.name}`}>Draft again</button>
            </div>
          ))}
        </section>
      )}

      <p class="jr-foot">Drafted from rooms, titles and times, never page text. Nothing leaves {where}, and nothing stays past tonight unless you keep it.</p>

      {menu && (
        <Popover x={menu.x} y={menu.y} width={250} onClose={() => setMenu(null)} label="Journal options">
          <MenuItem icon="gear" onClick={() => { setMenu(null); openCore("settings", "privacy"); }}>Journal settings…</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" danger onClick={() => { setMenu(null); forgetJournal(); }}>Delete the journal</MenuItem>
        </Popover>
      )}
    </div>
  );
}

function Chip({ p }: { p: JournalPane }) {
  const name = p.title || p.appName;
  return (
    <button type="button" class="jr-chip" title={p.address} onClick={() => { if (p.address) openUrl(p.address, p.app === BROWSER_APP ? p.app : undefined); }} aria-label={`Open ${name}`}>
      <span class="t">{name}</span>
    </button>
  );
}

function Entry({ e, now, lit, keepFor }: { e: JournalEntry; now: number; lit: boolean; keepFor: KeepDays }) {
  const t = timeLabel(e.at, now);
  if (e.kind === "gap") {
    return (
      <li class="jr-e gap">
        <span class="jr-t" aria-hidden="true" />
        <p>Private window. Nothing recorded, nothing drafted.</p>
      </li>
    );
  }
  const kept = e.state === "kept";
  const links = e.panes.filter((p) => p.address);
  const label = `Entry at ${clock(e.at)}`;
  // As it was: the plain line first (read when pressed, so it says what the screen and rooms are now); the reopen only on its button.
  const [asking, setAsking] = useState<AsItWasPlan | null>(null);
  return (
    <li class={`jr-e ${kept ? "kept" : "draft"}${lit ? " lit" : ""}`} data-entry={e.id}>
      <span class="jr-t">{t}</span>
      <div class="jr-x">
        <p>{e.sentence}</p>
        {links.length > 0 && <div class="jr-chips">{links.map((p) => <Chip key={`${p.app}:${p.address}`} p={p} />)}</div>}
        <div class="jr-acts" role="group" aria-label={label}>
          <button type="button" class="jr-b" onClick={() => reopenEntry(e.id)} title={e.roomName ? `Put ${e.roomName} back` : "Put this arrangement back"}><Icon name="columns" size={11} />Reopen</button>
          <button type="button" class="jr-b" aria-expanded={!!asking} onClick={() => setAsking(asking ? null : asItWasFor(e.id))} title="See what would open as it was at this moment"><Icon name="history" size={11} />As it was</button>
          <button type="button" class="jr-b" onClick={() => redoEntry(e.id)} title="Repeat the step"><Icon name="refresh" size={11} />Redo</button>
          <button type="button" class="jr-b" onClick={() => void entryIntoNote(e.id)} title="Quote it with its links"><Icon name="note" size={11} />Into a note</button>
          {!kept && <button type="button" class="jr-b acc" onClick={() => keepJournalEntry(e.id)}>Keep</button>}
          <button type="button" class="jr-b" onClick={() => notThisEntry(e.id)} title={e.roomName ? `Remove, and stop drafting about ${e.roomName}` : "Remove, and stop drafting about this arrangement"}>Not this</button>
        </div>
        {asking && (
          // biome-ignore lint/a11y/useSemanticElements: a panel of the entry, not a form; a fieldset brings a form's box and disabled semantics
          <div class="jr-asit" role="group" aria-label={`Reopen the ${clock(e.at)} desk as it was`}>
            <p class="jr-asit-o">{asking.opens}</p>
            <p class="jr-asit-n"><span class="jr-asit-h">Not restored:</span> {asking.notRestored.join(" ")}</p>
            <div class="jr-asit-b">
              {asking.ok && <button type="button" class="jr-b acc" onClick={() => { setAsking(null); reopenAsItWas(e.id); }}>Reopen as it was</button>}
              <button type="button" class="jr-b" onClick={() => setAsking(null)}>{asking.ok ? "Not now" : "Close"}</button>
            </div>
          </div>
        )}
        <span class="jr-k">{kept ? `Kept on ${deviceWord()} · ${daysWord(e.keepFor ?? keepFor)}` : "Draft · deleted tonight unless kept"}</span>
      </div>
    </li>
  );
}

/** Everything: the tabs, pages and notes in the entries as plain rows, newest first; a press opens one. */
function Everything({ rows, now }: { rows: readonly EverythingRow[]; now: number }) {
  if (!rows.length) return <p class="jr-empty" role="status">No tabs or notes in your entries yet.</p>;
  return (
    <ul class="jr-all" aria-label="Everything in your entries, newest first">
      {rows.map(({ pane: p, at }) => {
        const name = p.title || (p.address ? addressLabel(p.address) : p.appName);
        return (
          <li key={`${p.app}:${p.address ?? ""}:${p.title}`}>
            <button type="button" class="jr-row" onClick={() => { openJournalPane(p); }} aria-label={`Open ${name}, ${p.appName}, ${timeLabel(at, now)}`}>
              <span class="t">{name}</span>
              <span class="m">{p.address && p.title ? addressLabel(p.address) : p.appName}</span>
              <span class="jr-t">{timeLabel(at, now)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
