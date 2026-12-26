// "Take your sites with you": the followed sites in the file other readers open.
import { LIST_FILE, writeSiteList } from "../core/siteList";
import { saveFile } from "./saveFile";
import type { Store } from "./store";
import { topicsOfSite } from "./topics/model";
import { plural } from "./words";

export function takeSites(store: Store): void {
  const { sites, topics } = store.state, pages = sites.filter((s) => s.via).length;
  if (saveFile(LIST_FILE, writeSiteList(sites.map((s) => ({ ...s, folders: topics.topics.filter((t) => topicsOfSite(topics, s.id).includes(t.id)).map((t) => t.name) }))), "text/x-opml")) store.toast({ text: `Saved ${plural(sites.length, "site")} as ${LIST_FILE}.`, sub: pages ? `Other readers can open this file, but ${pages === 1 ? "one site is" : `${pages} sites are`} followed in a way only Mini knows.` : "Other readers can open this file.", kind: "ok", duration: 8000 });
  else store.toast({ text: "The file could not be saved from this window.", kind: "danger", icon: "warn", duration: 7000 });
}
