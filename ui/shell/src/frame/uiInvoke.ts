// `action.ui_invoke`: the host asks the shell to run a UI-handled action inside an app view and report back.
// An open instance of the app answers; otherwise a hidden instance is mounted for the call.
import type { ErrorCode, MiniEvent } from "@mini/types";
import { api, explain } from "../api/client";
import { appById, hiddenFrames, hooks } from "../state/store";
import { callFrame, frameById, framesOf, waitReady, type FrameCtx } from "./bridge";

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
let n = 0;

async function frameFor(appId: string): Promise<{ ctx: FrameCtx | null; hiddenId?: string }> {
  const open = framesOf(appId);
  const ready = open.find((f) => f.ready) ?? open[0];
  if (ready) return { ctx: (await waitReady(ready, 8000)) ? ready : null };
  const app = appById.value.get(appId);
  const view = app?.manifest.views[0];
  if (!app || !view || !app.manifest.entry?.ui) return { ctx: null };
  const id = `h_${Date.now().toString(36)}${++n}`;
  hiddenFrames.value = [...hiddenFrames.value, { id, appId, viewId: view.id }];
  // The AppFrame registers itself after it mounts: poll briefly.
  for (let i = 0; i < 160; i++) {
    const c = frameById(id);
    if (c) return { ctx: (await waitReady(c, 8000)) ? c : null, hiddenId: id };
    await new Promise((r) => setTimeout(r, 50));
  }
  return { ctx: null, hiddenId: id };
}

export async function runUiInvoke(ev: MiniEvent) {
  const invocation = str(ev.invocation) ?? str(ev.id);
  const action = str(ev.action);
  if (!invocation || !action) return;
  const input = ev.input ?? ev.args;
  let hiddenId: string | undefined;
  try {
    const appId = str(ev.appId) ?? str(ev.app) ?? (await api.actions()).find((a) => a.id === action)?.appId;
    if (!appId) throw new Error("No app provides that action.");
    const f = await frameFor(appId);
    hiddenId = f.hiddenId;
    if (!f.ctx) throw new Error(`${appById.value.get(appId)?.manifest.name ?? "The app"} did not start in time.`);
    const res = await callFrame(f.ctx, action, input);
    if (res.error) await api.uiResult(invocation, { error: { code: ((res.error.code as ErrorCode) ?? "worker_error"), message: res.error.message ?? "The action failed." } });
    else await api.uiResult(invocation, { output: res.output });
  } catch (e) {
    await api.uiResult(invocation, { error: { code: "internal", message: explain(e) } }).catch(() => {});
  } finally {
    if (hiddenId) setTimeout(() => { hiddenFrames.value = hiddenFrames.value.filter((h) => h.id !== hiddenId); }, 5000);
  }
}

export function installUiInvoke() { hooks.uiInvoke = (ev) => { void runUiInvoke(ev); }; }
