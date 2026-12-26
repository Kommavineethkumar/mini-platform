// One source of another app in the notes list's place: its rows, searched by the app itself and paged with its own
// cursor, or a quiet word on why there are none. A private source (the Agent's memory) is grouped by where each note
// applies, with a filter by kind, as the Agent's Memory sheet shows it. Rows open their detail; the detail opens the app.
import { useMemo, useRef, useState } from "preact/hooks";
import { AutoChunkSentinel, Button, Chip, Empty, Field, Icon, IconButton, Skeleton, ago, useDelayed } from "@mini/kit";
import type { KeptItem } from "@mini/sdk/kept";
import { badgeFilters, countWords, groupByScope, keptIn, reasonWords, sameKey, type RailEntry } from "./model";
import { PRIVATE_WORDS, walkRows } from "./ShelfRail";
import type { Shelf } from "./useShelf";

type Kept = Extract<RailEntry, { kind: "kept" }>;

/** What Notes says of a private source. Only Mini's own Agent is known to keep its memory from organization admins
 * (D19); for any other app Notes repeats the app's word as the app's, since an app can call itself anything. */
export function privateWords(appId: string, app: string): string {
  return appId === "dev.mini.agent"
    ? `Kept in ${app}. Only you can read this; organisation admins cannot.`
    : `Kept in ${app}, which says only you can see this.`;
}

/** Inside the list header: what is shown and where it lives, and the search box that asks the app. */
export function ShelfListHead({ shelf, entry }: { shelf: Shelf; entry: Kept }) {
  const app = entry.provider.appName;
  return (
    <div class="shelf-head">
      <div class="shelf-title">
        <span class="t">{entry.label}</span>
        {entry.private && <span class="lock" role="img" aria-label={PRIVATE_WORDS} title={PRIVATE_WORDS}><Icon name="lock" size={12} /></span>}
        {entry.count !== undefined && <span class="n">{countWords(entry.count)}</span>}
        <span class="grow" />
        <IconButton icon="refresh" label={`Refresh ${entry.label} from ${app}`} onClick={shelf.refresh} />
      </div>
      <div class="shelf-where">{entry.private ? privateWords(entry.provider.appId, app) : `${keptIn(app, false)}. Opens there.`}</div>
      <div class="grow">
        <Field key={shelf.queryVisit} value={shelf.query} onInput={shelf.setQuery} onCompositionStart={shelf.startQueryComposition}
          onCompositionEnd={shelf.endQueryComposition} placeholder={`Search ${entry.label.toLowerCase()}`} ariaLabel={`Search ${entry.label} in ${app}`} icon="search" />
      </div>
    </div>
  );
}

function KeptRow({ item, selected, grouped, onPick }: { item: KeptItem; selected: boolean; grouped: boolean; onPick: (id: string) => void }) {
  // Grouped (a private source), the scope is the group's heading and is not repeated. The badge goes under the title, never
  // before it: badges differ in width, and the titles would start at a different place on every row.
  const meta = (grouped ? [item.badge] : [item.badge, item.scope]).filter(Boolean).join(" · ");
  return (
    <button type="button" class="item kept-row" aria-current={selected} data-id={item.id} onClick={() => onPick(item.id)}>
      <div class="top">
        <span class="title" dir="auto" title={item.title}>{item.title}</span>
        {item.pinned && <span class="pin" role="img" aria-label="Pinned"><Icon name="pin" size={11} /></span>}
        {item.updatedAt !== undefined && <span class="when">{ago(item.updatedAt)}</span>}
      </div>
      {item.snippet && <div class="sub">{item.snippet}</div>}
      {meta && <div class="sub meta">{meta}</div>}
    </button>
  );
}

/** Under the kind filter while the app has more rows than are loaded: the filter and its counts cover the loaded ones only. */
export const loadedWords = (n: number): string => `Kinds count the ${countWords(n)} loaded so far. Show more to count the rest.`;

/** Inside the scrolling region: the rows, by group for a private source, or what stands in for them. */
export function ShelfItems({ shelf, entry }: { shelf: Shelf; entry: Kept }) {
  const ref = useRef<HTMLDivElement>(null);
  const [badge, setBadge] = useState<string | null>(null);
  const rows = shelf.rows && sameKey(shelf.rows.key, entry.key) ? shelf.rows : null;
  const app = entry.provider.appName;
  const waiting = !rows || (rows.loading && !rows.items.length && !rows.reason);
  const slow = useDelayed(waiting);
  const items = rows?.items ?? [];
  const grouped = entry.private;
  const badges = useMemo(() => (grouped ? badgeFilters(items) : []), [grouped, items]);
  const active = badge && badges.some((b) => b.badge === badge) ? badge : null;
  const shown = active ? items.filter((i) => i.badge === active) : items;
  const pick = (id: string) => shelf.select(id);

  if (waiting) {
    return slow
      ? <div class="skel shelf-skel" aria-busy="true" role="status" aria-label={`Asking ${app}`}>{[0, 1, 2].map((i) => <div key={i}><Skeleton width={i % 2 ? "70%" : "55%"} height={11} /><div style={{ height: 6 }} /><Skeleton height={9} /></div>)}</div>
      : null;
  }
  if (rows.reason) {
    const w = reasonWords(rows.reason, app);
    return <Empty icon={rows.reason === "held" ? "clock" : "info"} title={w.title} sub={w.sub} action={w.retry ? <Button size="sm" icon="refresh" onClick={shelf.retry}>Try again</Button> : undefined} />;
  }
  if (!items.length) {
    return rows.query
      ? <Empty icon="search" title="No matches" sub={`Nothing in ${entry.label.toLowerCase()} has “${rows.query}”.`} />
      : <Empty icon={entry.icon} title={`Nothing in ${entry.label.toLowerCase()} yet`} sub={entry.private ? `What ${app} keeps shows here as it keeps it.` : `What you keep in ${app} shows here.`} />;
  }
  const list = (of: readonly KeptItem[], name: string) => (
    <ul class="rows" aria-label={name}>
      {of.map((i) => <li key={i.id}><KeptRow item={i} selected={shelf.selected === i.id} grouped={grouped} onPick={pick} /></li>)}
    </ul>
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the row buttons inside; those buttons stay the keyboard path
    <div ref={ref} class={grouped ? "shelf-rows grouped" : "shelf-rows"} onKeyDown={(e) => walkRows(e, ref.current, "button.kept-row")}>
      {grouped && badges.length > 1 && (
        // biome-ignore lint/a11y/useSemanticElements: a row of filter chips, not a form; a fieldset brings a form's box and disabled semantics
        <div class="tags kinds" role="group" aria-label="Filter by kind">
          <Chip pressed={active === null} onClick={() => setBadge(null)}>All</Chip>
          {badges.map((b) => <Chip key={b.badge} pressed={active === b.badge} count={b.count} onClick={() => setBadge(active === b.badge ? null : b.badge)}>{b.badge}</Chip>)}
        </div>
      )}
      {grouped && badges.length > 1 && rows.next && <p class="shelf-count kinds-note">{loadedWords(items.length)}</p>}
      {grouped
        ? groupByScope(shown).map((g) => (
            <section key={g.label || "-"} aria-label={g.label || entry.label}>
              {g.label && <h2 class="sec">{g.label}</h2>}
              {list(g.items, g.label || entry.label)}
            </section>
          ))
        : list(shown, entry.label)}
      {(rows.next || rows.moreReason) && (
        <div class="shelf-more">
          {rows.next && !rows.moreReason && <AutoChunkSentinel enabled={!rows.loading} rootMargin="360px 0px" onReach={shelf.more} />}
          {rows.moreReason && <span class="muted">{reasonWords(rows.moreReason, app).title}.</span>}
          <Button size="sm" kind="ghost" busy={rows.loading} disabled={rows.loading} onClick={shelf.more}>{rows.loading ? "Loading…" : "Show more"}</Button>
        </div>
      )}
      {rows.total !== undefined && rows.total > items.length && !rows.next && <p class="shelf-count">{`Showing ${countWords(items.length)} of ${countWords(rows.total)}`}</p>}
    </div>
  );
}
