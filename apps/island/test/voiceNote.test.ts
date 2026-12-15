import { VOICE_SESSION_LINK } from "@mini/sdk/voice-session";
import type { LinkStatus } from "@mini/sdk/link";
import { describe, expect, it } from "vitest";
import { noteFor } from "../src/model/voiceNote";

const down = (reason: string): LinkStatus => ({ link: VOICE_SESSION_LINK, state: "down", reason } as LinkStatus);

describe("what the main view says about Voice", () => {
  it("is good news when Voice is connected", () => {
    expect(noteFor({ link: VOICE_SESSION_LINK, state: "up" } as LinkStatus)).toEqual({ tone: "ok", icon: "check", text: "Voice is connected. A voice session takes over the bar." });
  });
  it("reads calmly when Voice is not installed, turned off or still starting", () => {
    expect(noteFor(down("no_provider"))).toEqual({ tone: "quiet", icon: "info", text: "Voice is not installed, so the island shows activities only." });
    expect(noteFor(down("disabled"))).toMatchObject({ tone: "quiet", icon: "info", text: "Voice is turned off, so the island shows activities only." });
    expect(noteFor(down("no_handler"))).toMatchObject({ tone: "quiet", icon: "info", text: "Voice is still starting." });
  });
  it("warns only for a real fault", () => {
    for (const reason of ["incompatible", "timeout", "crashed", "stopped", "refused", "missing_features"]) {
      expect(noteFor(down(reason))).toMatchObject({ tone: "warn", icon: "warn" });
    }
    expect(noteFor(down("incompatible")).text).toBe("The installed Voice is too old for this Island. Update Voice.");
  });
  it("falls back for a reason it does not know", () => {
    expect(noteFor(down("something_new"))).toEqual({ tone: "warn", icon: "warn", text: "Voice is not available." });
  });
});
