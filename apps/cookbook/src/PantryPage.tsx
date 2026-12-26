// The At home tab: which dishes can be cooked now, and what is there to cook them with. Things are added by typing or with a press
// on what the dishes ask for most, and go when they are used up. Only names are kept: nobody weighs the rice after dinner.
import { Button, Checkbox, Chip, ChipGroup, DateField, Dialog, EmptyPanel, ErrorNote, Field, IconButton, KindTile, LinkButton, ListRow, useListMotion } from "@mini/kit";
import { broomGlyph, dropletsGlyph, eggGlyph, fridgeGlyph, leafGlyph, sproutGlyph, utensilsGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { useMemo, useRef, useState } from "preact/hooks";
import { BasicsDialog } from "./BasicsDialog";
import { call, type Desk, type Done, words } from "./api";
import { minutesText } from "./dish";
import { dishPicture } from "./dishPicture";
import { type GroupId, GROUPS } from "./food";
import { type CookNow, isSoon, type ThingOut, useText } from "./pantry";
import { Dots, focusSoon, More, type MoreItem, Words } from "./parts";
import { counted, listed } from "./sentences";
import { THING_MAX } from "./shopping";
import type { Actions } from "./worker";

export type Pantry = Actions["cookbook.pantry.get.v1"]["output"];
/** Dishes in sight before "Show more", and how many things may be missing of one that is offered. */
const SHOWN = 5, NEARLY = 3;
/** Once something is written down, only a few more are offered: the dishes matter more then. */
const OFFERED = 6;

const PICTURES: Record<GroupId, { glyph: string; tone: "green" | "amber" | "orange" | "red" | "violet" | "teal" | "blue" }> = {
  veg: { glyph: leafGlyph, tone: "green" }, dairy: { glyph: eggGlyph, tone: "amber" }, grain: { glyph: sproutGlyph, tone: "orange" }, meat: { glyph: utensilsGlyph, tone: "red" },
  spice: { glyph: dropletsGlyph, tone: "violet" }, home: { glyph: broomGlyph, tone: "teal" }, other: { glyph: fridgeGlyph, tone: "blue" },
};

/** "You have everything", or what is missing. */
export const missingText = (d: Pick<CookNow, "missing">): string => (d.missing.length ? `Missing ${listed(d.missing)}` : "You have everything");

export function PantryPage({ pantry, dishes, hasDishes, desk, onDishes }: { pantry: Pantry; dishes: readonly CookNow[]; hasDishes: boolean; desk: Desk; onDishes: () => void }) {
  const { things, always } = pantry, maybe = things.length ? pantry.maybe.slice(0, OFFERED) : pantry.maybe, [text, setText] = useState(""), [all, setAll] = useState(false), [dialog, setDialog] = useState<ThingOut | "always" | null>(null);
  const entry = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null), chips = useRef<HTMLDivElement>(null);
  useListMotion(box, things.map((t) => t.id));
  const near = useMemo(() => dishes.filter((d) => d.missing.length <= NEARLY), [dishes]), ready = near.filter((d) => !d.missing.length).length;
  const soon = things.filter((t) => isSoon(t.use, desk.today)).length;
  const groups = GROUPS.map((g) => ({ ...g, things: things.filter((t) => t.group === g.id) })).filter((g) => g.things.length);

  async function run(work: () => Promise<Done>, show?: Parameters<Desk["tell"]>[2]): Promise<boolean> {
    try { const r = await work(); await desk.refresh(); desk.tell(r.message, r.undo, show); return true; } catch (e) { desk.fail(e); await desk.refresh(); return false; }
  }
  async function add(): Promise<void> {
    if (!text.trim()) { entry.current?.focus(); return; }
    // What is typed while this one is on its way stays.
    if (await run(() => call("cookbook.pantry.add.v1", { text }))) setText((now) => (now === text ? "" : now));
    entry.current?.focus();
  }
  /** The next thing that may be there takes the focus, so that a whole kitchen is a few presses. */
  async function has(name: string, at: number): Promise<void> {
    if (await run(() => call("cookbook.pantry.add.v1", { text: name }))) focusSoon(() => { const left = chips.current?.querySelectorAll("button"); return left?.[Math.min(at, left.length - 1)] ?? entry.current; });
  }
  const used = (t: ThingOut): Promise<boolean> => {
    const list = groups.flatMap((g) => g.things), at = list.findIndex((x) => x.id === t.id), next = list[at + 1] ?? list[at - 1];
    return run(() => call("cookbook.pantry.remove.v1", { ids: [t.id] }), { label: "Add to shopping", run: () => void run(() => call("cookbook.shopping.add.v1", { text: t.name })) })
      .then((done) => { if (done) focusSoon(() => (next ? box.current?.querySelector<HTMLElement>(`[data-thing="${CSS.escape(next.id)}"] button`) : entry.current)); return done; });
  };
  const change = (t: ThingOut, to: { low?: boolean; always?: boolean }): void => void run(() => call("cookbook.pantry.change.v1", { id: t.id, ...to }));
  const menu = (t: ThingOut): MoreItem[] => [
    { label: "Runs low", check: t.low, onSelect: () => change(t, { low: !t.low }) },
    { label: t.use ? "Change the day" : "Use by a day", icon: "cal", onSelect: () => setDialog(t) },
    { label: "Always at home", icon: "pin", sub: "Never put it on the shopping list", onSelect: () => change(t, { always: true }) },
  ];

  return (
    <>
      <header class="head">
        <div class="head-text">
          <h1 class="mini-home-figure">{ready ? `You can cook ${counted(ready, "dish", "dishes")} now` : things.length ? `${counted(things.length, "thing")} at home` : "What is at home?"}</h1>
          <p class="muted">{things.length ? [ready ? `${counted(things.length, "thing")} at home` : "", soon ? `${soon} to use soon` : ""].filter(Boolean).join(", ") || "Add a few more, and see what you can cook." : "Say what you have, and see what you can cook with it."}</p>
        </div>
      </header>
      <form class="add-line" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input ref={entry} class="inp" type="text" autocomplete="off" enterkeyhint="done" maxLength={1000} aria-label="Add what is at home" placeholder="Rice, eggs, onions" value={text} onInput={(e) => setText(e.currentTarget.value)} />
        <Button kind="primary" type="submit">Add</Button>
      </form>
      {maybe.length > 0 && (
        <div class="maybe" ref={chips}>
          <p class="mini-home-label" id="maybe">Do you have these?</p>
          <ChipGroup labelledBy="maybe">{maybe.map((name, i) => <Chip key={name} icon="plus" label={`${name} is at home`} onClick={() => void has(name, i)}>{name}</Chip>)}</ChipGroup>
        </div>
      )}
      {things.length > 0 && (
        <section class="cook-now" aria-labelledby="now">
          <h2 class="mini-home-label" id="now">Cook with what you have</h2>
          {near.length ? (
            <>
              {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
              <ul class="rows mini-home-list" role="list" aria-labelledby="now">
                {near.slice(0, all ? undefined : SHOWN).map((d) => (
                  <li key={d.id} data-ready={!d.missing.length || undefined}>
                    <ListRow size="lg" wrap lead={<KindTile {...dishPicture(d.name)} />} title={<Words>{d.name}</Words>} tip={d.name} data-dish={d.id} onClick={() => desk.openDish(d.id)}
                      sub={<Dots text={[missingText(d), d.soon.length ? `Uses your ${listed(d.soon).toLowerCase()}` : "", d.minutes ? minutesText(d.minutes) : ""].filter(Boolean).join(" · ")} />}
                      actions={d.missing.length ? <Button size="sm" label={`Add what is missing for ${d.name} to shopping`} onClick={() => void desk.shopFor(d)}>Add to shopping</Button> : <Button size="sm" label={`Cook ${d.name}`} onClick={() => desk.cook(d.id)}>Cook</Button>} />
                  </li>
                ))}
              </ul>
              {near.length > SHOWN && !all && <LinkButton onClick={() => setAll(true)}>{`Show ${near.length - SHOWN} more`}</LinkButton>}
            </>
          ) : <EmptyPanel size="compact" icon="book" title={hasDishes ? "Nothing yet with only this" : "No dishes to cook from yet"} body={hasDishes ? `Dishes show here once ${NEARLY} things or fewer are missing.` : "Add the dishes you cook, and see here which ones you can make."} secondary={{ label: hasDishes ? "Go to your dishes" : "Add a dish", onClick: onDishes }} />}
        </section>
      )}
      <div class="things" ref={box}>
        {groups.map((g) => (
          <section key={g.id} aria-label={g.name}>
            <h2 class="things-head"><KindTile {...PICTURES[g.id]} /><span>{g.name}</span></h2>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul class="mini-home-list" role="list">
              {g.things.map((t) => (
                <li key={t.id} class="thing" data-thing={t.id} data-flip-key={t.id} data-soon={isSoon(t.use, desk.today) || undefined}>
                  <span class="thing-text"><Words class="thing-name">{t.name}</Words>{(t.use || t.low) && <span class="thing-note">{[useText(t.use, desk.today), t.low ? "Runs low" : ""].filter(Boolean).join(", ")}</span>}</span>
                  <Button size="sm" kind="ghost" label={`${t.name} is used up`} onClick={() => void used(t)}>Used up</Button>
                  <More label={`More for ${t.name}`} items={menu(t)} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <section class="always" aria-labelledby="always">
        <div class="always-text"><h2 class="mini-home-label" id="always">Always at home</h2><p>{always.length ? always.join(", ") : "Nothing. All that a dish needs goes on the shopping list."}</p></div>
        <Button size="sm" label="Change what is always at home" onClick={() => setDialog("always")}>Change</Button>
      </section>
      {dialog === "always" ? <BasicsDialog desk={desk} onClose={() => setDialog(null)} /> : dialog && <ThingDialog thing={dialog} desk={desk} onClose={() => setDialog(null)} />}
    </>
  );
}

function ThingDialog({ thing, desk, onClose }: { thing: ThingOut; desk: Desk; onClose: () => void }) {
  const [name, setName] = useState(thing.name), [use, setUse] = useState(thing.use ?? ""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function save(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const r = await call("cookbook.pantry.change.v1", { id: thing.id, use: use || null, ...(name === thing.name ? {} : { rename: name }) });
      onClose(); await desk.refresh(); desk.tell(r.message, r.undo);
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title={thing.name} sub="Dishes that use it come first when its day is near." width={380} typed={[name, use]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} onClick={() => void save()}>Save</Button></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div class="use-by"><DateField label="Use by" value={use} onInput={(v) => { setUse(v); setError(""); }} />{use && <IconButton icon="x" label="No day" onClick={() => setUse("")} />}</div>
        <Field label="Name" value={name} onInput={(v) => { setName(v.slice(0, THING_MAX)); setError(""); }} />
        <ErrorNote error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

/** Once a dish is done: which of what it took is finished. */
export function UsedUpDialog({ dish, things, desk, onClose }: { dish: string; things: readonly ThingOut[]; desk: Desk; onClose: () => void }) {
  const [on, setOn] = useState<ReadonlySet<string>>(new Set()), [buy, setBuy] = useState(true), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const turn = (id: string): void => { const next = new Set(on); if (!next.delete(id)) next.add(id); setOn(next); setError(""); };
  async function save(): Promise<void> {
    if (busy || !on.size) return;
    setBusy(true);
    try { const r = await call("cookbook.pantry.remove.v1", { ids: [...on], shopping: buy }); onClose(); await desk.refresh(); desk.tell(r.message, r.undo); } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title="What is used up?" sub={`This went into ${dish}.`} width={400} typed={[...on]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!on.size} onClick={() => void save()}>{on.size ? `${counted(on.size, "thing")} used up` : "Used up"}</Button></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul class="ticks" role="list">{things.map((t) => <li key={t.id}><Checkbox checked={on.has(t.id)} onChange={() => turn(t.id)} label={<Words>{t.name}</Words>} /></li>)}</ul>
        <Checkbox checked={buy} onChange={setBuy} label="Put them on the shopping list" />
        <ErrorNote error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
