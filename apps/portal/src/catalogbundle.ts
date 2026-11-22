// What the Catalog screen says about a private catalog: where imported apps came from, and why the last bundle import was refused.
// The portal decides (crates/mini-portal/src/catalog_bundle); this only words it.

export interface BundleOrigin { source: string; signer: string; bundleVersion: number; bundleSha256: string; checkedAt?: number }
export interface BundleImport { outcome: string; reason: string; checkedAt: number; origin?: BundleOrigin; packages: { appId: string; version: string }[] }
export interface BundleStatus { origins: Record<string, BundleOrigin>; lastImport: BundleImport | null; highestBundleVersion: number | null }

const REFUSALS: Record<string, string> = {
  broken_signature: "The bundle's signature does not verify against the key this portal trusts.",
  unsupported_host: "The bundle needs a newer Mini than this portal runs.",
  missing_package: "The bundle names a package that is not in it.",
  package_digest_mismatch: "A package in the bundle is not the one the signed manifest names.",
  malformed: "The bundle's manifest could not be read.",
  expired: "The bundle has expired. Export and sign a fresh one.",
  superseded: "A newer bundle was already imported, or this one was imported before.",
  version_conflict: "An app version already here arrived with different contents.",
};

/** One line for the operator: what happened to the last import and why. */
export function importSummary(i: BundleImport | null): { ok: boolean; text: string } | null {
  if (!i) return null;
  if (i.outcome === "valid") return { ok: true, text: i.reason };
  const why = REFUSALS[i.outcome] ?? "The bundle was refused.";
  return { ok: false, text: i.reason && !why.includes(i.reason) ? `${why} ${i.reason}` : why };
}

/** Where an app version came from, for the line under its name; null for apps that were not imported from a bundle. */
export function originLine(status: BundleStatus | undefined, appId: string, version: string): string | null {
  const o = status?.origins?.[`${appId}@${version}`];
  if (!o) return null;
  return `Imported from ${o.source || "a signed bundle"} · signed by ${o.signer.slice(0, 12)}…`;
}
