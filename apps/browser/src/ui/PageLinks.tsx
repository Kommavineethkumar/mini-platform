// What links to this page (Labs, docs/design/page-links.md): the list the bar's count opens. The person's own things, by app, each a
// press away in the app it lives in. Everything here was found before it opened (src/pageLinks.ts), so opening it asks nothing.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ago, AppIcon, MenuItem } from "@mini/kit";
import type { PageLinksItem } from "@mini/sdk/page-links";
import { cameFromFirst, type PageLinkGroup } from "../core/pageLinks";
import { mini } from "../mini";
import { openPageLink } from "../pageLinks";
import { Popup } from "./common";
import "./PageLinks.css";

export const PAGE_LINKS_WIDTH = 320;
/** Rows shown until "Show all". */
export const ROWS_AT_REST = 8;

/** The app's icon, served by Mini for the app that was asked. */
const iconUrl = (appId: string) => `${mini.hostUrl.replace(/\/+$/, "")}/api/v1/apps/${encodeURIComponent(appId)}/icon`;
/** "Task · In progress · 2 min ago": what tells two things apart. The one the tab was opened from says so first. */
const line = (i: PageLinksItem, from: boolean) => [from ? "You came from here" : undefined, i.kind, i.sub, i.updatedAt === undefined ? undefined : ago(i.updatedAt)].filter(Boolean).join(" · ");

/** What each app shows before any app shows more, so many notes never hide the one task. */
const EACH_FIRST = 2;

/** At most `max` things over all the groups, still by app: up to two of each app first, then the rest in order. */
export function firstOf(groups: readonly PageLinkGroup[], max: number): PageLinkGroup[] {
  let left = max;
  const take = groups.map((g) => { const n = Math.min(EACH_FIRST, g.items.length, left); left -= n; return n; });
  return groups.flatMap((g, i) => {
    const more = Math.min(g.items.length - (take[i] ?? 0), left);
    left -= more;
    const n = (take[i] ?? 0) + more;
    return n ? [{ ...g, items: g.items.slice(0, n) }] : [];
  });
}

/** Mount it with a `key` for the page it is about: the rows stay as they were when it opened, so none moves under the pointer. */
export function PageLinksPanel({ groups, from, x, y, onClose }: { groups: PageLinkGroup[]; /** What the tab was opened from (`Tab.openedBy`). */ from?: { appId: string; id: string }; x: number; y: number; onClose(): void }) {
  const [{ groups: found, item: cameFrom }] = useState(() => cameFromFirst(groups, from));
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const total = found.reduce((n, g) => n + g.items.length, 0);
  const shown = all ? found : firstOf(found, ROWS_AT_REST);
  // "Show all" leaves with the press, so the keyboard goes on from the first row it brought.
  useLayoutEffect(() => {
    if (!all) return;
    let at = 0;
    for (const g of found) {
      const was = firstOf(found, ROWS_AT_REST).find((r) => r.appId === g.appId)?.items.length ?? 0;
      at += was;
      if (was < g.items.length) break;
    }
    box.current?.querySelectorAll<HTMLElement>(".mi")[at]?.focus();
  }, [all]);
  // Another page came in front: the list was about the one before, and must not come back with the next page that has links.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => () => close.current(), []);
  return (
    <Popup label="Links to this page" x={x} y={y} width={PAGE_LINKS_WIDTH} onClose={onClose}>
      <div class="pl" ref={box}>
        <div class="sec-title">Links to this page</div>
        {shown.map((g) => (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset changes the menu's Tab-to-leave behaviour into form navigation.
          <div key={g.appId} role="group" aria-label={g.appName}>
            <div class="pl-app" aria-hidden="true"><AppIcon src={iconUrl(g.appId)} size={14} /><span>{g.appName}</span></div>
            {g.items.map((i) => (
              <MenuItem key={i.id} sub={line(i, i === cameFrom) || undefined} onClick={() => { onClose(); openPageLink(g.appId, i); }}><span class="pl-t" title={i.title}>{i.title}</span></MenuItem>
            ))}
          </div>
        ))}
        {!all && total > ROWS_AT_REST && <MenuItem onClick={() => setAll(true)}>{`Show all ${total}`}</MenuItem>}
      </div>
    </Popup>
  );
}
