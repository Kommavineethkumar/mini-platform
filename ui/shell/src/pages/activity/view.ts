// How Activity shows the log: line by line, or by task. Kept on this device, so the page opens the way it was left.
export type ActivityView = "list" | "tasks";
export const VIEW_KEY = "mini.activity.view";

const isView = (v: unknown): v is ActivityView => v === "list" || v === "tasks";
/** A link that names a view wins; else the one used last. */
export function readView(asked?: unknown): ActivityView {
  if (isView(asked)) return asked;
  try { const kept = localStorage.getItem(VIEW_KEY); return isView(kept) ? kept : "list"; } catch { return "list"; }
}
export function keepView(v: ActivityView): void {
  try { localStorage.setItem(VIEW_KEY, v); } catch { /* the page still shows it; only the next opening forgets */ }
}
