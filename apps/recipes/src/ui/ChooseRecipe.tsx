// "New routine", from the Routines tab: what should run by itself. Choosing a recipe opens its schedule; nothing runs or is saved
// here. The person's own recipes come first, since those are the ones they made to use again.
import { Button, Empty, Field, Icon, Sheet, Skeleton } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { Recipe } from "../core";
import { AppTiles, type CatalogueStatus } from "./parts";

/** From this many on there is a search. */
const SEARCH_FROM = 7;

/** The recipes to choose from: the person's own first, each group as the gallery has it, and only those that mention `q`. */
export function choices(recipes: readonly Recipe[], q = ""): Recipe[] {
  const words = q.trim().toLowerCase();
  const fits = words ? recipes.filter((r) => `${r.title} ${r.description}`.toLowerCase().includes(words)) : recipes;
  return [...fits.filter((r) => !r.builtin), ...fits.filter((r) => r.builtin)];
}

export function ChooseRecipe({ recipes, installed, catalogue, onPick, onMessage, onMake, onClose }: {
  recipes: Recipe[] | null; installed: Set<string>; catalogue?: CatalogueStatus;
  onPick: (r: Recipe) => void; /** "Continue a chat on a schedule". */ onMessage: () => void; onMake: () => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const search = useRef<HTMLDivElement>(null);
  // The button that clears the search goes away with it: typing goes on in the field.
  const clear = () => { setQ(""); search.current?.querySelector("input")?.focus({ preventScroll: true }); };
  const shown = choices(recipes ?? [], q);
  return (
    <Sheet title="New routine" sub="Choose what should run by itself. You set the time next." label="Choose what to run" width={460} onClose={onClose}
      footer={<><Button kind="ghost" icon="plus" onClick={onMake}>New recipe</Button><span style={{ flex: 1 }} /></>}>
      {recipes === null ? (
        <div class="pk" role="status" aria-busy="true" aria-label="Loading recipes">{[0, 1, 2].map((i) => <Skeleton key={i} height={44} radius={8} />)}</div>
      ) : <>
        {recipes.length >= SEARCH_FROM && <div ref={search} class="rc-search"><Field value={q} onInput={setQ} placeholder="Search recipes" icon="search" width="100%"
          onEnter={() => { const one = shown.length === 1 ? shown[0] : undefined; if (q.trim() && one) onPick(one); }} /></div>}
        {shown.length > 0 && (
          <ul class="pk" aria-label="Recipes">
            {shown.map((r) => (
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
        {shown.length === 0 && (q.trim()
          ? <Empty icon="search" title="No matches" sub={`No recipe mentions “${q.trim()}”.`} action={<Button icon="x" onClick={clear}>Clear search</Button>} />
          : <Empty icon="wand" title="No recipes yet" sub="Make one from a task you repeat, and then choose when it runs." />)}
        {!q.trim() && (
          <button type="button" class="pk-row" onClick={onMessage}>
            <span class="pk-what"><span class="pk-t">Send a message to a chat</span><span class="pk-d">The same words to your agent or a Bot, each time</span></span>
            <Icon name="agent" size={14} />
          </button>
        )}
      </>}
    </Sheet>
  );
}
