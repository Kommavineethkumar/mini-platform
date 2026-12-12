// Headless actions of Schedule. Runs in the host's QuickJS runtime. Today: the "Up next" widget (the next two islands while
// the River lab is on), read from the same
// `storage.kv` keys the app writes through its collab rooms (see widgets.ts). It never reads or writes a team's server.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { READ_CAP, islandsWidget, nextWidget, scheduleRooms, storedEvents, type ScheduleWidget } from "./widgets";
import { riverLab } from "./river";
import type { Stored } from "./model";

export type ScheduleActions = {
  "schedule.widget.next.v1": { input: Record<string, never> | undefined; output: ScheduleWidget };
};

async function readEvents(ctx: WorkerCtx): Promise<Stored[]> {
  const listed = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: "collab/v1/" });
  const keys = listed?.keys ?? [];
  const rooms = scheduleRooms(keys, ctx.context).slice(0, 3);
  const perRoom = await Promise.all(rooms.map(async (room) => {
    const entryKeys = keys.filter((k) => k.startsWith(`${room.prefix}/e/`)).slice(0, READ_CAP);
    const read = await Promise.all(entryKeys.map(async (k) => ({ id: k.slice(room.prefix.length + 3), record: (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: k }))?.value ?? null })));
    return storedEvents(read, room.private);
  }));
  return perRoom.flat();
}

export default defineWorker<ScheduleActions>({
  async "schedule.widget.next.v1"(_input, ctx) {
    // With the River lab on, the widget is the river's compact form: the next two islands and the water between them.
    const events = await readEvents(ctx);
    return riverLab(ctx.settings) ? islandsWidget(events) : nextWidget(events);
  },
});
