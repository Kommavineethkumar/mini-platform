import { describe, expect, it } from "vitest";
import {
  PREVIEW_INTRO,
  SETTINGS_PAGE_NOTE,
  SWITCH_NOTE,
  SWITCH_TITLE,
  consentText,
  costPhrase,
  dropText,
  modelView,
  money,
  noModelWords,
  previewNoneWords,
  spendButtonLabel,
  spendLine,
} from "../src/ui/backgroundWords";
import type { BackgroundModel } from "../src/core/background-model";

const HAIKU: BackgroundModel = { key: "anthropic::claude-haiku-4", provider: "anthropic", model: "claude-haiku-4", input: 1, output: 5, free: false };
const NANO: BackgroundModel = { key: "openai::gpt-5-nano", provider: "openai", model: "gpt-5-nano", input: 0.05, output: 0.4, free: false };
const FREE: BackgroundModel = { key: "ollama::llama3", provider: "ollama", model: "llama3", input: 0, output: 0, free: true };

describe("money", () => {
  it("has one format", () => {
    expect(money(0)).toBe("$0");
    expect(money(-1)).toBe("$0");
    expect(money(Number.NaN)).toBe("$0");
    expect(money(0.0004)).toBe("less than $0.001");
    expect(money(0.004)).toBe("$0.004");
    expect(money(0.04)).toBe("$0.04");
    expect(money(0.1)).toBe("$0.10");
    expect(money(0.25)).toBe("$0.25");
    expect(money(1)).toBe("$1.00");
  });
});

describe("spend line and prices", () => {
  it("reads the spend, says when it cannot, and says when the limit is zero", () => {
    expect(spendLine(0.04, 0.25)).toBe("Background AI today: $0.04 of $0.25");
    expect(spendLine(undefined, 0.25)).toBe("Background AI today: could not read the spend");
    expect(spendLine(0, 0)).toBe("Background AI today: off (the daily limit is $0)");
    expect(spendLine(0, 0.25)).toBe("Background AI today: $0 of $0.25");
  });
  it("phrases a call's cost", () => {
    expect(costPhrase(0)).toBe("$0");
    expect(costPhrase(0.0003)).toBe("under $0.001");
    expect(costPhrase(0.005)).toBe("about $0.005");
  });
  it("labels a spending button with the model and the cost", () => {
    expect(spendButtonLabel(HAIKU, "judge")).toBe("Uses claude-haiku-4 · about $0.005");
    expect(spendButtonLabel(NANO, "judge")).toBe("Uses gpt-5-nano · under $0.001");
    expect(spendButtonLabel(FREE, "judge")).toBe("Uses llama3 · $0");
    expect(spendButtonLabel({ ...HAIKU, name: "Haiku 4" }, "judge")).toBe("Uses Haiku 4 · about $0.005");
  });
  it("describes a model for the picker", () => {
    expect(modelView(HAIKU)).toEqual({
      key: "anthropic::claude-haiku-4",
      label: "anthropic · claude-haiku-4",
      rates: "$1 in / $5 out per million tokens",
      call: "about $0.01 a question",
      free: false,
    });
    expect(modelView(FREE)).toMatchObject({ rates: "free: runs on this device", call: "$0 a question", free: true });
  });
});

describe("the words", () => {
  it("has a sentence for every reason there is no model", () => {
    const keys = ["explicit_not_found", "explicit_local_agent", "explicit_unpriced", "explicit_over_ceiling", "explicit_small_context", "explicit_ambiguous", "none_known", "not_chosen"];
    expect(Object.keys(noModelWords).sort()).toEqual([...keys].sort());
    for (const k of keys) {
      const s = (noModelWords as Record<string, string>)[k] ?? "";
      expect(s.length).toBeGreaterThan(10);
      expect(s).not.toMatch(/FALLBACK|undefined|\[object|!/);
    }
  });
  it("consent names the model, the price, the limit, when it is used and that turning it on sends nothing", () => {
    const t = consentText(modelView(HAIKU), 0.25);
    expect(t).toContain("anthropic · claude-haiku-4");
    expect(t).toContain("about $0.01 a question");
    expect(t).toContain("$0.25 a day");
    expect(t).toContain("only when you press What went wrong?");
    expect(t).toContain("Turning it on sends nothing");
  });
  it("the switch says it is used only when the person asks", () => {
    expect(SWITCH_TITLE).toBe("Let Mini read finished runs with a cheaper model");
    expect(SWITCH_NOTE).toContain("only when you press What went wrong?");
    expect(SWITCH_NOTE).toContain("Nothing is read or sent on its own");
  });
  it("says what was left out of a digest, with singular forms", () => {
    expect(dropText({ instructionLike: 2, copiedFromTools: 1, secrets: 0 })).toBe("Left out: 2 instruction-like sentences, 1 sentence copied from a tool result.");
    expect(dropText({ instructionLike: 1, copiedFromTools: 0, secrets: 0 })).toBe("Left out: 1 instruction-like sentence.");
    expect(dropText({ instructionLike: 0, copiedFromTools: 0, secrets: 3 })).toContain("3 credentials");
    expect(dropText({ instructionLike: 0, copiedFromTools: 0, secrets: 0 })).toBe("Nothing needed leaving out.");
  });
  it("explains a digest that cannot be shown", () => {
    for (const k of ["no_run", "not_shareable", "not_finished", "not_eligible"] as const) expect(previewNoneWords[k].length).toBeGreaterThan(10);
    expect(previewNoneWords.not_shareable).toMatch(/private tab/i);
    expect(previewNoneWords.not_shareable).toMatch(/Room/);
    expect(SETTINGS_PAGE_NOTE).toContain("Issues tab");
    expect(SETTINGS_PAGE_NOTE).toMatch(/daily limit/);
    expect(PREVIEW_INTRO).toBe("This is the digest of this run that Mini would send. Nothing is sent now.");
  });
});
