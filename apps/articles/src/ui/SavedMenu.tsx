// What can be done with a saved page in the list without opening it. Remove has its own button beside it.
import { MenuItem } from "@mini/kit";
import type { SavedPage } from "../core/types";
import { MoreMenu } from "./Menu";
import { copyLink, openPage } from "./links";
import type { Store } from "./store";
import { savedGroup } from "./words";

export function SavedMenu({ store, page }: { store: Store; page: SavedPage }) {
  const at = savedGroup(page), then = (close: () => void, act: () => unknown) => () => { close(); void act(); };
  return (
    <MoreMenu label={`More for ${page.title}`}>{(close) => <>
      {at !== "done" && <MenuItem icon="check" onClick={then(close, () => store.setFinished(page, true))}>Mark as finished</MenuItem>}
      {(at === "done" || (page.progress ?? 0) > 0.02) && <MenuItem icon="undo" onClick={then(close, () => store.setFinished(page, false))}>Mark as not started</MenuItem>}
      <MenuItem icon="tag" onClick={then(close, () => store.set({ filing: { kind: "pages", id: page.id, title: page.title } }))}>Put in a topic</MenuItem>
      <MenuItem icon="globe" onClick={then(close, () => openPage(store, page.url))}>Open page</MenuItem>
      <MenuItem icon="link" onClick={then(close, () => copyLink(store, page.url))}>Copy link</MenuItem>
    </>}</MoreMenu>
  );
}
