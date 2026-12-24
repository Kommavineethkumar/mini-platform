// Where board kits live: with Canvas, which draws the boards, so that a kit made here is the one its boards use. Builder only calls
// Canvas's own actions. Without Canvas, or outside Mini, a kit can still be made and saved as a file.
// The board kit itself loads with the first list, so that Builder starts as fast as before.
import type { BoardKit } from "@mini/boardkit";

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
