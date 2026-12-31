// The events of a calendar file, to choose from before any of them is added.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, SearchField, useFieldId } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CalendarRead } from "./calendarRead";
import { dayFrom, fold, MANY, newCountdown, sameKey, type Fields, type Row } from "./core";
import { localDay, plural } from "./days";
import { preview } from "./preview";
import { explain } from "./useCountdowns";

export interface Brought extends CalendarRead { name: string }
/** Up to this many are all wanted, most likely; of a whole calendar only a few are. */
const TICKED = 12;
const SEARCH_FROM = 8, SHOWN = 100;

export function CalendarForm({ file, rows, onSave, onClose }: { file: Brought; /** What is counted already. */ rows: readonly Row[]; onSave: (all: Fields[]) => Promise<void>; onClose: () => void }) {
  const all = useMemo(() => {
    const today = localDay(Date.now()), there = new Set(rows.map((r) => sameKey({ ...r, v: 1 }, today)));
    return file.found.flatMap((f, at) => {
      let key: string, day: string;
      try { const c = newCountdown("new", f.fields, today); key = sameKey(c, today); day = dayFrom(c, today); } catch { return []; }
      const had = there.has(key);
      // Twice in the file is once here.
      if (!had) there.add(key); else if (!rows.some((r) => sameKey({ ...r, v: 1 }, today) === key)) return [];
      return [{ at, day, had, fields: f.fields, next: f.next, over: !f.fields.yearly && !f.fields.every && f.fields.date < today, words: fold(`${f.fields.name}\n${f.fields.note ?? ""}`) }];
    }).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.at - b.at)); // by the day each comes next, as in the list
  }, [file]);
  const coming = all.filter((x) => !x.over), over = all.length - coming.length, free = coming.filter((x) => !x.had);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(() => new Set(free.length <= TICKED ? free.map((x) => x.at) : [])), [first] = useState(chosen);
  const [past, setPast] = useState(!coming.length), [query, setQuery] = useState(""), [most, setMost] = useState(SHOWN);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), errorId = useFieldId("cd-error");
  // The list can be long, and what is wrong stands below it: it is brought into sight each time Add is pressed.
  const wrong = useRef<HTMLDivElement>(null), [fails, setFails] = useState(0), fail = (said: string) => { setError(said); setFails((k) => k + 1); };
  useEffect(() => { if (fails) wrong.current?.scrollIntoView?.({ block: "nearest" }); }, [fails]);
  const list = past ? all : coming, want = fold(query).split(/\s+/).filter(Boolean), fits = want.length ? list.filter((x) => want.every((w) => x.words.includes(w))) : list, open = fits.filter((x) => !x.had);
  const n = all.filter((x) => chosen.has(x.at)).length, every = open.length > 0 && open.every((x) => chosen.has(x.at));
  const pick = (ats: readonly number[], on: boolean) => { setError(""); setChosen((was) => { const now = new Set(was); for (const at of ats) if (on) now.add(at); else now.delete(at); return now; }); };
  async function save() {
    if (busy) return;
    if (!n) { fail(all.every((x) => x.had) ? "All of these are in your list already." : "Choose at least one."); return; }
    if (n > MANY) { fail(`Up to ${MANY} go in at once, and ${n} are chosen. Choose fewer, then bring the file in again for the rest.`); return; }
    setBusy(true); setError("");
    try { await onSave(all.filter((x) => chosen.has(x.at)).map((x) => x.fields)); } catch (e) { fail(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Add from a calendar file" sub={`${file.name} · ${plural(all.length, "event")}`} width={480} typed={chosen !== first} onClose={onClose} footer={<>
      <Button onClick={onClose}>Cancel</Button>
      <BusyButton kind="primary" busy={busy} busyLabel="Adding…" onClick={() => void save()}>{n ? `Add ${plural(n, "countdown")}` : "Add"}</BusyButton>
    </>}>
      <div class="cd-form">
        {list.length > SEARCH_FROM && <SearchField label="Search these events" placeholder="Search" value={query} onInput={(q) => { setQuery(q); setMost(SHOWN); }} />}
        <p class="sr-only" role="status">{!want.length ? "" : fits.length ? `${plural(fits.length, "event")} found` : "Nothing here fits."}</p>
        {open.length > 1 && <div><Button size="sm" onClick={() => pick(open.map((x) => x.at), !every)}>{every ? "Choose none" : want.length ? `Choose these ${open.length}` : `Choose all ${open.length}`}</Button></div>}
        {fits.length > 0 ? <ul class="cd-pasted" aria-label="Events in the file">{fits.slice(0, most).map((x) => (
          <li key={x.at}><Checkbox checked={!x.had && chosen.has(x.at)} disabled={x.had} onChange={(on) => pick([x.at], on)} label={x.fields.name} sub={x.had ? "In your list already" : `${preview(x.fields)}${x.next ? " · only the next time" : ""}`} /></li>
        ))}</ul> : <p class="muted">Nothing here fits.</p>}
        {fits.length > most && <div><Button size="sm" onClick={() => setMost(most + SHOWN)}>{`Show ${Math.min(SHOWN, fits.length - most)} more of ${fits.length - most}`}</Button></div>}
        {over > 0 && coming.length > 0 && <Checkbox checked={past} onChange={(on) => { setPast(on); if (!on) pick(all.filter((x) => x.over).map((x) => x.at), false); }} label={`Show ${over} that ${over === 1 ? "has" : "have"} passed too`} sub="One that you add counts up from its day" />}
        {file.left > 0 && <p class="muted">{`${plural(file.left, "event")} left out: over, cancelled, or without a name or day.`}</p>}
        {error && <div ref={wrong}><ErrorNote id={errorId} error={error} /></div>}
      </div>
    </Dialog>
  );
}
