// "Password health": the one place for what is worth a look in the vault. The score is on top (Health.tsx), and under it one calm
// list, found by tidyCore.ts. It changes nothing by itself. Each row has the one press that helps and a way to say it is fine as it is.
import { Button, Icon, IconButton, type IconName } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { changedAgo } from "./age";
import { kindIcon, kindTone, type Item } from "./core";
import { focusFell } from "./focus";
import { PAGE } from "./Health";
import type { Standing } from "./healthCore";
import { tidyCount, type TidyGroup, type TidyKind, type TidyPress, type TidyRow } from "./tidyCore";

/** Kept by the page, not by the card, so a look at Settings and back does not lose the place. In memory only. */
export interface TidyPlace { /** Rows left as they are, by key. */ left: ReadonlySet<string>; /** The comparison that is open, by key. */ comparing: string | null; /** How many rows of a long group are on show, once more were asked for. */ more: ReadonlyMap<TidyKind | "fine", number>; /** The logins that need nothing are unfolded. */ fine: boolean }
export const tidyStart = (): TidyPlace => ({ left: new Set(), comparing: null, more: new Map(), fine: false });

const SHOWN = 5;
const PRESS: Record<TidyPress, string> = { compare: "Compare", change: "Change password", settings: "Edit in Settings", show: "Show how" };
/** The picture and the colour of a group: those of its count at the top (Health.tsx), or none for what is not about a password. */
const LOOK: Record<TidyKind, { icon: IconName; part?: Standing }> = { kept: { icon: "key" }, weak: { icon: "warn", part: "weak" }, reused: { icon: "copy", part: "shared" }, old: { icon: "clock", part: "old" }, twins: { icon: "user" }, gaps: { icon: "edit" }, http: { icon: "globe" } };
/** For logins from before Mini kept the date of a password: the last change of anything stands in for it. */
const OLD_NOTE = "Where only “last changed” is known, any change counts, such as a new name.";

function Compare({ row, same, onBack, onDelete, keeps, openSettings }: { keeps: boolean; row: TidyRow; /** Whether they all have one password. Undefined when Mini did not say. */ same: boolean | undefined; onBack: () => void; onDelete: (item: Item) => void; openSettings: () => void }) {
  const [asking, setAsking] = useState<string | null>(null);
  const withCodes = row.items.filter(item => item.hasTotp);
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (focusFell()) card.current?.querySelector<HTMLElement>(asking ? ".tidy-keep" : ".tidy-back")?.focus({ preventScroll: true }); }, [asking]);
  // biome-ignore lint/a11y/noStaticElementInteractions: Escape goes one step back, whichever control has focus
  return <div ref={card} onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); if (asking) setAsking(null); else onBack(); } }}>
    <p class="transfer-text">{row.why} {same ? `They have the same password, so you need only one of them. Keep the one you like and delete ${row.items.length > 2 ? "the others" : "the other"}.`
      : `${same === false ? "Their passwords are different." : "Vault cannot see whether their passwords are the same."} Look in Settings which one signs you in, then delete ${row.items.length > 2 ? "the others" : "the other"}.`}</p>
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
          <p>{keeps ? `Delete ${item.name}?` : `Delete ${item.name} permanently?`}{item.hasTotp && withCodes.length < row.items.length && " It is the one with 2FA codes, and they go with it."}{keeps && " It stays in Recently deleted for 30 days."}</p>
          <div class="change-actions">
            <Button size="sm" kind="danger" onClick={() => onDelete(item)}>Confirm delete</Button>
            <Button size="sm" kind="ghost" class="tidy-keep" onClick={() => setAsking(null)}>Cancel</Button>
          </div>
        </> : <div class="change-actions"><Button size="sm" kind="ghost" icon="trash" label={`Delete this one: ${item.name}, changed ${item.updatedAt === undefined ? "at an unknown time" : changedAgo(item.updatedAt)}`} onClick={() => setAsking(item.id)}>Delete this one</Button></div>}
      </li>)}
    </ul>
    <div class="form-actions">
      <Button kind="ghost" class="tidy-back" onClick={onBack}>Back to the list</Button>
      <Button onClick={openSettings}>Open Vault settings</Button>
    </div>
  </div>;
}

export function Tidy({ groups, head, foot, onlyNews, samePassword, place, onPlace, onPress, onLeave, onDelete, keeps, openSettings, onClose }: {
  groups: TidyGroup[];
  /** The score, and the logins that need nothing. */
  head: ComponentChildren;
  foot: ComponentChildren;
  /** Said in place of an empty list when the head does not say it already. */
  onlyNews: boolean;
  samePassword: (items: Item[]) => boolean | undefined;
  place: TidyPlace;
  onPlace: (next: TidyPlace) => void;
  /** Change password, or the item's own details. The other presses are handled here. */
  onPress: (row: TidyRow) => void;
  /** The person says this one is fine as it is. */
  onLeave: (row: TidyRow) => void;
  onDelete: (item: Item) => void;
  /** Mini keeps what is deleted for a while. */
  keeps: boolean;
  openSettings: () => void;
  onClose: () => void;
}) {
  const card = useRef<HTMLElement>(null);
  const count = tidyCount(groups);
  const comparing = groups.flatMap(group => group.rows).find(row => row.key === place.comparing);
  // A press takes its row away: focus goes to the row now in its place, else to the card. Never to the page.
  const at = useRef(0);
  const shape = `${comparing?.key ?? ""}|${groups.map(group => group.rows.length).join()}|${[...place.more.values()].join()}`;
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
      <h2 id="tidy-title">{comparing ? "Compare" : "Password health"}</h2>
      <IconButton icon="x" label="Close password health" onClick={onClose} />
    </div>
    {comparing ? <Compare key={comparing.key} row={comparing} same={samePassword(comparing.items)} onBack={() => onPlace({ ...place, comparing: null })} onDelete={onDelete} keeps={keeps} openSettings={openSettings} />
      : <>
        {head}
        <p class={onlyNews ? "transfer-text" : "sr-only"} role="status">{count ? `${count} ${count === 1 ? "thing is" : "things are"} worth a look.` : place.left.size ? "Nothing is left to look at." : "Nothing here needs a look."}</p>
        {groups.map(({ kind, title, rows }) => {
          const shown = rows.slice(0, place.more.get(kind) ?? SHOWN), { icon, part } = LOOK[kind];
          return <section key={kind} class="tidy-group" id={`tidy-group-${kind}`} tabIndex={-1} aria-labelledby={`tidy-${kind}`}>
            <h3 id={`tidy-${kind}`} data-part={part}><Icon name={icon} size={14} /><span>{title}</span><span class="count">{rows.length}</span></h3>
            <ul>{shown.map(row => <li key={row.key} class="tidy-row">
              <span class="item-icon mini-tone" data-part={part} data-tone={kindTone(row.items[0]?.kind ?? "login")} aria-hidden="true"><Icon name={kindIcon(row.items[0]?.kind ?? "login")} size={16} /></span>
              <div class="tidy-text"><strong>{row.title}</strong><span>{row.why}</span></div>
              <div class="tidy-actions">
                <Button size="sm" label={`${PRESS[row.press]}: ${row.title}`} onClick={() => press(row)}>{PRESS[row.press]}</Button>
                <Button size="sm" kind="ghost" label={`Leave it as it is: ${row.title}`} onClick={() => onLeave(row)}>Leave it as it is</Button>
              </div>
            </li>)}</ul>
            {rows.length > shown.length && <Button size="sm" kind="ghost" onClick={e => { at.current = nextRow(e); onPlace({ ...place, more: new Map([...place.more, [kind, shown.length + PAGE]]) }); }}>{`Show ${Math.min(PAGE, rows.length - shown.length)} more`}</Button>}
            {kind === "old" && rows.some(row => !row.items[0]?.passwordChangedAt) && <p class="transfer-note">{OLD_NOTE}</p>}
          </section>;
        })}
        {foot}
        {place.left.size > 0 && <p class="tidy-left">What you left as it is still counts in the score. It stays out of this list until Vault closes. <button type="button" class="change-link" onClick={() => onPlace({ ...place, left: new Set() })}>Show it again</button></p>}
      </>}
  </section>;
}
