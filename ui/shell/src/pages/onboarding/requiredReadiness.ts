export type Workspace = { account: string; orgId: string; workspaceId: string };
type AppState = "matched" | "missing" | "disabled" | "version-mismatched" | "unverified";
type Reason = "missing-version" | "digest-mismatch" | "untrusted-first-party";
type Row = { packageId: string; requiredVersion: string | null; installedVersion: string | null;
  state: AppState; reason?: Reason };
type Result = { kind: "unverified"; source: "template" | "inventory" }
  | { kind: "checked"; rows: Row[] };
type Requirement = { packageId: string; required: boolean; version: string | null; sha256: string | null };
type Winner = { id: string; version: string; enabled: boolean; source: string; sha256: string };
const record = (x: unknown): Record<string, unknown> | null =>
  x !== null && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : null;
const text = (x: unknown): x is string =>
  typeof x === "string" && x.length > 0 && x.length <= 256 && x === x.trim();
const hash = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
const appId = (x: unknown): x is string => text(x) && x.length >= 3 && x.length <= 100 && x.includes(".") && /^[a-z0-9.-]+$/.test(x);
// Pinned versions use SemVer, but readiness never orders or substitutes versions.
const version = (x: unknown): x is string => text(x) &&
  /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(x) &&
  !(x.split("+",1)[0]?.split("-").slice(1).join("-").split(".").some(v => /^0[0-9]+$/.test(v)));
const reserved = (id: string) => id === "dev.mini" || id.startsWith("dev.mini.");
const sameScope = (a: Workspace, b: Workspace) => text(a.account) && text(a.orgId) && text(a.workspaceId) &&
  a.account === b.account && a.orgId === b.orgId && a.workspaceId === b.workspaceId;
function requirements(raw: unknown, expected: Workspace): Requirement[] | null {
  const r = record(raw);
  // Current Portal shape is a tagged workspace envelope. Legacy unscoped arrays cannot prove which workspace was read.
  if (!r || r.orgId !== expected.orgId || r.workspaceId !== expected.workspaceId || !Array.isArray(r.items)) return null;
  const seen = new Set<string>();
  const list: Requirement[] = [];
  for (const item of r.items) {
    const i = record(item);
    if (!i || !appId(i.packageId) || seen.has(i.packageId) || typeof i.required !== "boolean" ||
        (i.version !== null && !version(i.version)) || (i.sha256 !== null && !hash(i.sha256))) return null;
    seen.add(i.packageId);
    list.push({ packageId:i.packageId, required:i.required, version:i.version, sha256:i.sha256 });
  }
  return list;
}
function winners(raw: unknown): Map<string, Winner> | null {
  if (!Array.isArray(raw)) return null;
  const found = new Map<string, Winner>();
  for (const value of raw) {
    const r = record(value);
    // Consume the Host's resolved winners, not the installs alternatives or a browser-side ranking.
    if (!r || !appId(r.id) || found.has(r.id) || !version(r.version) || typeof r.enabled !== "boolean" ||
        !text(r.source) || !hash(r.sha256)) return null;
    found.set(r.id, { id:r.id, version:r.version, enabled:r.enabled, source:r.source, sha256:r.sha256 });
  }
  return found;
}
/** Context/transport snapshots are tagged by the authenticated caller; this function performs no reads. */
export function compareReadiness(expected: Workspace, template: { scope: Workspace; payload: unknown } | null,
    inventory: { scope: Workspace; payload: unknown } | null): Result {
  const reqs = template && sameScope(expected, template.scope) ? requirements(template.payload, expected) : null;
  if (!reqs) return { kind:"unverified", source:"template" };
  const required = reqs.filter(r => r.required);
  // A valid current Portal reply proves no requirements regardless of inventory availability.
  if (!required.length) return { kind:"checked", rows:[] };
  const apps = inventory && sameScope(expected, inventory.scope) ? winners(inventory.payload) : null;
  if (!apps) return { kind:"unverified", source:"inventory" };
  return { kind:"checked", rows:required.map((r): Row => {
    const app = apps.get(r.packageId);
    const row = {packageId:r.packageId, requiredVersion:r.version, installedVersion:app?.version ?? null};
    if (!app) return {...row, state:"missing"};
    if (!app.enabled) return {...row, state:"disabled"};
    if (reserved(r.packageId) && app.source !== "local")
      return {...row, state:"unverified", reason:"untrusted-first-party"};
    if (r.version === null) return {...row, state:"unverified", reason:"missing-version"};
    if (app.version !== r.version) return {...row, state:"version-mismatched"};
    if (!reserved(r.packageId) && r.sha256 && r.sha256 !== app.sha256)
      return {...row, state:"unverified", reason:"digest-mismatch"};
    // A Portal mirror's checksum is not a trust assertion about first-party bytes.
    return {...row, state:"matched"};
  }) };
}


type Scope = Readonly<Workspace>;
type Snapshot = { scope: Scope; payload: unknown };
type Read = (scope: Scope) => Promise<Snapshot | null>;
export type ReadinessState = { kind:"retired" } | { kind:"checking"; scope:Scope } |
  (ReturnType<typeof compareReadiness> & { scope:Scope });
const same = (a: Scope | null, b: Scope) =>
  a?.account === b.account && a.orgId === b.orgId && a.workspaceId === b.workspaceId;

export function readinessLoader(
  reads: { template: Read; inventory: Read }, publish: (state: ReadinessState) => void,
) {
  let generation = 0;
  let current: Scope | null = null;
  // Both adapters must tag the authenticated scope of their result; never relabel a response as current.
  const read = async (fn: Read, scope: Scope) => { try { return await fn(scope); } catch { return null; } };
  return {
    retire() {
      ++generation;
      current = null;
      publish({kind:"retired"});
    },
    async check(scope: Workspace) {
      const captured: Scope = Object.freeze({account:scope.account, orgId:scope.orgId, workspaceId:scope.workspaceId});
      const request = ++generation;
      current = captured;
      const active = () => request === generation && same(current, captured);
      publish({kind:"checking", scope:captured});
      if (!active()) return;
      const template = await read(reads.template, captured);
      if (!active()) return;
      const withoutInventory = compareReadiness(captured, template, null);
      if (withoutInventory.kind === "checked" || withoutInventory.source === "template") {
        publish({...withoutInventory, scope:captured});
        return;
      }
      const inventory = await read(reads.inventory, captured);
      if (!active()) return;
      const outcome = compareReadiness(captured, template, inventory);
      publish({...outcome, scope:captured});
    },
  };
}
