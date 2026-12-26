// Live engine events for Settings and first run: `engine.progress` while a pack downloads, `engine.changed` after a
// switch and `engines.changed` when a download is removed.
// The shell store does not forward these, so this opens its own small events socket while a page needs it (shared, reference counted).
import type { MiniEvent } from "@mini/types";
import { api, hostUrl, shellToken, type EngineInfo, type EngineProgress, type SwitchResult } from "../../api/client";
import { createEventClient, eventsUrl } from "../../state/events";
import { loadPending, savePending, shortName, switchOutcome, type PendingSwitch } from "./engineLogic";

export type EngineEvent =
  | ({ type: "engine.progress" } & EngineProgress)
  | { type: "engine.changed"; from?: string; to: string }
  // An engine's download was removed (possibly from another window, MCP or the CLI) without a switch.
  | { type: "engines.changed"; id?: string };

const TYPES: readonly string[] = ["engine.progress", "engine.changed", "engines.changed"];

type Listener = (e: EngineEvent) => void;
type Factory = typeof createEventClient;

/** One socket for any number of listeners; it closes when the last one leaves. */
export function createEngineBus(url: () => string, factory: Factory = createEventClient) {
  const listeners = new Set<Listener>();
  let client: { close(): void } | null = null;
  return {
    subscribe(fn: Listener): () => void {
      listeners.add(fn);
      client ??= factory({
        url,
        topics: {
          current: () => ({ types: [...TYPES] }),
          watch: () => () => {},
        },
        onEvent: (ev: MiniEvent) => {
          if (!TYPES.includes(ev.type)) return;
          for (const l of [...listeners]) l(ev as unknown as EngineEvent);
        },
      });
      return () => {
        listeners.delete(fn);
        if (!listeners.size) { client?.close(); client = null; }
      };
    },
    get size() { return listeners.size; },
  };
}

export const engineBus = createEngineBus(() => eventsUrl(hostUrl(), shellToken()));

// ---------------------------------------------------------------- "switch me when it is ready"

export interface WatcherDeps {
  bus: Pick<ReturnType<typeof createEngineBus>, "subscribe">;
  api: { engines(): Promise<EngineInfo[]>; switchEngine(to: string, migrate?: boolean): Promise<SwitchResult> };
  toast: (text: string, tone?: "error") => void;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  now?: () => number;
}

/**
 * First run lets someone pick Chromium and move on while it downloads. The watcher remembers that choice and, when the
 * download is ready, switches (nothing is open yet, so there is nothing to warn about). Kept in `localStorage`, so a
 * page reload does not lose the choice; `resume()` picks it up again.
 */
export function createSwitchWatcher(d: WatcherDeps) {
  const now = d.now ?? Date.now;
  let off: (() => void) | undefined;
  let busy = false;

  const run = async (id: string) => {
    if (busy) return;
    busy = true;
    try {
      const list = await d.api.engines().catch(() => [] as EngineInfo[]);
      const to = list.find((e) => e.id === id);
      const r = await d.api.switchEngine(id, true);
      savePending(d.storage, undefined);
      d.toast(`${to ? shortName(to) : "Your engine"} is ready. ${switchOutcome(r, to)}`);
    } catch (e) {
      savePending(d.storage, undefined);
      // The host's own words say why (it already starts with "Mini did not switch:" when the engine would not start).
      const why = ((e as Error).message ?? "").replace(/^Mini did not switch:\s*/, "").trim();
      d.toast(`Chromium downloaded, but Mini stayed on Built-in${why ? `: ${why}` : "."} Settings › Advanced › Browser engine has "Try again".`);
    } finally { busy = false; off?.(); off = undefined; }
  };

  const listen = () => {
    off ??= d.bus.subscribe((ev) => {
      if (ev.type !== "engine.progress") return;
      const p = loadPending(d.storage, now());
      if (!p || p.id !== ev.id) return;
      if (ev.phase === "ready") void run(p.id);
      else if (ev.phase === "cancelled") { savePending(d.storage, undefined); off?.(); off = undefined; }
      else if (ev.phase === "error") { savePending(d.storage, undefined); off?.(); off = undefined; d.toast(`The download did not finish${ev.error ? `: ${ev.error}` : ""}. Mini stays on Built-in; try again in Settings.`, "error"); }
    });
  };

  return {
    arm(id: string): PendingSwitch { const p = { id, at: now() }; savePending(d.storage, p); listen(); return p; },
    cancel() { savePending(d.storage, undefined); off?.(); off = undefined; },
    /** After a reload or when a page opens: switch now if the download finished meanwhile, else keep listening. */
    async resume(): Promise<void> {
      const p = loadPending(d.storage, now());
      if (!p) return;
      const list = await d.api.engines().catch(() => [] as EngineInfo[]);
      const e = list.find((x) => x.id === p.id);
      if (!e) { savePending(d.storage, undefined); return; }
      if (e.current) { savePending(d.storage, undefined); return; }
      if (e.downloaded) await run(p.id); else listen();
    },
    get pending() { return loadPending(d.storage, now()); },
  };
}

export const switchWatcher = createSwitchWatcher({
  bus: engineBus,
  api,
  toast: (text, tone) => { void import("../common/shell").then((m) => m.shellToast(text, undefined, tone)); },
  storage: typeof localStorage !== "undefined" ? localStorage : undefined,
});
