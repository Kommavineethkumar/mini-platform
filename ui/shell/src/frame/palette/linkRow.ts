// A Mini deep link pasted or typed into the palette (state/openLink.ts): one leading row that opens the app and view
// the link names, or, for a link Mini cannot use, one row that says why and opens nothing. Nothing opens until the
// person presses the row: the text came from outside Mini.
import type { PaletteItem } from "../../state/rank";
import { AGENT_LINK_APP, looksLikeMiniLink, parseOpenLink, type LinkApp } from "../../state/openLink";

export const LINK_ROW_ID = "link:open";
export const LINK_MISS_ID = "link:miss";
export const LINK_GROUP_KEY = "link";
export const LINK_GROUP_TITLE = "From a link";

/** The row for `text`, or null when it does not claim to be a Mini link. */
export function linkRow(text: string, installed: ReadonlyMap<string, LinkApp>): PaletteItem | null {
  if (!looksLikeMiniLink(text)) return null;
  const link = parseOpenLink(text, installed);
  if (!link.ok) return { id: LINK_MISS_ID, kind: "view", title: link.reason, sub: "From a link. Nothing opens.", icon: "link", data: {} };
  const place = link.appId === AGENT_LINK_APP && link.params.conversationId ? `Open the linked chat in ${link.appName}` : Object.keys(link.params).length ? `Open ${link.appName} at the linked place` : `Open ${link.appName}`;
  return { id: LINK_ROW_ID, kind: "view", title: place, sub: link.appId === "core" ? "From a link" : `From a link · ${link.appId}`, icon: "link", data: { url: text.trim() } };
}
