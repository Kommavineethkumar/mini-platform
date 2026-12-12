// Prompt 66 rehearsal. This is a closed, data-only adapter, not a registry or
// an Agent tool. No external inputs select executable code or grant access.
import fixture from "../../../../assets/automation/shared-action-fixture-contracts.json";

import records from "../../../../assets/automation/shared-action-fixture-records.json";

const { actionId } = fixture;
const contracts = Object.freeze({
  1: Object.freeze(fixture.revisions["1"]), 2: Object.freeze(fixture.revisions["2"]), 3: Object.freeze(fixture.revisions["3"]),
});

export interface FixtureActionRef {
  actionId: string;
  revision: number;
  ownerTeamId: string;
}

function contractFor(revision: number) {
  return revision === 1 || revision === 2 || revision === 3 ? contracts[revision] : undefined;
}

/** Published copy is not authoritative: preview shows the adapter's own contract. */
export function previewServiceFixtureAction(ref: FixtureActionRef, ownerTeamId: string) {
  if (!ownerTeamId || ref.ownerTeamId !== ownerTeamId || ref.actionId !== actionId) return undefined;
  const contract = contractFor(ref.revision);
  if (!contract) return undefined;
  return { reference: { actionId, revision: ref.revision, ownerTeamId }, contract };
}

type Result =
  | { status: "ok"; record: { status: string } | { state: string } }
  | { status: "unavailable" | "permission_required" | "bad_input" | "not_found" };

/** Read current catalog and permission state at dispatch, not when queuing. */
export function readServiceFixtureAction(
  reviewed: FixtureActionRef,
  input: unknown,
  current: { ownerTeamId: string; activeRevisions: readonly number[]; allowedScopes: readonly string[] },
): Result {
  const preview = previewServiceFixtureAction(reviewed, current.ownerTeamId);
  if (!preview || !current.activeRevisions.includes(preview.reference.revision)) return { status: "unavailable" };
  if (!current.allowedScopes.includes(preview.contract.scope)) return { status: "permission_required" };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { status: "bad_input" };
  const key = preview.contract.input;
  const field = Object.getOwnPropertyDescriptor(input, key);
  const value = field?.value;
  if (Reflect.ownKeys(input).length !== 1 || !field?.enumerable || typeof value !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(value)) {
    return { status: "bad_input" };
  }
  if (value !== records.recordId) return { status: "not_found" };
  const revision = preview.reference.revision;
  if (revision !== 1 && revision !== 2 && revision !== 3) return { status: "unavailable" };
  return { status: "ok", record: { ...records.byRevision[revision] } };
}
