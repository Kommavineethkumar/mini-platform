// "Tidy up" (More, "Tidy up…"): one calm list of what is worth a look in the vault, found by tidyCore.ts from what the list
// already shows. It changes nothing by itself. Each row has the one press that helps and a way to say it is fine as it is.
import { Button, IconButton } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { changedAgo } from "./age";
import type { Item } from "./core";
import { focusFell } from "./focus";
import { tidyCount, type TidyGroup, type TidyKind, type TidyPress, type TidyRow } from "./tidyCore";

/** Kept by the page, not by the card, so a look at Settings and back does not lose the place. In memory only. */
export interface TidyPlace { /** Rows left as they are, by key. */ left: ReadonlySet<string>; /** The comparison that is open, by key. */ comparing: string | null; /** Groups with every row on show. */ all: ReadonlySet<TidyKind> }
export const tidyStart = (): TidyPlace => ({ left: new Set(), comparing: null, all: new Set() });

const SHOWN = 5;
const PRESS: Record<TidyPress, string> = { compare: "Compare", change: "Change password", settings: "Edit in Settings", show: "Show how" };
const NOTE: Partial<Record<TidyKind, string>> = {
  reused: "Vault compares only passwords added while it is open.",
  old: "Any change counts, such as a new name, so a password can be older.",
};

function Compare({ row, onBack, onDelete, openSettings }: { row: TidyRow; onBack: () => void; onDelete: (item: Item) => void; openSettings: () => void }) {
  const [asking, setAsking] = useState<string | null>(null);
  const withCodes = row.items.filter(item => item.hasTotp);
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (focusFell()) card.current?.querySelector<HTMLElement>(asking ? ".tidy-keep" : ".tidy-back")?.focus({ preventScroll: true }); }, [asking]);
  // biome-ignore lint/a11y/noStaticElementInteractions: Escape goes one step back, whichever control has focus
  return <div ref={card} onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); if (asking) setAsking(null); else onBack(); } }}>
    <p class="transfer-text">{row.why} Vault cannot see whether their passwords are the same. Look in Settings which one signs you in, then delete {row.items.length > 2 ? "the others" : "the other"}.</p>
    <ul class="tidy-pair">
      {row.items.map(item => <li key={item.id} class="tidy-one">
        <h3>{item.name}</h3>
        <dl class="fields">
          <div><dt>Site</dt><dd class="mono"><span class="field-text" title={item.site}>{item.site}</span></dd></div>
          <div><dt>Username</dt><dd class="mono"><span class="field-text" title={item.username}>{item.username}</span></dd></div>
          <div><dt>Changed</dt><dd>{item.updatedAt === undefined ? "Not known" : changedAgo(item.updatedAt)}</dd></div>
          <div><dt>2FA codes</dt><dd>{item.hasTotp ? "Yes" : "No"}</dd></div>
        </dl>
        {asking === item.id ? <>
          <p>Delete {item.name} permanently?{item.hasTotp && withCodes.length < row.items.length && " It is the one with 2FA codes, and they go with it."}</p>
          <div class="change-actions">
            <Button size="sm" kind="danger" onClick={() => onDelete(item)}>Confirm delete</Button>
            <Button size="sm" kind="ghost" class="tidy-keep" onClick={() => setAsking(null)}>Cancel</Button>
          </div>
        </> : <div class="change-actions"><Button size="sm" kind="ghost" icon="trash" class="danger-text" label={`Delete this one: ${item.name}, changed ${item.updatedAt === undefined ? "at an unknown time" : changedAgo(item.updatedAt)}`} onClick={() => setAsking(item.id)}>Delete this one</Button></div>}
      </li>)}
    </ul>
    <div class="form-actions">
      <Button kind="ghost" class="tidy-back" onClick={onBack}>Back to the list</Button>
      <Button onClick={openSettings}>Open Settings, Vault</Button>
    </div>
  </div>;
}

export function Tidy({ groups, place, onPlace, onPress, onLeave, onDelete, openSettings, onClose }: {
  groups: TidyGroup[];
  place: TidyPlace;
  onPlace: (next: TidyPlace) => void;
  /** Change password, or the item's own details. The other presses are handled here. */
  onPress: (row: TidyRow) => void;
  /** The person says this one is fine as it is. */
  onLeave: (row: TidyRow) => void;
  onDelete: (item: Item) => void;
  openSettings: () => void;
  onClose: () => void;
}) {
  const card = useRef<HTMLElement>(null);
  const count = tidyCount(groups);
  const comparing = groups.flatMap(group => group.rows).find(row => row.key === place.comparing);
  // A press takes its row away: focus goes to the row now in its place, else to the card. Never to the page.
  const at = useRef(0);
  const shape = `${comparing?.key ?? ""}|${groups.map(group => group.rows.length).join()}|${[...place.all].join()}`;
  const was = useRef(shape);
  useLayoutEffect(() => {
    if (was.current === shape) return;
    was.current = shape;
    if (!focusFell() || comparing) return;
    const rows = card.current?.querySelectorAll<HTMLElement>(".tidy-row") ?? [];
    (rows[Math.min(at.current, rows.length - 1)]?.querySelector<HTMLElement>(".btn") ?? card.current)?.focus({ preventScroll: true });
  }, [shape]);
  const note = (e: Event) => {
    const row = (e.target as HTMLElement).closest(".tidy-row");
    if (row) at.current = [...(card.current?.querySelectorAll(".tidy-row") ?? [])].indexOf(row);
  };

  /** Where the first of the rows that "Show more" adds will be. */
  const nextRow = (e: MouseEvent) => {
    const here = [...((e.currentTarget as HTMLElement).closest(".tidy-group")?.querySelectorAll(".tidy-row") ?? [])].at(-1);
    return [...(card.current?.querySelectorAll(".tidy-row") ?? [])].indexOf(here as Element) + 1;
  };

  function press(row: TidyRow) {
    if (row.press === "compare") onPlace({ ...place, comparing: row.key });
    else if (row.press === "settings") openSettings();
    else onPress(row);
  }

  return <section ref={card} tabIndex={-1} class="create-card transfer-card tidy-card" aria-labelledby="tidy-title" onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) onClose(); }} onFocusIn={note}>
    <div class="card-head">
      <h2 id="tidy-title">{comparing ? "Compare" : "Tidy up"}</h2>
      <IconButton icon="x" label="Close tidy up" onClick={onClose} />
    </div>
    {comparing ? <Compare key={comparing.key} row={comparing} onBack={() => onPlace({ ...place, comparing: null })} onDelete={onDelete} openSettings={openSettings} />
      : <>
        <p class="transfer-text" role="status">{count ? `${count} ${count === 1 ? "thing is" : "things are"} worth a look.` : place.left.size ? "Nothing is left to tidy up." : "There is nothing to tidy up."}</p>
        {groups.map(({ kind, title, rows }) => {
          const shown = place.all.has(kind) ? rows : rows.slice(0, SHOWN);
          return <section key={kind} class="tidy-group" aria-labelledby={`tidy-${kind}`}>
            <h3 id={`tidy-${kind}`}>{title}</h3>
            <ul>{shown.map(row => <li key={row.key} class="tidy-row">
              <div class="tidy-text"><strong>{row.title}</strong><span>{row.why}</span></div>
              <div class="tidy-actions">
                <Button size="sm" label={`${PRESS[row.press]}: ${row.title}`} onClick={() => press(row)}>{PRESS[row.press]}</Button>
                <Button size="sm" kind="ghost" label={`Leave it as it is: ${row.title}`} onClick={() => onLeave(row)}>Leave it as it is</Button>
              </div>
            </li>)}</ul>
            {rows.length > shown.length && <Button size="sm" kind="ghost" onClick={e => { at.current = nextRow(e); onPlace({ ...place, all: new Set([...place.all, kind]) }); }}>{`Show ${rows.length - shown.length} more`}</Button>}
            {NOTE[kind] && <p class="transfer-note">{NOTE[kind]}</p>}
          </section>;
        })}
        {place.left.size > 0 && <p class="tidy-left">What you left as it is stays out of this list until Vault closes. <button type="button" class="change-link" onClick={() => onPlace({ ...place, left: new Set() })}>Show it again</button></p>}
      </>}
  </section>;
}
