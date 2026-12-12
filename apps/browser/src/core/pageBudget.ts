import { OWNER_TTL, type Owners } from "./ownership";

/** Share the cap evenly, returning unused places from smaller panes before breaking ties by instance.
 * The tie break stays stable as other panes release pages. Each occupied pane keeps at least one place. */
function share(max: number, me: string, demand: Map<string, number>): number {
  let left = max;
  for (;;) {
    const even = Math.floor(left / demand.size);
    if (even < 1) return 1;
    const panes = demand.size;
    for (const [id, count] of demand) {
      if (count > even) continue;
      if (id === me) return count;
      left -= count;
      demand.delete(id);
    }
    if (panes === demand.size) {
      const rank = [...demand.keys()].filter((id) => id < me).length;
      return even + (rank < left % panes ? 1 : 0);
    }
  }
}

/** A lease may belong to another device. Only count IDs also present in this host's browser registry.
 * No tab content, owner data or budget decisions are published. Missing host support leaves the local cap intact. */
export async function paneBudget(
  max: number, me: string, local: ReadonlySet<string>, owners: () => Owners,
  list: () => Promise<{ webviews: { id: string }[] }>,
): Promise<number> {
  if (max <= 1 || local.size <= 1) return max;
  const peers = () => {
    const now = Date.now();
    return Object.values(owners()).filter((o) => o?.wvId && o.instance && o.instance !== me && !o.transferring
      && o.at <= now && now - o.at < OWNER_TTL && !local.has(o.wvId));
  };
  const potential = peers().length;
  if (!potential || local.size + potential <= max) return max;
  const { webviews } = await list();
  const ids = new Set(webviews.map((row) => row.id));
  for (const id of local) if (!ids.delete(id)) return max;
  const demand = new Map([[me, local.size]]);
  for (const { instance, wvId } of peers()) {
    if (wvId && ids.delete(wvId)) demand.set(instance, (demand.get(instance) ?? 0) + 1);
  }
  return demand.size > 1 ? share(max, me, demand) : max;
}
