// The dishes: a search, their tags, and one row for each.
import { Button, Chip, ChipGroup, Empty, EmptyPanel, Field, ListRow, useAutoChunk, useListMotion } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import { aboutRow } from "./answers";
import type { Desk } from "./api";
import { type DishRow, findDishes, flat } from "./dish";
import { useScrolledOn } from "./motion";
import { Dots, More, type MoreItem, Words } from "./parts";
import { moveRows } from "./rowStops";
import { counted } from "./sentences";

/** From this many dishes on, there is a search box. */
const SEARCH_FROM = 6;
/** Tags in sight before "More tags". */
const TAGS = 8;

function dishMenu(d: DishRow, desk: Desk): MoreItem[] {
  return [
    { label: "Plan for a day", icon: "cal", onSelect: () => desk.planDish(d) },
    { label: "Add to shopping", icon: "plus", onSelect: () => void desk.shopFor(d) },
    ...(desk.shareDish ? [{ label: "Share with the team", icon: "users" as const, onSelect: () => desk.shareDish?.(d) }] : []),
    { label: "Edit dish", icon: "edit", onSelect: () => desk.editDish(d.id) },
    { label: "Delete dish", icon: "trash", danger: true, onSelect: () => void desk.deleteDish(d) },
  ];
}

export function DishesPage({ dishes, tags, desk, onAdd, onSamples }: {
  dishes: DishRow[]; tags: { name: string; count: number }[]; desk: Desk; onAdd: (paste: boolean) => void; onSamples: () => void;
}) {
  const [query, setQuery] = useState(""), [chosen, setChosen] = useState<string | null>(null), [allTags, setAllTags] = useState(false);
  const search = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  // The last dish with a tag may be deleted or changed while the tag is chosen.
  const tag = chosen !== null && tags.some((t) => flat(t.name) === flat(chosen)) ? chosen : null;
  const found = useMemo(() => findDishes(dishes, query, tag), [dishes, query, tag]);
  const chunk = useAutoChunk(found.length, { resetKey: `${query}|${tag}` });
  useListMotion(list, found.slice(0, chunk.shown).map((d) => d.id), { view: tag ?? "", still: useScrolledOn(found.length, chunk.shown) });
  const narrowed = query.trim() !== "" || tag !== null;

  if (!dishes.length) {
    return (
      <div class="first">
        <Empty level={1} icon="book" title="No dishes yet" sub="Keep the dishes you cook, plan a few dinners for the week, and get one shopping list out of it."
          action={<Button kind="primary" onClick={() => onAdd(false)}>Add a dish</Button>} />
        <div class="starters">
          <Button icon="copy" onClick={() => onAdd(true)}>Paste a whole recipe</Button>
          <Button icon="upload" onClick={desk.bringIn}>Import recipes</Button>
          <Button icon="plus" onClick={onSamples}>Add three simple dishes to try</Button>
        </div>
      </div>
    );
  }
  const shownTags = allTags || tags.length <= TAGS + 1 ? tags : tags.filter((t, i) => i < TAGS || t.name === tag);
  return (
    <>
      <header class="head">
        <h1>{narrowed ? `${counted(found.length, "dish", "dishes")} found` : counted(dishes.length, "dish", "dishes")}</h1>
        <Button kind="primary" icon="plus" onClick={() => onAdd(false)}>Add a dish</Button>
        <More label="More" items={[
          { label: "Paste a whole recipe", icon: "copy", onSelect: () => onAdd(true) }, { label: "Import", icon: "upload", onSelect: desk.bringIn }, { label: "Export", icon: "download", onSelect: () => desk.takeOut() },
        ]} />
      </header>
      {(dishes.length >= SEARCH_FROM || tags.length > 0) && (
        <div class="finders" ref={search}>
          {(dishes.length >= SEARCH_FROM || query) && <Field icon="search" type="search" ariaLabel="Search by name, ingredient or tag" placeholder="Search by name, ingredient or tag" value={query} onInput={setQuery} />}
          {tags.length > 0 && (
            <ChipGroup label="Tags">
              {shownTags.map((t) => <Chip key={t.name} pressed={t.name === tag} count={t.count} onClick={() => setChosen(t.name === tag ? null : t.name)}>{t.name}</Chip>)}
              {shownTags.length < tags.length && <Chip onClick={() => setAllTags(true)}>More tags</Chip>}
            </ChipGroup>
          )}
        </div>
      )}
      {/* Nothing found is said by the panel below, and a dish added or deleted by its message. */}
      <p class="sr-only" role="status">{narrowed && found.length > 0 ? `${counted(found.length, "dish", "dishes")} found` : ""}</p>
      {found.length === 0 && <EmptyPanel size="compact" announce title="No dish has all of these" secondary={{ label: "Show all dishes", onClick: () => { setQuery(""); setChosen(null); search.current?.querySelector("input")?.focus(); } }} />}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul ref={list} class="rows" role="list" aria-label="Dishes" onKeyDown={moveRows}>
        {found.slice(0, chunk.shown).map((d) => (
          <li key={d.id} data-flip-key={d.id}>
            <ListRow size="lg" title={<Words>{d.name}</Words>} tip={d.name} sub={<Dots text={aboutRow(d)} />} data-dish={d.id} data-col="open" onClick={() => desk.openDish(d.id)} actions={<span data-col="menu"><More label={`More for ${d.name}`} items={dishMenu(d, desk)} /></span>} />
          </li>
        ))}
      </ul>
      {chunk.hasMore && <div ref={chunk.sentinelRef} class="sentinel" aria-hidden="true" />}
    </>
  );
}
