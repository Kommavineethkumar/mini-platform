// The two small dialogs of a set of sidebar widgets (state/mySets.ts): its name, and when it comes by itself: at set times,
// in a project, or both. Opened by `setAsk` from the Widget Gallery, a widget's menu or the command bar.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Dialog, ErrorNote, Field, Listbox, SettingRow, Toggle } from "@mini/kit";
import { crossing, MY_SET_NAME_MAX, nameProblem, type MySet, type SetWhen } from "../../state/mySets";
import { FULL_WORDS, keepShown, renameMySet, saveShows, setAsk, setsFull, setWhenWords, staysAfter } from "../../state/mySetsStore";
import { placeName, placeNow, places } from "../../state/projectsStore";
import { clockValue, DAY_MIN, parseClock, WEEKDAYS, WEEKDAYS_SHORT } from "../../state/weekTimes";
import { mySets } from "../../state/widgets";
import { ProjectWidgetsDialog } from "./ProjectWidgetsDialog";
import "./widgetSetDialogs.css";

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const WORK_DAY: SetWhen = { days: [1, 2, 3, 4, 5], from: 9 * 60, to: 18 * 60 };
const close = () => { setAsk.value = null; };

function NameDialog({ set }: { set?: MySet }) {
  const [name, setName] = useState(set?.name ?? "");
  const [err, setErr] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLInputElement>("input")?.select(); }, []);
  const save = () => {
    if (set && name.trim() === set.name && !set.auto) { close(); return; }
    const s = mySets.peek();
    const why = nameProblem(s, name, set?.id) || (setsFull(s) && (!set || set.auto) ? FULL_WORDS : "");
    if (why) { setErr(why); return; }
    close();
    if (set) renameMySet(set.id, name); else keepShown(name);
  };
  return (
    <Dialog title={set ? "Rename set" : "Keep these widgets as a set"} sub={set ? undefined : "Your sidebar's widgets, in this order and look, to show again in one press."} width={420} onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" onClick={save}>{set ? "Rename" : "Keep"}</Button></>}>
      <div ref={box}><Field label="Name" value={name} placeholder="Work, Home, a project" maxLength={MY_SET_NAME_MAX} onInput={(v) => { setName(v.slice(0, MY_SET_NAME_MAX)); setErr(""); }} autoFocus onEnter={save} /></div>
      <ErrorNote error={err} />
    </Dialog>
  );
}

/** What the dialog says: when the set shows, what follows it, and which of two rules wins. */
function saidOf(o: { set: MySet; when: SetWhen | null; timesOn: boolean; days: boolean; project: string | null }): string[] {
  const s = mySets.value, name = placeName(o.project ?? undefined);
  const others = o.when ? crossing(s.sets, o.set.id, o.when) : [];
  const timed = !!o.when || s.sets.some((x) => x.id !== o.set.id && x.when);
  const taken = o.project ? s.sets.find((x) => x.id !== o.set.id && x.project === o.project) : undefined;
  const here = !!o.project && placeNow.value === o.project, stays = staysAfter(o.set.id, here);
  const after = (back: string) => (stays ? "It is in the sidebar now, so it stays after that until you show another." : back);
  if (o.timesOn && !o.when) return [o.days ? "Choose two different times." : "Choose at least one day."];
  return [
    ...(o.when ? [`Shows ${setWhenWords(o.when)}.${name ? "" : ` ${after("After that, the widgets from before come back.")}`}`] : []),
    ...(others[0] ? [`${others[0].name} shows at some of the same times: the one that starts later is shown.`] : []),
    ...(name ? [`${o.when ? "It also shows" : "Shows"} while you are in ${name}. ${after("When you leave, the widgets from before come back.")}`] : []),
    ...(here && !stays && o.project !== o.set.project ? ["You are in it now, so it shows when you save."] : []),
    ...(name && timed ? [`${name} comes first: set times wait until you leave it.`] : []),
    ...(!name && o.when && s.sets.some((x) => x.id !== o.set.id && placeName(x.project)) ? ["In a project with a set of its own, that one is shown and this waits."] : []),
    ...(taken ? [`${taken.name} shows in ${name} now. This one takes its place there.`] : []),
  ];
}

/** Its set times and, where there are projects, the one it belongs to. Without projects there is one thing to set, so no switches. */
function WhenDialog({ set }: { set: MySet }) {
  const list = places.value, withPlaces = list.length > 0;
  const [timesOn, setTimesOn] = useState(!!set.when || !withPlaces);
  const [when, setWhen] = useState<SetWhen>(set.when ?? WORK_DAY);
  const [from, setFrom] = useState(clockValue(when.from)), [to, setTo] = useState(clockValue(when.to));
  const known = list.some((p) => p.key === set.project);
  const [placeOn, setPlaceOn] = useState(known);
  const [place, setPlace] = useState((known ? set.project : list.find((p) => p.key === placeNow.peek())?.key ?? list[0]?.key) ?? "");
  const a = parseClock(from), b = to === "00:00" ? DAY_MIN : parseClock(to);
  const next: SetWhen | null = timesOn && a !== null && a < DAY_MIN && b !== null && a !== b && when.days.length ? { days: when.days, from: a, to: b } : null;
  // A project of another workspace is not in the list: it stays as it was.
  const project = withPlaces && placeOn ? place : known ? null : set.project ?? null;
  const flip = (d: number) => setWhen({ ...when, days: when.days.includes(d) ? when.days.filter((x) => x !== d) : [...when.days, d].sort((x, y) => x - y) });
  const said = saidOf({ set, when: next, timesOn, days: when.days.length > 0, project: placeOn ? project : null });
  const save = () => { close(); saveShows(set.id, { when: next, project }); };
  const times = (
    <>
      <ChipGroup label="Days">
        {WEEK.map((d) => <Chip key={d} size="sm" pressed={when.days.includes(d)} label={WEEKDAYS[d]} onClick={() => flip(d)}>{WEEKDAYS_SHORT[d]}</Chip>)}
      </ChipGroup>
      <div class="mset-times">
        <Field label="From" type="time" value={from} width={130} onInput={setFrom} />
        <Field label="To" type="time" value={to} width={130} onInput={setTo} />
      </div>
    </>
  );
  return (
    <Dialog title={`When ${set.name} shows by itself`} width={440} onClose={close}
      footer={<>
        {!withPlaces && set.when && <Button kind="ghost" onClick={() => { close(); saveShows(set.id, { when: null, project }); }}>Turn off</Button>}
        <span style={{ flex: 1 }} />
        <Button onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={timesOn && !next} onClick={save}>Save</Button>
      </>}>
      <div class="mset-when">
        {withPlaces ? (
          <div>
            <SettingRow first title="Show at set times" control={<Toggle label="Show at set times" on={timesOn} onChange={setTimesOn} />} />
            {timesOn && <div class="mset-part">{times}</div>}
            <SettingRow title="Show while I am in a project" control={<Toggle label="Show while I am in a project" on={placeOn} onChange={setPlaceOn} />} />
            {placeOn && <div class="mset-part"><Listbox ariaLabel="Project" width={220} value={place} onChange={setPlace} options={list.map((p) => ({ value: p.key, label: p.name }))} /></div>}
          </div>
        ) : times}
        <p class="mset-said" role="status">{said.length ? said.join(" ") : "It shows only when you choose it."}</p>
        {said.length > 0 && <p class="mset-said">{next && !(project && project === placeNow.value) ? "What you see now stays until then, and you" : "You"} can always show another set yourself. Changes you make while it shows are kept in it.</p>}
      </div>
    </Dialog>
  );
}

export function WidgetSetDialogs() {
  const ask = setAsk.value;
  if (!ask) return null;
  if (ask.kind === "keep") return <NameDialog />;
  if (ask.kind === "project") return <ProjectWidgetsDialog key={ask.project} project={ask.project} />;
  const set = mySets.value.sets.find((x) => x.id === ask.id);
  if (!set) return null;
  return ask.kind === "rename" ? <NameDialog key={set.id} set={set} /> : <WhenDialog key={set.id} set={set} />;
}
