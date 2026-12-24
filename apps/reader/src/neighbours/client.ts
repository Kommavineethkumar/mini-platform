// Mini's other apps, as the Reader meets them (docs/INTEGRATION.md): which of their actions are here now, and one call to one of
// them. Each id used here is named in the manifest's `actions.invoke`. An app that is not installed, is switched off, is older or
// does not answer is a normal state: what needs it is not offered, and the Reader is the same without it. Nothing is asked with
// every Labs switch that uses this off, and never on a timer.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";

export const BOARD_APP = "dev.mini.teamboard";
export const SCHEDULE_APP = "dev.mini.schedule";

/** How long a read may take before it is given up on (docs/INTEGRATION.md, rule 6). */
export const READ_MS = 2500;

export const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/** Control characters, and the marks that turn the direction of what stands after them. */
const HIDDEN = /[\p{Cc}\s]+/gu, TURNS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/** One line of text from another app, cut to `max`; "" for anything else. */
export const line = (v: unknown, max = 200): string => (typeof v === "string" ? v.replace(TURNS, "").replace(HIDDEN, " ").trim().slice(0, max) : "");

const NONE: ReadonlySet<string> = new Set();

/** The ids of `wanted` that the apps in this workspace offer now. A host that cannot say offers none. */
export async function actionsHere(wanted: readonly string[]): Promise<ReadonlySet<string>> {
  try {
    const { actions } = rec(await mini.cap<unknown>("actions.invoke", "list", {}));
    const here = new Set((Array.isArray(actions) ? actions : []).map((a) => rec(a).id));
    return new Set(wanted.filter((id) => here.has(id)));
  } catch { return NONE; }
}

/** `actionsHere`, asked while `on`, and again when the Reader comes back into sight or its workspace changes. */
export function useActionsHere(on: boolean, wanted: readonly string[]): ReadonlySet<string> {
  const key = wanted.join(" ");
  const [here, setHere] = useState<ReadonlySet<string>>(NONE);
  useEffect(() => {
    if (!on) { setHere(NONE); return; }
    let turn = 0;
    const look = () => {
      const mine = ++turn;
      // The same answer keeps its object, so nothing is drawn again for it.
      void actionsHere(key.split(" ")).then((now) => { if (mine === turn) setHere((was) => (was.size === now.size && [...now].every((id) => was.has(id)) ? was : now)); });
    };
    look();
    const offs = [mini.on("visibility", (visible) => { if (visible) look(); }), mini.on("context", look)];
    return () => { turn++; for (const off of offs) off(); };
  }, [on, key]);
  return here;
}

/** A read of another app: its answer, or null when it fails, refuses, waits for approval or is late. */
export async function read(id: string, input: Record<string, unknown>, ms = READ_MS): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      mini.call<unknown>(id, input),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); }),
    ]) ?? null;
  } catch { return null; } finally { clearTimeout(timer); }
}
