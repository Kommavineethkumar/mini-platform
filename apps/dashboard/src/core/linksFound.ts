// Where there are several dashboards, each has a row that opens it.
// The person's quick links in Mini's launcher (`launcher.search` in the manifest): every web address in their Quick links widgets, once,
// by the title they gave it. A link to an app or to a page of Mini is left out, since the launcher has those already. Pure.
import type { LauncherAnswer, LauncherItem } from "@mini/types";
import type { QuickLink } from "./builtins";
import { siteName } from "./links";
import type { Page } from "./pages";
import { webUrl } from "./pins";
import type { Doc } from "./types";

/** The most rows a launcher answer holds, and the longest title and address of one. */
const ROWS = 200, TITLE = 200, URL_MAX = 2048;
const oneLine = (s: unknown): string => (typeof s === "string" ? s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, TITLE) : "");

export function linksFound(docs: readonly (Doc | null)[], pages: readonly Page[] = []): LauncherAnswer {
  const seen = new Map<string, LauncherItem>();
  const open = pages.length < 2 ? [] : pages.map((p): LauncherItem => ({ id: `dashboard-${p.id}`, title: p.name, subtitle: "Dashboard", icon: "grid", keywords: ["dashboard"], actions: [{ do: "open", title: "Open", icon: "grid", view: "main", params: { dashboard: p.id } }] }));
  for (const i of docs.flatMap((d) => d?.items ?? [])) {
    if (i.ref.t !== "builtin" || i.ref.id !== "links" || !Array.isArray(i.input?.links)) continue;
    for (const l of i.input.links as (Partial<QuickLink> | null)[]) {
      const url = webUrl(l?.url);
      if (!url || url.length > URL_MAX || seen.has(url)) continue;
      const site = siteName(url), title = oneLine(l?.title) || site;
      seen.set(url, {
        id: `link${seen.size}`, title, ...(site && site !== title ? { subtitle: site.slice(0, TITLE) } : {}), icon: "globe",
        actions: [{ do: "link", title: "Open link", icon: "globe", url }, { do: "copy", title: "Copy address", icon: "copy", text: url }],
      });
    }
  }
  return { screen: "list", placeholder: "Find a quick link", items: [...open, ...seen.values()].slice(0, ROWS), empty: { title: "No links yet", text: "Add some to the Quick links widget on your Dashboard." } };
}
