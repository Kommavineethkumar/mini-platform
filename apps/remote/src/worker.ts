import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { REMOTE_APP_ID } from "./protocol";
import { PAGES_KEY, pagesAnswer, readPages } from "./pages/model";
import {
  PINS_KEY, PREFS_KEY, SUMMARY_KEY, isObj, normalizePins, normalizePref, normalizeSummary, pinsOver, shortcutsWidget, statusLine, togglePin,
  type StatusLine,
} from "./model";

type Actions = {
  "remote.pin.v1": { input: { appId: string; actionId: string; pinned?: boolean }; output: { pinnedActions: string[] } };
  "remote.pages.list.v1": { input: Record<string, never>; output: ReturnType<typeof pagesAnswer> };
  "remote.status.v1": { input: Record<string, never>; output: StatusLine };
  "remote.widget.status.v1": { input: Record<string, never>; output: ReturnType<typeof shortcutsWidget> };
};

async function read(ctx: WorkerCtx, key: string): Promise<unknown> {
  try { return (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value; }
  catch { return undefined; }
}

const ID = /^[A-Za-z0-9._:-]{1,120}$/;

export default defineWorker<Actions>({
  async "remote.pin.v1"(input, ctx) {
    const i: Record<string, unknown> = isObj(input) ? input : {};
    if (typeof i.appId !== "string" || !ID.test(i.appId)) throw new Error('"appId" must be an app id such as dev.mini.notes');
    if (typeof i.actionId !== "string" || !ID.test(i.actionId)) throw new Error('"actionId" must be an action id such as notes.create.v1');
    if (i.pinned !== undefined && typeof i.pinned !== "boolean") throw new Error('"pinned" must be true or false');
    if (i.appId === REMOTE_APP_ID) throw new Error("Remote's own actions cannot be pinned.");
    // A read that failed stops here: taken as "no pins", it would cost the ones that are there.
    const raw = (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: PINS_KEY }))?.value;
    const pins = togglePin(normalizePins(raw), i.appId, i.actionId, i.pinned ?? true);
    await ctx.cap("storage.kv", "set", { key: PINS_KEY, value: pinsOver(raw, pins) });
    return { pinnedActions: pins[i.appId] ?? [] };
  },

  // A paired phone reads the pages with this, as the person. An agent or another app is not told what is filled in: it may be private.
  async "remote.pages.list.v1"(_input, ctx) {
    const raw = (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: PAGES_KEY }))?.value;
    return pagesAnswer(readPages(raw), ctx.actor?.kind === "user");
  },

  async "remote.status.v1"(_input, ctx) {
    const [summary, pins, pref] = await Promise.all([read(ctx, SUMMARY_KEY), read(ctx, PINS_KEY), read(ctx, PREFS_KEY)]);
    return statusLine(normalizeSummary(summary), normalizePins(pins), normalizePref(pref, ctx.settings?.followActiveByDefault !== false));
  },

  async "remote.widget.status.v1"(_input, ctx) {
    const [summary, pins] = await Promise.all([read(ctx, SUMMARY_KEY), read(ctx, PINS_KEY)]);
    return shortcutsWidget(normalizePins(pins), normalizeSummary(summary));
  },
});
