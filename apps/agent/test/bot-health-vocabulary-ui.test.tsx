// @vitest-environment happy-dom
import { Pill } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it } from "vitest";
import type { BotRuntimeState } from "../src/core/bot-engine";
import type { BotStandingWhy } from "../src/ui/bot";
import { STANDING_TONES, TILE_WORDS, botHealth, botStanding, runtimeStanding } from "../src/ui/bot";
import { fleetStats, fleetTone } from "../src/ui/bots/Fleet";
import { botHealthTone } from "../src/ui/BotStudio";
import type { Controller, UiState } from "../src/ui/controller";
import { Inspector } from "../src/ui/Inspector";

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

/** Renders the Inspector's Bot tab for one bot row and view, and hands back its pill's text and inline paint plus a reference Pill's paint per kind. */
const inspectorPill = async (source: Record<string, unknown>, deadLetters: unknown, kinds: readonly ("ok" | "warn" | "danger" | "neutral")[] = []) => {
  const root = document.createElement("div");
  document.body.append(root);
  const conv = { title: "Scout", createdAt: 1, updatedAt: 1, history: [], items: [], bot: true, ...source };
  const s = { inspectorOpen: true, inspectorTab: "bot", conv, session: { running: false }, sessions: {}, runs: {}, deadLetters } as unknown as UiState;
  const c = { mini: { context: {} }, todoItems: () => [], canPreviewTaskGraphProgress: () => false } as unknown as Controller;
  try {
    await act(() => render(<Inspector c={c} s={s} />, root));
    const pill = root.querySelector("b")?.nextElementSibling;
    const refs: Record<string, string | null | undefined> = {};
    for (const k of kinds) {
      const ref = document.createElement("div");
      await act(() => render(<Pill kind={k}>x</Pill>, ref));
      refs[k] = ref.firstElementChild?.getAttribute("style");
      await act(() => render(null, ref));
    }
    return { text: pill?.textContent, style: pill?.getAttribute("style"), refs, all: root.textContent };
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
};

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

describe("Bot Studio and the Inspector say the same words", () => {
  it.each(STATES)("Studio's bot list says $name in the shared words", (st) => {
    expect(botHealthTone(view(pending(st.dead)), st.source as never)).toEqual({ tone: st.tone, label: st.label });
  });
  it("Studio says what a bot that is working or waiting is doing, as the chat header does", () => {
    const s = { sessions: {}, runs: {}, deadLetters: [] } as never;
    expect(botHealthTone(s, row({ lastStatus: "running" }) as never)).toEqual({ tone: "warn", label: "Working" });
    expect(botHealthTone(s, row({ lastStatus: "waiting" }) as never)).toEqual({ tone: "warn", label: "Needs you" });
    expect(botHealthTone(s, row({ lastStatus: undefined, freshAt: undefined }) as never)).toEqual({ tone: "", label: "No runs yet" });
  });
  it.each(STATES)("the Inspector's Bot tab pill says $name in the shared words and colour", async (st) => {
    const got = await inspectorPill(st.source, pending(st.dead), ["ok", "warn", "danger", "neutral"]);
    expect(got.text).toBe(st.label);
    expect(got.all).not.toContain("Stopped itself");
    const kind = st.tone || "neutral";
    expect(got.style).toBe(got.refs[kind]);
    // The check has teeth: no other kind paints the same.
    for (const other of ["ok", "warn", "danger", "neutral"]) if (other !== kind) expect(got.style).not.toBe(got.refs[other]);
  });
});

describe("the retry standing is view-scoped in Studio and the Inspector, host-wide in Fleet", () => {
  const RETRY = "2 failed runs wait for a retry";
  const READY = { tone: "ok", label: "Ready" };
  const elsewhere = Array.from({ length: 2 }, () => ({ conversationId: "other", status: "pending" as const }));

  it("Fleet reads the host-wide count: the retry words", () => {
    expect(fleetTone(rt({ deadLetterCount: 2 }))).toEqual({ tone: "danger", label: RETRY });
  });
  it("(a) with the dead-letter list not loaded, Studio and the Inspector say Ready", async () => {
    expect(botHealthTone({ sessions: {}, runs: {}, deadLetters: undefined } as never, row() as never)).toEqual(READY);
    expect((await inspectorPill(row(), undefined)).text).toBe("Ready");
  });
  it("(b) with the list holding another bot's entries, Studio and the Inspector say Ready", async () => {
    expect(botHealthTone(view(elsewhere as never), row() as never)).toEqual(READY);
    expect((await inspectorPill(row(), elsewhere)).text).toBe("Ready");
  });
  it("(c) with the list covering the bot, Studio and the Inspector say the retry words", async () => {
    expect(botHealthTone(view(pending(2)), row() as never)).toEqual({ tone: "danger", label: RETRY });
    expect((await inspectorPill(row(), pending(2))).text).toBe(RETRY);
  });
});
