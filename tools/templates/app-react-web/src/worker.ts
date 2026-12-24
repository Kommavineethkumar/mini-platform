// What Mini's agent, schedules and other apps can do with this app while its screen is closed. Each call opens the
// same database, all of it (README.md says how much fits). An open screen shows a change at once.
import { NoRoom, Problem } from "./db/engine.ts";
import { kvStore } from "./db/kv.ts";
import { open } from "./db/schema.ts";

interface Ctx { cap(capability: string, op: string, args: unknown): Promise<any>; context: { workspace: string } }
const store = (ctx: Ctx) => kvStore((c, op, args) => ctx.cap(c, op, args), ctx.context.workspace);
const data = (ctx: Ctx) => open(store(ctx));

export default {
  "__NS__.items.list.v1": async (input: { q?: string; limit?: number }, ctx: Ctx) => {
    const db = await data(ctx);
    const { rows, total } = db.tables.items.find({ words: input.q, sort: "-id", limit: input.limit ?? 50 });
    return { items: rows, total };
  },
  "__NS__.items.add.v1": async (input: { name: string; note?: string }, ctx: Ctx) => {
    const db = await data(ctx), given = { name: input.name.trim(), note: input.note ?? "", changed: Date.now() };
    const item = db.write(`Add ${given.name}`, (t) => t.items.insert(given));
    await db.saved(); // or it fails, and the caller hears why
    if (db.status.left.length) throw new Problem(db.status.left[0].message);
    return { id: item.id };
  },
  /** Mini calls this in an update that raises `dataVersion`, once it has a copy of the data. The page does it when there is too much here. */
  migrateData: async (_: unknown, ctx: Ctx) => {
    const s = store(ctx);
    // Mini lets nobody else write now, and puts its copy back if this fails, so a plain write takes the place of the swap it does not offer here.
    try { await open({ ...s, swap: async (_key, _expected, entries, remove) => { await s.put(entries); await s.remove(remove); return true; } }); } catch (e) { if (!(e instanceof NoRoom)) throw e; }
    return {};
  },
};
