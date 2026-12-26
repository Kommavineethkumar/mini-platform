// "Choose a team item" over an app (itemPickFrames.ts): the team's items by name, in a small dialog of Mini's own. The app under it gets
// the one that is pressed and nothing else.
import { AppIcon, Dialog, Empty, Icon, StatePanel } from "@mini/kit";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { SaidWhenSettled } from "../pages/common/said";
import { api } from "../api/client";
import { appById, connection } from "../state/store";
import { loadPicks, picksStatus, teamPicks, type TeamPick } from "../state/teamPick";
import { placeName } from "../state/teamShelf";
import { donePicking, type ItemPickAt, scopeOf } from "./itemPickFrames";
import "./contactPick.css";
import "./itemPick.css";

const SHOWN = 50;

export function ItemPick({ at }: { at: ItemPickAt }) {
  const [query, setQuery] = useState(""), [sel, setSel] = useState(0);
  const list = useId(), rows = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null);
  const appName = appById.value.get(at.ctx.appId)?.manifest.name ?? "This app";
  const here = scopeOf(at), scope = here && here.kind !== "personal" ? here : null;
  useEffect(() => { if (scope) loadPicks(scope); }, [scope?.key]);
  const status = scope ? picksStatus(scope) : "ready";
  const found = scope ? teamPicks(scope, query, SHOWN + 1) : [], items = found.slice(0, SHOWN), on = Math.min(sel, Math.max(0, items.length - 1));
  const close = () => donePicking(at, null);
  const take = (i: TeamPick | undefined) => { if (i) donePicking(at, { link: i.link, title: i.title, app: i.app }); };
  useEffect(() => { rows.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [on]);
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step && items.length) { e.preventDefault(); setSel((on + step + items.length) % items.length); }
    else if (e.key === "Enter") { e.preventDefault(); take(items[on]); }
  };
  const again = () => { if (scope) loadPicks(scope); };
  const nothing = !items.length && !query.trim();
  // The field comes with the first items, which may be a moment after the dialog.
  const listed = !!scope && !nothing;
  useEffect(() => { if (listed) field.current?.focus(); }, [listed]);
  return (
    <Dialog class="item-pick" title={at.title ?? "Choose a team item"} sub={`${appName} gets only the item you choose.`} width={440} onClose={close}>
      {!scope ? <Empty icon="link" title="Nothing to choose from here" sub="This is a workspace of your own. Items you can choose are in the workspaces you share with a team." />
        : nothing && status === "loading" ? <StatePanel kind="loading" title="Loading team items" rows={4} />
          : nothing && status === "failed" ? connection.value === "online"
            ? <StatePanel kind="error" title="Mini cannot load the team's items" message="Check the connection to your Portal, then try again." action={{ label: "Try again", onClick: again }} />
            : <StatePanel kind="offline" title="You are offline" message="The team's items show again when Mini is connected." action={{ label: "Try again", onClick: again }} />
            : nothing ? <Empty icon="link" title="No team items yet" sub={`What people in ${placeName(scope)} discuss, keep on the team shelf or have open shows here.`} />
              : <>
                <div class="cp-find"><Icon name="search" size={14} />
                  <input ref={field} type="text" role="combobox" aria-expanded={items.length > 0} aria-controls={list} aria-activedescendant={items[on] ? `${list}-${on}` : undefined} aria-label="Find a team item" placeholder="Find an item" autocomplete="off" spellcheck={false}
                    value={query} maxLength={200} onInput={(e) => { setQuery(e.currentTarget.value); setSel(0); }} onKeyDown={onKey} />
                </div>
                <div ref={rows} id={list} role="listbox" aria-label="Team items" class="cp-rows">
                  {items.map((i, n) => (
                    // biome-ignore lint/a11y/useKeyWithClickEvents: every key is handled on the field, which keeps the focus
                    // biome-ignore lint/a11y/useFocusableInteractive: as above
                    <div key={i.id} id={`${list}-${n}`} role="option" aria-selected={n === on} class="cp-row" onPointerMove={() => { if (n !== on) setSel(n); }} onPointerDown={(e) => e.preventDefault()} onClick={() => take(i)}>
                      <AppIcon src={appById.value.has(i.appId) ? api.iconUrl(i.appId) : ""} size={22} fallback="link" /><span class="cp-text"><bdi class="cp-name">{i.title}</bdi><span class="cp-under">{i.sub}</span></span>
                    </div>
                  ))}
                </div>
                <SaidWhenSettled text={!query.trim() ? "" : items.length ? `${found.length > SHOWN ? `More than ${SHOWN}` : items.length} found` : "No item has that name."} />
                {!items.length && <p class="cp-said">No item has that name.</p>}
                {found.length > SHOWN && <p class="cp-said">Type a name to find something else.</p>}
                {status === "failed" && <p class="cp-said" role="status">This list may not be up to date. Mini could not reach your Portal.</p>}
              </>}
    </Dialog>
  );
}
