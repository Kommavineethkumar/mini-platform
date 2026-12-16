// The reused-password marker. Vault never sees a saved password, so it cannot compare them. Mini does it inside the
// vault (`vault/reuseReport`, crates/mini-caps/src/vault_export.rs) and answers with groups of item ids that share a
// password: no password, hash or length. This file only turns that answer into what the list draws.

/** The groups in the host's answer, as far as they are well formed. Anything else reads as no groups. */
export function reuseGroups(answer: unknown): string[][] {
  const groups = (answer as { groups?: unknown } | null)?.groups;
  if (!Array.isArray(groups)) return [];
  return groups.flatMap(group => {
    if (!Array.isArray(group)) return [];
    const ids = [...new Set(group.filter((id): id is string => typeof id === "string" && id !== ""))];
    return ids.length > 1 ? [ids] : [];
  });
}

/** For each of `liveIds` that shares a password with another of them: the ids it shares it with. */
export function reuseMap(groups: string[][], liveIds: Iterable<string>): Map<string, string[]> {
  const live = new Set(liveIds);
  const out = new Map<string, string[]>();
  for (const group of groups) {
    const ids = group.filter(id => live.has(id));
    if (ids.length > 1) for (const id of ids) out.set(id, ids.filter(other => other !== id));
  }
  return out;
}
