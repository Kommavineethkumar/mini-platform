import { describe, expect, it } from "vitest";
import { chooseEngine, chooseSpeaker, speakWith, speakers, speechProviders, type ModelEntry, type ProviderRow } from "../src/core/providers";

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

describe("declared speech models", () => {
  const local: ProviderRow = { id: "local", kind: "openai_compatible", speech: { transcribe: "ggml-base.en", speak: "kokoro", voice: "af_heart" } };
  const chat: ModelEntry = { provider: "local", kind: "openai_compatible", id: "llama3" };

  it("uses the declared speech-to-text model whatever it is called, even with no models listed", () => {
    expect(speechProviders([], [local])).toEqual([{ id: "local", kind: "openai_compatible", model: "ggml-base.en", auto: true, declared: true }]);
    // without the declaration the chat model's name gives nothing away, so it is only there to be picked by hand
    expect(speechProviders([chat], [{ id: "local", kind: "openai_compatible" }])).toEqual([{ id: "local", kind: "openai_compatible", model: "llama3", auto: false }]);
    expect(speechProviders([chat], [local])[0]).toMatchObject({ model: "ggml-base.en", auto: true });
  });

  it("prefers a declared model over OpenAI's default when choosing automatically, as the host does", () => {
    const list = speechProviders([own, chat], [{ id: "oa", kind: "openai" }, local]);
    expect(list.map((p) => p.id)).toEqual(["oa", "local"]);
    expect(chooseEngine({ provider: "" }, list, true)).toEqual({ engine: "server", label: "local · ggml-base.en" });
    expect(chooseEngine({ provider: "oa" }, list, true)).toMatchObject({ provider: "oa" });
  });

  it("ignores declarations on a gateway, an unavailable provider and a provider that cannot do speech", () => {
    const speech = { transcribe: "t", speak: "s" };
    const rows: ProviderRow[] = [
      { id: "gw", kind: "openai", gateway: true, speech },
      { id: "off", kind: "openai_compatible", available: false, speech },
      { id: "claude", kind: "anthropic", speech },
    ];
    expect(speechProviders([], rows)).toEqual([]);
    expect(speakers(rows)).toEqual([]);
  });
});

describe("speech on this device", () => {
  const rows: ProviderRow[] = [
    { id: "oa", kind: "openai", speech: { transcribe: "gpt-4o-transcribe" } },
    { id: "on-device", kind: "local_speech", speech: { transcribe: "whisper-base-en", speak: "pocket-tts" } },
  ];
  const list = speechProviders([], rows);

  it("is listed, wins for English, and asks for WAV", () => {
    expect(list.map((p) => p.id)).toEqual(["oa", "on-device"]);
    expect(chooseEngine({ provider: "" }, list, true)).toEqual({ engine: "server", label: "On this device · whisper-base-en", wav: true });
    expect(chooseEngine({ provider: "", language: "en-GB" }, list, true).wav).toBe(true);
  });

  it("is skipped for another language unless named", () => {
    expect(chooseEngine({ provider: "", language: "de" }, list, true)).toEqual({ engine: "server", label: "oa · gpt-4o-transcribe" });
    expect(chooseEngine({ provider: "on-device", language: "de" }, list, true)).toMatchObject({ provider: "on-device", wav: true });
    expect(chooseEngine({ provider: "oa" }, list, true)).toEqual({ engine: "server", provider: "oa", label: "oa · gpt-4o-transcribe" });
  });

  it("can speak, under its own name", () => {
    const s = speakers(rows);
    expect(s.find((p) => p.id === "on-device")).toMatchObject({ kind: "local_speech", model: "pocket-tts" });
    expect(chooseSpeaker({ speakProvider: "on-device" }, s, true).label).toBe("On this device · pocket-tts");
  });
});

describe("who speaks", () => {
  const rows: ProviderRow[] = [
    { id: "lm", kind: "openai_compatible" },
    { id: "oa", kind: "openai" },
    { id: "ko", kind: "openai_compatible", speech: { speak: "kokoro", voice: "af_heart" } },
  ];

  it("lists OpenAI with the host's default model and compatible servers only when they declare one", () => {
    expect(speakers(rows)).toEqual([
      { id: "oa", kind: "openai", model: "gpt-4o-mini-tts" },
      { id: "ko", kind: "openai_compatible", model: "kokoro", voice: "af_heart" },
    ]);
    expect(speakers([{ id: "oa", kind: "openai", speech: { speak: "tts-1-hd" } }]).map((x) => x.model)).toEqual(["tts-1-hd"]);
  });

  it("keeps the browser's voice unless a provider was picked", () => {
    const list = speakers(rows);
    expect(chooseSpeaker({ speakProvider: "" }, list, true)).toEqual({ engine: "browser", label: "Browser voice" });
    expect(chooseSpeaker({ speakProvider: "ko" }, list, true)).toEqual({ engine: "server", provider: "ko", label: "ko · kokoro" });
    // a provider that has gone away: back to the browser, not to some other provider
    expect(chooseSpeaker({ speakProvider: "gone" }, list, true).engine).toBe("browser");
  });

  it("offers a server that only lists a speaking model, and never picks it unasked", () => {
    const models = [{ provider: "lm", kind: "openai_compatible", id: "gpt-4o-mini" }, { provider: "lm", kind: "openai_compatible", id: "tts-1" }];
    const list = speakers([rows[0] as ProviderRow], models);
    expect(list).toEqual([{ id: "lm", kind: "openai_compatible", model: "tts-1", guessed: true }]);
    expect(chooseSpeaker({ speakProvider: "" }, list, false).engine).toBe("none");
    expect(chooseSpeaker({ speakProvider: "lm" }, list, false)).toEqual({ engine: "server", provider: "lm", label: "lm · tts-1" });
    // The host does not guess, so it is told the model; what a provider declared stays the host's to choose.
    expect(speakWith(list[0])).toEqual({ model: "tts-1", voice: "alloy" });
    expect(speakWith(speakers(rows).find((p) => p.id === "ko"))).toEqual({});
    expect(speakers([rows[0] as ProviderRow], [{ provider: "lm", id: "kokoro-82m" }]).map(speakWith)).toEqual([{ model: "kokoro-82m" }]);
    expect(speakers([rows[0] as ProviderRow], [{ provider: "lm", id: "battston-7b" }, { provider: "gw", id: "tts-1", gateway: true }])).toEqual([]);
  });

  it("uses a provider unasked only when the browser cannot speak", () => {
    const list = speakers(rows);
    expect(chooseSpeaker({ speakProvider: "" }, list, false)).toMatchObject({ engine: "server", provider: "oa" });
    expect(chooseSpeaker({ speakProvider: "" }, [], false)).toEqual({ engine: "none", label: "No voice" });
  });
});

describe("what a provider is called", () => {
  it("is the name the person gave it, not its id", () => {
    const rows = [{ id: "prov_9f2", name: "Local studio", kind: "openai_compatible", available: true, speech: { transcribe: "whisper-1", speak: "tts-1" } }];
    expect(chooseEngine({ provider: "" }, speechProviders([], rows), false).label).toBe("Local studio · whisper-1");
    expect(chooseSpeaker({ speakProvider: "" }, speakers(rows), false).label).toBe("Local studio · tts-1");
  });
  it("is the kind as Settings says it when it was never given a name", () => {
    const rows = [{ id: "local", name: "openai_compatible", kind: "openai_compatible", speech: { transcribe: "whisper-1" } }, { id: "openai", kind: "openai", speech: { transcribe: "whisper-1" } }];
    expect(speechProviders([], rows).map((p) => chooseEngine({ provider: p.id }, speechProviders([], rows), false).label)).toEqual(["OpenAI-compatible · whisper-1", "OpenAI · whisper-1"]);
  });
});
