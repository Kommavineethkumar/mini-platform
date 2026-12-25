// What came in after a pull (Terminal, Labs): the Editor's half. Terminal's line sends the person here to read the changes between two
// commits (CameInPane.tsx) or to add settings that .env lacks (MissingSettings.tsx), and while the Editor is open it also says how
// much came in, over the `editor.camein` link. This part loads with the Editor, so it is small; git is asked by read.ts.
import { mini } from "@mini/sdk";
import { type Between, CAME_IN_ASK, CAME_IN_LINK, CAME_IN_VERSION, parseBetween, parseCameInAsk } from "@mini/sdk/came-in";
import { useEffect, useRef, useState } from "preact/hooks";
import { lazyModule } from "../lazy";

export const CameInPane = lazyModule(() => import("./CameInPane").then((m) => m.CameInPane));
export const MissingSettings = lazyModule(() => import("./MissingSettings").then((m) => m.MissingSettings));

/** `path`: the person's file, in the workspace folder. `example`: the project's list, as Terminal named it. `names`: only these, when it said which are new. */
export interface Missing { path: string; example: string; names?: string[] }

export function useCameIn() {
  const [shown, setShown] = useState<{ between: Between; title: string } | null>(null);
  const [missing, setMissing] = useState<Missing | null>(null);
  useEffect(() => {
    const link = mini.link?.provide?.(CAME_IN_LINK, {
      version: CAME_IN_VERSION,
      onOpen: (from) => from.appId === "dev.mini.terminal",
      onCall: async (name, args) => {
        const ask = name === CAME_IN_ASK ? parseCameInAsk(args) : null;
        if (!ask) throw new Error("The Editor does not know this question.");
        return (await import("./read")).cameIn(ask);
      },
    });
    return () => link?.close();
  }, []);
  const api = {
    shown, missing,
    /** `show.changes`: true when it asks for the changes between two commits, which are then on screen. */
    show: (data: unknown): boolean => {
      const d = data as { between?: unknown; title?: unknown } | null | undefined, between = parseBetween(d?.between);
      if (between) setShown({ between, title: typeof d?.title === "string" && d.title.trim() ? d.title.replace(/\s+/g, " ").trim().slice(0, 80) : "What came in" });
      return !!between;
    },
    close: () => setShown(null),
    /** `open.file` with `settings`: that file is open now. */
    offer: (path: string, data: unknown) => {
      const s = (data as { settings?: { example?: unknown; names?: unknown } } | null | undefined)?.settings;
      if (typeof s?.example !== "string" || !s.example || s.example.length > 4096) return;
      setMissing({ path, example: s.example, ...(Array.isArray(s.names) ? { names: s.names.filter((n): n is string => typeof n === "string").slice(0, 200) } : {}) });
    },
    settled: () => setMissing(null),
    reset: () => { setShown(null); setMissing(null); },
  };
  const now = useRef(api);
  now.current = api;
  return { ...api, now };
}
