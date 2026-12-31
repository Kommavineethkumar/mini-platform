// One person: when you last talked, what is worth remembering, their dates, gift ideas, how to reach them, and every talk. Beside
// the list where there is room (App.tsx), else in a sheet over it.
import { Button, EmptyPanel, Field, Icon, IconButton, ListRow, MenuItem, Popover, Skeleton, useDelayed, useKeepFocus, useListMotion } from "@mini/kit";
import { keptLines } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { birthdayText, byText, detailsOf, leapText, otherDateText, talkFacts, type Gift, type Note, type PersonRow, type Promised, type Talk } from "./core";
import { dateText, everyText, fullDate, RHYTHMS, type Every } from "./days";
import { Asked } from "./FormDialog";
import { capital } from "./glances";
import { useOpensRest, useReadIn } from "./motion";
import { Dots, Facts, moveRows } from "./PeopleList";
import { menuAt, type MenuAt } from "./PersonMenu";
import { useRowStops } from "@mini/kit/src/rowStops";
import { waysTo } from "./reach";
import { explain, keep } from "./usePeople";
import type { Changed, PersonOut, Undo } from "./worker";

const TALKS_SHOWN = 8;

/** Lines that were written and not added when their person was put away, by person and line. They are in the line again when the person is opened, until they are added or cleared. */
const unsent = new Map<string, string>();
/** The same lines on this device, for when Mini closes with words in them. */
const onDevice = keptLines(mini);
export const LINE = /^(?:note|gift) (.+)$/;
export async function readUnsent(): Promise<void> { for (const [line, text] of await onDevice.read((f) => LINE.test(f))) if (!unsent.has(line)) unsent.set(line, text); }

/** One line to write in, that stays open for the next one. `keep`: where what is written waits while the person is put away. */
function AddLine({ keep, label, placeholder, button, onAdd, onLeave }: { keep: string; label: string; placeholder: string; button: string; onAdd: (text: string) => Promise<unknown>; /** For a line that was asked for: puts it away again, on Escape while it is empty. */ onLeave?: () => void }) {
  const [text, show] = useState(() => unsent.get(keep) ?? "");
  const setText = (v: string) => { if (v.trim()) unsent.set(keep, v); else unsent.delete(keep); onDevice.keep(keep, v); show(v); };
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  /** The line is empty at once for the next one. One after the other, and one that could not be kept is back in the line, before what was written since. */
  const line = useRef<Promise<void>>(Promise.resolve());
  async function add() {
    if (!text.trim()) return;
    setText(""); setError("");
    box.current?.querySelector("input")?.focus();
    line.current = line.current.then(() => onAdd(text)).then(() => {}, (e) => { const since = unsent.get(keep) ?? ""; setText(since ? `${text} ${since}` : text); setError(explain(e)); });
    await line.current;
  }
  const written = !!text.trim();
  // Escape would put the person away, and the line with them: it steps out of the line first. The sheet a narrow pane shows them in
  // hears its keys on the document, before the line does, so this listens one step earlier.
  const away = useRef(onLeave), closes = !!onLeave;
  away.current = onLeave;
  useEffect(() => {
    if (!written && !closes) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || !(e.target instanceof HTMLInputElement) || !box.current?.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      if (written) box.current.querySelector("button")?.focus(); else away.current?.();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [written, closes]);
  return (
    <div ref={box} class="kt-add">
      <Field ariaLabel={label} placeholder={placeholder} value={text} onInput={(v) => { setText(v); setError(""); }} onEnter={() => void add()} error={error || undefined} />
      {text.trim() && <Button label={button} onClick={() => void add()}>Add</Button>}
    </div>
  );
}

function CopyRow({ label, name, value, of, onCopied }: { label: "Phone" | "Email" | "Address"; name: string; value: string; /** Which one, for somebody with several: its label, or itself. */ of?: string; onCopied: (text: string, ok: boolean) => void }) {
  const copy = () => navigator.clipboard.writeText(value).then(() => onCopied(`${label} copied`, true), () => onCopied(`${label} could not be copied. Select the text and copy it instead.`, false));
  const which = of && of !== value ? `, ${of}` : "", to = `${name}${of ? `, ${of}` : ""}`;
  return <div><dt>{label}{which}</dt><dd class="kt-copy"><span>{value.split("\n").map((l, i) => <span key={i}>{l}</span>)}</span>
    {waysTo(label, value).map((w) => <a key={w.does} class="ib mini-ib" href={w.href} target="_blank" rel="noopener noreferrer" aria-label={`${w.does} ${to}`} title={`${w.does} ${to}`}><Icon name={w.icon} size={16} /></a>)}
    <IconButton icon="copy" label={`Copy ${label.toLowerCase()}${of ? `, ${of}` : ""}`} onClick={() => void copy()} /></dd></div>;
}

const Part = ({ title, fresh, children }: { title: string; /** Asked for just now. */ fresh?: boolean; children: ComponentChildren }) => <section class={fresh ? "mini-settle-sm" : undefined}><h3 class="kt-group mini-home-label">{title}</h3>{children}</section>;

interface PersonPageProps {
  row: PersonRow; version: number; today: string;
  onTalked: (row: PersonRow) => void; onAnotherDay: (row: PersonRow) => void; onBirthday: (row: PersonRow) => void; onMenu: (at: MenuAt) => void;
  /** Runs a change and says it, with the way back. A problem is thrown, for the field that asked. */
  onChange: (said: string, work: () => Promise<Pick<Changed, "person"> & { undo?: Undo | null }>) => Promise<void>;
  onEntry: (row: PersonRow, entry: { talk: Talk } | { note: Note } | { gift: Gift } | { promise: Promised | null }) => void;
  onSay: (text: string, ok: boolean) => void;
}

export function PersonPage({ row, version, today, onTalked, onAnotherDay, onBirthday, onMenu, onChange, onEntry, onSay }: PersonPageProps) {
  const [person, setPerson] = useState<PersonOut | null>(null);
  const [error, setError] = useState(""), [tries, setTries] = useState(0);
  const [all, setAll] = useState(false);
  /** The line for the first gift idea: asked for just now, or there because words wait in it. */
  const [gifting, setGifting] = useState<false | "asked" | "kept">(() => unsent.has(`gift ${row.id}`) && "kept"), ask = useRef<HTMLSpanElement>(null);
  /** Where the choice of how often to talk is open. Without one, nobody is brought up under Say hello. */
  const [often, setOften] = useState<{ x: number; y: number } | null>(null);
  const talkEvery = (every: Every) => () => { setOften(null); void onChange(`Talk to ${row.name} ${everyText(every)}`, () => keep.call("keepintouch.person.update.v1", { id: row.id, every })).catch((e) => onSay(explain(e), false)); };
  /** The empty line for a gift idea goes, and the keyboard is back on the button that asked for it. */
  const endGift = () => { setGifting(false); requestAnimationFrame(() => ask.current?.querySelector("button")?.focus()); };
  // A new version means the records changed, so they are read again.
  useEffect(() => {
    let live = true;
    keep.call("keepintouch.person.get.v1", { id: row.id, contact: true, talks: 1000 }).then((r) => { if (live) { setPerson(r.person); setError(""); } }, (e) => { if (live) setError(explain(e)); });
    return () => { live = false; };
  }, [row.id, version, tries]);
  const page = useRef<HTMLDivElement>(null);
  useKeepFocus(page);
  useRowStops(page);
  const slow = useDelayed(!person && !error), talks = useRef<HTMLUListElement>(null);
  useListMotion(page, person ? [...person.promises, ...person.notes, ...person.gifts, ...person.talks].map((e) => e.id) : [], { layout: String(gifting), ready: !!person });
  useReadIn(page, !!person);
  useOpensRest(talks, all, TALKS_SHOWN);

  const facts = talkFacts(row), known = [row.circles?.join(", "), row.how].filter(Boolean).join(" · ");
  const contact = person?.contact, given = (g: Gift) => () => void onChange(`Given: ${g.idea}`, () => keep.call("keepintouch.gift.update.v1", { id: row.id, gift: g.id, given: "today" })).catch((e) => onSay(explain(e), false));
  const gifts = !!person?.gifts.length || !!gifting;
  const kept = (x: Promised) => () => void onChange(`Done: ${x.text}`, () => keep.call("keepintouch.promise.update.v1", { id: row.id, promise: x.id, done: "today" })).catch((e) => onSay(explain(e), false));
  return (
    <div ref={page} class="kt-page">
      {known && <p class="muted kt-known"><Dots text={known} /></p>}
      <p class="kt-state">{facts.length ? <Facts facts={facts} /> : "No talk noted yet"}{row.later ? <span class="muted"><span aria-hidden="true"> · </span><span class="sr-only">, </span>{`not now, until ${dateText(row.later, today)}`}</span> : null}</p>
      <div class="kt-acts">
        {row.talkedToday ? <span class="kt-did"><Icon name="check" size={14} />Talked today</span> : <Button icon="chat" onClick={() => onTalked(row)}>Talked today</Button>}
        <Button haspopup="dialog" onClick={() => onAnotherDay(row)}>Another day</Button>
        <span class="kt-grow" />
        <IconButton icon="more" label={`More for ${row.name}`} haspopup="menu" onClick={(e) => onMenu(menuAt(e, row))} />
      </div>
      {error ? <EmptyPanel size="compact" kind="error" title={`The rest about ${row.name} could not be read`} body={error} action={{ label: "Try again", onClick: () => setTries((n) => n + 1) }} /> : !person ? slow && <Skeleton height={120} /> : <>
        {person.promises.length > 0 && <Part title="You promised">
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="kt-lines" onKeyDown={moveRows}>{[...person.promises].sort((a, b) => Number(!!a.done) - Number(!!b.done)).map((x) => {
            const when = x.done ? `Done ${fullDate(x.done)}` : x.by ? capital(byText(x.by, today)) : "";
            return <li key={x.id} data-flip-key={x.id}><ListRow wrap data-col="open" title={x.text} sub={when || undefined} meta={x.done ? "Change" : undefined} aria-label={`Change: ${x.text}${when ? `, ${when}` : ""}`} onClick={() => onEntry(row, { promise: x })}
              actions={x.done ? undefined : <span data-col="act"><Button size="sm" label={`${x.text}, done`} onClick={kept(x)}>Done</Button></span>} /></li>;
          })}</ul>
          <span><Button size="sm" icon="plus" haspopup="dialog" onClick={() => onEntry(row, { promise: null })}>Add a promise</Button></span>
        </Part>}
        <Part title="Worth remembering">
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          {person.notes.length > 0 && <ul role="list" class="kt-lines" onKeyDown={moveRows}>{person.notes.map((n) => <li key={n.id} data-flip-key={n.id}><ListRow wrap data-col="open" title={n.text} meta="Change" aria-label={`Change: ${n.text}`} onClick={() => onEntry(row, { note: n })} /></li>)}</ul>}
          <AddLine keep={`note ${row.id}`} label="Something worth remembering" placeholder={person.notes.length ? "Add another" : "Moving in March, children's names"} button="Add this note" onAdd={(text) => onChange("Note added", () => keep.call("keepintouch.note.add.v1", { id: row.id, text }))} />
        </Part>
        {(row.birthday || person.dates.length > 0) && <Part title="Dates">
          <dl class="kt-facts">
            {row.birthday && <div><dt>Birthday</dt><dd><Dots text={birthdayText(row.birthday, today)} />{leapText(row.birthday) && <span class="hint kt-leap">{leapText(row.birthday)}</span>}</dd></div>}
            {person.dates.map((d) => <div key={`${d.title}${d.date}`}><dt>{d.title}</dt><dd><Dots text={otherDateText(d, today)} /></dd></div>)}
          </dl>
        </Part>}
        {gifts ? <Part title="Gift ideas" fresh={gifting === "asked"}>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          {person.gifts.length > 0 && <ul role="list" class="kt-lines" onKeyDown={moveRows}>{person.gifts.map((g) => (
            <li key={g.id} data-flip-key={g.id}><ListRow wrap data-col="open" title={g.idea} sub={g.given ? `Given ${fullDate(g.given)}` : undefined} meta={g.given ? "Change" : undefined} aria-label={`Change: ${g.idea}${g.given ? `, given ${fullDate(g.given)}` : ""}`} onClick={() => onEntry(row, { gift: g })}
              actions={g.given ? undefined : <span data-col="act"><Button size="sm" label={`${g.idea}, given today`} onClick={given(g)}>Given</Button></span>} /></li>
          ))}</ul>}
          <Asked on={gifting === "asked"}><AddLine keep={`gift ${row.id}`} label="A gift idea" placeholder={person.gifts.length ? "Add another" : "A book about birds"} button="Add this gift idea" onAdd={(idea) => onChange("Gift idea added", () => keep.call("keepintouch.gift.add.v1", { id: row.id, idea }))} onLeave={person.gifts.length ? undefined : endGift} /></Asked>
        </Part> : null}
        {(!row.every || !gifts || !person.promises.length || !row.birthday) && <span class="kt-adds">
          {!row.every && <Button size="sm" icon="clock" haspopup="menu" expanded={!!often} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setOften({ x: r.left, y: r.bottom + 4 }); }}>Set how often to talk</Button>}
          {!row.every && often && <Popover x={often.x} y={often.y} width={200} label="How often you want to talk" onClose={() => setOften(null)}>
            {RHYTHMS.map((r) => <MenuItem key={r.id} onClick={talkEvery(r.id)}>{capital(r.text)}</MenuItem>)}
          </Popover>}
          {!gifts && <span ref={ask}><Button size="sm" icon="plus" onClick={() => setGifting("asked")}>Add a gift idea</Button></span>}
          {!person.promises.length && <Button size="sm" icon="plus" haspopup="dialog" onClick={() => onEntry(row, { promise: null })}>Add a promise</Button>}
          {!row.birthday && <Button size="sm" icon="plus" haspopup="dialog" onClick={() => onBirthday(row)}>Add a birthday</Button>}
        </span>}
        {contact && Object.keys(contact).length > 0 && <Part title="Contact">
          <dl class="kt-facts">
            {(["phone", "email"] as const).flatMap((kind) => detailsOf(contact, kind).map((d, _i, all) => <CopyRow key={`${kind} ${d.value}`} label={kind === "phone" ? "Phone" : "Email"} name={row.name} value={d.value} of={d.label ?? (all.length > 1 ? d.value : undefined)} onCopied={onSay} />))}
            {contact.address && <CopyRow label="Address" name={row.name} value={contact.address} onCopied={onSay} />}
          </dl>
        </Part>}
        {person.talks.length > 0 && <Part title="Talks">
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" ref={talks} class="kt-lines" data-days="" onKeyDown={moveRows}>{(all ? person.talks : person.talks.slice(0, TALKS_SHOWN)).map((t) => <li key={t.id} data-flip-key={t.id}><ListRow wrap data-col="open" title={fullDate(t.date)} sub={t.note} meta="Change" aria-label={`Change ${fullDate(t.date)}${t.note ? `, ${t.note}` : ""}`} onClick={() => onEntry(row, { talk: t })} /></li>)}</ul>
          {person.talks.length > TALKS_SHOWN && !all && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show all ${person.talks.length}`}</Button>}
        </Part>}
      </>}
    </div>
  );
}
