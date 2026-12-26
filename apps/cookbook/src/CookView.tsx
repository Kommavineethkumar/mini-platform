// Cooking from a dish: large text, the ingredients to tick off, and the steps one at a time or all together.
import { Button, Checkbox, Disclosure, ErrorNote, LinkButton, Segmented, shortcutTitle, Skeleton, useDelayed } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { DishOut } from "./answers";
import { call, words } from "./api";
import { useSettled } from "./motion";
import { useTimers } from "./neighbours";
import { StepTimers } from "./StepTimers";
import { Top, useEscape, Words } from "./parts";
import { type Place, placeOf, readKept, setPlaceOf } from "./unfinished";

/** `given`: a dish that is not in the person's cookbook, as it was when they began. It stays, also when a teammate takes it off meanwhile. */
export function CookView({ id, name, servings, given, today, onBack, onFinish = onBack }: { id: string; name: string; servings?: number; given?: DishOut; today: string; onBack: () => void; /** The last step is done. */ onFinish?: () => void }) {
  const [dish, setDish] = useState<DishOut | null>(given ?? null), [error, setError] = useState("");
  // The place is kept, so that looking something up elsewhere or closing Mini loses nothing.
  const [place, setPlace] = useState<Place>(() => placeOf(id, today) ?? { day: today, ticked: new Set(), step: 0, all: false, timers: {} });
  const now = useRef(place);
  const put = (next: Place): void => { now.current = next; setPlace(next); setPlaceOf(id, next, today); };
  const set = (patch: Partial<Place>): void => put({ ...now.current, ...patch });
  useEffect(() => {
    let live = true;
    void readKept(today).then(() => { const kept = placeOf(id, today); if (live && kept && kept !== now.current) { now.current = kept; setPlace(kept); } });
    return () => { live = false; };
  }, []);
  const text = useRef<HTMLElement>(null), canTime = useTimers();
  useEscape(onBack);
  useEffect(() => {
    if (given) return;
    let live = true;
    call("cookbook.dish.get.v1", { id, servings }).then((r) => { if (live) setDish(r.dish); }, (e: unknown) => { if (live) setError(words(e)); });
    return () => { live = false; };
  }, [id, servings]);

  const steps = dish?.steps ?? [], step = Math.min(place.step, Math.max(0, steps.length - 1));
  useSettled(text, place.all ? "all" : step);
  // In a narrow pane the ingredients stand above the steps: the step the person went to comes into sight.
  const went = useRef(step);
  useEffect(() => { if (went.current !== step) text.current?.scrollIntoView?.({ block: "nearest" }); went.current = step; }, [step]);
  const move = (by: number): void => { const next = step + by; if (next >= 0 && next < steps.length) set({ step: next }); };
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    // Inside the choice of one or all steps, the arrows choose.
    if (!by || place.all || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement | null)?.closest?.("[role=tablist], [role=radiogroup], .mini-menu")) return;
    e.preventDefault();
    move(by);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent): void => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const slow = useDelayed(!dish);
  const top = <Top title={name || dish?.name || "Cook"} back={{ label: "Stop cooking", go: onBack }} />;
  if (!dish) return <>{top}{error ? <ErrorNote error={error} /> : slow && <div class="waiting"><Skeleton height={160} radius={10} /></div>}</>;
  const toTick = dish.ingredients.filter((i) => !i.heading).length, ticked = [...place.ticked].filter((n) => dish.ingredients[n] && !dish.ingredients[n]?.heading).length;
  const tick = (n: number, on: boolean): void => { const next = new Set(place.ticked); if (on) next.add(n); else next.delete(n); set({ ticked: next }); };
  const timers = (n: number) => canTime && <StepTimers key={n} step={steps[n] ?? ""} name={steps.length > 1 ? `${name || dish.name}, step ${n + 1}` : name || dish.name} ends={place.timers[n] ?? {}}
    onStart={(minutes, at) => set({ timers: { ...now.current.timers, [n]: { ...now.current.timers[n], [minutes]: at } } })} />;
  const last = step === steps.length - 1;
  /** Done with it: the ticks and the step are not kept for the next time. */
  const finish = (): void => { setPlaceOf(id, null, today); onFinish(); };
  return (
    <>
      {top}
      <div class="cook">
        {(dish.ingredients.length > 0 || dish.notes) && <div class="cook-side">
        {dish.ingredients.length > 0 && (
          <Disclosure class="cook-needs" title={`Ingredients for ${dish.servings}`} sub={ticked ? `${ticked} of ${toTick} ticked` : undefined} defaultOpen>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul class="ticks" role="list">
              {dish.ingredients.map((i, n) => (i.heading
                ? <li key={`${n}`} class="ingredient-head"><h3><Words>{i.text}</Words></h3></li>
                : <li key={`${n}`} data-ticked={place.ticked.has(n) || undefined}><Checkbox checked={place.ticked.has(n)} onChange={(on) => tick(n, on)} label={<Words>{i.text}</Words>} /></li>))}
            </ul>
            {ticked > 0 && <LinkButton onClick={() => set({ ticked: new Set() })}>Clear the ticks</LinkButton>}
          </Disclosure>
        )}
        {dish.notes && <Disclosure title="Notes" defaultOpen><p dir="auto" class="words lines">{dish.notes}</p></Disclosure>}
        </div>}
        <section class="cook-steps" aria-label="Steps">
          {steps.length === 0 ? <p class="muted">No steps are written down for this dish.</p> : (
            <>
              {steps.length > 1 && <div class="cook-choice"><Segmented kind="choice" label="Steps" value={place.all ? "all" : "one"} onChange={(v) => set({ all: v === "all" })} items={[{ value: "one", label: "One step" }, { value: "all", label: "All steps" }]} /></div>}
              {place.all || steps.length === 1 ? (
                <>
                  {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
                  <ol role="list" class="cook-all" ref={text as RefObject<HTMLOListElement>}>{steps.map((s, i) => <li key={`${i}`}><div class="cook-step"><Words>{s}</Words>{timers(i)}</div></li>)}</ol>
                  <div class="cook-nav" data-one=""><Button size="lg" kind="primary" onClick={finish}>Finish</Button></div>
                </>
              ) : (
                <>
                  <div class="cook-now">
                    <div class="cook-one" ref={text as RefObject<HTMLDivElement>} aria-live="polite">
                      <p class="muted num">{`Step ${step + 1} of ${steps.length}`}</p>
                      <p class="cook-text"><Words>{steps[step] ?? ""}</Words></p>
                    </div>
                    {timers(step)}
                  </div>
                  <div class="cook-nav">
                    <Button size="lg" icon="left" title={shortcutTitle("Step before", "Left")} disabled={step === 0} onClick={() => move(-1)}>Back</Button>
                    {last ? <Button size="lg" kind="primary" onClick={finish}>Finish</Button> : <Button size="lg" kind="primary" title={shortcutTitle("Next step", "Right")} onClick={() => move(1)}>Next step</Button>}
                  </div>
                </>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}
