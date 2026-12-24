// "Make an app from this…" in the More menu of the event dialog (Labs: Mini's switch `labs.makeapp`): hands the event, as it was last
// saved, to Builder, which shows what came and makes nothing until the person says so. What is sent: makeAppFrom.ts.
//
// An event only the person can see stays here as it does for a recipe, by the same setting. A time somebody else shares as "Busy"
// has no dialog, so it is never offered there.
import { useState } from "preact/hooks";
import { makeAppRequest, mini, type AppSeedInput } from "@mini/sdk";
import { useMakeApp } from "@mini/kit";
import { recipesReadPrivate } from "./agentEvents";

export const WHY_NOT_BUILDER = "Builder can’t have an event only you can see. To let it, turn on “Let recipes and routines read my Only me events” in Schedule’s settings.";
export const NOT_SENT = "Could not make an app from this event. Try again.";

const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; /* not hosted */ } };

/** `seed`: the event as it is when pressed, or null when it can't be read here any more. */
export function useMakeAppThis(event: { onlyMe: boolean; seed: () => AppSeedInput | null } | null): { here: boolean; /** Said after a press that sent nothing. */ refused: boolean; press: () => void } {
  const on = useMakeApp();
  const [refused, setRefused] = useState(false);
  const press = () => {
    if (!event) return;
    if (event.onlyMe && !recipesReadPrivate(settingsNow())) { setRefused(true); return; }
    setRefused(false);
    const failed = () => { mini.ui.toastError(NOT_SENT); };
    try {
      const from = event.seed();
      if (from) mini.intents.send(makeAppRequest(from)).catch(failed); else failed();
    } catch { failed(); }
  };
  return { here: on && event !== null, refused, press };
}
