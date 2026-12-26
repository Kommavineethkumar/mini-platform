// Which failed changes offer Try again: one that did not get through, or whose answer never came. Making it once more is safe
// where it says how things should be ("my vote is on this card") and not what to add, so nothing is ever done twice. A
// change that was refused (a role, a card someone else changed meanwhile, a room that is closed) would only be refused again.
const MAY_PASS = new Set(["network_error", "timeout", "upstream_error", "internal", "worker_error", "not_ready"]);

export function mayPass(e: unknown): boolean {
  const { collabCode, code } = (typeof e === "object" && e !== null ? e : {}) as { collabCode?: unknown; code?: unknown };
  if (collabCode !== undefined) return collabCode === "collab_offline";
  return typeof code !== "string" || MAY_PASS.has(code);
}
