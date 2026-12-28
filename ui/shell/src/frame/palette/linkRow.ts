// A Mini deep link pasted or typed into the palette (state/openLink.ts): one leading row that opens the app and view
// the link names, or, for a link Mini cannot use, one row that says why and opens nothing. Nothing opens until the
// person presses the row: the text came from outside Mini.
import { itemLinkWords, type ItemLink } from "@mini/types/itemLink";
import type { PaletteItem } from "../../state/rank";
import { AGENT_LINK_APP, looksLikeMiniLink, madeFormLink, parseOpenLink, type LinkApp } from "../../state/openLink";

export const LINK_ROW_ID = "link:open";
export const LINK_MISS_ID = "link:miss";
export const LINK_GROUP_KEY = "link";
export const LINK_GROUP_TITLE = "From a link";

/** The row for `text`, or null when it does not claim to be a Mini link. `nameOf`: what a shared item is called, where that is known here. */
export function linkRow(text: string, installed: ReadonlyMap<string, LinkApp>, nameOf?: (item: ItemLink) => string | undefined): PaletteItem | null {
  if (!looksLikeMiniLink(text)) return null;
  const form = madeFormLink(text), name = form && installed.get(form.app)?.manifest.name;
  if (form) return { id: LINK_ROW_ID, kind: "view", title: name ? `Open the request form in ${name}` : "Open the request form", sub: "From a link", icon: "hand", data: { url: text.trim() } };
  const link = parseOpenLink(text, installed);
  if (!link.ok) return { id: LINK_MISS_ID, kind: "view", title: link.reason, sub: "From a link. Nothing opens.", icon: "link", data: {} };
  const item = link.item === undefined ? null : { app: link.appId, key: link.item, ...link.place };
  const place = item ? itemLinkWords(nameOf?.(item), link.appName, item.key).label : link.appId === AGENT_LINK_APP && link.params.conversationId ? `Open the linked chat in ${link.appName}` : Object.keys(link.params).length ? `Open ${link.appName} at the linked place` : `Open ${link.appName}`;
  return { id: LINK_ROW_ID, kind: "view", title: place, sub: "From a link", icon: "link", data: { url: text.trim() } };
}
