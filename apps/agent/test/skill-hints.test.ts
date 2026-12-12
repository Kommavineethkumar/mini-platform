// The counter behind "turn this into a skill?" (apps/agent/src/core/skillHints.ts): which typed prompts count as the same
// task, when a third run on a second day raises an offer, and that nothing readable is kept.
import { describe, expect, it } from "vitest";
import {
  EXPIRE_MS,
  MAX_HINTS,
  MATCH_THRESHOLD,
  OFFER_GAP_MS,
  WINDOW_MS,
  fingerprint,
  hash32,
  recordRun,
  scrubRuns,
  setHintState,
  similarity,
  toolActions,
  type Hint,
  type HintStore,
} from "../src/core/skillHints";
import type { Step } from "../src/core/types";

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Local noon, so a few hours either way stays on the same calendar day. */
const T0 = new Date(2026, 11, 1, 12).getTime();
const must = <T>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const fp = (s: string) => must(fingerprint(s), `fingerprint of "${s}"`);

const BEFORE_AFTER = "Give me a before and after of these design changes";
let n = 0;
function run(store: HintStore | undefined, prompt: string, at: number, title = "A task") {
  n += 1;
  return recordRun(store, { runId: `r${n}`, prompt, title, at });
}
/** Runs of one prompt at the given times, in order; the result of the last one. */
function runs(prompt: string, times: number[]) {
  let store: HintStore | undefined;
  let last: ReturnType<typeof run> | undefined;
  for (const at of times) {
    last = run(store, prompt, at);
    store = last.store;
  }
  return must(last, "a run");
}

describe("fingerprint", () => {
  it("fingerprint_ignores_short_and_long", () => {
    expect(fingerprint("yes")).toBeUndefined();
    expect(fingerprint("continue please")).toBeUndefined();
    expect(fingerprint("can you do it for me")).toBeUndefined();
    const long = Array.from({ length: 41 }, (_, i) => `item${i}`).join(" ");
    expect(fingerprint(long)).toBeUndefined();
    expect(fingerprint(Array.from({ length: 40 }, (_, i) => `item${i}`).join(" "))).toHaveLength(40);
    expect(fingerprint(BEFORE_AFTER)).toHaveLength(5);
  });

  it("is sorted, unique and unsigned", () => {
    const f = fp("summarise the pull requests and the pull requests of the team");
    expect(f).toEqual([...new Set(f)].sort((a, b) => a - b));
    for (const h of f) expect(Number.isInteger(h) && h >= 0 && h <= 0xffffffff).toBe(true);
  });

  it("hash32 is FNV-1a", () => {
    expect(hash32("")).toBe(0x811c9dc5);
    expect(hash32("a")).toBe(0xe40c292c);
    expect(hash32("foobar")).toBe(0xbf9cf968);
  });
});

describe("similarity", () => {
  it("similarity_of_empty_sets_is_zero", () => {
    expect(similarity([], [])).toBe(0);
    expect(similarity([], [1, 2, 3])).toBe(0);
    expect(similarity([1, 2, 3], [])).toBe(0);
  });

  it("is the Jaccard score", () => {
    expect(similarity([1, 2, 3], [1, 2, 3])).toBe(1);
    expect(similarity([1, 2, 3], [4, 5, 6])).toBe(0);
    expect(similarity([1, 2, 3], [2, 3, 4])).toBe(0.5);
  });

  it("matches the same task worded differently", () => {
    const base = fp(BEFORE_AFTER);
    for (const other of ["give me before and after of the design changes", "Give me the before and after for these design changes please"]) {
      expect(similarity(base, fp(other))).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
    }
  });

  it("keeps different tasks apart", () => {
    expect(similarity(fp("fix failing tests in the auth module"), fp("fix failing tests in the billing module"))).toBeLessThan(MATCH_THRESHOLD);
    expect(similarity(fp("summarise yesterday's pull requests for the team"), fp(BEFORE_AFTER))).toBeLessThan(MATCH_THRESHOLD);
  });
});

describe("recordRun", () => {
  it("first_prompt_words_are_kept", () => {
    const r = runs(BEFORE_AFTER, [T0]);
    const first = must(r.store.hints[0]).words;
    let store = r.store;
    for (const [i, p] of ["give me before and after of the design changes", "Give me the before and after for these design changes please"].entries()) {
      store = run(store, p, T0 + (i + 1) * HOUR).store;
    }
    expect(store.hints).toHaveLength(1);
    expect(must(store.hints[0]).count).toBe(3);
    expect(must(store.hints[0]).words).toEqual(fp(BEFORE_AFTER));
    expect(must(store.hints[0]).words).toEqual(first);
  });

  it("starts a new hint for another task", () => {
    let store = run(undefined, BEFORE_AFTER, T0).store;
    store = run(store, "fix failing tests in the auth module", T0 + HOUR).store;
    expect(store.hints).toHaveLength(2);
  });

  it("leaves the store alone for a prompt that cannot be fingerprinted", () => {
    const r = run(undefined, "yes", T0);
    expect(r.store.hints).toEqual([]);
    expect(r.offer).toBeUndefined();
    const before = run(undefined, BEFORE_AFTER, T0).store;
    expect(run(before, "can you do it for me", T0 + HOUR).store).toEqual(before);
  });

  it("does not count one run twice", () => {
    const a = recordRun(undefined, { runId: "same", prompt: BEFORE_AFTER, title: "t", at: T0 });
    const b = recordRun(a.store, { runId: "same", prompt: BEFORE_AFTER, title: "t", at: T0 + HOUR });
    expect(must(b.store.hints[0]).count).toBe(1);
  });

  it("never mutates its input", () => {
    const a = run(undefined, BEFORE_AFTER, T0).store;
    const frozen = JSON.stringify(a);
    run(a, BEFORE_AFTER, T0 + DAY);
    run(a, "fix failing tests in the auth module", T0 + DAY);
    expect(JSON.stringify(a)).toBe(frozen);
  });

  it("offer_needs_three_runs_on_two_days", () => {
    const sameDay = runs(BEFORE_AFTER, [T0, T0 + HOUR, T0 + 2 * HOUR]);
    expect(sameDay.offer).toBeUndefined();
    const fourth = run(sameDay.store, BEFORE_AFTER, T0 + DAY, "Before and after");
    const offer = must(fourth.offer, "an offer");
    expect(offer.count).toBe(4);
    expect(offer.runIds).toHaveLength(3);
    expect(offer.title).toBe("Before and after");
    expect(offer.hintId).toBe(must(fourth.store.hints[0]).id);
    expect(runs(BEFORE_AFTER, [T0, T0 + DAY]).offer).toBeUndefined();
  });

  it("offers on the third run when it is on the second day", () => {
    const r = runs(BEFORE_AFTER, [T0, T0 + HOUR, T0 + DAY]);
    expect(must(r.offer).count).toBe(3);
    expect(r.store.lastOfferAt).toBe(T0 + DAY);
  });

  it("names the latest three runs, newest first", () => {
    const first = runs(BEFORE_AFTER, [T0, T0 + HOUR, T0 + 2 * HOUR]);
    const fourth = run(first.store, BEFORE_AFTER, T0 + DAY);
    const ids = must(first.store.hints[0]).runs.map((r) => r.id);
    expect(must(fourth.offer).runIds).toEqual([must(fourth.store.hints[0]).runs.at(-1)?.id, ids[2], ids[1]]);
  });

  it("uses the local calendar day, or the one it is given", () => {
    const at = [T0, T0 + HOUR, T0 + 2 * HOUR];
    let store: HintStore | undefined;
    let last: ReturnType<typeof recordRun> | undefined;
    for (const [i, t] of at.entries()) {
      last = recordRun(store, { runId: `d${i}`, prompt: BEFORE_AFTER, title: "t", at: t }, (x) => String(Math.floor((x - T0) / HOUR)));
      store = last.store;
    }
    expect(must(last).offer).toBeDefined();
  });

  it("counts a run after local midnight as another day with the default day", () => {
    const eve = new Date(2026, 11, 1, 23, 30).getTime();
    const r = runs(BEFORE_AFTER, [eve - HOUR, eve, eve + HOUR]);
    expect(must(r.offer, "an offer").count).toBe(3);
  });

  it("offer_at_most_once_a_day", () => {
    const first = runs(BEFORE_AFTER, [T0, T0 + HOUR, T0 + DAY]);
    expect(first.offer).toBeDefined();
    expect(first.store.lastOfferAt).toBeDefined();
    const at = must(first.store.lastOfferAt);
    expect(run(first.store, BEFORE_AFTER, at + 23 * HOUR).offer).toBeUndefined();
    expect(run(first.store, BEFORE_AFTER, at + 25 * HOUR).offer).toBeDefined();
    expect(OFFER_GAP_MS).toBe(DAY);
  });

  it("offer gap and window boundaries are inclusive of the exact limit", () => {
    const first = runs(BEFORE_AFTER, [T0, T0 + HOUR, T0 + DAY]);
    const at = must(first.store.lastOfferAt);
    expect(run(first.store, BEFORE_AFTER, at + OFFER_GAP_MS).offer).toBeUndefined();
    expect(run(first.store, BEFORE_AFTER, at + OFFER_GAP_MS + 1).offer).toBeDefined();
    // Runs exactly WINDOW_MS old still count; one millisecond older do not.
    const base = runs(BEFORE_AFTER, [T0, T0 + DAY, T0 + DAY + HOUR]).store;
    const reset: HintStore = { ...base, lastOfferAt: undefined };
    expect(run(reset, BEFORE_AFTER, T0 + WINDOW_MS).offer).toBeDefined();
    const late = run(reset, BEFORE_AFTER, T0 + WINDOW_MS + 1);
    expect(must(late.offer).count).toBe(3);
    expect(must(late.offer).runIds).toHaveLength(3);
  });

  it("runs_outside_14_days_do_not_count", () => {
    const old = runs(BEFORE_AFTER, [T0, T0 + HOUR, T0 + DAY]).store;
    // The hint is still alive (inside 30 days) but its three runs are older than the window.
    const at = T0 + DAY + WINDOW_MS + HOUR;
    const reset: HintStore = { ...old, lastOfferAt: undefined };
    const r = run(reset, BEFORE_AFTER, at);
    expect(r.offer).toBeUndefined();
    expect(must(r.store.hints[0]).count).toBe(4);
    // Two more inside the window, on two days, and it is due again with only the runs inside it.
    const next = run(r.store, BEFORE_AFTER, at + HOUR);
    expect(next.offer).toBeUndefined();
    const third = run(next.store, BEFORE_AFTER, at + DAY);
    expect(must(third.offer).count).toBe(3);
  });

  it("dismissed_and_saved_never_offer", () => {
    for (const state of ["dismissed", "saved"] as const) {
      const offered = runs(BEFORE_AFTER, [T0, T0 + HOUR, T0 + DAY]);
      const id = must(offered.store.hints[0]).id;
      const set = must(setHintState({ ...offered.store, lastOfferAt: undefined }, id, state));
      const r = run(set, BEFORE_AFTER, T0 + 3 * DAY);
      expect(r.offer).toBeUndefined();
      expect(r.store.hints).toHaveLength(1);
      expect(must(r.store.hints[0]).state).toBe(state);
      expect(must(r.store.hints[0]).count).toBe(4);
    }
  });

  it("expiry_and_cap", () => {
    const now = T0 + 40 * DAY;
    const stale = run(undefined, BEFORE_AFTER, now - EXPIRE_MS - DAY).store;
    const r = run(stale, BEFORE_AFTER, now);
    expect(r.store.hints).toHaveLength(1);
    expect(must(r.store.hints[0]).count).toBe(1);
    // A hint seen 29 days ago is kept and matched.
    const kept = run(run(undefined, BEFORE_AFTER, now - 29 * DAY).store, BEFORE_AFTER, now);
    expect(must(kept.store.hints[0]).count).toBe(2);

    const hints: Hint[] = Array.from({ length: MAX_HINTS }, (_, i) => ({
      id: `h${i}`,
      words: [i + 1, i + 1000, i + 5000],
      count: 1,
      runs: [{ id: `x${i}`, at: now - (MAX_HINTS - i) * HOUR }],
      firstAt: now - (MAX_HINTS - i) * HOUR,
      lastAt: now - (MAX_HINTS - i) * HOUR,
      state: "counting",
    }));
    const full = run({ hints }, BEFORE_AFTER, now).store;
    expect(full.hints).toHaveLength(MAX_HINTS);
    expect(full.hints.some((h) => h.id === "h0")).toBe(false);
    expect(full.hints.some((h) => h.id === "h1")).toBe(true);
    expect(full.hints.some((h) => h.lastAt === now)).toBe(true);
  });

  it("never evicts the hint it just started when last-seen times tie", () => {
    const now = T0 + 40 * DAY;
    const hints: Hint[] = Array.from({ length: MAX_HINTS }, (_, i) => ({
      id: `t${i}`,
      words: [i + 1, i + 1000, i + 5000],
      count: 1,
      runs: [{ id: `y${i}`, at: now }],
      firstAt: now,
      lastAt: now,
      state: "counting",
    }));
    const full = run({ hints }, BEFORE_AFTER, now).store;
    expect(full.hints).toHaveLength(MAX_HINTS);
    expect(full.hints.some((h) => !h.id.startsWith("t"))).toBe(true);
  });

  it("keeps_last_ten_runs", () => {
    const times = Array.from({ length: 13 }, (_, i) => T0 + i * HOUR);
    const r = runs(BEFORE_AFTER, times);
    const hint = must(r.store.hints[0]);
    expect(hint.runs).toHaveLength(10);
    expect(hint.count).toBe(13);
    expect(hint.runs.at(-1)?.at).toBe(times.at(-1));
    expect(hint.lastAt).toBe(times.at(-1));
    expect(hint.firstAt).toBe(T0);
  });

  it("no_prompt_text_is_stored", () => {
    const prompt = "Reconcile Quokka invoices against Zanzibar ledger";
    const r = runs(prompt, [T0, T0 + HOUR, T0 + DAY]);
    const json = JSON.stringify(r.store).toLowerCase();
    for (const w of ["reconcile", "quokka", "invoice", "zanzibar", "ledger", "against"]) expect(json).not.toContain(w);
  });
});

describe("setHintState", () => {
  it("sets the state and the saved skill, and leaves the rest", () => {
    const store = runs(BEFORE_AFTER, [T0, T0 + HOUR]).store;
    const id = must(store.hints[0]).id;
    const next = must(setHintState(store, id, "saved", "before-after"));
    expect(must(next.hints[0]).state).toBe("saved");
    expect(must(next.hints[0]).skill).toBe("before-after");
    expect(must(store.hints[0]).state).toBe("counting");
    expect(must(store.hints[0]).skill).toBeUndefined();
  });

  it("returns undefined when there is nothing to change", () => {
    expect(setHintState(undefined, "x", "dismissed")).toBeUndefined();
    expect(setHintState(runs(BEFORE_AFTER, [T0]).store, "nope", "dismissed")).toBeUndefined();
  });
});

describe("scrubRuns", () => {
  it("scrub_removes_run_ids", () => {
    const counting = runs(BEFORE_AFTER, [T0, T0 + HOUR]).store;
    const other = run(counting, "fix failing tests in the auth module", T0 + 2 * HOUR).store;
    const dismissed = must(setHintState(other, must(other.hints[1]).id, "dismissed"));
    const everyRun = new Set(dismissed.hints.flatMap((h) => h.runs.map((r) => r.id)));
    const scrubbed = must(scrubRuns(dismissed, everyRun));
    expect(scrubbed.hints).toHaveLength(1);
    expect(must(scrubbed.hints[0]).state).toBe("dismissed");
    expect(must(scrubbed.hints[0]).runs).toEqual([]);
    expect(dismissed.hints).toHaveLength(2);
  });

  it("keeps a counting hint that still has runs", () => {
    const store = runs(BEFORE_AFTER, [T0, T0 + HOUR]).store;
    const first = must(must(store.hints[0]).runs[0]).id;
    const scrubbed = must(scrubRuns(store, new Set([first])));
    expect(scrubbed.hints).toHaveLength(1);
    expect(must(scrubbed.hints[0]).runs).toHaveLength(1);
  });

  it("returns undefined when no run is named", () => {
    expect(scrubRuns(undefined, new Set(["a"]))).toBeUndefined();
    const store = runs(BEFORE_AFTER, [T0]).store;
    expect(scrubRuns(store, new Set(["other"]))).toBeUndefined();
    expect(scrubRuns(store, new Set())).toBeUndefined();
  });
});

describe("toolActions", () => {
  const step = (id: string, extra: Partial<Step> = {}): Step => ({ id, kind: "tool", action: `${id}.v1`, title: id, status: "ok", startedAt: 1, endedAt: 2, ...extra });

  it("toolActions_filters", () => {
    const steps: Step[] = [
      step("a"),
      step("b", { kind: "agent", action: "local_agent.other" }),
      step("c", { blocked: true }),
      step("d", { status: "denied" }),
      step("e", { status: "error" }),
      step("f", { status: "running" }),
      step("g", { virtual: "ask" }),
      step("h", { kind: "model", action: "some-model" }),
      step("i", { action: undefined }),
      step("a2", { action: "a.v1" }),
      step("j"),
    ];
    expect(toolActions(steps)).toEqual(["a.v1", "j.v1"]);
    expect(toolActions([])).toEqual([]);
  });

  it("caps at 30", () => {
    const steps = Array.from({ length: 45 }, (_, i) => step(`s${i}`));
    const out = toolActions(steps);
    expect(out).toHaveLength(30);
    expect(out[0]).toBe("s0.v1");
    expect(out[29]).toBe("s29.v1");
  });
});
