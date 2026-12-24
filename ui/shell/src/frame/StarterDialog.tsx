// Start a workspace or project with a set of first items (docs/design/project-starters.md): choose the set, say what it is about and
// when, and see every item it would add before any is made. One press adds them; the notice after it, and the command bar for a
// day, take them out again.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Radio, ago } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { AppIcon } from "../pages/common/ui";
import { announce } from "../state/announce";
import { appById, toast } from "../state/store";
import { closeStarters, placeName, placeWord, readStarted, starterAppHere, starterSheet, undoStarter, type Started } from "../state/starters";
import { STARTER_APPS, STARTER_KINDS } from "../state/starterApps";
import { NAME_MAX, STARTER_SETS, firstDate, itemLine, planStarter } from "../state/starterSets";
import { focusFrontView } from "./focusReturn";
import "./starters.css";

export function StarterDialog() {
  const scope = starterSheet.value;
  return scope ? <Starter key={scope.key} scope={scope} /> : null;
}

const count = (n: number): string => `${n} ${n === 1 ? "item" : "items"}`;

function Starter({ scope }: { scope: CollabScope }) {
  const now = useRef(Date.now()).current, place = placeName(scope);
  const [setId, setSetId] = useState(STARTER_SETS[0].id);
  const set = STARTER_SETS.find((s) => s.id === setId) ?? STARTER_SETS[0];
  const [name, setName] = useState("");
  // The day as typed; until then the one the set starts out with.
  const [typed, setTyped] = useState<string | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [started, setStarted] = useState<Started | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { readStarted(scope).then((s) => { if (live.current) setStarted(s); }, () => { /* the press asks again */ }); }, []);

  const date = typed ?? firstDate(set, now);
  const plan = useMemo(() => planStarter(set, { name: name.trim() || place, date, now }), [set, name, date]);
  const past = !!plan && date < firstDate({ ...set, dateIn: 0 }, now) && new Date(`${date}T23:59:59`).getTime() < now;
  const here = STARTER_KINDS.filter((k) => starterAppHere(STARTER_APPS[k].id)), away = STARTER_KINDS.filter((k) => !here.includes(k) && plan?.some((p) => p.kind === k));
  const offered = (plan ?? []).filter((p) => here.includes(p.kind)), chosen = offered.filter((p) => !off.has(p.id));
  const dateError = !plan ? "Choose a day." : past ? "Choose today or a later day." : undefined;

  const make = async () => {
    if (busy || !chosen.length || dateError) return;
    setBusy(true); setError(undefined);
    try {
      const { makeStarter, openFirst } = await import("../state/starterMake");
      const made = await makeStarter(scope, set, name.trim() || place, chosen);
      if (live.current) closeStarters();
      toast(`${count(made.count)} added to ${place}`, { action: "Undo", undo: true, ttl: 12_000, onAction: () => { void undoStarter(scope, made); } });
      if (openFirst(made)) focusFrontView();
    } catch (e) {
      const why = e instanceof Error && e.name !== "TypeError" ? e.message : "The items could not be added. Try again.";
      if (live.current) { setError(why); setBusy(false); } else toast(why, { icon: "warn" });
    }
  };
  const choose = (id: string) => { setSetId(id); setTyped(null); setOff(new Set()); announce(`${STARTER_SETS.find((s) => s.id === id)?.name}. The list below has changed.`); };

  return (
    <Dialog class="starter" title={`Start ${place} with a set`} sub={`First items for everyone in this ${placeWord(scope)}. Nothing is added until you say so.`} width={600} onClose={busy ? undefined : closeStarters} footer={<>
      <Button onClick={closeStarters} disabled={busy}>Cancel</Button>
      <Button kind="primary" onClick={() => void make()} disabled={busy || !chosen.length || !!dateError}>{busy ? "Adding…" : chosen.length ? `Add ${count(chosen.length)}` : "Add items"}</Button>
    </>}>
      {started && <p class="starter-was">{started.by.id === scope.self?.id ? "You" : started.by.name} started this {placeWord(scope)} with “{started.name}” {ago(started.at)}. Another set is added beside what is there.</p>}
      <fieldset class="starter-sets" disabled={busy}>
        <legend class="lbl">Set</legend>
        {STARTER_SETS.map((s) => <Radio key={s.id} name="starter-set" checked={s.id === setId} onChange={() => choose(s.id)} label={s.name} sub={s.blurb} disabled={busy} />)}
      </fieldset>
      <div class="starter-asks">
        <Field label={set.nameLabel} value={name} placeholder={place} onInput={(v) => setName([...v].slice(0, NAME_MAX).join(""))} disabled={busy} />
        <Field label={set.dateLabel} type="date" value={date} onInput={setTyped} error={dateError} disabled={busy} />
      </div>
      <div class="starter-plan">
        {here.map((kind) => {
          const mine = offered.filter((p) => p.kind === kind), app = STARTER_APPS[kind];
          if (!mine.length) return null;
          return (
            <fieldset key={kind} disabled={busy}>
              <legend><AppIcon icon={appById.value.get(app.id)?.manifest.icon} name={app.name} size={18} /><span>{app.name}</span></legend>
              {mine.map((p) => (
                <Checkbox key={p.id} checked={!off.has(p.id)} disabled={busy} label={p.title} sub={itemLine(p)}
                  onChange={(on) => { const next = new Set(off); if (on) next.delete(p.id); else next.add(p.id); setOff(next); }} />
              ))}
            </fieldset>
          );
        })}
        {!!away.length && <p class="starter-away">{away.map((k) => STARTER_APPS[k].name).join(" and ")} {away.length > 1 ? "are" : "is"} not turned on here, so {away.length > 1 ? "their" : "its"} items are left out.</p>}
      </div>
      <ErrorNote error={error} />
    </Dialog>
  );
}
