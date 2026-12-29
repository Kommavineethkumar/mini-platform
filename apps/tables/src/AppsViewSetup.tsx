// What is in a view over several apps, for a new one and for one the team has: which records, and which of their fields say how far each
// is, who has it and when it is due. Mini finds the fields itself. Only somebody who wants others opens them.
import { AppIcon, BusyButton, Button, Checkbox, Dialog, Field, Select } from "@mini/kit";
import { useState } from "preact/hooks";
import { appIcon } from "./AppsRow";
import { fieldsFor, fromKind, type FromApp, isWork, kindId, type ListedView, type MadeKind, MOST_KINDS, newView, type Role, ROLES, rolesOf, suggestName, upper, viewName } from "./appsModel";
import type { TeamViews } from "./useTeamViews";
import { roomWords } from "./useTeamRoom";

const ROLE: Record<Role, { name: string; none: string }> = { status: { name: "Status", none: "No status" }, who: { name: "Person", none: "No person" }, date: { name: "Date", none: "No date" } };
/** With this many of them or fewer, a new view begins with all the records that somebody does or has. */
const ALL = 6;

export function AppsViewSetup({ views, view, kinds, onDone, onClose }: { views: TeamViews; /** The view that is changed; without it, a new one. */ view?: ListedView; kinds: readonly MadeKind[]; onDone: (v: ListedView) => void; onClose: () => void }) {
  // Records of an app that is not in this Mini stay in the view: a teammate has it.
  const [away] = useState<FromApp[]>(() => (view?.from ?? []).filter((f) => !kinds.some((k) => kindId(k) === kindId(f))));
  const work = kinds.filter(isWork), begin = work.length ? work : kinds;
  const [chosen, setChosen] = useState<ReadonlyMap<string, FromApp>>(() => new Map((view ? view.from : begin.length <= ALL ? begin.map((k) => fromKind(k)) : []).map((f) => [kindId(f), f])));
  const [name, setName] = useState(view?.name ?? ""), [named, setNamed] = useState(!!view), [open, setOpen] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<{ name?: string; all?: string }>({});
  const from = [...away.filter((f) => chosen.has(kindId(f))), ...kinds.flatMap((k) => { const f = chosen.get(kindId(k)); return f ? [fromKind(k, f)] : []; })];
  const shown = named ? name : from.length ? suggestName(from) : "";
  const apps = [...new Set(kinds.map((k) => k.app))].map((app) => kinds.filter((k) => k.app === app).sort((a, b) => Number(isWork(b)) - Number(isWork(a))));
  const put = (id: string, f: FromApp | null) => { setError({}); setChosen((was) => { const next = new Map(was); if (f) next.set(id, f); else next.delete(id); return next; }); };
  const go = async () => {
    if (busy) return;
    const called = viewName(shown);
    if (!from.length) { setError({ all: "Choose at least one kind of record." }); return; }
    if (from.length > MOST_KINDS) { setError({ all: `A view shows up to ${MOST_KINDS} kinds of record. Take some out.` }); return; }
    if (!called) { setError({ name: "Give the view a name." }); return; }
    setBusy(true);
    try {
      const next = view ? { ...view, name: called, from } : newView(called, from, views.me, Date.now());
      await (view ? views.change(view, { name: called, from }) : views.make(next));
      onDone(next); onClose();
    } catch (e) { setBusy(false); setError({ all: e instanceof Error && e.message === "gone" ? "Somebody took this view off meanwhile." : `${roomWords(e)} Nothing was saved.` }); }
  };
  return (
    <Dialog title={view ? "What is shown" : "See several apps together"} sub={`Everyone in ${views.place} can open this view. The records stay in their apps.`} width={460} typed={[named ? name : "", from]} onClose={busy ? () => { /* it is on its way */ } : onClose}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void go()}>{view ? "Save" : "Make the view"}</BusyButton></>}>
      <div class="aps">
        {apps.map((some) => <fieldset key={some[0]?.app} class="aps-app">
          <legend><AppIcon src={appIcon(some[0]?.app ?? "")} size={16} fallback="grid" />{some[0]?.appName}</legend>
          {some.map((k) => { const id = kindId(k), f = chosen.get(id); return <Kind key={id} kind={k} from={f} open={open === id} onOpen={() => setOpen(open === id ? "" : id)} onPut={(to) => put(id, to)} />; })}
        </fieldset>)}
        {away.map((f) => <fieldset key={kindId(f)} class="aps-app"><legend>{f.appName}</legend>
          <Checkbox checked={chosen.has(kindId(f))} onChange={(on) => put(kindId(f), on ? f : null)} label={upper(f.many)} sub="This app does not share them with you here." />
        </fieldset>)}
        {error.all && <p class="aps-error" role="alert">{error.all}</p>}
        <Field label="Name of the view" value={shown} onInput={(v) => { setNamed(true); setName(v.slice(0, 80)); setError({}); }} onEnter={() => void go()} error={error.name} />
      </div>
    </Dialog>
  );
}

function Kind({ kind, from, open, onOpen, onPut }: { kind: MadeKind; from?: FromApp; open: boolean; onOpen: () => void; onPut: (f: FromApp | null) => void }) {
  const roles = from ? rolesOf(from, kind) : undefined, some = ROLES.filter((r) => fieldsFor(r, kind).length > 0), used = roles ? ROLES.flatMap((r) => roles[r]?.words ?? []) : [];
  return <div class="aps-kind">
    <Checkbox checked={!!from} onChange={(on) => onPut(on ? fromKind(kind) : null)} label={upper(kind.many)} />
    {from && some.length > 0 && <div class="aps-uses">
      <span>{used.length ? `With ${used.join(", ")}` : "Only the names"}</span>
      <Button size="sm" kind="ghost" expanded={open} label={open ? `Done with the fields of ${kind.many}` : `Change which fields of ${kind.many} are used`} onClick={onOpen}>{open ? "Done" : "Change"}</Button>
    </div>}
    {from && roles && open && <div class="aps-fields">{some.map((r) => <Select key={r} label={ROLE[r].name} value={roles[r]?.name ?? ""} options={[...fieldsFor(r, kind).map((f) => ({ value: f.name, label: upper(f.words) })), { value: "", label: ROLE[r].none }]} onChange={(v) => onPut({ ...from, [r]: v })} />)}</div>}
  </div>;
}
