// The apps in this Mini, as the host lists them for an app: id, name and version of each (crates/mini-host/src/api.rs `list_apps`).
// The whole list, which Mini's own window gets, has the name in the app's manifest.
export interface InstalledRow { id: string; version: string; name?: string }

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);

export function installedRows(list: unknown): InstalledRow[] {
  return (Array.isArray(list) ? list : []).flatMap((row) => {
    const r = rec(row);
    if (typeof r?.id !== "string") return [];
    const name = typeof r.name === "string" && r.name ? r.name : rec(r.manifest)?.name;
    return [{ id: r.id, version: typeof r.version === "string" ? r.version : "", ...(typeof name === "string" && name ? { name } : {}) }];
  });
}
