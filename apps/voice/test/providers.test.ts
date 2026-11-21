import { describe, expect, it } from "vitest";
import { chooseEngine, speechProviders, type ModelEntry } from "../src/core/providers";

const own: ModelEntry = { provider: "oa", kind: "openai", id: "gpt-5" };
const gateway: ModelEntry = { provider: "gateway-openai", kind: "openai", id: "gpt-5", gateway: true };

describe("speech providers", () => {
  it("lists the person's own OpenAI provider with the host's default speech model", () => {
    expect(speechProviders([own])).toEqual([{ id: "oa", kind: "openai", model: "whisper-1", auto: true }]);
  });

  // The host transcribes with the person's own providers only: an organisation's gateway proxies chat.
  it("leaves out the organisation's gateway, which the host will not transcribe with", () => {
    expect(speechProviders([gateway])).toEqual([]);
    expect(speechProviders([gateway, own]).map((p) => p.id)).toEqual(["oa"]);
  });

  it("falls back to browser speech recognition when the gateway is the only OpenAI provider", () => {
    expect(chooseEngine({ provider: "" }, speechProviders([gateway]), true).engine).toBe("browser");
    expect(chooseEngine({ provider: "" }, speechProviders([gateway]), false).engine).toBe("none");
  });

  it("does not send a recording to a gateway that was named in Settings", () => {
    const choice = chooseEngine({ provider: "gateway-openai" }, speechProviders([gateway]), true);
    expect(choice).toEqual({ engine: "browser", label: "Browser speech recognition" });
  });
});
