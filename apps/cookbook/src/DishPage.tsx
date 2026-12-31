// One dish: what it needs, for as many people as asked, and how it is made.
import { Button, ErrorNote, IconButton, LinkButton, NumberField, Skeleton, useDelayed } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { DishOut } from "./answers";
import { call, copyText, type Desk, linesOf, words } from "./api";
import type { CookedOut } from "./cooked";
import { HowWasIt, Made, MadeDialog } from "./CookedPage";
import { dishText, LIMITS, minutesText } from "./dish";
import { MeasuresLine, measuresItem, useMeasures } from "./MeasuresLine";
import { ACCEPT } from "./image";
import { inMeasures } from "./measures";
import { Dots, More, Top, useEscape, Words } from "./parts";
import { StartDialog } from "./StartDialog";
import { SwapsDialog } from "./SwapsDialog";
import { hasSwaps } from "./swaps";
import { useCook } from "./unfinished";
import { keepFile, usePhoto, usePictureIn } from "./usePhotos";

/** A web address without what every one begins with. */
const shortLink = (url: string): string => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

export function Ingredients({ dish }: { dish: DishOut }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul class="ingredients" role="list">
      {dish.ingredients.map((i, n) => (i.heading ? <li key={`${n}`} class="ingredient-head"><h3><Words>{i.text}</Words></h3></li> : <li key={`${n}`}><Words>{i.text}</Words></li>))}
    </ul>
  );
}

/** What it takes and where it came from. `first`: what is said before that, on the same line. */
export function About({ dish, first = "", copy }: { dish: DishOut; first?: string; copy: (text: string, done: string) => Promise<void> }) {
  if (!first && !dish.minutes && !dish.tags.length && !dish.source) return null;
  return (
    <div class="about muted">
      {(first || dish.minutes || dish.tags.length > 0) && <p><Dots text={[first, dish.minutes ? minutesText(dish.minutes) : "", dish.tags.join(", ")].filter(Boolean).join(" · ")} /></p>}
      {dish.source && (
        <p class="from"><span>From</span> <a href={dish.source} target="_blank" rel="noopener noreferrer" title={dish.source}>{shortLink(dish.source)}</a>
          <IconButton icon="copy" size={14} label="Copy the link" onClick={() => void copy(dish.source ?? "", "Copied the link.")} /></p>
      )}
    </div>
  );
}

/** Says for how many the amounts are now, once the person changed it: the list is another one without the focus moving. */
export function NewAmounts({ servings }: { servings: number }) {
  const [said, setSaid] = useState(""), was = useRef(servings);
  useEffect(() => { if (was.current !== servings) setSaid(`Ingredients are for ${servings} now`); was.current = servings; }, [servings]);
  return <p class="sr-only" role="status">{said}</p>;
}

// biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
export const Steps = ({ steps }: { steps: readonly string[] }) => <ol role="list" class="steps">{steps.map((s, i) => <li key={`${i}`}><Words>{s}</Words></li>)}</ol>;
/** A dish as text to paste somewhere. */
export const textOfDish = (dish: DishOut): string => dishText({ v: 1, id: dish.id, name: dish.name, serves: dish.servings, ingredients: linesOf(dish), steps: dish.steps, tags: [], at: 0, ...(dish.minutes ? { minutes: dish.minutes } : {}), ...(dish.notes ? { notes: dish.notes } : {}), ...(dish.source ? { source: dish.source } : {}) });
export const copying = (desk: Desk) => async (text: string, done: string): Promise<void> => { if (await copyText(text)) desk.tell(done); else desk.fail(new Error("This window could not copy it.")); };

export function DishPage({ id, name, servings, stamp, when = "", missing = "", made = [], desk, onBack }: { id: string; name: string; servings?: number; stamp: number; /** When it is planned, or was last. */ when?: string; /** What of it is not at home, once something is written down there. */ missing?: string; /** The days it was cooked, the newest first. */ made?: readonly CookedOut[]; desk: Desk; onBack: () => void }) {
  const [dish, setDish] = useState<DishOut | null>(null), [error, setError] = useState("");
  /** For how many the person asked, or null for as many as the dish is saved for. */
  const [asked, setAsked] = useState<number | null>(servings ?? null);
  const valid = asked !== null && Number.isInteger(asked) && asked >= 1 && asked <= LIMITS.serves ? asked : undefined;
  const cook = useCook(id, desk.today), [measures, setMeasures] = useMeasures(), [cooked, setCooked] = useState(false), [swapping, setSwapping] = useState(false), [starting, setStarting] = useState(false);
  useEscape(onBack);
  const photo = usePhoto(dish?.photo), page = useRef<HTMLDivElement>(null), chooser = useRef<HTMLInputElement>(null), adding = useRef(false);
  async function addPhoto(file: File): Promise<void> {
    if (!dish || adding.current) return;
    adding.current = true;
    try {
      const r = await call("cookbook.dish.update.v1", { id, photo: await keepFile(file) });
      await desk.refresh();
      desk.tell(`${dish.photo ? "Changed the photo" : "Added a photo"} of ${dish.name}.`, r.undo);
    } catch (e) { desk.fail(e); }
    adding.current = false;
  }
  usePictureIn(page, (file) => void addPhoto(file), !!dish);

  useEffect(() => {
    let live = true;
    call("cookbook.dish.get.v1", { id, servings: valid }).then((r) => { if (live) { setDish(r.dish); setError(""); } }, (e: unknown) => { if (live) { setDish(null); setError(words(e)); } });
    return () => { live = false; };
  }, [id, valid, stamp]);

  // Read in a moment as a rule: a skeleton for two frames would only flash inside the page that settles.
  const slow = useDelayed(!dish);
  if (!dish) {
    return (
      <>
        <Top title={name || "Dish"} back={{ label: "All dishes", go: onBack }} />
        {error ? <><ErrorNote error={error} /><div><Button onClick={onBack}>Go to your dishes</Button></div></> : slow && <div class="waiting"><Skeleton width="50%" height={16} /><Skeleton height={120} radius={8} /></div>}
      </>
    );
  }
  const other = dish.servings !== dish.serves, copy = copying(desk), shown = inMeasures(dish, measures);
  return (
    <>
      <Top title={dish.name} back={{ label: "All dishes", go: onBack }}>
        {(dish.steps.length > 0 || dish.ingredients.length > 0) && <Button kind="primary" onClick={() => desk.cook(id, valid)}>{cook}</Button>}
        <Button onClick={() => desk.planDish({ id, name: dish.name, serves: dish.servings })}>Plan</Button>
        <More label="More" items={[
          { label: "Add to shopping", icon: "plus", sub: other ? `For ${dish.servings}` : undefined, onSelect: () => void desk.shopFor(dish, valid) },
          ...(desk.shareDish ? [{ label: "Share with the team", icon: "share" as const, onSelect: () => desk.shareDish?.(dish) }] : []),
          { label: "When to start", icon: "clock", onSelect: () => setStarting(true) },
          { label: "I cooked this", icon: "check", onSelect: () => setCooked(true) },
          { label: dish.photo ? "Change the photo" : "Add a photo", icon: "image", onSelect: () => chooser.current?.click() },
          { label: "Edit dish", icon: "edit", onSelect: () => desk.editDish(id) },
          ...(hasSwaps(dish.ingredients) ? [{ label: "Use something else", icon: "refresh" as const, onSelect: () => setSwapping(true) }] : []),
          measuresItem(measures, setMeasures),
          { label: "Copy as text", icon: "copy", onSelect: () => void copy(textOfDish(shown), `Copied ${dish.name}.`) },
          { label: "Export", icon: "download", onSelect: () => desk.takeOut({ id, name: dish.name }) },
          { label: "Delete dish", icon: "trash", danger: true, onSelect: () => void desk.deleteDish(dish) },
        ]} />
      </Top>
      <About dish={dish} first={when} copy={copy} />
      <input ref={chooser} type="file" accept={ACCEPT} hidden aria-hidden="true" tabIndex={-1} onChange={(e) => { const el = e.currentTarget, [file] = el.files ?? []; el.value = ""; if (file) void addPhoto(file); }} />
      <div ref={page} hidden={!photo}>{photo && <img class="dish-photo" src={photo} alt={dish.name} />}</div>
      <HowWasIt days={made} desk={desk} />
      <div class="dish">
        <section class="dish-needs" aria-labelledby="needs">
          <h2 id="needs">Ingredients</h2>
          <div class="serves">
            <NumberField label="Serves" value={asked ?? dish.serves} min={1} max={LIMITS.serves} steppers onInput={setAsked} />
            {other && <LinkButton onClick={() => setAsked(null)}>{`Back to ${dish.serves}`}</LinkButton>}
          </div>
          <NewAmounts servings={dish.servings} />
          {missing && <p class="at-home muted small">{missing}</p>}
          {dish.ingredients.length > 0 ? <Ingredients dish={shown} /> : <p class="muted">None written down. <LinkButton size="inline" onClick={() => desk.editDish(id)}>Add them</LinkButton></p>}
          {dish.unscaled && <p class="muted small">Lines with a number that could not be read stay as they were written.</p>}
          <MeasuresLine was={dish} now={shown} to={measures} onBack={() => setMeasures(null)} />
        </section>
        <section class="dish-steps" aria-labelledby="steps">
          <h2 id="steps">Steps</h2>
          {dish.steps.length > 0 ? <Steps steps={shown.steps} /> : <p class="muted">None written down. <LinkButton size="inline" onClick={() => desk.editDish(id)}>Add them</LinkButton></p>}
          {dish.notes && <div class="notes"><h2>Notes</h2><p dir="auto" class="words lines">{dish.notes}</p></div>}
          <Made days={made} desk={desk} />
        </section>
      </div>
      {starting && <StartDialog dish={dish} desk={desk} onClose={() => setStarting(false)} />}
      {swapping && <SwapsDialog dish={shown} onClose={() => setSwapping(false)} />}
      {cooked && <MadeDialog dish={{ id, name: dish.name, serves: dish.servings }} desk={desk} onClose={() => setCooked(false)} />}
    </>
  );
}
