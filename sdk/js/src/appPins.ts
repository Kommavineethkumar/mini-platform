// A list or a number from an app the team made, on a project's page, kept current (`mini.appPins`):
//
//   const stop = mini.appPins.watch(context, (read) => …);            // what is on the page of the project in `context`, and what could be
//   await mini.appPins.add(context, { app, table, show: "open" });
//   await mini.appPins.remove(context, pin);
//
// Mini's window reads the app's shared records with the person's own access (ui/shell/src/state/projectPins.ts), so nobody meets here
// what the app would not show them. Only for the app of Mini that has the projects' pages.
import { parseAppPinChanged, parseAppPins, NO_APP_PINS, type AppPinChanged, type AppPinsRead, type PinWhat } from "@mini/types/appPins";
import type { Context } from "@mini/types";

export type { AppPin, AppPinChanged, AppPinsRead, PinApp, PinLook, PinOffer, PinRow, PinShow, PinWhat } from "@mini/types/appPins";
export interface MiniAppPins {
  /** What the page of the project in `context` shows of the team's apps, now and when that changes. Returns the stop function. */
  watch(context: Context, on: (read: AppPinsRead) => void): () => void;
  /** Never rejects: `says` tells the person why it was not done. */
  add(context: Context, what: PinWhat): Promise<AppPinChanged>;
  remove(context: Context, pin: { app: string; id: string }): Promise<AppPinChanged>;
}
const READ_MS = 25_000, CHANGE_MS = 25_000;
export interface AppPinsRuntime { api: MiniAppPins; /** Something in the apps' records changed, or the window started over: ask again. */ changed(): void }

export function makeAppPins(ask: (type: string, payload: Record<string, unknown>, timeoutMs: number) => Promise<Record<string, unknown>>): AppPinsRuntime {
  const looks = new Set<() => void>();
  const change = (context: Context, more: Record<string, unknown>) => ask("appPins.change", { context, ...more }, CHANGE_MS).then((r) => parseAppPinChanged(r.answer), () => parseAppPinChanged(null));
  return {
    api: {
      watch(context, on) {
        let busy = false, again = false, over = false;
        const look = () => {
          if (busy) { again = true; return; }
          busy = true;
          void ask("appPins.read", { context }, READ_MS).then((r) => parseAppPins(r.read), () => NO_APP_PINS)
            .then((read) => { if (!over) try { on(read); } catch (e) { console.error("[mini] appPins listener failed", e); } })
            .finally(() => { busy = false; if (again && !over) { again = false; look(); } });
        };
        looks.add(look);
        look();
        return () => { over = true; looks.delete(look); };
      },
      add: (context, what) => change(context, { add: what }),
      remove: (context, { app, id }) => change(context, { remove: { app, id } }),
    },
    changed: () => { for (const look of [...looks]) look(); },
  };
}
