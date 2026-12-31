// The dishes: a search, their tags, and one row for each.
import { Button, Chip, ChipGroup, EmptyPanel, KindTile, SearchField, Select, ListRow, useAutoChunk, useListMotion } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import { aboutRow } from "./answers";
import type { Desk } from "./api";
import { type History, verdictText } from "./cooked";
import { type DishRow, findDishes, flat, LIMITS } from "./dish";
import { dishPicture } from "./dishPicture";
import { FirstWeek } from "./FirstWeek";
import type { FirstDish } from "./firstDinners";
import { type Around, inOrderOf, NOTHING_AROUND, ORDERS, type Order, whenText } from "./lately";
import { type Look, useShownBefore } from "./look";
import { useScrolledOn } from "./motion";
import { Dots, More, type MoreItem, Words } from "./parts";
import { moveRows } from "@mini/kit/src/rowStops";
import { counted } from "./sentences";
import { useThumbs } from "./usePhotos";

/** From this many dishes on, there is a search box. */
const SEARCH_FROM = 6;
const NOTHING_MADE: ReadonlyMap<string, History> = new Map();
/** Tags in sight before "More tags". */
const TAGS = 8;

function dishMenu(d: DishRow, desk: Desk): MoreItem[] {
  return [
    { label: "Plan for a day", icon: "cal", onSelect: () => desk.planDish(d) },
    { label: "Add to shopping", icon: "plus", onSelect: () => void desk.shopFor(d) },
    ...(desk.shareDish ? [{ label: "Share with the team", icon: "share" as const, onSelect: () => desk.shareDish?.(d) }] : []),
    { label: "Edit dish", icon: "edit", onSelect: () => desk.editDish(d.id) },
    { label: "Delete dish", icon: "trash", danger: true, onSelect: () => void desk.deleteDish(d) },
  ];
}

export function DishesPage({ dishes, tags, desk, asked, onAdd, onPlanWeek, look, order = "name", onOrder, around = NOTHING_AROUND, made = NOTHING_MADE, onCooked }: {
  dishes: DishRow[]; tags: { name: string; count: number }[]; desk: Desk; /** `name`: what the new dish is called to begin with. */ onAdd: (paste: boolean, name?: string) => void;
  /** How often Mini asked for the first step, and the first week made from the dishes that were ticked. */
  asked: number; onPlanWeek: (picks: FirstDish[], people: number) => Promise<void>;
  /** The list as it was left, kept up to date for the way back. */
  look?: Look;
  order?: Order; onOrder?: (o: Order) => void; /** What is planned around today. */ around?: Around; /** How often each dish was cooked, and how it was. */ made?: ReadonlyMap<string, History>; /** Shows all that was cooked. */ onCooked?: () => void;
}) {
  const [query, setQuery] = useState(look?.query ?? ""), [chosen, setChosen] = useState<string | null>(look?.tag ?? null), [allTags, setAllTags] = useState(look?.allTags ?? false);
  const search = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  // The last dish with a tag may be deleted or changed while the tag is chosen.
  const tag = chosen !== null && tags.some((t) => flat(t.name) === flat(chosen)) ? chosen : null;
  const found = useMemo(() => inOrderOf(findDishes(dishes, query, tag), order, around.when, made), [dishes, query, tag, order, around, made]);
  const chunk = useAutoChunk(found.length, { resetKey: `${query}|${tag}|${order}`, minShown: useShownBefore(look, `${query}|${tag}|${order}`) });
  if (look) Object.assign(look, { query, tag, allTags, shown: chunk.shown });
  const thumbs = useThumbs(found.slice(0, chunk.shown).map((d) => d.photo));
  useListMotion(list, found.slice(0, chunk.shown).map((d) => d.id), { view: `${tag ?? ""}|${order}`, still: useScrolledOn(found.length, chunk.shown) });
  const narrowed = query.trim() !== "" || tag !== null, words = query.trim().replace(/\s+/g, " ");

  if (!dishes.length) return <FirstWeek asked={asked} onPlan={onPlanWeek} onAdd={() => onAdd(false)} onPaste={() => onAdd(true)} onImport={desk.bringIn} />;
  const shownTags = allTags || tags.length <= TAGS + 1 ? tags : tags.filter((t, i) => i < TAGS || t.name === tag);
  return (
    <>
      <header class="head">
        <h1 class="mini-home-figure">{narrowed ? `${counted(found.length, "dish", "dishes")} found` : counted(dishes.length, "dish", "dishes")}</h1>
        <span class="top-acts"><Button kind="primary" icon="plus" onClick={() => onAdd(false)}>Add dish</Button>
        <More label="More" items={[
          ...(onCooked ? [{ label: "What you cooked", icon: "history" as const, onSelect: onCooked }] : []),
          { label: "Paste a whole recipe", icon: "copy", onSelect: () => onAdd(true) }, { label: "Import", icon: "upload", onSelect: desk.bringIn }, { label: "Export", icon: "download", onSelect: () => desk.takeOut() },
        ]} /></span>
      </header>
      {(dishes.length >= SEARCH_FROM || tags.length > 0) && (
        <div class="finders" ref={search}>
          {(dishes.length >= SEARCH_FROM || query) && <div class="find-line"><SearchField label="Search by name, ingredient or tag" value={query} onInput={setQuery} />
            {onOrder && <Select ariaLabel="Order of the dishes" width="auto" value={order} options={[...ORDERS]} onChange={onOrder} />}</div>}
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
      {found.length === 0 && <EmptyPanel size="compact" announce title="No dish has all of these" action={words && words.length <= LIMITS.name ? { label: `Add “${words}”`, onClick: () => onAdd(false, words.charAt(0).toUpperCase() + words.slice(1)) } : undefined} secondary={{ label: "Show all dishes", onClick: () => { setQuery(""); setChosen(null); search.current?.querySelector("input")?.focus(); } }} />}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul ref={list} class="rows mini-home-list" role="list" aria-label="Dishes" onKeyDown={moveRows}>
        {found.slice(0, chunk.shown).map((d) => (
          <li key={d.id} data-flip-key={d.id}>
            <ListRow size="lg" wrap lead={d.photo && thumbs.has(d.photo) ? <img class="dish-thumb" src={thumbs.get(d.photo)} alt="" /> : <KindTile {...dishPicture(d.name)} />} title={<Words>{d.name}</Words>} tip={d.name} sub={<Dots text={[verdictText(made.get(d.id)?.verdict === "good" ? null : made.get(d.id)?.verdict), whenText(around.when.get(d.id), desk.today, order === "lately"), aboutRow(d)].filter(Boolean).join(" · ")} />} data-dish={d.id} data-col="open" onClick={() => desk.openDish(d.id)} actions={<span data-col="menu"><More label={`More for ${d.name}`} items={dishMenu(d, desk)} /></span>} />
          </li>
        ))}
      </ul>
      {chunk.hasMore && <div ref={chunk.sentinelRef} class="sentinel" aria-hidden="true" />}
    </>
  );
}
