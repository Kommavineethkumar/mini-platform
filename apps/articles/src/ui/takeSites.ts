// "Take your sites with you": the followed sites in the file other readers open.
import { LIST_FILE, writeSiteList } from "../core/siteList";
import { saveFile } from "./saveFile";
import type { Store } from "./store";
import { plural } from "./words";

export function takeSites(store: Store): void {
  const { sites } = store.state;
  if (saveFile(LIST_FILE, writeSiteList(sites), "text/x-opml")) store.toast({ text: `Saved ${plural(sites.length, "site")} as ${LIST_FILE}.`, sub: "Other readers can open this file.", kind: "ok", duration: 8000 });
  else store.toast({ text: "The file could not be saved from this window.", kind: "danger", icon: "warn", duration: 7000 });
}
