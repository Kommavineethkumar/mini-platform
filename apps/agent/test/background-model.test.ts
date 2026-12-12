import { describe, expect, it } from "vitest";
import { callUsd, eligibleBackgroundModels, resolveBackground } from "../src/core/background-model";
import { estimatedPrice, familyPriceOf } from "../src/core/pricing";
import type { ModelInfo } from "../src/core/types";

const M = (id: string, o: Partial<ModelInfo> = {}): ModelInfo => ({ id, provider: "p", providerKind: "openai", contextWindow: 128_000, ...o });
const HAIKU = (o: Partial<ModelInfo> = {}) => M("claude-haiku-4", { provider: "anthropic", providerKind: "anthropic", ...o });

describe("familyPriceOf", () => {
  it("returns the family rate, and undefined (never the fallback) when nothing matches", () => {
    expect(familyPriceOf("claude-haiku-4")).toEqual([1, 5]);
    expect(familyPriceOf("gpt-5-nano")).toEqual([0.05, 0.4]);
    expect(familyPriceOf("gpt-4.1-mini")).toEqual([0.4, 1.6]);
    expect(familyPriceOf("o3")).toEqual([2, 8]);
    expect(familyPriceOf("totally-unknown")).toBeUndefined();
    expect(familyPriceOf(undefined)).toBeUndefined();
    expect(estimatedPrice("totally-unknown")).toMatchObject({ input: 3, output: 15 });
  });
});

describe("auto resolution, cheapest first", () => {
  const models = [M("gpt-5"), HAIKU(), M("gpt-5-nano"), M("gpt-5-mini")];
  it("lists known-price models under the ceiling, cheapest first (haiku at exactly 6 passes, gpt-5 is over)", () => {
    expect(eligibleBackgroundModels({ models }).map((m) => m.key)).toEqual(["p::gpt-5-nano", "p::gpt-5-mini", "anthropic::claude-haiku-4"]);
  });
  it("picks the cheapest as an auto proposal", () => {
    const r = resolveBackground({ models });
    expect(r).toMatchObject({ kind: "model", source: "auto", model: { key: "p::gpt-5-nano", input: 0.05, output: 0.4, free: false } });
  });
  it("breaks equal price sums by lower input price, then by key", () => {
    const t = { a: { input: 1, output: 3 }, b: { input: 2, output: 2 }, c: { input: 1, output: 3 } };
    const keys = eligibleBackgroundModels({ models: [M("b"), M("c"), M("a")], modelPrices: t }).map((m) => m.key);
    expect(keys).toEqual(["p::a", "p::c", "p::b"]);
  });
});

describe("unknown price is never cheap", () => {
  it("resolves none_known for an unpriced model", () => {
    expect(resolveBackground({ models: [M("mystery-7b")] })).toEqual({ kind: "none", reason: "none_known" });
  });
  it("accepts a configured price as an object or a JSON string", () => {
    const modelPrices = { "mystery-7b": { input: 0.1, output: 0.2 } };
    expect(resolveBackground({ models: [M("mystery-7b")], modelPrices })).toMatchObject({ kind: "model", source: "auto" });
    expect(resolveBackground({ models: [M("mystery-7b")], modelPrices: JSON.stringify(modelPrices) })).toMatchObject({ kind: "model" });
  });
  it("ignores a modelPrices string that is not JSON without throwing", () => {
    expect(resolveBackground({ models: [M("gpt-5-nano")], modelPrices: "not json" })).toMatchObject({ kind: "model", model: { key: "p::gpt-5-nano" } });
  });
  it("lets a configured price beat the family", () => {
    const r = resolveBackground({ models: [M("gpt-5-nano")], modelPrices: { "gpt-5-nano": { input: 9, output: 9 } } });
    expect(r).toEqual({ kind: "none", reason: "none_known" });
  });
});

describe("exclusions in auto", () => {
  it("never auto-picks local_agent, Ollama, small or unknown context, or an unavailable provider", () => {
    expect(resolveBackground({ models: [HAIKU({ providerKind: "local_agent" })] })).toMatchObject({ kind: "none" });
    expect(resolveBackground({ models: [M("llama3", { provider: "ollama", providerKind: "ollama" })] })).toMatchObject({ kind: "none" });
    expect(resolveBackground({ models: [M("gpt-5-nano", { contextWindow: 8_000 })] })).toMatchObject({ kind: "none" });
    expect(resolveBackground({ models: [M("gpt-5-nano", { contextWindow: undefined })] })).toMatchObject({ kind: "none" });
    expect(resolveBackground({ models: [M("gpt-5-nano")], providers: [{ id: "p", available: false }] })).toMatchObject({ kind: "none" });
  });
  it("is none_known for no models", () => {
    expect(resolveBackground({ models: [] })).toEqual({ kind: "none", reason: "none_known" });
  });
});

describe("explicit setting", () => {
  it("resolves a provider-qualified key and a bare id", () => {
    expect(resolveBackground({ setting: "p::gpt-5-nano", models: [M("gpt-5-nano")] })).toMatchObject({ kind: "model", source: "explicit" });
    expect(resolveBackground({ setting: "gpt-5-nano", models: [M("gpt-5-nano")] })).toMatchObject({ kind: "model", source: "explicit" });
  });
  it("is ambiguous for a bare id at two providers, never the first in the list; the qualified key still resolves", () => {
    const models = [M("gpt-5-nano"), M("gpt-5-nano", { provider: "q" })];
    expect(resolveBackground({ setting: "gpt-5-nano", models })).toEqual({ kind: "none", reason: "explicit_ambiguous" });
    expect(resolveBackground({ setting: "p::gpt-5-nano", models })).toMatchObject({ kind: "model", model: { key: "p::gpt-5-nano" } });
  });
  it("names each reason an explicit choice cannot be used, and never re-picks an auto model", () => {
    const cheap = M("gpt-5-nano");
    const r = (setting: string, models: ModelInfo[], providers?: { id: string; available: boolean }[]) => resolveBackground({ setting, models: [cheap, ...models], providers });
    expect(r("p::nope", [])).toEqual({ kind: "none", reason: "explicit_not_found" });
    expect(r("q::gpt-5-mini", [M("gpt-5-mini", { provider: "q" })], [{ id: "q", available: false }])).toEqual({ kind: "none", reason: "explicit_not_found" });
    expect(r("p::claude-haiku-4", [M("claude-haiku-4", { providerKind: "local_agent" })])).toEqual({ kind: "none", reason: "explicit_local_agent" });
    expect(r("p::mystery-7b", [M("mystery-7b")])).toEqual({ kind: "none", reason: "explicit_unpriced" });
    expect(r("p::gpt-5", [M("gpt-5")])).toEqual({ kind: "none", reason: "explicit_over_ceiling" });
    expect(resolveBackground({ setting: "p::gpt-5-nano", models: [M("gpt-5-nano", { contextWindow: 8_000 })] })).toEqual({ kind: "none", reason: "explicit_small_context" });
  });
  it("allows an explicit model with no known context window", () => {
    expect(resolveBackground({ setting: "p::gpt-5-nano", models: [M("gpt-5-nano", { contextWindow: undefined })] })).toMatchObject({ kind: "model", source: "explicit" });
  });
  it("treats explicit Ollama as free ($0) even though its name matches a priced family", () => {
    const models = [M("llama3", { provider: "ollama", providerKind: "ollama", contextWindow: undefined })];
    const r = resolveBackground({ setting: "ollama::llama3", models });
    expect(r).toMatchObject({ kind: "model", source: "explicit", model: { free: true, input: 0, output: 0 } });
    if (r.kind === "model") expect(callUsd(r.model, "diagnose")).toBe(0);
  });
});

describe("callUsd", () => {
  it("is the upper bound of one call at the model's rates", () => {
    expect(callUsd({ input: 1, output: 5 }, "judge")).toBeCloseTo(0.005, 6);
    expect(callUsd({ input: 1, output: 5 }, "diagnose")).toBeCloseTo(0.012, 6);
    expect(callUsd({ input: 0.05, output: 0.4 }, "diagnose")).toBeCloseTo(0.00078, 6);
  });
});
