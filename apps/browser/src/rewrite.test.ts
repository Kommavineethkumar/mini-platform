import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CondenseRequest, CondenseResult } from "@mini/types";
import type { Article } from "./core/reader";
import { askAgain, closeRewrite, modelMissing, openRewrite, resetRewritesForTest, rewriteFor, rewrites, runRewrite, setAsk, showOriginal, showRewrite, toggleRestored } from "./rewrite";
import { mini, ready as init } from "./mini";
import { settings, tabs } from "./state";

const must = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };

const article = (): Article => ({
  title: "Tomato pasta", byline: "", siteName: "", words: 60, minutes: 1, text: "",
  blocks: [
    { t: "p", text: "Heat the oven to 160 °C. Roast the tomatoes with garlic and oil for 55 minutes." },
    { t: "p", text: "My grandmother made this every summer in Puglia. The whole family ate it on the terrace." },
    { t: "p", text: "Boil the spaghetti for 9 minutes, then toss it with the tomatoes and a ladle of pasta water." },
  ],
});
const condenser = (answer: string) => ({
  text: vi.fn(async (r: CondenseRequest): Promise<CondenseResult> => ({ text: answer, level: r.level, words: 1, sourceWords: 1, unchanged: false })),
});

const privateTab = (private_: boolean) => ({ tabs: [{ id: "t1", url: "https://x.invalid/", title: "x", private: private_ }], groups: [], activeId: "t1", rev: 0 }) as unknown as typeof tabs.value;

beforeEach(async () => { await init(); resetRewritesForTest(); tabs.value = privateTab(false); settings.value = { ...settings.value, labsRewrite: true }; });
afterEach(() => { resetRewritesForTest(); vi.restoreAllMocks(); settings.value = { ...settings.value, labsRewrite: false }; tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 }; });

describe("rewrites in memory", () => {
  it("never opens or runs for a private tab, not even on this device", async () => {
    const a = article();
    const c = condenser("Heat the oven to 160 °C.");
    expect(openRewrite("t1", a, true)).toBe(false);
    expect(rewriteFor("t1", a)).toBeUndefined();
    openRewrite("t1", a, false);
    await runRewrite("t1", a.blocks, c, true);
    expect(c.text).not.toHaveBeenCalled();
    expect(rewriteFor("t1", a)?.status).toBe("asking");
  });

  it("belongs to one reading of the article: a fresh read of the same page doesn't show it", () => {
    const a = article();
    openRewrite("t1", a, false);
    expect(rewriteFor("t1", a)).toBeDefined();
    expect(rewriteFor("t1", article())).toBeUndefined();
  });

  it("asks the model, grounds the answer, and keeps nothing in storage", async () => {
    const set = vi.spyOn(mini.kv, "set");
    const a = article();
    openRewrite("t1", a, false);
    await runRewrite("t1", a.blocks, condenser("Heat the oven to 160 °C. Boil the spaghetti for 9 minutes."), false);
    const st = must(rewriteFor("t1", a));
    expect(st.status).toBe("ready");
    expect(st.rewrite?.engine).toBe("model");
    expect(st.rewrite?.paragraphs.length).toBe(1);
    expect(set).not.toHaveBeenCalled();
  });

  it("falls back to this device when the model fails, and offers only that until asked to try again", async () => {
    const a = article();
    openRewrite("t1", a, false);
    const failing = { text: vi.fn(async () => { throw new Error("no model is set up"); }) };
    await runRewrite("t1", a.blocks, failing, false);
    expect(modelMissing.value).toBe("no model is set up");
    expect(rewriteFor("t1", a)?.rewrite?.engine).toBe("local");
    askAgain("t1");
    const c = condenser("unused");
    await runRewrite("t1", a.blocks, c, false);
    expect(c.text).not.toHaveBeenCalled();
    expect(rewriteFor("t1", a)?.rewrite?.engine).toBe("local");
  });

  it("ignores a late answer for an ask that was changed or closed", async () => {
    const a = article();
    openRewrite("t1", a, false);
    let finish!: (r: CondenseResult) => void;
    const slow = { text: vi.fn(() => new Promise<CondenseResult>((resolve) => { finish = resolve; })) };
    const run = runRewrite("t1", a.blocks, slow, false);
    await vi.waitFor(() => expect(slow.text).toHaveBeenCalled());
    askAgain("t1");
    finish({ text: "Heat the oven to 160 °C.", level: "short", words: 5, sourceWords: 50, unchanged: false });
    await run;
    expect(rewriteFor("t1", a)?.status).toBe("asking");
    expect(rewriteFor("t1", a)?.rewrite).toBeUndefined();
  });

  it("keeps a reopened rewrite waiting for its own answer even on the same article", async () => {
    const a = article();
    const finish: ((result: CondenseResult) => void)[] = [];
    const slow = { text: vi.fn(() => new Promise<CondenseResult>(resolve => { finish.push(resolve); })) };
    const answer = (text: string): CondenseResult => ({ text, level: "short", words: 5, sourceWords: 50, unchanged: false });
    openRewrite("t1", a, false);
    const old = runRewrite("t1", a.blocks, slow, false);
    await vi.waitFor(() => expect(finish).toHaveLength(1));
    closeRewrite("t1");
    openRewrite("t1", a, false);
    const next = runRewrite("t1", a.blocks, slow, false);
    await vi.waitFor(() => expect(finish).toHaveLength(2));
    must(finish[0], "old rewrite resolver")(answer("Heat the oven to 160 °C."));
    await old;
    const stateAfterOldAnswer = rewriteFor("t1", a)?.status;
    must(finish[1], "new rewrite resolver")(answer("Boil the spaghetti for 9 minutes."));
    await next;
    expect(stateAfterOldAnswer).toBe("working");
    expect(rewriteFor("t1", a)?.status).toBe("ready");
  });

  it("refuses a private tab from the tab itself, whatever the caller says", () => {
    tabs.value = privateTab(true);
    const a = article();
    expect(openRewrite("t1", a, false)).toBe(false);
    expect(rewriteFor("t1", a)).toBeUndefined();
  });

  it("drops an answer that lands after the tab went private or the setting was turned off", async () => {
    for (const change of [() => { tabs.value = privateTab(true); }, () => { settings.value = { ...settings.value, labsRewrite: false }; }]) {
      resetRewritesForTest();
      const a = article();
      openRewrite("t1", a, false);
      let finish!: (r: CondenseResult) => void;
      const slow = { text: vi.fn(() => new Promise<CondenseResult>((resolve) => { finish = resolve; })) };
      const run = runRewrite("t1", a.blocks, slow, false);
      await vi.waitFor(() => expect(slow.text).toHaveBeenCalled());
      change();
      finish({ text: "Heat the oven to 160 °C.", level: "short", words: 5, sourceWords: 50, unchanged: false });
      await run;
      expect(rewriteFor("t1", a)).toBeUndefined();
      expect(rewrites.value).toEqual({});
      tabs.value = privateTab(false);
      settings.value = { ...settings.value, labsRewrite: true };
    }
  });

  it("shows the original and back, restores and drops a passage, and forgets everything on close", async () => {
    const a = article();
    openRewrite("t1", a, false);
    setAsk("t1", { mode: "shorter", local: true });
    await runRewrite("t1", a.blocks, null, false);
    showOriginal("t1");
    expect(rewriteFor("t1", a)?.front).toBe(false);
    showRewrite("t1");
    expect(rewriteFor("t1", a)?.front).toBe(true);
    toggleRestored("t1", "d3");
    expect(rewriteFor("t1", a)?.restored).toEqual(["d3"]);
    toggleRestored("t1", "d3");
    expect(rewriteFor("t1", a)?.restored).toEqual([]);
    closeRewrite("t1");
    expect(rewrites.value).toEqual({});
  });
});

it.each(["closed", "replaced", "setting off"] as const)("does not call the rewrite provider if the review was %s before startup", async state => {
  const a = article();
  const c = condenser("Fixture answer only");
  openRewrite("t1", a, false);
  const run = runRewrite("t1", a.blocks, c, false);
  if (state === "setting off") settings.value = { ...settings.value, labsRewrite: false };
  else closeRewrite("t1");
  const replacement = state === "replaced" ? article() : undefined;
  if (replacement) openRewrite("t1", replacement, false);
  await run;
  expect(c.text).not.toHaveBeenCalled();
  if (replacement) expect(rewriteFor("t1", replacement)?.status).toBe("asking");
  else expect(rewriteFor("t1", a)).toBeUndefined();
});

it("does not open from a retired button with the Lab off or tab gone", async () => {
  const a = article(), c = condenser("Heat the oven to 160 °C.");
  settings.value = { ...settings.value, labsRewrite: false };
  expect(openRewrite("t1", a, false)).toBe(false);
  settings.value = { ...settings.value, labsRewrite: true };
  tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  expect(openRewrite("t1", a, false)).toBe(false);
  await runRewrite("t1", a.blocks, c, false);
  expect(c.text).not.toHaveBeenCalled();
  expect(rewrites.value).toEqual({});
});

it.each(["off and on", "closed and reused", "private and public"] as const)("retires a pending rewrite across %s, even if the final address and setting match", async change => {
  const a = article();
  openRewrite("t1", a, false);
  let refuse!: (error: Error) => void;
  const fake = { text: vi.fn(() => new Promise<CondenseResult>((_, reject) => { refuse = reject; })) };
  const run = runRewrite("t1", a.blocks, fake, false);
  await vi.waitFor(() => expect(fake.text).toHaveBeenCalledOnce());
  if (change === "off and on") {
    settings.value = { ...settings.value, labsRewrite: false };
    settings.value = { ...settings.value, labsRewrite: true };
  } else if (change === "closed and reused") {
    tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
    tabs.value = privateTab(false);
  } else {
    tabs.value = privateTab(true);
    tabs.value = privateTab(false);
  }
  refuse(new Error("retired fixture response"));
  await run;
  expect(rewriteFor("t1", a)).toBeUndefined();
  expect(rewrites.value).toEqual({});
  expect(modelMissing.value).toBeNull();
});
