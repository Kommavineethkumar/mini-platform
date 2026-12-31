import { useBrought } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { mineId, mineKey } from "@mini/sdk/linked";
import { onStartWith } from "@mini/sdk/startWith";
import { Avatar, Button, Chip, ChipGroup, EmptyPanel, ErrorNote, SearchField, IconButton, MenuItem, MenuSep, Popover, SETTLE_SM, Sheet, Skeleton, ToastStack, useKeepFocus, useListMotion, useSettle, type StackToast } from "@mini/kit";
import { useBesidePlace } from "@mini/kit/src/besidePlace";
import { LeftForm } from "@mini/kit/src/keptForm";
import { useWide } from "@mini/kit/src/useWide";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { byHello, cut, detailsOf, fold, matches, wordsOf, type Gift, type Note, type Owed, type PersonRow, type Promised, type Talk } from "./core";
import { writeTable } from "./csv";
import { dateText, everyText } from "./days";
import { DeletedDialog } from "./DeletedDialog";
import { FirstPeople, focusNames } from "./FirstPeople";
import { GiftDialog, NoteDialog, PlanDialog, PromiseDialog, SaidDialog, TalkDialog } from "./FormDialog";
import { ImportDialog, PersonForm, PersonPage } from "./later";
import { type Contact, missingFrom } from "./incoming";
import type { Fill } from "./ImportDialog";
import { comingKeys, ComingList, EveryoneList, HelloList, moveRows, PassedList, PromiseList, type Held } from "./PeopleList";
import type { FormValues } from "./PersonForm";
import { PersonMenu, type MenuAsk, type MenuAt } from "./PersonMenu";
import { readUnsent } from "./PersonPage";
import { clock, RemindDialog, useReminder } from "./RemindDialog";
import { addToSchedule, useSchedule } from "./schedule";
import { toCountdowns } from "./toCountdowns";
import { explain, keep, saveFile, useInside, usePeople } from "./usePeople";
import { writeVcards } from "./vcard";
import type { Changed, PersonOut, Undo, Whole } from "./worker";

const TITLE = "Keep in touch";
/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;
/** Below this everyone is in sight, and a search box is one more thing to read. */
const SEARCH_FROM = 9;
const CIRCLES_SHOWN = 6;
/** People the worker takes at a time, and characters: a call holds at most 2 MB. */
const STEP = 200;
const STEP_CHARS = 500_000;

const NONE: readonly string[] = [];

type Entry = { talk: Talk } | { note: Note } | { gift: Gift } | { promise: Promised | null };
type Open = { kind: "add"; name?: string; group?: string } | { kind: "edit"; person: PersonOut; birthday?: true } | { kind: "another-day"; row: PersonRow } | { kind: "said"; row: PersonRow } | { kind: "entry"; row: PersonRow; entry: Entry } | { kind: "plan"; row: PersonRow } | { kind: "import"; brought?: BroughtFile[] } | { kind: "remind" } | { kind: "deleted" };

const personOf = (params: unknown): string | null => {
  const id = (params as { person?: unknown } | null | undefined)?.person;
  return typeof id === "string" ? id : null;
};
/** Only what was changed in a form: what another window or the Agent changed meanwhile stays. */
const changedIn = <T extends object>(now: T, was: Partial<T>): Partial<T> => Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k as keyof T]))) as Partial<T>;
const focusRow = (id: string) => document.querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"] button`)?.focus();
const peopleWord = (n: number): string => (n === 1 ? "1 person" : `${n} people`);

/** What the second column holds. The column itself comes and goes beside the list; another person in it settles into place. */
function BesideCard({ id, children }: { id: string; children: ComponentChildren }) {
  const card = useRef<HTMLDivElement>(null);
  useSettle(card, id, SETTLE_SM);
  return <div ref={card} class="kt-beside-card mini-home-card">{children}</div>;
}

export function App() {
  const { home, version, error, reload } = usePeople();
  const wide = useWide(), plans = useSchedule();
  const [reminder, setReminder] = useReminder();
  const [openId, setOpenId] = useState<string | null>(() => personOf(mini.view?.params));
  const [dialog, setDialog] = useState<Open | null>(null);
  useBrought((take) => onBroughtFiles(mini, take), (files) => {
    // Who is here already is part of the review, and something half written stays.
    if (!home) return false;
    if (dialog && dialog.kind !== "import") return "Finish or close what is open in Keep in touch first.";
    setDialog({ kind: "import", brought: files });
  });
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [held, setHeld] = useState<Held>(new Map());
  const [toasts, setToasts] = useState<(StackToast & { holds?: string })[]>([]);
  const [query, setQuery] = useState("");
  const [circle, setCircle] = useState("");
  const [allCircles, setAllCircles] = useState(false);
  const toastId = useRef(0), lists = useRef<HTMLDivElement>(null);

  useEffect(() => mini.on("params", (p) => { const id = personOf(p); if (id) setOpenId(id); }), []);
  useEffect(() => {
    if (!home) return;
    const now = home.coming.filter((c) => c.days === 0);
    // The title can be seen by others, so it never holds a name.
    mini.ui.setTitle(TITLE, now.length ? (now.some((c) => c.kind === "birthday") ? "Birthday today" : "A date today") : home.coming.length ? `${home.coming.length} coming up` : undefined);
  }, [home]);

  // Nobody here yet: the box for the first names has the keyboard.
  const none = !!home && !home.people.length, [startAsked, setStartAsked] = useState(false);
  useEffect(() => onStartWith(mini, "first", () => setStartAsked(true)), []);
  useEffect(() => { if (none) focusNames(); }, [none]);
  useEffect(() => { if (startAsked && home) { setStartAsked(false); if (none && !dialog) focusNames(); } }, [startAsked, home]);

  const people = home?.people ?? [], today = home?.today ?? "", circles = home?.circles ?? [];
  const words = wordsOf(query), here = circles.some((c) => c.name === circle) ? circle : "";
  const inside = useInside(query, version);
  const inCircle = useMemo(() => (here ? people.filter((r) => r.circles?.includes(here)) : people), [people, here]);
  const found = words.length ? inCircle.filter((r) => matches(r, words) || inside.has(r.id)) : inCircle;
  const quotes = new Map([...inside].filter(([id]) => !found.some((r) => r.id === id && matches(r, words))));
  const hello = useMemo(() => inCircle.map((r) => held.get(r.id) ?? r).filter((r) => r.hello).sort(byHello).map((r) => people.find((p) => p.id === r.id) ?? r), [inCircle, held, people]);
  const coming = useMemo(() => { const ids = new Set(inCircle.map((r) => r.id)); return (home?.coming ?? []).filter((c) => ids.has(c.id)); }, [home, inCircle]);
  const passed = useMemo(() => { const ids = new Set(inCircle.map((r) => r.id)); return (home?.passed ?? []).filter((p) => ids.has(p.id)); }, [home, inCircle]);
  const promises = useMemo(() => { const ids = new Set(inCircle.map((r) => r.id)); return (home?.promises ?? []).filter((o) => ids.has(o.id)); }, [home, inCircle]);
  const open = people.find((r) => r.id === openId);
  useEffect(() => { mini.shared?.linkable?.(open ? { key: mineKey(open.id), title: open.name } : null); }, [open?.id, open?.name]);
  /** Someone asked for by what they are linked to in another app. */
  const [wanted, setWanted] = useState("");
  useEffect(() => mini.shared?.onOpen((key) => setWanted(key)), []);
  useEffect(() => {
    if (!wanted || !home) return;
    setWanted("");
    const id = mineId(wanted);
    if (!id || !people.some((r) => r.id === id)) failed(new Error("That person is not there any more."));
    // A line for the person on screen would go with their page.
    else if (id !== openId && (dialog || [...document.querySelectorAll<HTMLInputElement>(".kt-add input")].some((i) => i.value.trim()))) failed(new Error("Finish or close what is open in Keep in touch first."));
    else setOpenId(id);
  }, [wanted, home]);
  // The page opens after the whole list, so a person opened with the keyboard takes it along; Escape brings it back.
  const beside = useRef<HTMLElement>(null), along = useRef(false);
  useEffect(() => { if (along.current) beside.current?.focus(); along.current = false; }, [openId]);
  // The list moves aside for the person opened beside it, and back; the first person takes the place of the empty page.
  const all = useRef<HTMLElement>(null), first = useRef<HTMLDivElement>(null);
  // On what is there from the first render: the lists are not.
  useKeepFocus(all);
  useBesidePlace(all, ".kt-main", wide ? open?.id : null);
  useListMotion(all, wide && open ? ["list", "beside"] : ["list"], { selector: ":scope > :is(.kt-main, .kt-beside)", aside: true, ready: !!home });
  useListMotion(first, NONE, { view: people.length ? "" : "none", ready: !!home });
  useListMotion(lists, [...comingKeys(coming), ...passed.map((p) => `passed ${p.id}`), ...promises.map((o) => `promise ${o.promise}`), ...hello.map((r) => `hello ${r.id}`), ...found.map((r) => `all ${r.id}`)], { view: `${query}|${here}` });

  const hold = (id: string, row?: PersonRow) => setHeld((all) => { const next = new Map(all); if (row) next.set(id, row); else next.delete(id); return next; });
  function drop(id: StackToast["id"]) {
    const holds = toasts.find((t) => t.id === id)?.holds;
    if (holds) hold(holds);
    setToasts((all) => all.filter((t) => t.id !== id));
  }
  /** `more`: another thing to do about it, before Undo. */
  function say(text: string, sub?: string, undo?: Undo | readonly Undo[] | null, holds?: string, more?: { label: string; run: () => void }) {
    const id = ++toastId.current;
    const back = undo && [undo].flat().length > 0 && (async () => {
      for (const u of [undo].flat()) try { await mini.call(u.action, u.input); } catch (e) { failed(e); }
      if (holds) hold(holds);
      setToasts((all) => all.filter((t) => t.id !== id));
      await reload();
    });
    setToasts((all) => [...all, { id, text, duration: TOAST_MS, ...(sub ? { sub } : {}), ...(holds ? { holds } : {}), ...(back ? { actions: [...(more ? [{ label: more.label, run: () => { setToasts((l) => l.filter((t) => t.id !== id)); more.run(); } }] : []), { label: "Undo", run: back }] } : {}) }]);
  }
  /** What went wrong, and under it what became of it and what to do: in one text the end, which says what to do, was cut off. */
  const failed = (e: unknown) => {
    const [text = "", ...rest] = explain(e).split(/(?<=could not be read\.) /);
    setToasts((all) => [...all, { id: ++toastId.current, text, ...(rest.length ? { detail: rest.join(" ") } : {}), kind: "warn", duration: TOAST_MS }]);
  };
  /** Runs a change made outside a dialog, where a problem has no form to show in. */
  const attempt = async (work: () => Promise<void>) => { try { await work(); } catch (e) { failed(e); } };
  /** Runs a change, reads everything again and says it, with the way back. A problem goes to whoever asked. */
  async function change(said: string, work: () => Promise<Pick<Changed, "person"> & { undo?: Undo | null }>) {
    const r = await work();
    // Only the form it came from closes: another may have been opened while it was saved.
    setDialog((now) => (now === dialog ? null : now));
    await reload();
    say(said, undefined, r.undo);
  }

  function talked(row: PersonRow) {
    if (held.has(row.id)) return;
    hold(row.id, row);
    void attempt(async () => {
      try {
        const r = await keep.call("keepintouch.talked.v1", { id: row.id });
        await reload();
        say(r.already ? `Already noted: ${row.name}` : `Talked to ${row.name} today`, undefined, r.undo, row.id, { label: "Add what was said", run: () => { hold(row.id); setDialog({ kind: "said", row }); } });
      } catch (e) { hold(row.id); throw e; }
    });
  }
  const done = (o: Owed) => void attempt(() => change(`Done: ${o.text}`, () => keep.call("keepintouch.promise.update.v1", { id: o.id, promise: o.promise, done: "today" })));
  const readToEdit = async (row: PersonRow, birthday?: true) => setDialog({ kind: "edit", person: (await keep.call("keepintouch.person.get.v1", { id: row.id, contact: true })).person, birthday });
  const edit = (row: PersonRow, birthday?: true) => void attempt(() => readToEdit(row, birthday));
  function ask(what: MenuAsk, row: PersonRow) {
    if (what === "today") { talked(row); return; }
    if (what === "plan") { setDialog({ kind: "plan", row }); return; }
    if (what === "countdown") { void attempt(() => toCountdowns(row, today)); return; }
    hold(row.id); // anything else done about them ends the wait in the old place
    if (what === "another-day") { setDialog({ kind: what, row }); return; }
    void attempt(async () => {
      if (what === "edit") { await readToEdit(row); return; }
      if (what === "delete") {
        const r = await keep.call("keepintouch.person.delete.v1", { id: row.id });
        if (openId === row.id) setOpenId(null);
        await reload();
        say(`Deleted: ${row.name}`, undefined, r.undo);
        return;
      }
      const r = await keep.call("keepintouch.notnow.v1", { id: row.id, ...(what === "back" ? { clear: true } : { for: what }) });
      await reload();
      say(r.person.later ? `${row.name} will show again on ${dateText(r.person.later, today)}` : `${row.name} shows under Say hello again`, undefined, r.undo);
    });
  }

  async function savePerson(v: FormValues, person?: PersonOut) {
    if (person) {
      const { name, circles = [], how = "", birthday = "", dates, every = "none", contact = {} } = person;
      await change(`Saved: ${v.name.trim()}`, () => keep.call("keepintouch.person.update.v1", { id: person.id, ...changedIn(v, { name, circles, how, birthday, dates: dates.map(({ title, date, yearly }) => ({ title, date, yearly })), every, phones: detailsOf(contact, "phone"), emails: detailsOf(contact, "email"), address: contact.address ?? "" }) }));
      return;
    }
    // The form has said that the name is here already.
    const r = await keep.call("keepintouch.person.add.v1", { ...v, sameName: true });
    setDialog(null);
    await reload();
    // Where there is room their page opens, for what comes to mind first.
    if (wide) setOpenId(r.person.id);
    // Whatever was looked for before, the new one is in sight.
    setQuery("");
    if (!r.person.circles?.includes(here)) setCircle("");
    say(`Added: ${r.person.name}`, undefined, r.undo);
  }
  function entryDialog(row: PersonRow, entry: Entry) {
    const { id, name } = row, close = () => setDialog(null);
    const common = (entryId: string, what: string) => ({ form: `entry ${id} ${entryId}`, name, today, onClose: close, onRemove: () => change(`${what} removed`, () => keep.call("keepintouch.entry.remove.v1", { id, entry: entryId })) });
    if ("note" in entry) return <NoteDialog note={entry.note} {...common(entry.note.id, "Note")} onSave={(text) => change("Note changed", () => keep.call("keepintouch.note.update.v1", { id, note: entry.note.id, text }))} />;
    if ("gift" in entry) return <GiftDialog gift={entry.gift} {...common(entry.gift.id, "Gift idea")} onSave={(v) => change("Gift idea changed", () => keep.call("keepintouch.gift.update.v1", { id, gift: entry.gift.id, ...changedIn(v, { idea: entry.gift.idea, given: entry.gift.given ?? "" }) }))} />;
    if ("promise" in entry) {
      const { promise } = entry;
      return promise ? <PromiseDialog promise={promise} {...common(promise.id, "Promise")} onSave={(v) => change("Promise changed", () => keep.call("keepintouch.promise.update.v1", { id, promise: promise.id, ...changedIn(v, { text: promise.text, by: promise.by ?? "", done: promise.done ?? "" }) }))} />
        : <PromiseDialog form={`promise ${id}`} name={name} today={today} onClose={close} onSave={(v) => change("Promise added", () => keep.call("keepintouch.promise.add.v1", { id, ...v }))} />;
    }
    return <TalkDialog talk={entry.talk} {...common(entry.talk.id, "Talk")} onSave={(v) => change("Talk changed", () => keep.call("keepintouch.talk.update.v1", { id, talk: entry.talk.id, ...changedIn(v, { date: entry.talk.date, note: entry.talk.note ?? "" }) }))} />;
  }

  /** What was being written about somebody when Mini closed, and the way back to it: a small window, or a line on their page. */
  function leftOff(form: string) {
    const [kind, id, entryId] = form.split(" "), row = people.find((p) => p.id === id);
    if (!row) return "gone";
    return { title: `You were writing about ${row.name}`, goOn: () => {
      if (kind === "talk") { setDialog({ kind: "another-day", row }); return; }
      if (kind === "said") { setDialog({ kind: "said", row }); return; }
      setOpenId(row.id);
      if (kind === "promise") setDialog({ kind: "entry", row, entry: { promise: null } });
      if (kind === "entry") void attempt(async () => {
        const { person: p } = await keep.call("keepintouch.person.get.v1", { id: row.id, talks: 1000 });
        const by = <T extends { id: string }>(all: readonly T[]) => all.find((e) => e.id === entryId), talk = by(p.talks), note = by(p.notes), gift = by(p.gifts), promise = by(p.promises);
        const entry = talk ? { talk } : note ? { note } : gift ? { gift } : promise ? { promise } : null;
        if (entry) setDialog({ kind: "entry", row, entry });
      });
    } } as const;
  }

  /** Writes what a file knows of people who are here, as they are now. Answers with the way back for each that was changed. */
  async function fillIn(fills: readonly Fill[]): Promise<{ undo: Undo[]; problem?: unknown }> {
    const undo: Undo[] = [];
    try {
      for (const { id, from } of fills) {
        const { person: p } = await keep.call("keepintouch.person.get.v1", { id, contact: true }), fields = missingFrom({ ...p, ...p.contact }, from);
        if (!fields || !Object.keys(fields).length) continue;
        const r = await keep.call("keepintouch.person.update.v1", { id, ...fields });
        if (r.undo) undo.push(r.undo);
      }
    } catch (problem) { return { undo, problem }; }
    return { undo };
  }
  async function addAll(all: Contact[], step: (done: number) => void, fills: readonly Fill[] = []) {
    const ids: string[] = [];
    let problem: unknown;
    try {
      for (let i = 0; i < all.length;) {
        const some: Contact[] = [];
        for (let chars = 0; i < all.length && some.length < STEP; i++) { const p = all[i], n = JSON.stringify(p).length; if (!p || (some.length && chars + n > STEP_CHARS)) break; some.push(p); chars += n; }
        ids.push(...(await keep.call("keepintouch.people.import.v1", { people: some })).added.map((a) => a.id));
        if (ids.length < all.length) step(ids.length);
      }
    } catch (e) { if (!ids.length) throw e; problem = e; }
    const filled = fills.length ? await fillIn(fills) : { undo: [] };
    setDialog(null);
    await reload();
    const said = [ids.length ? `Added ${peopleWord(ids.length)}` : "", filled.undo.length ? `Filled in ${peopleWord(filled.undo.length)}` : fills.length && !ids.length ? "Nothing was missing" : ""].filter(Boolean).join(". ");
    if (said) say(said, undefined, [...(ids.length ? [{ action: "keepintouch.person.delete.v1", input: { ids }, title: "" }] : []), ...filled.undo]);
    if (filled.problem) failed(filled.problem);
    if (problem) failed(new Error(`${peopleWord(all.length - ids.length)} could not be added. ${explain(problem)}`));
  }
  const save = (kind: "vcf" | "csv") => attempt(async () => {
    const all: Whole[] = [];
    for (let after: number | undefined = 0; after !== undefined;) { const r: { people: Whole[]; next?: number } = await keep.call("keepintouch.people.export.v1", { after }); all.push(...r.people); after = r.next; }
    say(`Saved ${peopleWord(all.length)}`, saveFile(kind, today, kind === "vcf" ? writeVcards(all) : writeTable(all)));
  });

  const close = () => { const id = openId; setOpenId(null); if (id) requestAnimationFrame(() => focusRow(id)); };
  const page = open && <PersonPage key={open.id} row={open} version={version} today={today} onTalked={talked} onAnotherDay={(row) => setDialog({ kind: "another-day", row })} onBirthday={(row) => edit(row, true)} onMenu={setMenu} onChange={change} onEntry={(row, entry) => setDialog({ kind: "entry", row, entry })} onSay={(text, ok) => (ok ? say(text) : failed(new Error(text)))} />;
  useEffect(() => { void readUnsent(); }, []);
  const names = useMemo(() => people.map((p) => p.name), [people]);
  const dialogs = dialog && (
    dialog.kind === "add" || dialog.kind === "edit" ? <PersonForm {...(dialog.kind === "edit" ? { person: dialog.person, toBirthday: dialog.birthday } : { start: dialog.name, group: dialog.group })} known={circles.map((c) => c.name)} names={names} today={today} onSave={(v) => savePerson(v, dialog.kind === "edit" ? dialog.person : undefined)} onClose={() => setDialog(null)} />
    : dialog.kind === "another-day" ? <TalkDialog form={`talk ${dialog.row.id}`} name={dialog.row.name} today={today} onSave={(v) => change(`Talk noted: ${dialog.row.name}`, () => keep.call("keepintouch.talked.v1", { id: dialog.row.id, ...v }))} onClose={() => setDialog(null)} />
    : dialog.kind === "said" ? <SaidDialog form={`said ${dialog.row.id}`} name={dialog.row.name} today={today} onSave={(v) => change(`Talk noted: ${dialog.row.name}`, () => keep.call("keepintouch.talked.v1", { id: dialog.row.id, ...v }))} onClose={() => setDialog(null)} />
    : dialog.kind === "entry" ? entryDialog(dialog.row, dialog.entry)
    : dialog.kind === "import" ? <ImportDialog names={new Set(names.map(fold))} here={people} circles={circles.map((c) => c.name)} today={today} onAdd={addAll} brought={dialog.brought} onClose={() => setDialog(null)} />
    : dialog.kind === "plan" ? <PlanDialog name={dialog.row.name} today={today} onClose={() => setDialog(null)} onSave={async (v) => { await addToSchedule({ title: `Talk to ${dialog.row.name}`, ...v }); setDialog(null); say(`Added to Schedule: ${dateText(v.date, today)}, ${clock(v.time)}`); }} />
    : dialog.kind === "remind" ? <RemindDialog was={reminder} onClose={() => setDialog(null)} onSave={async (next) => { await setReminder(next); setDialog(null); say(next.on ? `Reminder on, at ${clock(next.at)}` : "Reminder off"); }} />
    : <DeletedDialog onRestore={async (id) => { await keep.call("keepintouch.person.restore.v1", { id }); await reload(); }} onClose={() => setDialog(null)} />
  );
  const pick = (run: () => void) => () => { setMore(null); run(); };
  const on = { openId: wide ? openId : null, held, onOpen: setOpenId, onTalked: talked, onMenu: setMenu };
  const wish = { rowOf: (id: string) => people.find((p) => p.id === id), onTalked: talked };
  /** From the search box on into the list, and back up to it. */
  const intoList = (e: KeyboardEvent) => { if (e.key !== "ArrowDown" || !(e.target instanceof HTMLInputElement)) return; const row = lists.current?.querySelector<HTMLElement>('li button[data-col="open"], li [data-col="open"] button'); if (row) { e.preventDefault(); row.focus(); } };
  const inList = (e: KeyboardEvent) => {
    const at = (e.target as HTMLElement).closest("li"), box = all.current?.querySelector<HTMLElement>(".kt-filters input");
    if (e.key === "ArrowUp" && box && at && at === lists.current?.querySelector("li") && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); box.focus(); } else moveRows(e);
  };
  const openFirst = () => { const first = found[0]; if (words.length && first) { along.current = true; setOpenId(first.id); } };
  const searching = words.length > 0, chips = allCircles ? circles : circles.filter((c, i) => i < CIRCLES_SHOWN || c.name === here);

  return (
    <main ref={all} class="mini-root keepintouch" data-beside={wide && open ? "" : undefined} data-page-scroll>
      <h1 class="sr-only">{TITLE}</h1>
      {!home ? (error ? <div class="kt-main"><EmptyPanel fill kind="error" level={2} title="Your people could not be opened" body={error} action={{ label: "Try again", onClick: () => void reload() }} /></div> : <div class="kt-main" aria-hidden="true"><Skeleton height={28} width="55%" /><Skeleton height={30} />{[0, 1, 2, 3].map((n) => <Skeleton key={n} height={44} />)}</div>)
        : <div ref={first} class="kt-main" onClickCapture={(e) => { along.current = e.detail === 0; }}>
          {error && <ErrorNote error={error} />}
          <LeftForm key={mini.context?.workspace} host={mini} what="someone" busy={!!dialog} other={leftOff} nameOf={(id) => people.find((p) => p.id === id)?.name}
            onGoOn={(id) => { const row = people.find((p) => p.id === id); if (row) edit(row); else setDialog({ kind: "add" }); }} />
          {people.length === 0 ? (
            <EmptyPanel fill level={2} icon="users" title="Who do you want to keep in touch with?" body="Type their names, and you see whose turn it is. It stays on this device, and nothing is sent to anyone.">
              <div class="kt-first"><FirstPeople today={today} onAdd={(all) => addAll(all, () => {})} onForm={() => setDialog({ kind: "add" })} onImport={() => setDialog({ kind: "import" })} />
              {home.deleted > 0 && <Button size="sm" kind="ghost" onClick={() => setDialog({ kind: "deleted" })}>Deleted people</Button>}</div>
            </EmptyPanel>
          ) : <>
            <header class="kt-head">
              <p class="kt-sum mini-home-figure">{home.summary}</p>
              <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => setDialog({ kind: "add", group: here })}>Add person</Button>
              <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: r.right - 250, y: r.bottom + 4 }); }} />
            </header>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: Down only moves from the search box into the list */}
            {(people.length >= SEARCH_FROM || query || circles.length > 1) && <div class="kt-filters" onKeyDown={intoList}>
              {(people.length >= SEARCH_FROM || query) && <SearchField label="Search people and notes" value={query} onInput={setQuery} onEnter={openFirst} />}
              {circles.length > 1 && <ChipGroup label="Show one group">
                {chips.map((c) => <Chip key={c.name} pressed={c.name === here} onClick={() => setCircle(c.name === here ? "" : c.name)}>{c.name}</Chip>)}
                {chips.length < circles.length && <Chip onClick={() => setAllCircles(true)}>{`${circles.length - chips.length} more`}</Chip>}
              </ChipGroup>}
            </div>}
            {/* Nobody found is said by the panel below. */}
            <p class="sr-only" role="status">{(searching || here) && found.length > 0 ? `${peopleWord(found.length)} found` : ""}</p>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the buttons inside */}
            <div ref={lists} class="kt-groups" onKeyDown={inList}>
              {found.length === 0 ? <EmptyPanel size="compact" icon="search" announce title={`Nobody${here ? ` in ${here}` : ""} fits “${query.trim()}”`} action={{ label: "Show everyone", onClick: () => { setQuery(""); setCircle(""); } }} secondary={searching ? { label: `Add “${cut(query.trim(), 30)}”`, icon: "plus", haspopup: "dialog", onClick: () => setDialog({ kind: "add", name: query.trim(), group: here }) } : undefined} /> : <>
                {!searching && coming.length > 0 && <ComingList coming={coming} today={today} openId={on.openId} onOpen={setOpenId} {...wish} />}
                {!searching && passed.length > 0 && <PassedList passed={passed} openId={on.openId} onOpen={setOpenId} {...wish} />}
                {!searching && promises.length > 0 && <PromiseList promises={promises} openId={on.openId} onOpen={setOpenId} onDone={done} />}
                {!searching && hello.length > 0 && <HelloList people={hello} {...on} />}
                <EveryoneList people={found} found={quotes} above={!searching && hello.length > 0} title={searching ? "Found" : here || "Everyone"} resetKey={`${query}|${here}`} {...on} />
              </>}
            </div>
          </>}
        </div>}
      {wide && open && (
        // Escape puts the person away, as it does the sheet a narrow pane shows them in.
        <aside ref={beside} tabIndex={-1} class="kt-beside" aria-label={open.name} onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented) close(); }}>
          <BesideCard id={open.id}><header class="kt-beside-head"><Avatar name={open.name} size={36} /><h2>{open.name}</h2><IconButton icon="x" label="Close" onClick={close} /></header>
          {page}</BesideCard>
        </aside>
      )}
      {!wide && open && <Sheet title={open.name} width={420} scrim onClose={close}>{page}</Sheet>}
      {menu && <PersonMenu at={menu} plans={plans} onAsk={ask} onEvery={(row, every) => void attempt(() => change(every === "none" ? `No set time for ${row.name}` : `Talk to ${row.name} ${everyText(every)}`, () => keep.call("keepintouch.person.update.v1", { id: row.id, every })))} onClose={() => setMenu(null)} />}
      {more && <Popover x={more.x} y={more.y} width={250} label="More" onClose={() => setMore(null)}>
        <MenuItem icon="upload" onClick={pick(() => setDialog({ kind: "import" }))}>Import contacts…</MenuItem>
        <MenuItem icon="bell" check={reminder.on} onClick={pick(() => setDialog({ kind: "remind" }))}>Remind me in the morning</MenuItem>
        <MenuSep />
        <MenuItem icon="download" sub="For a phone or an address book" onClick={pick(() => void save("vcf"))}>Export as contacts (.vcf)</MenuItem>
        <MenuItem icon="download" sub="For a spreadsheet" onClick={pick(() => void save("csv"))}>Export as a table (.csv)</MenuItem>
        {home && home.deleted > 0 && <><MenuSep /><MenuItem icon="trash" onClick={pick(() => setDialog({ kind: "deleted" }))}>Deleted people</MenuItem></>}
      </Popover>}
      {dialogs}
      <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} />
    </main>
  );
}
