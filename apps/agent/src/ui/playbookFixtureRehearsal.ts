// The Portal's read-only fixture rehearsal is intentionally separate from the Agent runner.
// A pending record contains only exact receipt identifiers, never synthetic input or execution access.
import { schemaHash, type PlaybookRevision, type PlaybookSharedAction } from "../core/playbooks";
import { previewServiceFixtureAction } from "../core/shared-action-fixture";
import type { PlaybookHost, PlaybookPortalTarget, PortalPlaybookEntry, SharedPlaybookSelection } from "./controllerPlaybooks";

const scope = "fixture.service-record.read";
const hex = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const keyId = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{16,64}$/.test(value);

type Plan = { methodHash: string; input: Record<string, string> };
type Preview = { binding: string; plan: Plan };
export type FixtureRunReceipt = { runId: string; value: string; revision: number };
export type FixturePending = { v: 1; requestId: string; binding: string };
type RemoteReceipt = {
  fixtureOnly: true; requestId: string; reviewBinding: string; runId: string;
  playbook: PortalPlaybookEntry; action: PlaybookSharedAction; result: Record<string, unknown>;
};
type RemotePreview = {
  fixtureOnly: true; grantsAccess: false; requiredScope: string; reviewBinding: string;
  playbook: PortalPlaybookEntry; action: PlaybookSharedAction; contract: unknown;
};

// Discovery is local to Agent. A row locates an exact check, not the approval, result, or input.
export type FixtureCheckLocator = Pick<PortalPlaybookEntry, "publisherId" | "playbookId" | "revision" | "methodHash">;
type FixtureIndexRow = FixtureCheckLocator & { requestId: string };
export type FixtureCheckItem = FixtureCheckLocator & { checkId: string };
export const fixtureCheckId = (requestId: string) => schemaHash(requestId);
export class FixtureCheckChangedError extends Error {
  constructor() { super("This rehearsal check changed. Check the current status before continuing."); }
}
const indexLimit = 24;
const identity = (workspace: string | undefined, target: PlaybookPortalTarget) =>
  [workspace ?? null, target.key, target.account, target.author, target.projectId];
const journalKey = (workspace: string | undefined, target: PlaybookPortalTarget, ref: FixtureCheckLocator) =>
  `fixture-rehearsal:v1:${schemaHash([...identity(workspace, target), ref.publisherId, ref.playbookId, ref.revision, ref.methodHash])}`;
const indexKey = (workspace: string, target: PlaybookPortalTarget) =>
  `fixture-rehearsal-index:v1:${schemaHash(identity(workspace, target))}`;
const wrapped = (value: unknown) => value === undefined ? { present: false } : { present: true, value };
const validPending = (x: FixturePending | undefined): x is FixturePending =>
  !!x && x.v === 1 && keyId(x.requestId) && hex(x.binding);
export const batchStorageUnsupported = (error: unknown) => {
  const e = error as { code?: string; message?: string } | null;
  return e?.code === "not_found" && /(?:has no operation.*compareExchangeMany|unknown capability op storage\.kv\/compareExchangeMany)/i.test(e.message ?? "");
};

async function indexRows(host: PlaybookHost, key: string): Promise<FixtureIndexRow[] | undefined> {
  const rows = await host.kv.get<FixtureIndexRow[]>(key);
  if (rows === undefined) return undefined;
  if (!Array.isArray(rows) || rows.length > indexLimit || rows.some(row => !row ||
    Object.keys(row).length !== 5 || !keyId(row.requestId) || !hex(row.methodHash) ||
    typeof row.publisherId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(row.publisherId) ||
    typeof row.playbookId !== "string" || !/^[a-z0-9-]{1,64}$/.test(row.playbookId) ||
    !Number.isSafeInteger(row.revision) || row.revision < 1 || row.revision > 2147483647)) {
    throw new Error("Mini could not read its private rehearsal checks.");
  }
  return rows;
}

async function liveRows(host: PlaybookHost, workspace: string, target: PlaybookPortalTarget, rows: FixtureIndexRow[]) {
  const checks = await Promise.all(rows.map(row => host.kv.get<FixturePending>(journalKey(workspace, target, row))));
  return rows.filter((row, i) => {
    const held = checks[i];
    return validPending(held) && held.requestId === row.requestId;
  });
}

export async function listFixtureChecks(host: PlaybookHost, target: PlaybookPortalTarget, checkScope: () => void): Promise<FixtureCheckItem[]> {
  checkScope();
  const workspace = host.mini.context?.workspace;
  if (!workspace) return [];
  const rows = await indexRows(host, indexKey(workspace, target));
  checkScope();
  const live = await liveRows(host, workspace, target, rows ?? []);
  checkScope();
  return live.map(({ publisherId, playbookId, revision, methodHash, requestId }) =>
    ({ publisherId, playbookId, revision, methodHash, checkId: fixtureCheckId(requestId) }));
}

export function fixtureRehearsal(
  host: PlaybookHost, selection: SharedPlaybookSelection, rev: PlaybookRevision, checkScope: () => void,
) {
  const { target, entry } = selection;
  const pin = rev.sharedAction;
  const builtIn = pin && previewServiceFixtureAction(pin, pin.ownerTeamId);
  if (target.projectId !== entry.projectId || !pin || !builtIn || schemaHash(builtIn.contract) !== pin.contractHash || rev.hash !== entry.methodHash ||
    rev.projectId !== entry.projectId || rev.id !== entry.playbookId || rev.revision !== entry.revision) return undefined;
  const contract = builtIn.contract;
  const path = `projects/${[entry.projectId, "playbooks", entry.publisherId, entry.playbookId, String(entry.revision)]
    .map(encodeURIComponent).join("/")}`;
  const workspace = host.mini.context?.workspace;
  const key = journalKey(workspace, target, entry);
  const index = workspace && indexKey(workspace, target);
  const canIndex = !!workspace && typeof host.mini.cap === "function";
  const fixtureFact = (pending: boolean) => ({ project: target.projectId, author: target.author, pending });
  const locator: FixtureCheckLocator = { publisherId: entry.publisherId, playbookId: entry.playbookId,
    revision: entry.revision, methodHash: entry.methodHash };
  const samePlaybook = (p: PortalPlaybookEntry | undefined) => p?.projectId === entry.projectId && p.publisherId === entry.publisherId &&
    p.playbookId === entry.playbookId && p.revision === entry.revision && p.methodHash === entry.methodHash;
  const sameAction = (a: PlaybookSharedAction | undefined) => a?.actionId === pin.actionId && a.ownerTeamId === pin.ownerTeamId &&
    a.revision === pin.revision && a.contractHash === pin.contractHash;
  const pending = async () => {
    checkScope();
    const saved = await host.kv.get<FixturePending>(key);
    checkScope();
    if (saved == null) return undefined;
    if (!validPending(saved)) throw new Error("Mini could not read the saved rehearsal check.");
    return saved;
  };
  const exactPending = async (checkId: string) => {
    const saved = await pending();
    if (!saved || fixtureCheckId(saved.requestId) !== checkId) throw new FixtureCheckChangedError();
    return saved;
  };
  const verified = (response: RemoteReceipt | undefined, saved: FixturePending): FixtureRunReceipt => {
    const value = response?.result?.[contract.output];
    if (response?.fixtureOnly !== true || response.requestId !== saved.requestId || response.reviewBinding !== saved.binding ||
        !samePlaybook(response.playbook) || !sameAction(response.action) || !keyId(response.runId) ||
        !response.result || Object.keys(response.result).length !== 1 || typeof value !== "string") {
      throw new Error("Portal did not return the exact fixture rehearsal result.");
    }
    return { runId: response.runId, value, revision: pin.revision };
  };
  const reserve = async (saved: FixturePending) => {
    if (canIndex && workspace && index) {
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const before = await indexRows(host, index);
          checkScope();
          const rows = (await liveRows(host, workspace, target, before ?? []))
            .filter(row => journalKey(workspace, target, row) !== key);
          checkScope();
          if (rows.length >= indexLimit) throw new Error("Private rehearsal checks are full. Check one before starting another.");
          const result = await host.mini.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", {
            expectedWorkspace: workspace, checks: { [key]: wrapped(undefined), [index]: wrapped(before) },
            entries: { [key]: saved, [index]: [...rows, { ...locator, requestId: saved.requestId }] },
            agentFixtureFact: fixtureFact(true),
          });
          if (result?.swapped === true) return;
          if (result?.swapped !== false || await pending()) break;
        }
        throw new Error("Mini could not save a private rehearsal check. Nothing was submitted.");
      } catch (error) {
        if (!batchStorageUnsupported(error)) throw error;
      }
    }
    checkScope();
    // An old host still keeps the exact check in its original pane.
    if (await host.kv.compareExchange?.(key, undefined, saved) !== true) {
      throw new Error("Mini could not save a private rehearsal check. Nothing was submitted.");
    }
  };
  const clear = async (saved: FixturePending) => {
    checkScope();
    if (canIndex && workspace && index) {
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const before = await indexRows(host, index);
          const matches = (row: FixtureIndexRow) => row.requestId === saved.requestId && journalKey(workspace, target, row) === key;
          checkScope();
          if (!before?.some(matches)) break; // A rehearsal reserved on an older host has no index row.
          const remaining = before.filter(row => !matches(row));
          const live = await liveRows(host, workspace, target, remaining);
          checkScope();
          const result = await host.mini.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", {
            expectedWorkspace: workspace, checks: { [key]: wrapped(saved), [index]: wrapped(before) },
            entries: { [index]: remaining }, deleteKeys: [key], agentFixtureFact: fixtureFact(live.length > 0),
          });
          if (result?.swapped === true || (result?.swapped === false && !await pending())) {
            checkScope();
            return;
          }
          if (result?.swapped !== false) throw new Error("Mini could not confirm clearing the rehearsal check.");
          if (attempt === 2) throw new Error("Mini could not clear the local rehearsal check. Check the result again without resending.");
        }
      } catch (error) {
        if (!batchStorageUnsupported(error)) throw error;
      }
    }
    checkScope();
    if (await host.kv.compareExchange?.(key, saved, undefined) !== true && await pending()) {
      throw new Error("Mini could not clear the local rehearsal check. Check the result again without resending.");
    }
    checkScope();
  };
  const lookup = async (saved: FixturePending) => {
    checkScope();
    const query = `methodHash=${entry.methodHash}&reviewBinding=${saved.binding}`;
    const found = await host.mini.portal.request<{ state: "recorded" | "unconfirmed"; receipt?: RemoteReceipt }>(target.account, "GET",
      `${path}/fixture-receipts/${encodeURIComponent(saved.requestId)}?${query}`);
    checkScope();
    if (found?.state === "unconfirmed") return undefined;
    if (found?.state !== "recorded") throw new Error("Portal could not check the exact rehearsal outcome.");
    return verified(found.receipt, saved);
  };
  return {
    contract,
    pending,
    async preview(input: string): Promise<Preview> {
      if (await pending()) throw new Error("Check the previous rehearsal before preparing another.");
      const plan: Plan = { methodHash: entry.methodHash, input: { [contract.input]: input } };
      const response = await host.mini.portal.request<RemotePreview>(target.account, "POST", `${path}/fixture-preview`, plan);
      checkScope();
      if (response?.fixtureOnly !== true || response.grantsAccess !== false || response.requiredScope !== scope ||
          !hex(response.reviewBinding) || !samePlaybook(response.playbook) || !sameAction(response.action) ||
          schemaHash(response.contract) !== pin.contractHash) {
        throw new Error("Portal did not return the exact fixture review.");
      }
      return { binding: response.reviewBinding, plan };
    },
    async run(reviewed: Preview): Promise<FixtureRunReceipt> {
      if (await pending()) throw new Error("Check the previous rehearsal before submitting another.");
      checkScope();
      const saved: FixturePending = { v: 1, binding: reviewed.binding, requestId: crypto.randomUUID() };
      await reserve(saved);
      checkScope();
      const response = await host.mini.portal.request<RemoteReceipt>(target.account, "POST", `${path}/fixture-rehearsal`, {
        plan: reviewed.plan, reviewBinding: saved.binding, requestId: saved.requestId, approvedScope: scope,
      });
      checkScope();
      const result = verified(response, saved);
      await clear(saved);
      return result;
    },
    async check(checkId: string) {
      const saved = await exactPending(checkId);
      const result = await lookup(saved);
      if (result) await clear(saved);
      return result;
    },
    async dismiss(checkId: string) {
      const saved = await exactPending(checkId);
      const result = await lookup(saved);
      await clear(saved);
      return result;
    },
  };
}

export type FixtureRehearsal = NonNullable<ReturnType<typeof fixtureRehearsal>>;
