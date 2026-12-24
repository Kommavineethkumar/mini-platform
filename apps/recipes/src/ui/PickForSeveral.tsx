// "Run a recipe on these": the recipes that take everything another app handed over (../forThings.ts), each saying whether it takes
// them in one run or goes one by one. The ones that take only one at a time are named below, with why. Nothing runs here.
import { Button, Empty, Icon, Sheet, Skeleton } from "@mini/kit";
import type { Recipe } from "../core";
import type { ForThing } from "../forThing";
import { type Picked, kindsOf, leftLine, recipesForAll, thingsWords } from "../forThings";
import { AppTiles, type CatalogueStatus } from "./parts";

export function PickForSeveral({ picked, recipes, installed, catalogue, onPick, onOnly, onMake, onClose }: {
  picked: Picked; recipes: Recipe[] | null; installed: Set<string>; catalogue?: CatalogueStatus;
  onPick: (r: Recipe) => void; /** Go on with only these of them. */ onOnly: (things: ForThing[]) => void; onMake: () => void; onClose: () => void;
}) {
  const { things, left } = picked;
  const { fits, one } = recipesForAll(recipes ?? [], things, installed);
  const kinds = kindsOf(things), what = thingsWords(things);
  // A mix that nothing takes: the kinds that something takes by themselves.
  const apart = recipes && !fits.length && kinds.length > 1
    ? kinds.map((k) => things.filter((t) => t.kind === k)).filter((some) => recipesForAll(recipes, some, installed).fits.length) : [];
  const makeOne = <Button kind={apart.length ? "" : "primary"} icon="plus" onClick={onMake}>Make one</Button>;
  return (
    <Sheet title={`Run a recipe on ${what}`} sub={fits.length ? "Choose one. You can look it over before it runs." : undefined} label="Choose a recipe" width={460} onClose={onClose}
      footer={fits.length > 0 ? <><Button kind="ghost" icon="plus" onClick={onMake}>New recipe</Button><span style={{ flex: 1 }} /></> : undefined}>
      {left.length > 0 && <div class="rc-sub" role="status">{leftLine(left)}</div>}
      {recipes === null ? (
        <div class="pk" role="status" aria-busy="true" aria-label="Loading recipes">{[0, 1, 2].map((i) => <Skeleton key={i} height={44} radius={8} />)}</div>
      ) : fits.length === 0 ? (
        <Empty icon="wand" title={`No recipe takes ${what}${kinds.length > 1 ? " together" : " at once"} yet`}
          sub={apart.length ? "Go on with one kind of them, or make a recipe that takes both." : "Make one from steps. It can then run on each of them, one after another."}
          action={<div class="pk-acts">{apart.map((some, i) => <Button key={some[0]?.kind} kind={i ? "" : "primary"} onClick={() => onOnly(some)}>{`Use only the ${thingsWords(some)}`}</Button>)}{makeOne}</div>} />
      ) : (
        <ul class="pk">
          {fits.map(({ recipe: r, way }) => (
            <li key={r.id}>
              <button type="button" class="pk-row" onClick={() => onPick(r)}>
                <span class="pk-what"><span class="pk-t">{r.title}</span>
                  <span class="pk-d">{things.length === 1 ? r.description : way.how === "together" ? "Takes all of them in one run" : `Runs ${things.length} times, once for each`}</span></span>
                <AppTiles recipe={r} installed={installed} catalogue={catalogue} size={20} />
                <Icon name="right" size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {one.length > 0 && (
        <details class="rc-more"><summary>{one.length === 1 ? "1 recipe takes" : `${one.length} recipes take`} only one at a time</summary>
          <ul class="pk-one rc-sub">{one.map(({ recipe: r, way }) => <li key={r.id}><b>{r.title}</b>{way.how === "one" ? <>. {way.why}</> : null}</li>)}</ul>
        </details>
      )}
    </Sheet>
  );
}
