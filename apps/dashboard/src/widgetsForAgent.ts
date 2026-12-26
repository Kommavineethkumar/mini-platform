// Answers `dashboard.widgets.available.v1` (core/widgetsAvailable.ts) in the view: what the host lists now, against the dashboard as it is
// on screen, or as it is kept where this view has not read it yet (a Dashboard that Mini opens unseen only to answer).
import { isTeamWorkspace } from "@mini/types/workspace";
import type { Context } from "@mini/types";
import { sanitizeDoc } from "./core/doc";
import { FRONT_KEY, PAGES_KEY, pageById, pageKey, readPages } from "./core/pages";
import { askedPage } from "./core/pagesAsked";
import { parseTeamLayout } from "./core/orgPolicy";
import { type Available, availableWidgets } from "./core/widgetsAvailable";
import type { HostApi } from "./client";
import type { Kv, Store } from "./store";

export async function widgetsForAgent(input: unknown, o: { host: Pick<HostApi, "widgets" | "orgConfig">; kv: Pick<Kv, "get">; store: Pick<Store, "doc" | "docWorkspace"> & Partial<Pick<Store, "page">>; context: () => Context }): Promise<Available> {
  const context = o.context();
  const ws = context.workspace, here = o.store.docWorkspace === ws ? o.store.doc.peek() : null, asked = (input as { dashboard?: unknown } | null | undefined)?.dashboard;
  let shown = here, key = "";
  if (!here || asked !== undefined) {
    const [list, front] = await Promise.all([o.kv.get(PAGES_KEY, ws), o.kv.get(FRONT_KEY, ws)]), { pages } = readPages(list);
    const page = asked === undefined ? pageById(pages, (front as { id?: string } | null)?.id) ?? pages[0] : askedPage(pages, asked);
    if (page.id !== o.store.page?.peek()) shown = null;
    key = pageKey(page.id);
  }
  const [listed, org, kept] = await Promise.all([o.host.widgets(), o.host.orgConfig?.().catch(() => null), shown ? undefined : o.kv.get(key, ws)]);
  // The built-in ones alone would read as if no app had any.
  if (listed.source === "none") throw Object.assign(new Error(listed.note ?? "The apps' widgets could not be read just now. Try again."), { code: "upstream_error" });
  const items = (shown ?? sanitizeDoc(kept))?.items ?? [];
  return availableWidgets(input, { decls: listed.decls, items, team: isTeamWorkspace(context), locked: !!org && parseTeamLayout(org.values)?.mode === "fixed" });
}
