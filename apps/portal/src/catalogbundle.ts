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

// ---- BLD-21: the Server page's Private catalog section

/** One of the checks the portal runs on a bundle, in the order it runs them (crates/mini-portal/src/catalog_bundle). */
export interface VerifyStep { label: string; state: "passed" | "failed" | "not_reached" }

const STEPS: { label: string; fails: string[] }[] = [
  { label: "Signature matches the key this portal trusts", fails: ["broken_signature"] },
  { label: "Signed manifest reads, and this portal runs a new enough Mini", fails: ["malformed", "unsupported_host"] },
  { label: "Every package is in the bundle and matches its sha256", fails: ["missing_package", "package_digest_mismatch"] },
  { label: "Newer than the last bundle, not expired, no version changed", fails: ["expired", "superseded", "version_conflict"] },
];

/** The checks as the last import left them: every one passed for an accepted bundle; for a refusal, the one that refused it and those it never reached. */
export function verifySteps(outcome: string): VerifyStep[] {
  if (outcome === "valid") return STEPS.map((s) => ({ label: s.label, state: "passed" }));
  const at = STEPS.findIndex((s) => s.fails.includes(outcome));
  // An outcome this portal does not name yet: say it failed without pretending to know at which check.
  if (at < 0) return STEPS.map((s) => ({ label: s.label, state: "not_reached" }));
  return STEPS.map((s, i) => ({ label: s.label, state: i < at ? "passed" : i === at ? "failed" : "not_reached" }));
}

/** A shell argument as the operator can paste it: plain words as they are, anything else in single quotes. */
const arg = (v: string) => (/^[\w./@:+-]+$/.test(v) ? v : `'${v.replace(/'/g, `'\\''`)}'`);

/** The command that imports a bundle on the server (docs/PORTAL_API.md § Private catalog). Empty fields stay as placeholders. */
export function importCommand(o: { dir: string; key: string; email: string }): string {
  const dir = o.dir.trim() || "BUNDLE_DIR", key = o.key.trim() || "TRUSTED_KEY_HEX", email = o.email.trim() || "OPERATOR_EMAIL";
  return `mini portal import-bundle ${arg(dir)} --trusted-key ${arg(key)} --operator ${arg(email)}`;
}

/** A trusted key is an Ed25519 public key: 64 hex characters. */
export const keyLooksRight = (k: string) => /^[0-9a-fA-F]{64}$/.test(k.trim());
