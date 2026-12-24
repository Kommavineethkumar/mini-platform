// A search of the Recipes tab that found nothing: what comes close, if anything does, and a new recipe that starts with the words.
import { Button, Empty } from "@mini/kit";
import type { ComponentChildren } from "preact";

export function NoMatch({ q, close, onNew, onClear, children }: { q: string; /** `children` are cards that come close. */ close: boolean; onNew: () => void; onClear: () => void; children?: ComponentChildren }) {
  const acts = <>
    <Button icon="plus" title={`Start a recipe called “${q}”`} onClick={onNew}>New recipe</Button>
    <Button kind="ghost" icon="x" onClick={onClear}>Clear search</Button>
  </>;
  if (!close) return <Empty icon="search" title="No matches" sub={`No recipe mentions “${q}”. Try another word, such as an app or a day, or make a recipe for it.`} action={<div class="rc-none-acts">{acts}</div>} />;
  return (
    <div class="rc-none">
      {children}
      <div class="rc-none-acts"><span class="rc-sub">None of these? Make a recipe for “{q}”.</span>{acts}</div>
    </div>
  );
}
