// The two small dialogs of a set of sidebar widgets (state/mySets.ts): its name, and the times it comes by itself. Opened by
// `setAsk` from the Widget Gallery, a widget's menu or the command bar.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Dialog, ErrorNote, Field } from "@mini/kit";
import { crossing, MY_SET_NAME_MAX, nameProblem, type MySet, type SetWhen } from "../../state/mySets";
import { FULL_WORDS, keepShown, renameMySet, saveWhen, setAsk, setsFull, setWhenWords, staysAfter } from "../../state/mySetsStore";
import { clockValue, DAY_MIN, parseClock, WEEKDAYS, WEEKDAYS_SHORT } from "../../state/weekTimes";
import { mySets } from "../../state/widgets";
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
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={save}>{set ? "Rename" : "Keep"}</Button></>}>
      <div ref={box}><Field label="Name" value={name} placeholder="Work, Home, a project" onInput={(v) => { setName(v.slice(0, MY_SET_NAME_MAX)); setErr(""); }} autoFocus onEnter={save} /></div>
      <ErrorNote error={err} />
    </Dialog>
  );
}

function WhenDialog({ set }: { set: MySet }) {
  const [when, setWhen] = useState<SetWhen>(set.when ?? WORK_DAY);
  const [from, setFrom] = useState(clockValue(when.from)), [to, setTo] = useState(clockValue(when.to));
  const a = parseClock(from), b = to === "00:00" ? DAY_MIN : parseClock(to);
  const next: SetWhen | null = a !== null && a < DAY_MIN && b !== null && a !== b && when.days.length ? { days: when.days, from: a, to: b } : null;
  const others = next ? crossing(mySets.value.sets, set.id, next) : [];
  const flip = (d: number) => setWhen({ ...when, days: when.days.includes(d) ? when.days.filter((x) => x !== d) : [...when.days, d].sort((x, y) => x - y) });
  return (
    <Dialog title={`When ${set.name} shows by itself`} width={440} onClose={close}
      footer={<>
        {set.when && <Button kind="ghost" onClick={() => { close(); saveWhen(set.id, null); }}>Turn off</Button>}
        <span style={{ flex: 1 }} />
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={!next} onClick={() => { if (next) { close(); saveWhen(set.id, next); } }}>Save</Button>
      </>}>
      <div class="mset-when">
        <ChipGroup label="Days">
          {WEEK.map((d) => <Chip key={d} size="sm" pressed={when.days.includes(d)} label={WEEKDAYS[d]} onClick={() => flip(d)}>{WEEKDAYS_SHORT[d]}</Chip>)}
        </ChipGroup>
        <div class="mset-times">
          <Field label="From" type="time" value={from} width={130} onInput={setFrom} />
          <Field label="To" type="time" value={to} width={130} onInput={setTo} />
        </div>
        <p class="mset-said" role="status">
          {next ? `Shows ${setWhenWords(next)}. ${staysAfter(set.id) ? "It is in the sidebar now, so it stays after that until you show another." : "After that, the widgets from before come back."}`
            : when.days.length ? "Choose two different times." : "Choose at least one day."}
          {others[0] && ` ${others[0].name} shows at some of the same times: the one that starts later is shown.`}
        </p>
        <p class="mset-said">What you see now stays until then, and you can always show another set yourself. Changes you make while it shows are kept in it.</p>
      </div>
    </Dialog>
  );
}

export function WidgetSetDialogs() {
  const ask = setAsk.value;
  if (!ask) return null;
  if (ask.kind === "keep") return <NameDialog />;
  const set = mySets.value.sets.find((x) => x.id === ask.id);
  if (!set) return null;
  return ask.kind === "rename" ? <NameDialog key={set.id} set={set} /> : <WhenDialog key={set.id} set={set} />;
}
