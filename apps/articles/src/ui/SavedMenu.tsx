// What can be done with a saved page in the list without opening it. Remove has its own button beside it.
import { MenuItem } from "@mini/kit";
import { SEND_TO } from "@mini/sdk/sendTo";
import type { SavedPage } from "../core/types";
import { readArticle } from "./article";
import { MoreMenu } from "./Menu";
import { copyLink, openPage, sendLink } from "./links";
import { saveFile } from "./saveFile";
import type { Store } from "./store";
import { savedGroup } from "./words";

/** Hands the person the text of a page as a file of their own. */
async function toFile(store: Store, page: SavedPage): Promise<void> {
  try {
    const [{ articleFile }, { blocks }] = await Promise.all([import("../core/articleFile"), readArticle({ kind: "page", id: page.id })]), file = articleFile({ title: page.title, site: page.site, byline: page.byline, url: page.url, blocks });
    store.toast(saveFile(file.name, file.text, "text/markdown") ? { text: `Saved as ${file.name}.`, kind: "ok" } : { text: "The file could not be saved from this window.", kind: "danger", icon: "warn" });
  } catch (e) { store.failed("Could not read the page.", e); }
}

export function SavedMenu({ store, page }: { store: Store; page: SavedPage }) {
  const at = savedGroup(page), then = (close: () => void, act: () => unknown) => () => { close(); void act(); };
  return (
    <MoreMenu label={`More for ${page.title}`}>{(close) => <>
      {at !== "done" && <MenuItem icon="check" onClick={then(close, () => store.setFinished(page, true))}>Mark as finished</MenuItem>}
      {(at === "done" || (page.progress ?? 0) > 0.02) && <MenuItem icon="undo" onClick={then(close, () => store.setFinished(page, false))}>Mark as not started</MenuItem>}
      <MenuItem icon="tag" onClick={then(close, () => store.set({ filing: { kind: "pages", id: page.id, title: page.title } }))}>Put in a topic</MenuItem>
      <MenuItem icon="globe" onClick={then(close, () => openPage(store, page.url))}>Open page</MenuItem>
      <MenuItem icon="link" onClick={then(close, () => copyLink(store, page.url))}>Copy link</MenuItem>
      <MenuItem icon="send" onClick={then(close, () => sendLink(store, page))}>{SEND_TO}</MenuItem>
      <MenuItem icon="download" onClick={then(close, () => toFile(store, page))}>Save as a file</MenuItem>
    </>}</MoreMenu>
  );
}
