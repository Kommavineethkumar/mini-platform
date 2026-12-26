// The "Website data" widget: one saved source, as a list, or as a figure when it is one thing. It asks the host like any other app does
// (`web.data`), with `kept: "first"`: the rows that are there are drawn at once, and the site is asked meanwhile when they are old.
import { get, type StoreCtx } from "../watch/stored";
import { WIDGET_SHOWS } from "./core/types";
import { cellWords, liveField, nameField, restFields } from "./core/show";
import type { ShownSource } from "./worker";
import type { DataAnswer } from "./service";

const ROWS = 24;
const open = (params: Record<string, unknown>) => ({ app: "dev.mini.browser", view: "main", params });
const none = (text: string, chosen?: { ask?: string; gone?: string }) => ({ kind: "empty" as const, title: "Website data", empty: { text, icon: "globe" }, footer: { text: "Open the Browser", open: open({ open: "data" }) }, ...(chosen ? { chosen } : {}) });

export async function dataWidget(ctx: StoreCtx, input: { source?: unknown } | undefined) {
  const added = typeof input?.source === "string" && input.source ? input.source : await get<string>(ctx, WIDGET_SHOWS), id = typeof added === "string" ? added : "";
  if (!id) return none("Choose which website data to show here.", { ask: "source" });
  let a: DataAnswer;
  try { a = (await ctx.cap("web.data", "read", { source: id, kept: "first" })) as DataAnswer; } catch (e) {
    const { code, message } = e as { code?: string; message?: string };
    return code === "not_found" ? none("This data was removed. Choose another one.", { gone: "source" }) : none(message && code === "upstream_error" ? message : "Mini could not read this data.");
  }
  return widgetOf(a);
}
export function widgetOf(a: DataAnswer) {
  const name = nameField(a.fields, a.rows, a.one), base = { title: "Website data", updatedAt: a.at, chosen: { text: a.name } }, footer = { text: a.stale ? a.stale.says : a.site, open: open({ data: a.id }) };
  const first = a.rows[0];
  if (!first) return { kind: "empty" as const, ...base, empty: { text: "Nothing is listed there now.", icon: "globe" }, footer };
  if (a.one) {
    const f = liveField(a.fields, name), rest = restFields(a.fields, name, 3).filter((x) => x !== f);
    return { kind: "metric" as const, ...base, value: f ? cellWords(first, f) : "", subtitle: name ? cellWords(first, name) : f?.name ?? "", caption: rest.map((x) => cellWords(first, x)).filter(Boolean).join(" · "), footer, glance: { text: (f ? cellWords(first, f) : a.name).slice(0, 24), icon: "globe" } };
  }
  const beside = restFields(a.fields, name, 2);
  return {
    kind: "list" as const, ...base, value: a.rows.length, subtitle: a.site,
    items: a.rows.slice(0, ROWS).map((r, i) => ({ id: String(i), title: (name ? cellWords(r, name) : "") || a.name, subtitle: beside.map((f) => cellWords(r, f)).filter(Boolean).join(" · "), icon: "globe", open: open({ data: a.id }) })),
    footer, glance: { text: (beside[0] ? cellWords(first, beside[0]) : a.name).slice(0, 24), icon: "globe" },
  };
}

export async function dataChoices(ctx: StoreCtx) {
  const { sources } = (await ctx.cap("web.data", "list", {})) as { sources: ShownSource[] };
  return sources.length ? { choices: sources.map((s) => ({ value: s.id, label: s.name.slice(0, 80), hint: s.site.slice(0, 80) })) } : { choices: [], none: "Open a page in the Browser and choose Use data from this page." };
}
