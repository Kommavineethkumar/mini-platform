// Start a workspace or project with a set of first items (docs/design/project-starters.md): choose the set, say what it is about and
// when, and see every item it would add before any is made. One press adds them; the notice after it, and the command bar for a
// day, take them out again. The team's own sets (state/savedSets.ts) are in the list too.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Icon, Radio, RollingTally, Select } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { useSettlePicked } from "../pages/common/hooks";
import { AppIcon } from "../pages/common/ui";
import { announce } from "../state/announce";
import { readSteps } from "../state/firstStepsStore";
import type { Member } from "../state/newHere";
import { toast } from "../state/store";
import { canKeepSet, closeStarters, openShape, placeName, placeWord, readStarted, starterAppHere, starterOffer, starterSheet, undoStarter, type Started } from "../state/starters";
import { putSetBack, removeSet, savedSets } from "../state/savedSets";
import type { SavedSet } from "../state/shapeOf";
import { STARTER_APPS, STARTER_KINDS } from "../state/starterApps";
import { NAME_MAX, STARTER_SETS, firstDate, itemLine, planLists, planStarter } from "../state/starterSets";
import { askable, readAsk } from "../state/whoToAskStore";
import { focusFrontView } from "./focusReturn";
import { since } from "./KickOffCard";
import "./starters.css";

export function StarterDialog() {
  const scope = starterSheet.value;
  return scope ? <Starter key={scope.key} scope={scope} /> : null;
}

const count = (n: number): string => `${n} ${n === 1 ? "item" : "items"}`;

function Starter({ scope }: { scope: CollabScope }) {
  const now = useRef(Date.now()).current, place = placeName(scope);
  const [setId, setSetId] = useState(STARTER_SETS[0].id);
  const [ours, setOurs] = useState<SavedSet[]>([]);
  const own = ours.find((s) => s.set.id === setId), set = own?.set ?? STARTER_SETS.find((s) => s.id === setId) ?? STARTER_SETS[0];
  const [name, setName] = useState("");
  // The day as typed; until then the one the set starts out with.
  const [typed, setTyped] = useState<string | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [started, setStarted] = useState<Started | null>(null);
  // The lists for the people here: what the place has of its own already, whom a topic can name, and who was chosen for each.
  const [has, setHas] = useState({ steps: false, topics: false }), [people, setPeople] = useState<Member[]>([]), [who, setWho] = useState<Readonly<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const live = useRef(true), radios = useRef<HTMLFieldSetElement>(null), items = useRef<HTMLDivElement>(null);
  useSettlePicked(items, set.id);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { readStarted(scope).then((s) => { if (live.current) setStarted(s); }, () => { /* the press asks again */ }); }, []);
  useEffect(() => { savedSets(scope).then((l) => { if (live.current) setOurs(l); }, () => { /* Mini's own sets are there */ }); }, []);

  useEffect(() => {
    if (!set.steps && !set.topics) return;
    // Not known is as good as not there: the press never writes over a list.
    Promise.all([readSteps(scope).then((s) => !!s.list), readAsk(scope).then(Boolean)]).then(([steps, topics]) => { if (live.current) setHas({ steps, topics }); }, () => { /* the press finds out */ });
    if (set.topics) void askable(scope).then((a) => { if (live.current) setPeople(a.people); });
    // Read again after a press that did not go through: a teammate may have written one of the lists meanwhile.
  }, [set, error]);

  const date = typed ?? firstDate(set, now);
  const plan = useMemo(() => planStarter(set, { name: name.trim() || place, date, now }), [set, name, date]);
  const lists = useMemo(() => planLists(set, { name: name.trim() || place }, plan ?? []), [set, name, plan]);
  const past = !!plan && date < firstDate({ ...set, dateIn: 0 }, now) && new Date(`${date}T23:59:59`).getTime() < now;
  const here = STARTER_KINDS.filter((k) => starterAppHere(STARTER_APPS[k].id)), away = STARTER_KINDS.filter((k) => !here.includes(k) && plan?.some((p) => p.kind === k));
  const offered = (plan ?? []).filter((p) => here.includes(p.kind)), chosen = offered.filter((p) => !off.has(p.id));
  const steps = has.steps ? [] : lists.steps.filter((s) => !off.has(s.id)), topics = has.topics ? [] : lists.topics.flatMap((t) => { const p = people.find((m) => m.userId === who[t.id]); return p ? [{ ...t, who: { id: p.userId, name: p.name } }] : []; });
  const total = chosen.length + steps.length + topics.length;
  const dateError = !plan ? "Choose a day." : past ? "Choose today or a later day." : undefined;

  const make = async () => {
    if (busy || !total || dateError) return;
    setBusy(true); setError(undefined);
    try {
      const { makeStarter, openFirst } = await import("../state/starterMake");
      const made = await makeStarter(scope, set, name.trim() || place, chosen, { steps, topics });
      if (live.current) closeStarters();
      toast(`${count(made.count)} added to ${place}`, { action: "Undo", undo: true, ttl: 12_000, onAction: () => { void undoStarter(scope, made); } });
      if (openFirst(made)) focusFrontView();
    } catch (e) {
      const why = e instanceof Error && e.name !== "TypeError" ? e.message : "The items could not be added. Try again.";
      if (live.current) { setError(why); setBusy(false); } else toast(why, { icon: "warn" });
    }
  };
  const choose = (id: string, title: string) => { setSetId(id); setTyped(null); setOff(new Set()); setWho({}); announce(`${title}. The list below has changed.`); };
  const takeOut = async (s: SavedSet) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      const gone = await removeSet(scope, s);
      if (gone) toast(`“${s.set.name}” is taken out for everyone in ${scope.label.workspace}`, { action: "Undo", undo: true, onAction: () => { putSetBack(scope, s).catch((e: Error) => toast(e.message, { icon: "warn" })); } });
      const now = await savedSets(scope).catch(() => ours.filter((x) => x !== s));
      if (live.current) { setOurs(now); choose(STARTER_SETS[0].id, STARTER_SETS[0].name); radios.current?.querySelector("input")?.focus(); }
    } catch (e) { if (live.current) setError((e as Error).message); }
    if (live.current) setBusy(false);
  };

  return (
    <Dialog class="starter" title={`Start ${place} with a set`} sub={`First items for everyone in this ${placeWord(scope)}. Nothing is added until you say so.`} width={600} onClose={busy ? undefined : closeStarters} footer={<>
      <Button onClick={closeStarters} disabled={busy}>Cancel</Button>
      <Button kind="primary" onClick={() => void make()} disabled={busy || !total || !!dateError}>{busy ? "Adding…" : total ? <span>Add <RollingTally value={total} /> {total === 1 ? "item" : "items"}</span> : "Add items"}</Button>
    </>}>
      {started && <p class="starter-was">{started.by.id === scope.self?.id ? "You" : started.by.name} started this {placeWord(scope)} with “{started.name}” {since(started.at)}. Another set is added beside what is there.</p>}
      <fieldset ref={radios} class="starter-sets" disabled={busy}>
        <legend class="lbl">Set</legend>
        {STARTER_SETS.map((s) => <Radio key={s.id} name="starter-set" checked={s.id === setId} onChange={() => choose(s.id, s.name)} label={s.name} sub={s.blurb} disabled={busy} />)}
        {ours.map(({ set: s, by }) => <Radio key={s.id} name="starter-set" checked={s.id === setId} onChange={() => choose(s.id, s.name)} label={s.name} sub={`${s.blurb}. Saved by ${by.id === scope.self?.id ? "you" : by.name}`} disabled={busy} />)}
        {canKeepSet.value && (own || starterOffer.value?.key !== scope.key) && (
          <div class="starter-own">
            {own && <Button class="flush" size="sm" kind="ghost" onClick={() => void takeOut(own)}>Take out this set</Button>}
            {starterOffer.value?.key !== scope.key && <Button class={own ? undefined : "flush"} size="sm" kind="ghost" onClick={() => { closeStarters(); openShape(scope); }}>Save this {placeWord(scope)} as a set…</Button>}
          </div>
        )}
      </fieldset>
      <div class="starter-asks">
        <Field label={set.nameLabel} value={name} placeholder={place} onInput={(v) => setName([...v].slice(0, NAME_MAX).join(""))} disabled={busy} />
        <Field label={set.dateLabel} type="date" value={date} onInput={setTyped} error={dateError} disabled={busy} />
      </div>
      <div ref={items} class="starter-plan">
        {here.map((kind) => {
          const mine = offered.filter((p) => p.kind === kind), app = STARTER_APPS[kind];
          if (!mine.length) return null;
          return (
            <fieldset key={kind} disabled={busy}>
              <legend><AppIcon appId={app.id} name={app.name} size={18} /><span>{app.name}</span></legend>
              {mine.map((p) => (
                <Checkbox key={p.id} checked={!off.has(p.id)} disabled={busy} label={p.title} sub={itemLine(p)}
                  onChange={(on) => { const next = new Set(off); if (on) next.delete(p.id); else next.add(p.id); setOff(next); }} />
              ))}
            </fieldset>
          );
        })}
        {!!lists.steps.length && !has.steps && (
          <fieldset disabled={busy}>
            <legend><Icon name="check" size={18} /><span>First steps for everyone new</span></legend>
            {lists.steps.map((s) => (
              <Checkbox key={s.id} checked={!off.has(s.id)} disabled={busy} label={s.text} sub={s.note && chosen.some((p) => p.id === s.note?.id) ? `Opens ${s.note.title}` : undefined}
                onChange={(on) => { const next = new Set(off); if (on) next.delete(s.id); else next.add(s.id); setOff(next); }} />
            ))}
          </fieldset>
        )}
        {!!lists.topics.length && !has.topics && (
          <fieldset disabled={busy}>
            <legend><Icon name="users" size={18} /><span>Who to ask</span></legend>
            {lists.topics.map((t) => (
              <Select key={t.id} label={t.topic} hint={t.covers} value={who[t.id] ?? ""} disabled={busy} onChange={(v) => setWho({ ...who, [t.id]: v })}
                options={[{ value: "", label: "Nobody yet" }, ...people.map((p) => ({ value: p.userId, label: p.userId === scope.self?.id ? `${p.name} (you)` : p.name }))]} />
            ))}
            <p class="starter-more">A topic with nobody is left out. Mini does not tell anyone that you named them, so ask them first.</p>
          </fieldset>
        )}
        {(["steps", "topics"] as const).map((k) => has[k] && !!lists[k].length && <p class="starter-away" key={k}>{place} has its own {k === "steps" ? "first steps" : "list of who to ask"} already, so {k === "steps" ? "these are" : "this one is"} left out.</p>)}
        {!!away.length && <p class="starter-away">{away.map((k) => STARTER_APPS[k].name).join(" and ")} {away.length > 1 ? "are" : "is"} not turned on here, so {away.length > 1 ? "their" : "its"} items are left out.</p>}
      </div>
      <ErrorNote error={error} />
    </Dialog>
  );
}
