// Settings › Diagnostics: what to offer, from the installed apps and the library catalog. Pure.
import type { InstalledApp } from "@mini/types";

export const SYSMON_ID = "dev.mini.sysmon";
export const SYSMON_VIEW = "diagnostics";

export type DiagnosticsOffer =
  /** Installed and on: open its Diagnostics page. */
  | { kind: "open" }
  /** Installed but switched off in the Library. */
  | { kind: "disabled" }
  /** In the library, not installed: install it from here. */
  | { kind: "install"; entry: { packageId: string; version: string; source: unknown; name: string; icon?: string; category?: string } }
  /** Not in the library this Mini can see. */
  | { kind: "missing" };

export function diagnosticsOffer(apps: readonly Pick<InstalledApp, "id" | "enabled">[], catalog: unknown): DiagnosticsOffer {
  const app = apps.find((a) => a.id === SYSMON_ID);
  if (app) return app.enabled === false ? { kind: "disabled" } : { kind: "open" };
  const list = Array.isArray(catalog) ? (catalog as Record<string, unknown>[]) : [];
  const e = list.find((c) => c.packageId === SYSMON_ID && typeof c.version === "string");
  if (!e) return { kind: "missing" };
  return { kind: "install", entry: { packageId: SYSMON_ID, version: e.version as string, source: e.source, name: typeof e.name === "string" ? e.name : "System Monitor", icon: e.icon as string | undefined, category: e.category as string | undefined } };
}
