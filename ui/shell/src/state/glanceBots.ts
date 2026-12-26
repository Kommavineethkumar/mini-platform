// The bots a person can talk to from the menu bar window, read from the Agent's own list when the window opens. Pure but for `invoke`.
import { botLookOf, type InvokeRequest, type InvokeResponse } from "@mini/types";
import type { GlanceBot } from "./glanceChat";

export const BOTS_LIST = "agent.bots.list.v1";
export const GLANCE_BOTS_MAX = 12;

/** The bots that can answer now, last used first (as the Agent lists them): not one that is off, paused or stopped after failures. */
export function botsFrom(output: unknown): GlanceBot[] {
  const list = (output as { bots?: unknown } | null)?.bots;
  return (Array.isArray(list) ? list : []).flatMap((x): GlanceBot[] => {
    const b = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    if (typeof b.id !== "string" || !b.id || b.enabled === false || b.paused === true || b.circuitState === "open") return [];
    const words = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
    const { seed, hue, glyph, icon } = botLookOf(b.look, b.id);
    const line = words(b.tagline, 80) || words(b.role, 80);
    return [{ id: b.id, title: words(b.title, 60) || "Untitled bot", ...(line ? { line } : {}), look: { seed, ...(hue === undefined ? {} : { hue }), ...(glyph ? { glyph } : {}), ...(icon ? { icon } : {}) } }];
  }).slice(0, GLANCE_BOTS_MAX);
}

/** The list, or none when the Agent cannot give it: the window then only talks to Mini, as it would without bots. */
export async function readBots(invoke: (r: InvokeRequest) => Promise<InvokeResponse>): Promise<GlanceBot[]> {
  const r = await invoke({ action: BOTS_LIST, input: { limit: 50 } }).catch(() => null);
  return r?.status === "ok" ? botsFrom(r.output) : [];
}
