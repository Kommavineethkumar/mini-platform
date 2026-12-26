// What can be done with a saved page in the list without opening it. Remove has its own button beside it.
import { MenuItem } from "@mini/kit";
import { SEND_TO } from "@mini/sdk/sendTo";
import type { SavedPage } from "../core/types";
import { MoreMenu } from "./Menu";
import { copyLink, openPage, sendLink } from "./links";
import type { Store } from "./store";
import { savedGroup } from "./words";

export function SavedMenu({ store, page }: { store: Store; page: SavedPage }) {
  const at = savedGroup(page), then = (close: () => void, act: () => unknown) => () => { close(); void act(); };
  return (
    <MoreMenu label={`More for ${page.title}`}>{(close) => <>
      {at !== "done" && <MenuItem icon="check" onClick={then(close, () => store.setFinished(page, true))}>Mark as finished</MenuItem>}
      {(at === "done" || (page.progress ?? 0) > 0.02) && <MenuItem icon="undo" onClick={then(close, () => store.setFinished(page, false))}>Mark as not started</MenuItem>}
      <MenuItem icon="globe" onClick={then(close, () => openPage(store, page.url))}>Open page</MenuItem>
      <MenuItem icon="link" onClick={then(close, () => copyLink(store, page.url))}>Copy link</MenuItem>
      <MenuItem icon="send" onClick={then(close, () => sendLink(page, { saved: page.id }))}>{SEND_TO}</MenuItem>
    </>}</MoreMenu>
  );
}
