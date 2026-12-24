// What Mini's agent, schedules and other apps can do with this app while its screen is closed. It opens the same database, all of it,
// for each call. An open screen shows a change at once.
import { Problem } from "./db/engine.ts";
import { kvStore } from "./db/kv.ts";
import { open } from "./db/schema.ts";

interface Ctx { cap(capability: string, op: string, args: unknown): Promise<any>; context: { workspace: string } }
const data = async (ctx: Ctx) => { const db = await open(kvStore((c, op, args) => ctx.cap(c, op, args), ctx.context.workspace)); return { db, tables: db.tables }; };

export default {
  "__NS__.items.list.v1": async (input: { q?: string; limit?: number }, ctx: Ctx) => {
    const { tables } = await data(ctx);
    const { rows, total } = tables.items.find({ words: input.q, sort: "-id", limit: input.limit ?? 50 });
    return { items: rows, total };
  },
  "__NS__.items.add.v1": async (input: { name: string; note?: string }, ctx: Ctx) => {
    const { db } = await data(ctx);
    const item = db.write(`Add ${input.name}`, (t) => t.items.insert({ name: input.name.trim(), note: input.note ?? "", changed: Date.now() }));
    await db.saved(); // or it fails, and the caller hears why
    if (db.status.left.length) throw new Problem(db.status.left[0].message);
    return { id: item.id };
  },
  /** Mini calls this when `dataVersion` in manifest.json goes up, once it has a copy of the data to go back to. */
  migrateData: async (_: unknown, ctx: Ctx) => { await data(ctx); return {}; },
};
