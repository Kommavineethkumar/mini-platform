// "Run a recipe on this": the recipes that can take what another app has on screen (../forThing.ts). Choosing one opens its
// sheet with that thing filled in; nothing runs here.
import { Button, Empty, Icon, Sheet, Skeleton } from "@mini/kit";
import type { Recipe } from "../core";
import { type ForThing, THING_WORD, recipesFor, starterFor } from "../forThing";
import { AppTiles, type CatalogueStatus } from "./parts";

const AN: Record<string, string> = { event: "an" };

export function PickRecipe({ thing, recipes, installed, catalogue, onPick, onMake, onClose }: {
  thing: ForThing; recipes: Recipe[] | null; installed: Set<string>; catalogue?: CatalogueStatus;
  onPick: (r: Recipe) => void; onMake: () => void; onClose: () => void;
}) {
  const word = THING_WORD[thing.kind];
  const fits = recipesFor(recipes ?? [], thing, installed);
  const canMake = starterFor(thing) !== null;
  return (
    <Sheet title={`Run a recipe on “${thing.title}”`} sub={recipes && fits.length ? "Choose one. You can look it over before it runs." : undefined} label="Choose a recipe" width={460} onClose={onClose}
      footer={fits.length > 0 && canMake ? <><Button kind="ghost" icon="plus" onClick={onMake}>New recipe</Button><span style={{ flex: 1 }} /></> : undefined}>
      {recipes === null ? (
        <div class="pk" role="status" aria-busy="true" aria-label="Loading recipes">{[0, 1, 2].map((i) => <Skeleton key={i} height={44} radius={8} />)}</div>
      ) : fits.length === 0 ? (
        <Empty icon="wand" title={`No recipe takes ${AN[word] ?? "a"} ${word} yet`}
          sub={canMake ? `Make one that starts from a ${word}. You can then use it on any ${word}.` : `Recipes can work on notes, pages, files and folders for now.`}
          action={canMake ? <Button kind="primary" icon="plus" onClick={onMake}>Make one</Button> : undefined} />
      ) : (
        <ul class="pk">
          {fits.map((r) => (
            <li key={r.id}>
              <button type="button" class="pk-row" onClick={() => onPick(r)}>
                <span class="pk-what"><span class="pk-t">{r.title}</span>{r.description && <span class="pk-d">{r.description}</span>}</span>
                <AppTiles recipe={r} installed={installed} catalogue={catalogue} size={20} />
                <Icon name="right" size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
