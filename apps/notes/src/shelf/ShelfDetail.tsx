// A row of another app, opened: read-only. Its fuller text and "Where this came from" when the app answers the item
// action (kept.items 1.1), its row alone otherwise. Anything that changes it is done in the app that keeps it: the
// button opens that app's own view of the row (the same way "Kept about this" opens one). Notes keeps no copy.
import { Button, Empty, IconButton, Pill, Skeleton, ago, useDelayed } from "@mini/kit";
import type { KeptFact, KeptItem } from "@mini/sdk/kept";
import { fromKept, type Gathered } from "../gather/model";
import { keptIn, reasonWords, sameKey, type RailEntry } from "./model";
import type { Shelf } from "./useShelf";

type Kept = Extract<RailEntry, { kind: "kept" }>;

/** What the detail says to do in the app, for a private source (memory): every change is made there. */
export const handOverWords = (app: string): string => `To edit it, pin it or forget it, open it in ${app}. Suggestions waiting for your yes are there too.`;

export function ShelfDetail({ shelf, entry, compact, onOpen, onNewNote, onInsert }: {
  shelf: Shelf; entry: Kept; compact: boolean; onOpen: (item: KeptItem) => void;
  /** Quote it in a note of its own, or in one the person picks. Absent where notes cannot be written. */
  onNewNote?: (g: Gathered) => void; onInsert?: (g: Gathered) => void;
}) {
  const app = entry.provider.appName;
  const row = shelf.rows && sameKey(shelf.rows.key, entry.key) ? shelf.rows.items.find((i) => i.id === shelf.selected) : undefined;
  const d = shelf.detail && sameKey(shelf.detail.key, entry.key) && shelf.detail.id === shelf.selected ? shelf.detail : null;
  // The app's own answer for this row wins over the row; a row it no longer has is gone from here too.
  const item: KeptItem | undefined = d?.value ? d.value.item ?? undefined : row;
  const gone = !!d?.value && d.value.item === null;
  const loading = !!shelf.selected && (!d || d.loading) && !row;
  const slow = useDelayed(loading);
  const back = compact ? <IconButton icon="left" label={`Back to ${entry.label.toLowerCase()}`} onClick={() => shelf.select(null)} /> : null;

  if (!shelf.selected) {
    return (
      <section class="editor shelf-detail" aria-label={entry.label}>
        <div class="center"><Empty icon={entry.icon} title={entry.label} sub={entry.private ? `Pick one to see what ${app} keeps, where it applies and where it came from.` : `Pick one to see it here, then open it in ${app}.`} /></div>
      </section>
    );
  }
  if (gone) {
    return (
      <section class="editor shelf-detail" aria-label={entry.label}>
        {back && <div class="bar">{back}<span class="grow">{entry.label}</span></div>}
        <div class="center"><Empty icon="info" title={`Not in ${entry.label.toLowerCase()} any more`} sub={`${app} no longer lists it here.`} /></div>
      </section>
    );
  }
  if (!item && !loading) {
    const reason = d?.reason && d.reason !== "absent" ? reasonWords(d.reason, app) : null;
    return (
      <section class="editor shelf-detail" aria-label={entry.label}>
        {back && <div class="bar">{back}<span class="grow">{entry.label}</span></div>}
        <div class="center"><Empty icon="info" title={reason?.title ?? "Item details unavailable"}
          sub={reason?.sub ?? `${app} did not confirm whether this item is still here.`}
          action={reason?.retry && d ? <Button size="sm" icon="refresh" onClick={() => shelf.retryDetail(d)}>Retry item details</Button> : undefined} /></div>
      </section>
    );
  }
  if (!item) {
    return (
      <section class="editor shelf-detail" aria-label={entry.label} aria-busy="true">
        {back && <div class="bar">{back}<span class="grow">{entry.label}</span></div>}
        {slow && <div class="shelf-article"><Skeleton width="30%" height={14} /><Skeleton width="70%" height={20} /><Skeleton /><Skeleton width="80%" /></div>}
      </section>
    );
  }
  const text = d?.value?.text;
  // While the app is still asked for more, no facts: the row's few would only be replaced a moment later.
  const facts: KeptFact[] = d?.loading ? [] : d?.value?.facts ?? [
    ...(item.badge ? [{ label: "Kind", value: item.badge }] : []),
    ...(item.scope ? [{ label: "Applies to", value: item.scope }] : []),
    ...(item.updatedAt !== undefined ? [{ label: "Changed", value: ago(item.updatedAt) }] : []),
  ];
  // A title the app cut to fit is the start of the whole text: then the text is the heading's place, under a caption.
  const stem = item.title.replace(/…$/, "");
  const titleInText = !!text && text.replace(/\s+/g, " ").startsWith(stem);
  // Only what can be quoted or cited in a note offers it: a page, a PDF, or the person's own words the app keeps.
  const listed = d?.loading ? null : fromKept(item, entry.provider, entry.source);
  const quote = listed && text && (listed.cut || listed.kind === "app") ? { ...listed, words: text, cut: false } : listed;
  const openLabel = entry.private ? `Edit in ${app}` : `Open in ${app}`;
  return (
    <section class="editor shelf-detail" aria-label={`${entry.label}: ${item.title}`}>
      <div class="bar">
        {back}
        <span class="grow">{entry.label}</span>
        <Button size="sm" kind="primary" icon="popout" onClick={() => onOpen(item)}>{openLabel}</Button>
      </div>
      <article class="shelf-article">
        <div class="shelf-pills">
          {item.badge && <Pill>{item.badge}</Pill>}
          {item.pinned && <Pill icon="pin">Pinned</Pill>}
          <span class="lives">{keptIn(app, entry.private)}</span>
        </div>
        {!titleInText && <h1 class="shelf-h" dir="auto">{item.title}</h1>}
        {text
          ? <>{titleInText && <h2 class="cap">{entry.private ? "What it remembers" : "In full"}</h2>}<p class={titleInText ? "shelf-text lead" : "shelf-text"}>{text}</p></>
          : item.snippet && <p class="shelf-text">{item.snippet}</p>}
        {quote && (onNewNote || onInsert) && (
          <div class="shelf-use">
            {onNewNote && <Button size="sm" icon="plus" onClick={() => onNewNote(quote)}>New note from this</Button>}
            {onInsert && <Button size="sm" kind="ghost" onClick={() => onInsert(quote)}>Insert into a note…</Button>}
          </div>
        )}
        {facts.length > 0 && (
          <div class="shelf-facts">
            {/* The row's own few facts are not a source: only what the app itself answered is "Where this came from". */}
            <h2 class="cap">{d?.value?.facts ? "Where this came from" : "Details"}</h2>
            <dl>
              {facts.map((f) => <div key={f.label} class="fact"><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
            </dl>
          </div>
        )}
        {d?.reason && d.reason !== "absent" && <div class="shelf-retry">
          <p class="shelf-note">{`${app} did not give more about this one right now.`}</p>
          {reasonWords(d.reason, app).retry && <Button size="sm" icon="refresh" onClick={() => shelf.retryDetail(d)}>Retry item details</Button>}
        </div>}
        {entry.private && <p class="shelf-note">{handOverWords(app)}</p>}
        <p class="shelf-note">Notes shows this from {app} and keeps no copy of it.</p>
      </article>
    </section>
  );
}
