// Where board kits live: with Canvas, which draws the boards, so that a kit made here is the one its boards use. Builder only calls
// Canvas's own actions. Without Canvas, or outside Mini, a kit can still be made and saved as a file.
// The board kit itself loads with the first list, so that Builder starts as fast as before.
import type { BoardKit } from "@mini/boardkit";
import { changeKept, idOf, rowsOf } from "./keptValue";
import type { KvLike } from "./persist";

export const boardKitsOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.labsBoardKits === true;

/** A kit that this Mini can't read, for a person to take away. */
export interface BrokenKit { id: string; name?: string }
export interface KitShelf {
  list(): Promise<{ kits: BoardKit[]; using?: string; broken?: BrokenKit[] }>;
  /** Whether new boards are drawn with a person's kit now. Cheap: it loads no board kit code. */
  inUse(): Promise<boolean>;
  save(kit: BoardKit, use: boolean): Promise<void>;
  /** Draws new boards with this kit, or with Mini's own when there is none. */
  use(id: string | null): Promise<void>;
  remove(id: string): Promise<void>;
}
const addBroken = (to: BrokenKit[], k: unknown): void => {
  const { id, name } = (k ?? {}) as { id?: unknown; name?: unknown };
  if (typeof id === "string" && id) to.push({ id, ...(typeof name === "string" && name.trim() ? { name: name.trim().slice(0, 40) } : {}) });
};
type Call = (action: string, input: Record<string, unknown>) => Promise<unknown>;

export const BUILDER_KITS_KEY = "builder.kits.v1";
export const BUILDER_KITS_USING_KEY = "builder.kits.using.v1";
const MAX_LOCAL_KITS = 40;
const WHAT = "Your board kits";

export type KitKv = KvLike;

export function canvasShelf(call: Call): KitShelf {
  return {
    async list() {
      const [{ checkKit }, sent] = await Promise.all([import("@mini/boardkit"), call("canvas.kit.list.v1", {})]), r = sent as { kits?: unknown; using?: unknown; broken?: unknown } | null;
      const kits: BoardKit[] = [], broken: BrokenKit[] = [];
      for (const k of Array.isArray(r?.kits) ? r.kits : []) { const c = checkKit(k, { kept: true }); if ("kit" in c) kits.push(c.kit); else addBroken(broken, k); }
      for (const k of Array.isArray(r?.broken) ? r.broken : []) addBroken(broken, k);
      return { kits, ...(typeof r?.using === "string" ? { using: r.using } : {}), ...(broken.length ? { broken } : {}) };
    },
    async inUse() { const r = (await call("canvas.kit.list.v1", { inUse: true })) as { using?: unknown } | null; return typeof r?.using === "string"; },
    async save(kit, use) {
      const r = (await call("canvas.kit.save.v1", { kit, ...(use ? { use: true } : {}) })) as { saved?: unknown; problems?: unknown } | null;
      if (r?.saved !== true) throw new Error(["Canvas did not keep this kit.", ...(Array.isArray(r?.problems) ? r.problems.slice(0, 3) : [])].join(" "));
    },
    async use(id) { await call("canvas.kit.use.v1", { id }); },
    async remove(id) { await call("canvas.kit.remove.v1", { id }); },
  };
}

/**
 * Local kit shelf kept in Builder's own KV so board kits and Agent setups work cleanly even when Canvas is not
 * installed, turned off, or unreachable.
 */
export function localKitShelf(kv: KitKv): KitShelf {
  const readRaw = async (): Promise<unknown[]> => {
    const stored = await kv.get(BUILDER_KITS_KEY).catch(() => null);
    return Array.isArray(stored) ? stored : [];
  };
  const readUsing = async (): Promise<string | undefined> => {
    const u = await kv.get(BUILDER_KITS_USING_KEY).catch(() => null);
    return typeof u === "string" && u ? u : undefined;
  };
  return {
    async list() {
      const [{ checkKit }, raw, using] = await Promise.all([import("@mini/boardkit"), readRaw(), readUsing()]);
      const kits: BoardKit[] = [], broken: BrokenKit[] = [];
      for (const k of raw) {
        const c = checkKit(k, { kept: true });
        if ("kit" in c) kits.push(c.kit);
        else addBroken(broken, k);
      }
      const active = using && kits.some((k) => k.id === using) ? using : undefined;
      return { kits, ...(active ? { using: active } : {}), ...(broken.length ? { broken } : {}) };
    },
    async inUse() {
      return (await readUsing()) !== undefined;
    },
    async save(kit, use) {
      const { checkKit } = await import("@mini/boardkit");
      const checked = checkKit(kit);
      if (!("kit" in checked)) throw new Error(["This kit could not be kept.", ...checked.wrong.slice(0, 3)].join(" "));
      await changeKept(kv, BUILDER_KITS_KEY, (raw) => {
        const others = rowsOf(raw, WHAT).filter((k) => idOf(k) !== checked.kit.id);
        if (others.length >= MAX_LOCAL_KITS) throw Object.assign(new Error(`Builder keeps up to ${MAX_LOCAL_KITS} board kits. Remove one first.`), { code: "invalid_input" });
        return [...others, checked.kit];
      });
      if (use) await kv.set(BUILDER_KITS_USING_KEY, checked.kit.id);
    },
    async use(id) {
      await kv.set(BUILDER_KITS_USING_KEY, id ?? null);
    },
    async remove(id) {
      await changeKept(kv, BUILDER_KITS_KEY, (raw) => rowsOf(raw, WHAT).filter((k) => idOf(k) !== id));
      if (await readUsing() === id) await kv.set(BUILDER_KITS_USING_KEY, null);
    },
  };
}

/**
 * Prefers Canvas's shelf when Canvas is installed and reachable, while keeping a local Builder copy and falling back
 * smoothly whenever Canvas is absent, turned off, or declines the call.
 */
export function resilientKitShelf(primary: KitShelf, fallback: KitShelf): KitShelf {
  return {
    async list() {
      const empty: { kits: BoardKit[]; using?: string; broken?: BrokenKit[] } = { kits: [] };
      const [p, f] = await Promise.all([
        primary.list().catch(() => null),
        fallback.list().catch(() => empty),
      ]);
      if (!p) return f;
      const byId = new Map<string, BoardKit>();
      for (const k of f.kits) byId.set(k.id, k);
      for (const k of p.kits) byId.set(k.id, k);
      const brokenIds = new Set<string>();
      const broken: BrokenKit[] = [];
      for (const b of [...(p.broken ?? []), ...(f.broken ?? [])]) {
        if (!brokenIds.has(b.id) && !byId.has(b.id)) {
          brokenIds.add(b.id);
          broken.push(b);
        }
      }
      const using = p.using ?? f.using;
      return { kits: [...byId.values()], ...(using ? { using } : {}), ...(broken.length ? { broken } : {}) };
    },
    async inUse() {
      const p = await primary.inUse().catch(() => false);
      if (p) return true;
      return fallback.inUse().catch(() => false);
    },
    async save(kit, use) {
      await fallback.save(kit, use);
      try {
        await primary.save(kit, use);
      } catch {
        // Canvas may be absent, turned off, or unavailable; the kit is safely kept locally in Builder.
      }
    },
    async use(id) {
      await fallback.use(id);
      try {
        await primary.use(id);
      } catch {
        // Canvas unavailable; local selection is kept.
      }
    },
    async remove(id) {
      await fallback.remove(id);
      try {
        await primary.remove(id);
      } catch {
        // Canvas unavailable; local kit removed.
      }
    },
  };
}
