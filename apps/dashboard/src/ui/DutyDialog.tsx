// Adding a duty that goes round, or changing one: what it is called, who takes turns in which order, and how often it changes. Whoever
// stands first has the turn that is running, and one sentence says what that comes to. What is typed for a new duty and left stays for
// the next time in the same workspace, and never follows the person to another one.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, IconButton, Select } from "@mini/kit";
import {
  EVERY_WORDS, FULL, PEOPLE_MAX, TITLE_MAX, ahead, called, dayIn, daysIn, fromNow, myZone, startFor, thenWords, turnsIn, turnsNow, untilWords, weekdayOf, weekdayWords, zoneWords,
  type Duty, type DutyFields, type Every, type Person,
} from "../core/duties";
import { dayNumber } from "../core/dates";
import { dayWords } from "../core/teamLinks";
import { plain } from "../core/teamToday";
import { duties } from "../dutiesState";
import { modal, useStore } from "./ctx";
import { useSameTeam } from "./teamSheet";

interface Form { title: string; people: Person[]; every: Every; weekday: number; zone: string }
/** The duty as it stood at a moment: whoever has the turn by the order is first. */
interface Was { duty: Duty; now: DutyFields; form: Form }
const wasOf = (d: Duty, at: number): Was => {
  const now = fromNow(d, at);
  return { duty: d, now, form: { title: d.title, people: now.people, every: d.every, weekday: d.every === "day" ? 1 : weekdayOf(dayNumber(now.start) ?? 0), zone: d.zone } };
};
const ids = (l: readonly Person[]) => l.map((p) => p.id).join("\n");
/** What was chosen, on the duty as it is now: what the person left alone takes what somebody else made of it. */
const onto = (typed: Form, was: Form, now: Form): Form => ({
  title: typed.title === was.title ? now.title : typed.title, people: ids(typed.people) === ids(was.people) ? now.people : typed.people,
  ...(typed.every === was.every && typed.weekday === was.weekday ? { every: now.every, weekday: now.weekday } : { every: typed.every, weekday: typed.weekday }), zone: typed.zone === was.zone ? now.zone : typed.zone,
});

export function DutyDialog({ id }: { /** The duty to change (its key). */ id?: string }) {
  const store = useStore();
  const team = useMemo(() => duties(store), [store]);
  useEffect(() => team.hold(), [team]);
  useEffect(() => { void team.askTeam(); }, [team, team.scope.value?.key]);
  const now = store.minute.value, me = team.me();
  const [was, setWas] = useState<Was | null>(() => { const d = id ? team.find(id) : undefined; return d ? wasOf(d, team.time()) : null; });
  const [form, setForm] = useState<Form>(() => {
    if (was) return was.form;
    const kept = team.draft.peek();
    return { title: kept?.title ?? "", people: kept?.people ?? [], every: kept?.every ?? "week", weekday: kept?.weekday ?? 1, zone: myZone() };
  });
  const [problem, setProblem] = useState<{ what: "title" | "people" | null; why: string } | null>(null);
  const [busy, setBusy] = useState(false), [said, setSaid] = useState("");
  const box = useRef<HTMLDivElement>(null), saved = useRef(false), opened = useRef(!id || !!was), next = useRef("");
  useSameTeam(team, saved, "The workspace changed, so your duty was not saved.", opened.current);
  useEffect(() => { if (!opened.current) store.say("Someone just removed this duty.", "warn"); }, []);
  // A row that moved keeps the keyboard, and one that went gives it to the row in its place, or to the choice of people.
  useEffect(() => {
    if (!next.current) return;
    const at = [...box.current?.querySelectorAll<HTMLElement>("[data-person]") ?? []].find((r) => r.dataset.person === next.current);
    (at?.querySelector<HTMLElement>("button") ?? box.current?.querySelector<HTMLElement>(".du-add select"))?.focus();
    next.current = "";
  }, [form.people]);

  const set = (v: Partial<Form>) => { setForm({ ...form, ...v }); setProblem(null); };
  const refuse = (what: "title" | "people", why: string) => { setProblem({ what, why }); box.current?.querySelector<HTMLElement>(what === "title" ? '[name="duty-title"]' : ".du-add select")?.focus(); };
  const close = (keep: boolean) => {
    if (!id && !saved.current) team.draft.value = keep && (form.title.trim() || form.people.length) ? { title: form.title, people: form.people, every: form.every, weekday: form.weekday } : null;
    modal.value = null;
  };
  // The kit's dialog answers Escape with the function it was first given.
  const leave = useRef(close);
  leave.current = close;
  const stay = () => leave.current(true);
  /** The same days keep counting from the turn that ran when this opened; other days start with the turn that would be running. */
  const fields = (): DutyFields => {
    const same = was && form.every === was.form.every && form.weekday === was.form.weekday && form.zone === was.form.zone;
    return { title: plain(form.title, TITLE_MAX), people: form.people, every: form.every, zone: form.zone, start: same ? was.now.start : startFor(form.every, form.weekday, dayIn(form.zone, team.time())) };
  };
  const save = async () => {
    if (busy) return;
    if (!plain(form.title, TITLE_MAX)) return refuse("title", "Give the duty a name first.");
    if ([...form.title.trim()].length > TITLE_MAX) return refuse("title", `Keep the name to ${TITLE_MAX} characters.`);
    if (!form.people.length) return refuse("people", "Choose who takes turns first.");
    setBusy(true); setProblem(null);
    const v = fields(), why = await (was ? team.edit(was.duty, v) : team.add(v));
    setBusy(false);
    if (why) {
      setProblem({ what: null, why });
      const d = was && team.find(was.duty.key);
      if (was && d) { const cur = wasOf(d, team.time()); setWas(cur); setForm(onto(form, was.form, cur.form)); }
      return;
    }
    saved.current = true;
    close(false);
  };

  const title = was ? "Change this duty" : "Add a duty that goes round";
  if (!was && !saved.current && !busy && team.full(now)) return (
    <Dialog title={title} width={440} onClose={() => close(true)} footer={<Button kind="primary" onClick={() => close(true)}>Close</Button>}><p class="nd-say">{FULL}</p></Dialog>
  );
  const err = (what: "title" | "people") => (problem?.what === what ? problem.why : undefined);
  const free = team.people().filter((p) => !form.people.some((x) => x.id === p.id));
  const turns = was ? turnsIn(team.rows.value ?? [], was.duty.key) : {}, days = was ? daysIn(team.rows.value ?? [], was.duty.key) : {}, v = fields();
  const kept = was ? Object.keys(ahead(turns, was.duty, now)).length : 0;
  const ends = !!was && kept > 0 && (v.every !== was.form.every || (v.every !== "day" && form.weekday !== was.form.weekday));
  const seen: Duty | null = form.people.length ? { ...(was?.duty ?? { key: "", by: "", name: "", at: 0, seq: 0, pending: false }), ...v, ...turnsNow(v, ends ? {} : turns, now, days) } : null;
  const says = (d: Duty) => {
    const who = called(d.has.who, me), first = who === "you" ? "You" : who, forWhom = d.has.handed ? `, for ${called(d.has.by, me)}` : "", until = untilWords(d, now), then = thenWords(d, me, now);
    return `${first} ${who === "you" ? "have" : "has"} ${d.on && until !== "today" ? "it now" : "it"}${forWhom}${until ? `${forWhom ? "," : ""} ${until}` : ""}${then ? `, ${then}` : ""}.`;
  };
  const zones = [...new Set([was?.form.zone ?? form.zone, myZone()])];
  const move = (i: number) => {
    const people = [...form.people], p = people[i], up = people[i - 1];
    if (!p || !up) return;
    people[i - 1] = p; people[i] = up; next.current = p.id;
    set({ people }); setSaid(`${p.name}, ${i} of ${people.length}.`);
  };
  const drop = (i: number) => {
    const p = form.people[i], people = form.people.filter((_, k) => k !== i);
    next.current = (people[i] ?? people[i - 1])?.id ?? "-";
    set({ people }); setSaid(`${p?.name ?? ""} is taken out.`);
  };
  const when = was ? dayWords(was.duty.at, now) : "";
  const who = was ? `${was.duty.did === "changed" ? "Last changed" : was.duty.did === "back" ? "Put back" : "Added"} by ${was.duty.by === me ? "you" : was.duty.name || "a teammate"}${when ? `, ${when}` : ""}. ` : "";
  return (
    <Dialog title={title} width={440} onClose={stay}
      sub={`${who}Everyone in ${team.place()} sees whose turn it is, and members can change it.`}
      footer={<><Button kind="ghost" onClick={() => close(false)}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy} onClick={() => void save()}>{was ? "Save" : "Add"}</Button></>}>
      <div class="nd" ref={box}>
        <Field label="Name" name="duty-title" value={form.title} placeholder="Support" error={err("title")} onInput={(t) => set({ title: t })} onEnter={() => void save()} />
        <fieldset class="nd-list" aria-describedby={err("people") ? "du-why" : undefined}>
          <legend class="lbl">Who takes turns, in this order</legend>
          {form.people.length > 0 && (
            <ol class="du-people">
              {form.people.map((p, i) => (
                <li key={p.id} class="du-person" data-person={p.id}>
                  <span class="num du-no" aria-hidden="true">{i + 1}</span>
                  <span class="du-who"><bdi>{p.name}</bdi>{p.id === me ? " (you)" : ""}{team.left(p) && <span class="du-then"> no longer here</span>}</span>
                  {i > 0 && <IconButton icon="up" label={`Move ${p.name} up`} onClick={() => move(i)} />}
                  <IconButton icon="x" label={`Take ${p.name} out`} onClick={() => drop(i)} />
                </li>
              ))}
            </ol>
          )}
          {form.people.length < PEOPLE_MAX && free.length > 0 && (
            <div class="du-add"><Select key={ids(form.people)} ariaLabel="Add a person" value="" options={[{ value: "", label: form.people.length ? "Add another person" : "Add a person" }, ...free.map((p) => ({ value: p.id, label: p.id === me ? `${p.name} (you)` : p.name }))]}
              onChange={(x) => { const p = free.find((f) => f.id === x); if (p) { next.current = "-"; set({ people: [...form.people, p] }); setSaid(`${p.name} is added, ${form.people.length + 1} of ${form.people.length + 1}.`); } }} /></div>
          )}
          {!team.team.value && <p class="nd-say">Mini could not read who is in the team from Board, so only people who wrote something here can be chosen.</p>}
          {err("people") && <p id="du-why" class="nd-problem" role="alert">{err("people")}</p>}
        </fieldset>
        <div class="nd-until">
          <Select label="Changes" value={form.every} options={(["day", "week", "2weeks"] as const).map((e) => ({ value: e, label: EVERY_WORDS[e] }))} onChange={(every) => set({ every })} />
          {form.every !== "day" && <Select label="On" value={String(form.weekday)} options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: weekdayWords(d) }))} onChange={(d) => set({ weekday: Number(d) })} />}
        </div>
        {zones.length > 1 && <Select label="At midnight in" value={form.zone} options={zones.map((z) => ({ value: z, label: z === myZone() ? `${zoneWords(z)} (your time zone)` : zoneWords(z) }))} onChange={(zone) => set({ zone })} />}
        {seen && <p class="nd-say" role="status">{`${says(seen)} It changes at midnight in ${zoneWords(form.zone)}, at the same moment for everyone.`}</p>}
        {ends && <p class="nd-say" role="status">Turns that were handed over so far end with this change.</p>}
        {problem && problem.what === null && <p class="nd-problem" role="alert">{problem.why}</p>}
        {team.offline.value && <p class="nd-say" role="status">{`You are offline. ${was ? "Your change" : "The duty"} is sent when Mini is back online.`}</p>}
        <div class="sr" role="status">{said}</div>
      </div>
    </Dialog>
  );
}
