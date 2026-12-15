import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { explainMic, explainTranscribe } from "../src/core/errors";

// The Voice Island was retired: what a person reads calls the app Voice. (The alias actions keep the old name on purpose, so
// callers written for the island still find them; they are actions, not settings or messages.)
describe("plain words", () => {
  it("the permission and no-recording messages say Voice, not Voice Island", () => {
    const denied = explainTranscribe({ code: "capability_not_declared" });
    expect(denied.message).toContain("Voice is not allowed");
    expect(denied.message).not.toMatch(/island/i);
    const unsupported = explainMic({ name: "unsupported" }, "mac");
    expect(unsupported.message).toContain("so Voice can't hear you here");
    expect(unsupported.message).not.toMatch(/island/i);
  });

  it("no setting's title or description talks about the island", () => {
    for (const s of manifest.settings as { key: string; title?: string; description?: string }[]) {
      expect(`${s.title ?? ""} ${s.description ?? ""}`, s.key).not.toMatch(/island/i);
    }
  });
});
