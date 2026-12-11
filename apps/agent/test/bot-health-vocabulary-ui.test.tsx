import { describe, expect, it } from "vitest";
import type { BotRuntimeState } from "../src/core/bot-engine";
import type { BotStandingWhy } from "../src/ui/bot";
import { STANDING_TONES, TILE_WORDS, botHealth, botStanding, runtimeStanding } from "../src/ui/bot";
import { fleetStats, fleetTone } from "../src/ui/bots/Fleet";

const rt = (o: Partial<BotRuntimeState> = {}): BotRuntimeState => ({
  id: "b1", title: "Scout", role: "", mode: "ask", enabled: true, paused: false, circuitState: "closed", consecutiveFailures: 0,
  deadLetterCount: 0, triggerCount: 1, lastStatus: "done", updatedAt: 1, ...o,
}) as BotRuntimeState;
const HEALTH = { circuitOpen: true, consecutiveFailures: 3, totalRuns: 3, successRuns: 0, failedRuns: 3 };
const pending = (n: number) => Array.from({ length: n }, () => ({ conversationId: "b1", status: "pending" as const }));
/** The same bot as a chat row and the view around it, for `botStanding`. */
const row = (o: Record<string, unknown> = {}) => ({ id: "b1", lastStatus: "done", ...o });
const view = (deadLetters: ReturnType<typeof pending> = []) => ({ sessions: {}, runs: {}, deadLetters }) as never;

/** Each state, as Fleet's runtime state says it and as a chat row says it, with the words and colour every surface must use. */
const STATES = [
  { name: "circuit open", runtime: rt({ circuitState: "open", paused: true }), source: row({ botHealth: HEALTH }), dead: 0, tone: "danger", label: "Stopped after repeated failures" },
  { name: "failed runs wait", runtime: rt({ deadLetterCount: 2 }), source: row(), dead: 2, tone: "danger", label: "2 failed runs wait for a retry" },
  { name: "last run failed", runtime: rt({ lastStatus: "error" }), source: row({ lastStatus: "error" }), dead: 0, tone: "danger", label: "Last run failed" },
  { name: "failing in a row", runtime: rt({ circuitState: "half_open", consecutiveFailures: 1 }), source: row({ lastStatus: "error" }), dead: 0, tone: "danger", label: "Last run failed" },
  { name: "triggers off", runtime: rt({ paused: true }), source: row({ botTriggersOff: true }), dead: 0, tone: "warn", label: "Paused: its triggers are off" },
  { name: "ready", runtime: rt(), source: row(), dead: 0, tone: "ok", label: "Ready" },
  { name: "archived", runtime: rt({ enabled: false }), source: row({ archived: true }), dead: 0, tone: "", label: "Archived" },
] as const;

describe("one health vocabulary", () => {
  it.each(STATES)("$name reads the same from Fleet's runtime state and from a chat row", (st) => {
    expect(botHealth(runtimeStanding(st.runtime))).toEqual({ tone: st.tone, label: st.label });
    expect(botHealth(botStanding(view(pending(st.dead)), st.source as never))).toEqual({ tone: st.tone, label: st.label });
  });
  it("Fleet's row says the same words and colour (except On demand, which says how a bot starts)", () => {
    for (const st of STATES) expect(fleetTone(st.runtime)).toEqual({ tone: st.tone, label: st.label });
    expect(fleetTone(rt({ triggerCount: 0 }))).toEqual({ tone: "", label: "On demand" });
    expect(fleetTone(rt({ triggerCount: 0, lastStatus: "error" })).label).toBe("Last run failed"); // trouble comes before how it starts
  });
  it("has a colour for every standing, and only trouble is danger", () => {
    const whys = Object.keys(STANDING_TONES) as BotStandingWhy[];
    expect(whys).toHaveLength(16);
    expect(whys.filter((w) => STANDING_TONES[w] === "danger").sort()).toEqual(["circuit", "failed", "retry"]);
    expect(STANDING_TONES.ready).toBe("ok");
  });
  it("the fleet's tiles use the shared words", () => {
    const labels = fleetStats([rt()]).map((t) => t[0]);
    expect(labels).toEqual(["Bots", "Running by themselves", TILE_WORDS.onDemand, TILE_WORDS["triggers-off"], TILE_WORDS.circuit, TILE_WORDS.retry]);
    expect(TILE_WORDS).toEqual({ circuit: "Stopped after failures", retry: "Failed runs waiting", "triggers-off": "Paused", onDemand: "On demand" });
  });
});
