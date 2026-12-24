// This app's own Labs switches (manifest `settings`, all off by default), read at start and followed live.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";

export interface Labs { leftOff: boolean; blockersStay: boolean; healthWeeks: boolean; roundUp: boolean; whosIn: boolean; atAGlance: boolean; whatHolds: boolean; saidAndDone: boolean; nextToTasks: boolean; acrossProjects: boolean }

/** Which experiments are on. Anything but a plain `true` reads as off. */
export function readLabs(settings: unknown): Labs {
  const on = (key: string) => typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[key] === true;
  return { leftOff: on("labsLeftOff"), blockersStay: on("labsBlockersStay"), healthWeeks: on("labsHealthWeeks"),
    roundUp: on("labsRoundUp"), whosIn: on("labsWhosIn"), atAGlance: on("labsAtAGlance"),
    whatHolds: on("labsWhatHolds"), saidAndDone: on("labsSaidAndDone"), nextToTasks: on("labsNextToTasks"), acrossProjects: on("labsAcrossProjects") };
}

export function useLabs(): Labs {
  const [labs, setLabs] = useState(() => { try { return readLabs(mini.settings); } catch { return readLabs(null); /* not hosted yet */ } });
  useEffect(() => mini.on("settings", s => setLabs(readLabs(s))), []);
  return labs;
}
