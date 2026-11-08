// Asking for developer mode: one confirm, drawn by the shell, never by an app. Used by Settings and by apps that
// send the bridge message `developerMode.ask` (the Browser's Inspect Element) and get `developerMode.result` back.
import { api } from "../api/client";
import { handleCentrally, post } from "../frame/bridge";
import { confirmBody, devModeOf, LOCKED_MESSAGE, type AskResult, type DevModeInfo } from "./developerModeLogic";
import { askConfirm, toast } from "./store";

export async function readDevMode(): Promise<DevModeInfo> {
  return devModeOf(await api.enginesRaw());
}

export const setDevMode = (on: boolean) => api.saveCoreSettings({ "developer.mode": on });

let pending: Promise<AskResult> | null = null;

/** "Turn on developer mode?" Resolves when the person has answered; already on counts as yes. One question at a time. */
export function askToTurnOn(): Promise<AskResult> {
  if (pending) return pending;
  const p = (async (): Promise<AskResult> => {
    let info: DevModeInfo;
    try { info = await readDevMode(); } catch (e) { return { enabled: false, reason: "error", message: (e as Error).message }; }
    if (info.enabled) return { enabled: true };
    if (!info.allowed) { toast(LOCKED_MESSAGE, { icon: "warn" }); return { enabled: false, reason: "locked", message: LOCKED_MESSAGE }; }
    return new Promise<AskResult>((resolve) => {
      askConfirm({
        title: "Turn on developer mode?",
        body: confirmBody(info),
        confirm: "Turn on",
        run: async () => {
          try { await setDevMode(true); resolve({ enabled: true }); }
          catch (e) { toast((e as Error).message, { icon: "warn" }); resolve({ enabled: false, reason: "error", message: (e as Error).message }); }
        },
        cancel: () => resolve({ enabled: false, reason: "declined" }),
      });
    });
  })().finally(() => { pending = null; });
  pending = p;
  return p;
}

// An app asks through the bridge. The answer says only whether it is on now: nothing else about the host leaks.
handleCentrally("developerMode.ask", (ctx, msg) => {
  void askToTurnOn().then((r) => post(ctx, { type: "developerMode.result", re: msg.id, enabled: r.enabled, ...(r.enabled ? {} : { reason: r.reason, ...(r.message ? { message: r.message } : {}) }) }));
});
