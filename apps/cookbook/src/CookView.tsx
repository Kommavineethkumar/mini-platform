// Cooking from a dish: large text, what goes in at each step and how much of it, the steps one at a time or all together, and every
// timer in sight. Several dishes can be on the stove: each keeps its own place.
import { Button, Checkbox, Chip, ChipGroup, Disclosure, ErrorNote, IconButton, LinkButton, NumberField, Segmented, shortcutTitle, Skeleton, useDelayed } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { DishOut } from "./answers";
import { say, stepAloud, useAloud } from "./aloud";
import { call, words } from "./api";
import { LIMITS } from "./dish";
import { NewAmounts } from "./DishPage";
import { MeasuresLine, useMeasures } from "./MeasuresLine";
import { inMeasures } from "./measures";
import { useSettled } from "./motion";
import { useTimers } from "./neighbours";
import { StepNeeds } from "./StepNeeds";
import { StepTimers } from "./StepTimers";
import { Top, useEscape, Words } from "./parts";
import { useAwake, useFullScreen } from "./screen";
import { servedTo } from "./servedTo";
import { needsOf, needText } from "./stepAmounts";
import { SwapsDialog } from "./SwapsDialog";
import { hasSwaps } from "./swaps";
import { TimerBar } from "./TimerBar";
import { begun, type Place, placeOf, setPlaceOf, usePlaces } from "./unfinished";
import { usePhoto } from "./usePhotos";

/** From this width on the ingredients stand beside the steps (styles.css). */
const BESIDE = "(min-width: 860px)";
/** Up to this many steps each has a mark of its own on the line that shows how far they are. */
const MARKS = 24;

/** `given`: a dish that is not in the person's cookbook, as it was when they began. It stays, also when a teammate takes it off meanwhile.
 *  `isMine`: a dish of theirs that can be gone to from here; `onOther`: go to it. */
export function CookView({ id, name, servings, given, today: now, onBack, onFinish = onBack, isMine, onOther }: { id: string; name: string; servings?: number; given?: DishOut; today: string; onBack: () => void; /** The last step is done, for so many people. */ onFinish?: (people: number) => void; isMine?: (id: string) => boolean; onOther?: (id: string) => void }) {
  // Who cooks past midnight is still in the middle of it.
  const today = useRef(now).current;
  const [read, setRead] = useState<DishOut | null>(null), [error, setError] = useState("");
  // The place is kept, so that looking something up elsewhere or closing Mini loses nothing.
  const places = usePlaces(today), kept = places.find((p) => p.id === id);
  const place: Place = kept ?? { day: today, ticked: new Set<number>(), step: 0, all: false, timers: [] };
  // For how many: what they chose while cooking, once they are in the middle of it; else what it was opened for.
  const [asked, setAsked] = useState<number | null | undefined>(undefined);
  const people = asked === undefined ? (kept && begun(kept) ? kept.servings ?? servings : servings) : asked ?? undefined;
  const valid = people !== undefined && Number.isInteger(people) && people >= 1 && people <= LIMITS.serves ? people : undefined;
  const [measures, setMeasures] = useMeasures(), written = useMemo(() => (given ? servedTo(given, valid ?? given.servings) : read), [given, valid, read]);
  const dish = useMemo(() => written && inMeasures(written, measures), [written, measures]);
  const title = name || dish?.name || "Cook";
  const set = (patch: Partial<Place>): void => setPlaceOf(id, { ...(placeOf(id, today) ?? place), name: title, steps: dish?.steps.length ?? 0, ...(valid ? { servings: valid } : {}), ...patch }, today);
  // Above the steps the list is for getting things ready: who comes back in the middle of it finds the step first.
  const [listed] = useState(() => !kept || !begun(kept) || (typeof matchMedia === "function" && matchMedia(BESIDE).matches));
  const [swapping, setSwapping] = useState(false);
  const text = useRef<HTMLElement>(null), canTime = useTimers(), screen = useFullScreen();
  useAwake();
  // Escape leaves the full screen first.
  useEscape(() => { if (!document.fullscreenElement) onBack(); });
  useEffect(() => {
    if (given) return;
    let live = true;
    call("cookbook.dish.get.v1", { id, servings: valid }).then((r) => { if (live) { setRead(r.dish); setError(""); } }, (e: unknown) => { if (live) setError(words(e)); });
    return () => { live = false; };
  }, [id, valid]);

  const photo = usePhoto(dish?.photo);
  const steps = dish?.steps ?? [], step = Math.min(place.step, Math.max(0, steps.length - 1));
  // The words of the dish, not its amounts: another number of people names the same things.
  const needs = useMemo(() => needsOf(dish?.steps ?? [], dish?.ingredients ?? []), [dish]);
  // What the step in front says and needs, for the ear.
  const spoken = useMemo(() => (dish && steps.length ? stepAloud(step + 1, steps.length, steps[step] ?? "", (needs[step] ?? []).map((n) => { const t = needText(n, dish.ingredients[n.n]?.text ?? ""); return n.half ? `${t.amount} ${t.item}` : n.part && t.note ? `${t.note} ${t.item}` : `${t.amount} ${t.item}`.trim(); })) : ""), [dish, step, needs]);
  const aloud = useAloud(place.all ? "" : spoken);
  useSettled(text, place.all ? "all" : step);
  // In a narrow pane the ingredients stand above the steps: the step the person went to comes into sight.
  const went = useRef(step);
  useEffect(() => { if (went.current !== step) text.current?.scrollIntoView?.({ block: "nearest" }); went.current = step; }, [step]);
  const move = (by: number): void => { const next = step + by; if (next >= 0 && next < steps.length) set({ step: next }); };
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    // Inside the choice of one or all steps, a field or a dialog, the arrows are theirs.
    if (!by || place.all || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement | null)?.closest?.("[role=tablist], [role=radiogroup], [role=dialog], .mini-menu, input, textarea")) return;
    e.preventDefault();
    move(by);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent): void => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const slow = useDelayed(!dish);
  const top = (
    <Top title={title} back={{ label: "Stop cooking", go: onBack }}>
      {aloud.can && steps.length > 1 && !place.all && <IconButton icon={aloud.on ? "speaker" : "mute"} label="Read the steps aloud" pressed={aloud.on} onClick={aloud.toggle} />}
      {screen.can && <IconButton icon="fit" label={screen.on ? "Leave full screen" : "Fill the screen"} pressed={screen.on} onClick={screen.toggle} />}
    </Top>
  );
  if (!dish) return <>{top}{error ? <ErrorNote error={error} /> : slow && <div class="waiting"><Skeleton height={160} radius={10} /></div>}</>;
  const toTick = dish.ingredients.filter((i) => !i.heading).length, ticked = [...place.ticked].filter((n) => dish.ingredients[n] && !dish.ingredients[n]?.heading).length;
  const tick = (n: number, on: boolean): void => { const next = new Set(place.ticked); if (on) next.add(n); else next.delete(n); set({ ticked: next }); };
  const timers = (n: number, own = false) => canTime && <StepTimers key={n} step={steps[n] ?? ""} own={own} name={steps.length > 1 ? `${title}, step ${n + 1}` : title} timers={place.timers.filter((t) => t.step === n)}
    onStart={(minutes, made) => set({ timers: [...(placeOf(id, today) ?? place).timers.filter((t) => !(t.step === n && t.minutes === minutes && t.at <= Date.now() && t.left === undefined)), { ...made, step: n, minutes }] })} />;
  const last = step === steps.length - 1, nowNeeds = place.all ? [] : needs[step] ?? [], inNow = new Set(nowNeeds.map((n) => n.n));
  const others = onOther ? places.filter((p) => p.id !== id && begun(p) && isMine?.(p.id)) : [];
  /** Done with it: the ticks and the step are not kept for the next time. */
  const finish = (): void => { setPlaceOf(id, null, today); onFinish(dish.servings); };
  const goTo = (to: string, at: number): void => {
    if (to === id) { set({ step: at, all: false }); return; }
    const p = placeOf(to, today);
    if (!p || !isMine?.(to) || !onOther) return;
    setPlaceOf(to, { ...p, step: at, all: false }, today);
    onOther(to);
  };
  const bar = <TimerBar here={id} today={today} can={canTime} onStep={goTo} onUp={aloud.on ? (which) => void say(`Time is up for ${which}.`, true) : undefined} />;
  return (
    <>
      {top}
      {swapping && <SwapsDialog dish={dish} onClose={() => setSwapping(false)} />}
      {others.length > 0 && (
        <div class="stove">
          <span class="muted small" id="stove">Also cooking</span>
          <ChipGroup labelledBy="stove">{others.map((p) => <Chip key={p.id} icon="book" onClick={() => onOther?.(p.id)} title={`Go to ${p.name ?? "this dish"}`}>{[p.name, p.steps && p.steps > 1 ? `step ${Math.min(p.step + 1, p.steps)} of ${p.steps}` : ""].filter(Boolean).join(", ")}</Chip>)}</ChipGroup>
        </div>
      )}
      <div class="cook">
        {(dish.ingredients.length > 0 || dish.notes) && <div class="cook-side">
        {photo && <img class="cook-photo" src={photo} alt="" />}
        {dish.ingredients.length > 0 && (
          <Disclosure class="cook-needs" title={`Ingredients for ${dish.servings}`} sub={ticked ? `${ticked} of ${toTick} ticked` : undefined} defaultOpen={listed}>
            <div class="serves">
              <NumberField label="People" value={asked === undefined ? dish.servings : asked} min={1} max={LIMITS.serves} steppers onInput={(n) => { setAsked(n); if (n !== null && Number.isInteger(n) && n >= 1 && n <= LIMITS.serves) set({ servings: n }); }} />
              {dish.servings !== dish.serves && <LinkButton onClick={() => { setAsked(dish.serves); set({ servings: dish.serves }); }}>{`Back to ${dish.serves}`}</LinkButton>}
            </div>
            <NewAmounts servings={dish.servings} />
            {steps.length > 0 && dish.servings >= dish.serves * 2 && <p class="muted small">{`The times in the steps are for ${dish.serves}. A larger pot takes longer.`}</p>}
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul class="ticks" role="list">
              {dish.ingredients.map((i, n) => (i.heading
                ? <li key={`${n}`} class="ingredient-head"><h3><Words>{i.text}</Words></h3></li>
                : <li key={`${n}`} data-ticked={place.ticked.has(n) || undefined} data-now={inNow.has(n) || undefined}><Checkbox checked={place.ticked.has(n)} onChange={(on) => tick(n, on)} label={<Words>{i.text}</Words>} /></li>))}
            </ul>
            {dish.unscaled && <p class="muted small">Lines with a number that could not be read stay as they were written.</p>}
            {written && <MeasuresLine was={written} now={dish} to={measures} onBack={() => setMeasures(null)} />}
            {hasSwaps(dish.ingredients) && <div><LinkButton onClick={() => setSwapping(true)}>Run out of something?</LinkButton></div>}
            {ticked > 0 && <LinkButton onClick={() => set({ ticked: new Set() })}>Clear the ticks</LinkButton>}
          </Disclosure>
        )}
        {dish.notes && <Disclosure title="Notes" defaultOpen={listed}><p dir="auto" class="words lines">{dish.notes}</p></Disclosure>}
        </div>}
        <section class="cook-steps" aria-label="Steps">
          {steps.length === 0 ? <p class="muted">No steps are written down for this dish.</p> : (
            <>
              {steps.length > 1 && <div class="cook-choice"><Segmented kind="choice" label="Steps" value={place.all ? "all" : "one"} onChange={(v) => set({ all: v === "all" })} items={[{ value: "one", label: "One step" }, { value: "all", label: "All steps" }]} /></div>}
              {place.all || steps.length === 1 ? (
                <>
                  {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
                  <ol role="list" class="cook-all" ref={text as RefObject<HTMLOListElement>}>{steps.map((s, i) => <li key={`${i}`}><div class="cook-step"><Words>{s}</Words><StepNeeds line needs={needs[i] ?? []} dish={dish} ticked={place.ticked} />{timers(i, steps.length === 1)}</div></li>)}</ol>
                  <div class="cook-foot">{bar}<div class="cook-nav" data-one=""><Button size="lg" kind="primary" onClick={finish}>Finish</Button></div></div>
                </>
              ) : (
                <>
                  <div class="cook-now">
                    <div class="cook-far">
                      <p class="muted num">{`Step ${step + 1} of ${steps.length}`}</p>
                      <span class="marks" aria-hidden="true">{steps.length <= MARKS ? steps.map((_, i) => <i key={`${i}`} data-on={i <= step || undefined} />) : <i data-on="" style={{ flex: `0 0 ${((step + 1) / steps.length) * 100}%` }} />}</span>
                    </div>
                    <div class="cook-one" ref={text as RefObject<HTMLDivElement>} aria-live={aloud.on ? "off" : "polite"}>
                      <p class="sr-only">{`Step ${step + 1}`}</p>
                      <p class="cook-text"><Words>{steps[step] ?? ""}</Words></p>
                    </div>
                    {aloud.on && <div class="cook-again"><Button size="sm" kind="ghost" icon="speaker" onClick={aloud.again}>Read it again</Button></div>}
                    {aloud.problem && <p role="status" class="muted small">{aloud.problem}</p>}
                    <StepNeeds needs={nowNeeds} dish={dish} ticked={place.ticked} />
                    {timers(step, true)}
                    {!last && <p class="cook-next muted"><span>Next: </span><Words>{steps[step + 1] ?? ""}</Words></p>}
                  </div>
                  <div class="cook-foot">
                    {bar}
                    <div class="cook-nav">
                      <Button size="lg" icon="left" title={shortcutTitle("Step before", "Left")} disabled={step === 0} onClick={() => move(-1)}>Back</Button>
                      {last ? <Button size="lg" kind="primary" onClick={finish}>Finish</Button> : <Button size="lg" kind="primary" title={shortcutTitle("Next step", "Right")} onClick={() => move(1)}>Next step</Button>}
                    </div>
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
