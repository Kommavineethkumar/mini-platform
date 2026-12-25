// Answers `dashboard.widgets.available.v1` (core/widgetsAvailable.ts) in the view: what the host lists now, against the dashboard as it is
// on screen, or as it is kept where this view has not read it yet (a Dashboard that Mini opens unseen only to answer).
import { isTeamWorkspace } from "@mini/types/workspace";
import type { Context } from "@mini/types";
import { DOC_KEY, sanitizeDoc } from "./core/doc";
import { parseTeamLayout } from "./core/orgPolicy";
import { type Available, availableWidgets } from "./core/widgetsAvailable";
import type { HostApi } from "./client";
import type { Kv, Store } from "./store";

export async function widgetsForAgent(input: unknown, o: { host: Pick<HostApi, "widgets" | "orgConfig">; kv: Pick<Kv, "get">; store: Pick<Store, "doc" | "docWorkspace">; context: () => Context }): Promise<Available> {
  const context = o.context();
  const shown = o.store.docWorkspace === context.workspace ? o.store.doc.peek() : null;
  const [listed, org, kept] = await Promise.all([o.host.widgets(), o.host.orgConfig?.().catch(() => null), shown ? undefined : o.kv.get(DOC_KEY, context.workspace)]);
  // The built-in ones alone would read as if no app had any.
  if (listed.source === "none") throw Object.assign(new Error(listed.note ?? "The apps' widgets could not be read just now. Try again."), { code: "upstream_error" });
  const items = (shown ?? sanitizeDoc(kept))?.items ?? [];
  return availableWidgets(input, { decls: listed.decls, items, team: isTeamWorkspace(context), locked: !!org && parseTeamLayout(org.values)?.mode === "fixed" });
}
