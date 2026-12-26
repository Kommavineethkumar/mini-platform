// The person's event templates (templates.ts) as Schedule holds them: read from this device, changed one at a time over what is stored
// right then (another window may have kept one since), and each change with what takes it back.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { NOT_READ, TEMPLATES_KEY, readTemplates, takenBack, writeTemplates, type EventTemplate } from "./templates";

/** What a change came to: the words for it, and what takes it back. */
export interface TemplateChange { said: string; undo: () => Promise<void> }
export interface Templates {
  /** The person's own, in their order. Empty until they are read, and `state` says which. */
  list: EventTemplate[];
  state: "loading" | "ready" | "failed";
  /** Reads them again: when a window with them opens. */
  look: () => void;
  /** `to` answers the new list, or null to leave it. Throws a sentence for the person when nothing could be kept. */
  change: (to: (now: EventTemplate[]) => { list: EventTemplate[]; said: string } | null) => Promise<TemplateChange | null>;
}

const stored = async (): Promise<unknown> => (await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: TEMPLATES_KEY }))?.value;
const NOT_KEPT = "The templates could not be changed. Nothing was lost. Try again.";
/** Whether something is stored that is not a list this version can read. */
const unreadable = (x: unknown): boolean => { try { writeTemplates([], x); return false; } catch { return true; } };

export function useTemplates(on: boolean): Templates {
  const [held, setHeld] = useState<{ list: EventTemplate[]; state: Templates["state"] }>({ list: [], state: "loading" });
  const live = useRef(true), queue = useRef<Promise<unknown>>(Promise.resolve());
  const look = useCallback(() => {
    stored().then((v) => { if (live.current) setHeld(unreadable(v) ? { list: [], state: "failed" } : { list: readTemplates(v), state: "ready" }); },
      () => { if (live.current) setHeld((h) => (h.state === "ready" ? h : { list: [], state: "failed" })); });
  }, []);
  useEffect(() => {
    live.current = true;
    if (on) look();
    return () => { live.current = false; };
  }, [on, look]);
  // Another window of Schedule may have changed them while this one was behind it.
  useEffect(() => {
    if (!on) return;
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [on, look]);

  /** One after the other, so that two quick presses never write over each other. */
  const write = useCallback((to: (now: EventTemplate[]) => EventTemplate[] | null): Promise<{ before: EventTemplate[]; after: EventTemplate[] } | null> => {
    const run = queue.current.then(async () => {
      try {
        const raw = await stored(), before = readTemplates(raw), after = to(before);
        if (!after) return null;
        await mini.cap("storage.kv", "set", { key: TEMPLATES_KEY, value: writeTemplates(after, raw) });
        if (live.current) setHeld({ list: after, state: "ready" });
        return { before, after };
      } catch (e) { throw new Error(e instanceof Error && e.message === NOT_READ ? NOT_READ : NOT_KEPT); }
    });
    queue.current = run.catch(() => undefined);
    return run;
  }, []);
  const change = useCallback<Templates["change"]>(async (to) => {
    let said = "";
    const did = await write((now) => { const next = to(now); said = next?.said ?? ""; return next?.list ?? null; });
    return did && { said, undo: async () => { await write((now) => takenBack(now, did.before, did.after)); } };
  }, [write]);
  return { ...held, look, change };
}
