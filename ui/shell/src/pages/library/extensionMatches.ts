// The shell compares public declarations. Only the host can decide whether a
// call can run (schema, permissions, scope and temporary pauses are checked there).
import { satisfies } from "@mini/sdk/link";
import type { Extends, InstalledApp, Manifest } from "@mini/types";
import type { RichEntry } from "./logic";

type Declaration = Pick<Manifest, "extends" | "contributes" | "extensionPoints">;
type Host = { enabled: boolean; manifest: Declaration };
export type Match = "missing" | "disabled" | "point" | "version" | "calls" | "compatible";

/** Legacy links and packs without data contributions keep the existing Works with UI. */
export function dataLinks(m?: Declaration): Extends[] {
  if (!Array.isArray(m?.extends)) return [];
  return m.extends.filter((link) => {
    const rows = m.contributes?.[link?.point];
    return typeof link?.app === "string" && typeof link.point === "string" && typeof link.range === "string" && Array.isArray(rows) && rows.length > 0;
  });
}

export function matchPoint(m: Declaration, link: Extends, host?: Host): Match {
  if (!host) return "missing";
  if (!host.enabled) return "disabled";
  const points = host.manifest.extensionPoints;
  const p = Array.isArray(points) && points.find((point) => point?.id === link.point);
  if (!p || p.ui?.mode !== "data") return "point";
  if (typeof p.version !== "string" || !satisfies(p.version, link.range.trim())) return "version";
  const rows = m.contributes?.[link.point];
  const calls = new Set(Array.isArray(p.calls) ? p.calls.map((c) => c?.id) : []);
  if (!Array.isArray(rows) || !rows.length || rows.some((r) => {
    const keys = Object.keys(r?.handlers ?? {});
    return !keys.length || keys.some((id) => !calls.has(id));
  })) return "calls";
  return "compatible";
}

export function attachedAddOns(id: string, installed: InstalledApp[]) {
  return installed.filter((a) => a.id !== id && dataLinks(a.manifest).some((link) => link.app === id));
}

/** Warn only about connections lost in this update, comparing point versions
 * independently of package versions. Never auto-update another package. */
export function affectedAddOns(entry: RichEntry, installed: InstalledApp[]): string[] {
  const current = installed.find((a) => a.id === entry.packageId);
  if (!current?.enabled || !entry.manifest) return [];
  const next = { manifest: entry.manifest, enabled: true };
  const lost = (m: Declaration, link: Extends) => link.app === current.id &&
    matchPoint(m, link, current) === "compatible" && matchPoint(m, link, next) !== "compatible";
  return attachedAddOns(current.id, installed)
    .filter((a) => a.enabled && dataLinks(a.manifest).some((link) => lost(a.manifest, link)))
    .map((a) => a.manifest.name);
}
