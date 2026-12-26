// One recipe after another (../chain.ts), as the sheets show it: which one a routine runs after, and what follows a recipe.
import { Checkbox, Icon, Select } from "@mini/kit";
import type { Recipe, Routine } from "../core";
import { type AfterRef, canBeFirst, followersOf, givesOf } from "../chain";
import { runsWords } from "../routineWords";
import { watchesPage } from "../watchPage";
import type { RoutineRow } from "./api";
import { useLab } from "./useLab";

const keyOf = (a: AfterRef | undefined): string => (a?.routineId ? `t:${a.routineId}` : a?.recipeId ? `r:${a.recipeId}` : "");

/** The recipe whose runs are waited for: the one picked, or the one the picked routine runs. */
export function firstRecipe(a: AfterRef | undefined, recipes: readonly Recipe[], routines: readonly Routine[]): Recipe | undefined {
  const id = a?.routineId ? routines.find((r) => r.id === a.routineId)?.recipeId : a?.recipeId;
  return id ? recipes.find((r) => r.id === id) : undefined;
}
/** What it hands on (../chain.ts); nothing until one is picked. */
export const handsOn = (first: Recipe | undefined): string[] => (first ? givesOf(first) : []);

/** Which recipe or routine to run after, under "Another recipe has finished". */
export function AfterPick({ value, onChange, recipes, routines, self }: {
  value: AfterRef | undefined; onChange: (a: AfterRef) => void; recipes: readonly Recipe[]; routines: readonly Routine[]; /** The routine being set up, and the recipe it runs: neither is offered. */ self: { routineId?: string; recipeId: string };
}) {
  const watching = useLab("labsPageWatch");
  const first = firstRecipe(value, recipes, routines);
  // The person's own and the ones that already run by themselves come first: those are the ones another would follow.
  const used = new Set(routines.map((r) => r.recipeId));
  const rank = (r: Recipe) => (r.builtin ? 2 : 0) - (used.has(r.id) ? 1 : 0);
  const some = recipes.filter((r) => r.id !== self.recipeId && (watching || !watchesPage(r) || r.id === value?.recipeId)).sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
  const rows = routines.filter((r) => canBeFirst(r) && r.id !== self.routineId && r.recipeId !== self.recipeId);
  const now = keyOf(value);
  const options = [
    ...some.map((r) => ({ value: `r:${r.id}`, label: r.title })),
    ...rows.map((r) => ({ value: `t:${r.id}`, label: `Only the routine “${r.label}”` })),
  ];
  const missing = !options.some((o) => o.value === now);
  const pick = (v: string) => {
    const o = options.find((x) => x.value === v);
    if (!o) return;
    const id = v.slice(2);
    onChange({ ...(v.startsWith("t:") ? { routineId: id, title: routines.find((r) => r.id === id)?.label ?? "" } : { recipeId: id, title: o.label }), ...(value?.evenIfFailed ? { evenIfFailed: true } : {}) });
  };
  return (
    <>
      <Select<string> label="After which one" value={missing ? "" : now} onChange={pick}
        options={[...(missing ? [{ value: "", label: value?.gone ? `“${value.title}” was deleted` : "Choose one" }] : []), ...options]} />
      <Checkbox checked={!value?.evenIfFailed} label="Only if it worked"
        onChange={(v) => { const { evenIfFailed: _was, ...rest } = value ?? { title: "" }; onChange({ ...rest, ...(v ? {} : { evenIfFailed: true }) }); }} />
      {first && !!first.prompt.trim() && <div class="rc-sub">Its last part is done by the agent. If you run it yourself and go on in the Agent, this does not start.</div>}
    </>
  );
}

/** "When: every Friday at 17:00", in the recipe's sheet: what makes it run by itself, and the way to change that. */
export function WhenLines({ rows, onOpen }: { rows: readonly RoutineRow[]; onOpen: (r: RoutineRow) => void }) {
  const own = rows.filter((r) => !r.note);
  return own.length ? (
    <ul class="rc-then" aria-label="When it runs by itself">
      {own.map((r) => (
        <li key={r.id}><button type="button" class="rc-then-row" title="Change when it runs" onClick={() => onOpen(r)}>
          <span class="rc-then-what"><b>When:</b> {runsWords(r)}{!r.enabled && <span class="rc-sub"> · paused</span>}</span>
          <Icon name="right" size={12} />
        </button></li>
      ))}
    </ul>
  ) : null;
}

/** "Then: “Say what is in it”", in the first recipe's sheet. Nothing when nothing follows it. */
export function ThenLines({ recipe, routines, onOpen }: { recipe: Recipe; /** Every routine, not only this recipe's. */ routines: readonly RoutineRow[]; onOpen: (r: RoutineRow) => void }) {
  const own = routines.filter((r) => r.recipeId === recipe.id && canBeFirst(r));
  const rows = [
    ...followersOf(routines, { recipeId: recipe.id }).map((r) => ({ r, of: "" })),
    ...own.flatMap((o) => followersOf(routines, { routineId: o.id }).map((r) => ({ r, of: o.label }))),
  ];
  if (!rows.length) return null;
  return (
    <ul class="rc-then" aria-label="What runs after it">
      {rows.map(({ r, of }) => (
        <li key={r.id}>
          <button type="button" class="rc-then-row" onClick={() => onOpen(r)}>
            <span class="rc-then-what"><b>Then:</b> {r.label}{[r.enabled ? "" : "paused", of && `only after the routine “${of}”`, r.after?.evenIfFailed ? "also when it fails" : ""].filter(Boolean).map((x) => <span class="rc-sub" key={x}> · {x}</span>)}</span>
            <Icon name="right" size={12} />
          </button>
        </li>
      ))}
    </ul>
  );
}
