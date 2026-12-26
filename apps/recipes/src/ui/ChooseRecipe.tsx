// "New routine", from the Routines tab: what should run by itself. Choosing a recipe opens its schedule; nothing runs or is saved
// here. The person's own recipes come first, since those are the ones they made to use again.
import { Button, Empty, Field, Icon, Sheet, Skeleton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import type { Recipe } from "../core";
import { searchRecipes } from "../gallery";
import { watchesPage } from "../watchPage";
import { useLab } from "./useLab";
import { AppTiles, type CatalogueStatus } from "./parts";

/** From this many on there is a search. */
const SEARCH_FROM = 7;

/** The recipes to choose from: the person's own first, and only those the gallery's search finds for `q`. */
export function choices(recipes: readonly Recipe[], q = ""): Recipe[] {
  const fits = q.trim() ? searchRecipes(recipes, q) : recipes;
  return [...fits.filter((r) => !r.builtin), ...fits.filter((r) => r.builtin)];
}

export function ChooseRecipe({ recipes: all, installed, catalogue, onPick, onMessage, onMake, onClose, after, when, first, without }: {
  /** "Then do…": the recipe that what is chosen here will run after. */ after?: Recipe;
  /** What starts it, when that is known already, after "when": "“Flights” changes". Those that take a page come first then. */ when?: string;
  /** What stands above them until something is searched for: the ready-made ones for a watched page. */ first?: ComponentChildren;
  /** The ids of those, so that one kept already is not in the list below too. */ without?: readonly string[];
  recipes: Recipe[] | null; installed: Set<string>; catalogue?: CatalogueStatus;
  onPick: (r: Recipe) => void; /** "Continue a chat on a schedule". */ onMessage: () => void; onMake: () => void; onClose: () => void;
}) {
  // Checking a page at set times is still being tried out, as on the recipe itself (Detail.tsx).
  const watching = useLab("labsPageWatch");
  const recipes = all?.filter((r) => (watching || !watchesPage(r)) && r.id !== after?.id) ?? null;
  const [q, setQ] = useState("");
  const search = useRef<HTMLDivElement>(null);
  // The button that clears the search goes away with it: typing goes on in the field.
  const clear = () => { setQ(""); search.current?.querySelector("input")?.focus({ preventScroll: true }); };
  const found = choices(recipes ?? [], q), takesPage = (r: Recipe) => r.inputs.some((i) => i.type === "url");
  const rest = q.trim() ? found : found.filter((r) => !without?.includes(r.id));
  const shown = when ? [...rest.filter(takesPage), ...rest.filter((r) => !takesPage(r))] : rest;
  return (
    <Sheet title={after ? "Then do…" : "New routine"} sub={when ? `Choose what should run when ${when}. You can look it over before you save it.` : after ? `Choose what should run after “${after.title}”. You can look it over before you save it.` : "Choose what should run by itself. You set the time next."} label="Choose what to run" width={460} onClose={onClose}
      footer={after ? undefined : <><Button kind="ghost" icon="plus" onClick={onMake}>New recipe</Button><span style={{ flex: 1 }} /></>}>
      {recipes === null ? (
        <div class="pk" role="status" aria-busy="true" aria-label="Loading recipes">{[0, 1, 2].map((i) => <Skeleton key={i} height={44} radius={8} />)}</div>
      ) : <>
        {!q.trim() && first}
        {first && !q.trim() && shown.length > 0 && <div class="rc-sec-h"><h2>Or one of your recipes</h2></div>}
        {recipes.length >= SEARCH_FROM && <div ref={search} class="rc-search"><Field value={q} onInput={setQ} placeholder="Search recipes" icon="search" width="100%"
          onEnter={() => { const one = shown.length === 1 ? shown[0] : undefined; if (q.trim() && one) onPick(one); }} /></div>}
        {shown.length > 0 && (
          <ul class="pk" aria-label="Recipes">
            {shown.map((r) => (
              <li key={r.id}>
                <button type="button" class="pk-row" onClick={() => onPick(r)}>
                  <span class="pk-what"><span class="pk-t">{r.title}</span>{r.description && <span class="pk-d">{r.description}</span>}</span>
                  <AppTiles recipe={r} installed={installed} catalogue={catalogue} size={20} />
                  <Icon name="right" size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {shown.length === 0 && (q.trim()
          ? <Empty icon="search" title="No matches" sub={`No recipe mentions “${q.trim()}”.`} action={<Button icon="x" onClick={clear}>Clear search</Button>} />
          : <Empty icon="wand" title="No recipes yet" sub="Make one from a task you repeat, and then choose when it runs." />)}
        {!q.trim() && !after && !when && (
          <button type="button" class="pk-row" onClick={onMessage}>
            <span class="pk-what"><span class="pk-t">Send a message to a chat</span><span class="pk-d">The same words to your agent or a Bot, each time</span></span>
            <Icon name="agent" size={14} />
          </button>
        )}
      </>}
    </Sheet>
  );
}
