// Fill in hours from your day (Labs): one quiet line on Today, and the short list it opens. Nothing is added without the press at its end.
import { mini } from "@mini/sdk";
import { Button, Checkbox, IconButton, LinkButton, Segmented, useMakesRoom } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type ActAll, categories, categoryName, type Row } from "./core";
import { clockAt, DAY, HOUR, minutesOf } from "./dayTime";
import { type Edit, isTicked, LEFT_KEY, leftOf, lineWords, type Offer, offersFor, pressWords, toSave, withoutPlans, YESTERDAY_UNTIL } from "./fillDay";
import type { Links } from "./day/onSchedule";
import { focusSoon } from "./focusSoon";
import { addDays } from "./planTimes";
import { useDayTook } from "./useDayTook";
import { useStored } from "./useStored";
import "./fillHours.css";

const VALUES = (["1", "2", "3", "4", "5"] as const).map(value => ({ value, label: value }));
const packLeft = (keys: string[]) => ({ keys: keys.slice(-100) });
type Value = "" | (typeof VALUES)[number]["value"];

export function FillHours({ hours, links = {}, today, now, actAll, quiet, open, setOpen, onDone }: {
  hours: Row[]; /** What Capital put on Schedule itself: a plan, not something that happened. */ links?: Links; today: string; now: Date; actAll: ActAll;
  /** Something else on Today has the main button. */
  quiet: boolean;
  open: boolean; setOpen: (open: boolean) => void;
  /** What has the focus after hours were added, when nothing of this is left on the page. */
  onDone: () => HTMLElement | null;
}) {
  const minutes = minutesOf(now), before = addDays(today, -1);
  // Today starts afresh in another workspace, so the one in front now stays the one this is kept for.
  const { value: left, change } = useStored(LEFT_KEY, mini.context?.workspace, stored => leftOf(stored, today), packLeft);
  const [openDay, setOpenDay] = useState("");
  const morning = minutes < YESTERDAY_UNTIL || (open && openDay === before), hour = Math.floor(minutes / HOUR);
  const old = useDayTook(morning ? before : null, hour), fresh = useDayTook(today, hour);
  // Yesterday comes first in the morning; once nothing of it is missing, today does.
  const kept = useMemo(() => new Set(left ?? []), [left]);
  const offOld = useMemo(() => (left && old.read ? offersFor(withoutPlans(old.read.took, links, before), hours, before, DAY, kept) : []), [old.read, left, links, hours, before]);
  const offNew = useMemo(() => (left && fresh.read ? offersFor(withoutPlans(fresh.read.took, links, today), hours, today, minutes, kept) : []), [fresh.read, left, links, hours, today, minutes]);
  const yesterday = open ? openDay === before : morning && (offOld.length > 0 || !old.read);
  const day = yesterday ? before : today, { read, again } = yesterday ? old : fresh, offers = yesterday ? offOld : offNew;
  const [edits, setEdits] = useState<Record<string, Edit>>({}), [changing, setChanging] = useState("");
  // What was just left out can still be brought back from here.
  const [out, setOut] = useState<string[]>([]);
  const heading = useRef<HTMLHeadingElement>(null), line = useRef<HTMLElement>(null), busy = useRef(false);
  useEffect(() => { if (open) heading.current?.focus(); }, [open]);

  const close = () => { setOpen(false); setChanging(""); focusSoon(() => line.current?.querySelector<HTMLElement>("button")); };
  const edit = (o: Offer, e: Edit) => setEdits(all => ({ ...all, [o.key]: { ...all[o.key], ...e } }));
  const leave = (keys: string[]) => { if (keys.length) void change(all => [...all.filter(k => !keys.includes(k)), ...keys]); setOut(keys); };
  const ticked = offers.filter(o => isTicked(o, edits[o.key]));
  const add = async () => {
    if (busy.current || ticked.length === 0) return;
    busy.current = true;
    const steps = toSave(offers, edits, day, now), rest = offers.filter(o => !ticked.includes(o)).map(o => o.key);
    const saved = await actAll(steps, pressWords(ticked, true));
    busy.current = false;
    // When only some were saved, the others stay in the list to press for again.
    if (saved < steps.length) return;
    leave(rest);
    setOpen(false); setEdits({}); setChanging("");
    focusSoon(() => line.current?.querySelector<HTMLElement>("button") ?? onDone());
  };

  const dayWord = yesterday ? "yesterday" : "today";
  if (!open || (offers.length === 0 && !read?.missed.length)) return offers.length || out.length ? <section ref={line} data-flip-key="fill-line" class="fill-line">
    {out.length > 0 && <p class="quiet" role="status">{out.length === 1 ? "1 hour was left out. " : `${out.length} hours were left out. `}
      <LinkButton size="inline" onClick={() => { void change(all => all.filter(k => !out.includes(k))); setOut([]); focusSoon(() => line.current?.querySelector<HTMLElement>("button")); }}>{out.length === 1 ? "Bring it back" : "Bring them back"}</LinkButton></p>}
    {offers.length > 0 && <><p>{lineWords(offers, dayWord)}</p><Button size="sm" onClick={() => { setOut([]); setOpenDay(day); setOpen(true); }}>Fill them in</Button></>}
  </section> : null;
  return <section ref={line} data-flip-key="fill-list" class="fill-hours" aria-labelledby="fill-h" onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); if (changing) setChanging(""); else close(); } }}>
    <div class="card-head"><h2 id="fill-h" ref={heading} tabIndex={-1}>Fill in {dayWord}</h2><LinkButton tone="muted" onClick={close}>Close</LinkButton></div>
    <p class="quiet">Tick what belongs here. A value, 1 low to 5 high, is up to you.</p>
    {!!read?.missed.length && <p class="quiet">{read.missed.join(" and ")} could not be read, so this may not be all of it. <LinkButton size="inline" onClick={() => { heading.current?.focus(); /* The line goes once all is read. */ again(); }}>Try again</LinkButton></p>}
    <ol>{offers.map(o => <Line key={o.key} offer={o} edit={edits[o.key]} changing={changing === o.key} setChanging={on => setChanging(on ? o.key : "")} onEdit={e => edit(o, e)}/>)}</ol>
    <div class="form-acts">
      <button type="button" class={quiet ? undefined : "primary"} disabled={ticked.length === 0} onClick={() => void add()}>{ticked.length ? pressWords(ticked) : "Add hours"}</button>
      {offers.length > 0 && <button type="button" onClick={() => { leave(offers.map(o => o.key)); setOpen(false); setEdits({}); setChanging(""); focusSoon(() => line.current?.querySelector<HTMLElement>("button")); }}>Leave all out</button>}
    </div>
  </section>;
}

/** One proposed hour: ticked or not, its value, and its words and category behind "Change". */
function Line({ offer, edit = {}, changing, setChanging, onEdit }: { offer: Offer; edit?: Edit; changing: boolean; setChanging: (on: boolean) => void; onEdit: (e: Edit) => void }) {
  const on = isTicked(offer, edit), name = edit.title?.trim() || offer.title, category = edit.category ?? offer.category;
  // Two hours can have the same words, so a control is named by its time too.
  const called = `${name} at ${clockAt(offer.start)}`;
  const change = useRef<HTMLLIElement>(null);
  useMakesRoom(change, on && changing ? "form" : "", ":scope > .fill-change");
  const done = () => { setChanging(false); requestAnimationFrame(() => change.current?.querySelector<HTMLElement>(".ib")?.focus()); };
  return <li ref={change} class={on ? undefined : "is-out"}>
    <Checkbox checked={on} onChange={ticked => { onEdit({ ticked }); setChanging(ticked && offer.kind === "private" && !edit.title); }}
      label={<><span class="time">{clockAt(offer.start)}</span> · <strong>{name}</strong></>}
      sub={<>{on ? `${categoryName(category)} · ` : ""}{offer.from}{offer.notes ? `. ${offer.notes}` : ""}</>}/>
    {on && <div class="fill-acts">
      <Segmented<Value> kind="choice" label={`Value of ${called}, 1 low to 5 high`} items={VALUES} value={edit.value ? (String(edit.value) as Value) : ""} onChange={v => onEdit({ value: Number(v) })}/>
      <IconButton icon="edit" size={13} label={`Change ${called}`} title="Change" expanded={changing} onClick={() => setChanging(!changing)}/>
    </div>}
    {on && changing && <div class="fill-change">
      <label>What it was<input value={edit.title ?? (offer.kind === "private" ? "" : offer.title)} placeholder={offer.title} onInput={e => onEdit({ title: e.currentTarget.value })} onKeyDown={e => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); done(); } }}/></label>
      <label>Category<select value={category} onChange={e => onEdit({ category: e.currentTarget.value })}>{categories.map(c => <option key={c} value={c}>{categoryName(c)}</option>)}</select></label>
    </div>}
  </li>;
}
