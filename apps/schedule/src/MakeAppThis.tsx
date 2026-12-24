// "Make an app from this…" beside "Run a recipe on this…" in the event dialog (Labs: Mini's switch `labs.makeapp`): hands the event,
// as it was last saved, to Builder, which shows what came and makes nothing until the person says so. What is sent: makeAppFrom.ts.
//
// An event only the person can see stays here as it does for a recipe, by the same setting. A time somebody else shares as "Busy"
// has no dialog, so it is never offered there.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { MAKE_APP_LABEL, makeAppRequest, mini, type AppSeedInput } from "@mini/sdk";
import { Button, useMakeApp } from "@mini/kit";
import { recipesReadPrivate } from "./agentEvents";

export const WHY_NOT_BUILDER = "Builder can’t have an event only you can see. To let it, turn on “Let recipes and routines read my Only me events” in Schedule’s settings.";
export const NOT_SENT = "Could not make an app from this event. Try again.";

const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; /* not hosted */ } };

export function MakeAppThis({ seed, onlyMe, alone, beside }: {
  /** The event as it is when pressed, or null when it can't be read here any more. */
  seed: () => AppSeedInput | null;
  onlyMe: boolean;
  /** Not in the row of "Take notes", so it makes its own, with `beside` in it. */
  alone: boolean;
  /** The recipe button. It makes a row of its own when told it is alone, as it is while this one is not offered. */
  beside: (alone: boolean) => ComponentChildren;
}) {
  const on = useMakeApp();
  const [refused, setRefused] = useState(false);
  if (!on) return <>{beside(alone)}</>;
  const press = () => {
    if (onlyMe && !recipesReadPrivate(settingsNow())) { setRefused(true); return; }
    setRefused(false);
    const failed = () => { mini.ui.toastError(NOT_SENT); };
    try {
      const from = seed();
      if (from) mini.intents.send(makeAppRequest(from)).catch(failed); else failed();
    } catch { failed(); }
  };
  const all = (
    <>
      {beside(false)}
      <Button type="button" size="sm" kind="ghost" icon="puzzle" onClick={press}>{MAKE_APP_LABEL}</Button>
      {refused && <p class="mn-said" role="status">{WHY_NOT_BUILDER}</p>}
    </>
  );
  return alone ? <div class="meeting-notes"><div class="mn-row">{all}</div></div> : all;
}
