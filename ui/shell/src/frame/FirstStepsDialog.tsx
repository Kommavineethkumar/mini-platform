// The first steps a team gives everybody new to a workspace or project (docs/design/project-starters.md, "First steps"): written here
// once, one line each, with an item of the team's to open where there is one. Nothing is kept until "Save", and the notice takes it
// back. Below the list is how far each new teammate is, as they ticked it themselves.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Button, Dialog, Empty, ErrorNote, Field, IconButton, Select, Skeleton, Waiting, agoInline } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { useRowMotion } from "../pages/common/hooks";
import { STEPS_MAX, STEP_MAX, cleanSteps, doneWords, itemKey, moveStep, sameSteps, walkers, type Step, type StepItem } from "../state/firstSteps";
import { closeSteps, keepSteps, mySteps, newStepId, readSteps, showOnHome, stepsSheet, tellsTeam, undoSteps, type Steps } from "../state/firstStepsStore";
import type { Missing } from "../state/stepsMissing";
import { addFirst, lookedAt, putMissingAway } from "../state/stepsMissingStore";
import { sharedViews } from "../state/sharedItems";
import { placeName, placeWord } from "../state/starters";
import { appById, toast } from "../state/store";
import { loadShelf, shelfOf } from "../state/teamShelf";
import { shelfOrder } from "../state/teamShelfLogic";
import "./firstSteps.css";

export function FirstStepsDialog() {
  const scope = stepsSheet.value;
  return scope ? <Write key={scope.key} scope={scope} /> : null;
}

/** What a first step may be, for somebody who starts from nothing. */
const LIKE = ["Read the brief", "Say hello to whoever leads it", "Pick a task that nobody has"];
const blank = (): Step => ({ id: newStepId(), text: "" });
const cut = (v: string): string => [...v].slice(0, STEP_MAX).join("");

/** What a step can open: what is on the team shelf, then what is open here now. */
function itemsOf(scope: CollabScope): StepItem[] {
  const kept = shelfOrder((shelfOf(scope)?.entries ?? new Map()).values()).map((e): StepItem => ({ app: e.app, key: e.key, title: e.title, ...(e.view ? { view: e.view } : {}) }));
  const open = [...sharedViews.value.values()].filter((v) => v.scope.key === scope.key).map((v): StepItem => ({ app: v.appId, key: v.key, title: v.title, view: v.viewId }));
  return [...new Map([...open, ...kept].map((i) => [itemKey(i), i])).values()].sort((a, b) => a.title.localeCompare(b.title));
}

function Write({ scope }: { scope: CollabScope }) {
  const place = placeName(scope), word = placeWord(scope), may = tellsTeam(scope), me = scope.self?.id;
  const [read, setRead] = useState<Steps | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [steps, setSteps] = useState<Step[] | null>(null), [focus, setFocus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  /** What a teammate missed and is a step now, by that step, and what was put away. */
  const [taken, setTaken] = useState<Record<string, string>>({}), [gone, setGone] = useState<readonly string[]>([]);
  const live = useRef(true), rows = useRef<HTMLUListElement>(null), left = useRef<HTMLUListElement>(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    setFailed(false);
    readSteps(scope).then((r) => {
      if (!live.current) return;
      const steps = r.list?.steps.length ? r.list.steps : [blank(), blank(), blank()], first = r.missing.find((m) => m.id === addFirst.peek());
      addFirst.value = null; setRead(r);
      if (first && steps.length < STEPS_MAX) { const s = { ...blank(), text: first.text }; setSteps([...steps, s]); setTaken({ [s.id]: first.id }); setFocus(s.id); return; }
      setSteps(steps);
      // The Close or Try again that had the keyboard is gone once the list is here: it goes to the first step, as in Who to ask.
      if (may) setFocus(steps[0].id);
    }, () => { if (live.current) setFailed(true); });
    void loadShelf(scope);
  }, [turn]);
  useEffect(() => { if (focus) { rows.current?.querySelector<HTMLElement>(`[data-step="${focus}"] input`)?.focus(); setFocus(null); } }, [focus]);

  const items = itemsOf(scope), was = read?.list ?? null, draft = steps ?? [], clean = useMemo(() => cleanSteps(draft), [draft]);
  const same = sameSteps(draft, was?.steps ?? []), empty = !clean.length, who = walkers(was?.steps ?? [], read?.progress ?? []);
  const change = (id: string, to: Partial<Step>) => { setSteps(draft.map((s) => (s.id === id ? { ...s, ...to } : s))); setError(undefined); };
  const add = (after = draft.length - 1) => { if (draft.length >= STEPS_MAX) return; const s = blank(); setSteps([...draft.slice(0, after + 1), s, ...draft.slice(after + 1)]); setFocus(s.id); };
  const drop = (i: number) => { const next = draft.filter((_, n) => n !== i), near = next[Math.min(i, next.length - 1)]; if (near) { setSteps(next); setFocus(near.id); } else { const s = blank(); setSteps([s]); setFocus(s.id); } };
  const missed = (may ? read?.missing ?? [] : []).filter((m) => m.who.id !== me && !gone.includes(m.id) && !draft.some((s) => taken[s.id] === m.id));
  const take = (m: Missing) => { if (draft.length >= STEPS_MAX) return; const s = { ...blank(), text: m.text }; setSteps([...draft.filter((x) => x.text.trim()), s]); setTaken({ ...taken, [s.id]: m.id }); setFocus(s.id); setError(undefined); };
  useRowMotion(rows, steps?.map((s) => s.id), { selector: "li[data-step]" });
  useRowMotion(left, read ? missed.map((m) => m.id) : undefined);
  const choices = (s: Step) => {
    const all = !s.item || items.some((i) => itemKey(i) === itemKey(s.item as StepItem)) ? items : [s.item, ...items];
    return { all, options: [{ value: "", label: "Opens nothing" }, ...all.map((i) => ({ value: itemKey(i), label: `${i.title} (${appById.value.get(i.app)?.manifest.name ?? "an app that is not here"})` }))] };
  };

  const save = async () => {
    if (busy || same) return;
    setBusy(true); setError(undefined);
    try {
      const kept = await keepSteps(scope, draft, was), used = clean.flatMap((s) => taken[s.id] ?? []);
      // The steps are kept either way: what could not be crossed off is only offered once more.
      const crossed = await lookedAt(scope, used).then(() => used, () => []);
      if (live.current) closeSteps();
      toast(empty ? `Nobody new to ${place} gets first steps now` : `Everyone new to ${place} finds ${clean.length === 1 ? "this step" : `these ${clean.length} steps`} on Home`, { action: "Undo", undo: true, onAction: () => { void undoSteps(scope, kept); void lookedAt(scope, crossed, false).catch(() => undefined); } });
    } catch (e) {
      // What is there now comes first, so that the next save goes over that.
      const now = await readSteps(scope).catch(() => null);
      if (live.current) { if (now) setRead(now); setError((e as Error).message); setBusy(false); } else toast((e as Error).message, { icon: "warn" });
    }
  };

  return (
    <Dialog class="steps" title={`First steps in ${place}`} sub={may ? `Everyone new to this ${word} finds them on Home, with ticks of their own.` : `What everyone new to this ${word} finds on Home.`} width={680} onClose={busy ? undefined : closeSteps} footer={may && read && !failed ? <>
      <Button onClick={closeSteps} disabled={busy}>Cancel</Button>
      <Button kind="primary" onClick={() => void save()} disabled={busy || same}>{busy ? "Saving…" : empty && was ? "Take the list away" : "Save first steps"}</Button>
    </> : <Button onClick={closeSteps}>Close</Button>}>
      {failed && !read ? (
        <Empty icon="warn" title={`Mini could not read this ${word}`} sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
      ) : !read ? (
        <Waiting class="steps-write" role="status" aria-label={`Reading the first steps in ${place}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
      ) : !may ? (
        was ? <ol class="steps-read">{was.steps.map((s) => <li key={s.id}>{s.text}</li>)}</ol>
          : <Empty icon="check" title={`${place} has no first steps yet`} sub={`Someone who can change this ${word} can write them.`} />
      ) : <>
        <ul class="steps-write" ref={rows} aria-label="First steps">
          {draft.map((s, i) => {
            const { all, options } = choices(s), n = i + 1;
            return (
              <li key={s.id} data-step={s.id} data-flip-key={s.id}>
                <Field ariaLabel={`Step ${n}`} value={s.text} placeholder={was ? "What to do" : LIKE[i] ?? "What to do"} disabled={busy} onInput={(v) => change(s.id, { text: cut(v) })} onEnter={() => add(i)} />
                <Select ariaLabel={`What step ${n} opens`} value={s.item ? itemKey(s.item) : ""} options={options} disabled={busy} onChange={(v) => change(s.id, { item: all.find((x) => itemKey(x) === v) })} />
                <div class="steps-write-acts">
                  <IconButton icon="up" label={`Move step ${n} up`} disabled={busy || i === 0} onClick={() => setSteps(moveStep(draft, i, -1))} />
                  <IconButton icon="down" label={`Move step ${n} down`} disabled={busy || i === draft.length - 1} onClick={() => setSteps(moveStep(draft, i, 1))} />
                  <IconButton icon="trash" label={`Take out step ${n}`} disabled={busy} onClick={() => drop(i)} />
                </div>
              </li>
            );
          })}
        </ul>
        <div class="steps-line">
          <Button size="sm" icon="plus" onClick={() => add()} disabled={busy || draft.length >= STEPS_MAX}>Add a step</Button>
          <p>{draft.length >= STEPS_MAX ? `${STEPS_MAX} steps are the most a list holds.` : items.length ? "A step can open what is on the team shelf or open here now." : "Keep something on the team shelf, and a step can open it."}</p>
        </div>
      </>}
      {!!missed.length && (
        <section class="steps-who" aria-labelledby="steps-missing">
          <h3 id="steps-missing">What new teammates missed</h3>
          <ul ref={left}>{missed.map((m) => (
            <li key={m.id} data-flip-key={m.id}><span class="steps-missing">{m.text}<small>{m.who.name}, {agoInline(m.at)}</small></span>
              <Button size="sm" label={`Add “${m.text}” as a step`} disabled={busy || draft.length >= STEPS_MAX} onClick={() => take(m)}>Add as a step</Button>
              <Button size="sm" kind="ghost" label={`Put “${m.text}” away`} disabled={busy} onClick={() => { void putMissingAway(scope, m).then((ok) => { if (ok && live.current) setGone((g) => [...g, m.id]); }); }}>Put away</Button>
            </li>))}</ul>
        </section>
      )}
      {was && who.length > 0 && (
        <section class="steps-who" aria-labelledby="steps-who">
          <h3 id="steps-who">How far everyone is</h3>
          <ul>{who.map((w) => <li key={w.who.id}><Avatar name={w.who.name} size={24} /><span>{w.who.id === me ? "You" : w.who.name}</span><small>{doneWords(w.n, was.steps.length)}, {agoInline(w.at)}</small></li>)}</ul>
        </section>
      )}
      {was && mySteps.value?.scope.key !== scope.key && (
        <div class="steps-line"><p>They are not on your own Home.</p><Button size="sm" onClick={() => { showOnHome(scope); closeSteps(); toast(`The first steps in ${place} are on your Home`); }} disabled={busy}>Show them on my Home</Button></div>
      )}
      <ErrorNote error={error} />
    </Dialog>
  );
}
