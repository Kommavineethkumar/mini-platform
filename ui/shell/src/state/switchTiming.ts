// Where a workspace switch spends its time. Each switch leaves one `mini:context-switch` measure on the
// performance timeline, with the three phases that make it up as separate measures and in its detail, so a slow
// switch can be read in DevTools or via performance.getEntriesByName before anyone decides what to warm up.

export const SWITCH_MEASURE = "mini:context-switch";
export type SwitchPhase = "resolve" | "activate" | "refresh";

export interface SwitchTimer {
  /** Close the phase that just ended; the next one starts here. */
  phase(name: SwitchPhase): void;
  /** Record the whole switch. `ok` is false when it failed or had nothing to switch to. */
  finish(ok: boolean): void;
}

const PHASES: SwitchPhase[] = ["resolve", "activate", "refresh"];
const now = () => performance.now();

export function startSwitchTimer(): SwitchTimer {
  const begin = now();
  let from = begin;
  const spans: Partial<Record<SwitchPhase, { start: number; end: number }>> = {};
  return {
    phase(name) {
      const end = now();
      spans[name] = { start: from, end };
      from = end;
    },
    finish(ok) {
      const end = now();
      const ms = (name: SwitchPhase) => { const s = spans[name]; return s ? s.end - s.start : 0; };
      // Keep only the latest switch on the timeline so a long session does not accumulate entries.
      for (const n of [SWITCH_MEASURE, ...PHASES.map((p) => `${SWITCH_MEASURE}:${p}`)]) performance.clearMeasures(n);
      for (const p of PHASES) {
        const s = spans[p];
        if (s) performance.measure(`${SWITCH_MEASURE}:${p}`, { start: s.start, end: s.end });
      }
      performance.measure(SWITCH_MEASURE, { start: begin, end, detail: { ok, resolveMs: ms("resolve"), activateMs: ms("activate"), refreshMs: ms("refresh") } });
    },
  };
}
