import { VOICE_SESSION_LINK } from "@mini/sdk/voice-session";
import type { LinkStatus } from "@mini/sdk/link";
import { describe, expect, it } from "vitest";
import { noteFor } from "../src/model/voiceNote";

const down = (reason: string): LinkStatus => ({ link: VOICE_SESSION_LINK, state: "down", reason } as LinkStatus);

describe("what the main view says about Voice", () => {
  it("is good news when Voice is connected", () => {
    expect(noteFor({ link: VOICE_SESSION_LINK, state: "up" } as LinkStatus)).toEqual({ tone: "ok", icon: "check", text: "Voice is connected. A voice session takes over the bar." });
  });
  it("distinguishes checking and getting no answer from a confirmed absence", () => {
    expect(noteFor("checking")).toEqual({ tone: "quiet", icon: "info", text: "Checking whether Voice is available…" });
    expect(noteFor("unconfirmed")).toEqual({ tone: "quiet", icon: "info", text: "Mini couldn’t check Voice availability." });
  });
  it("reads calmly when no installed app offers Voice here, it is turned off or it is still starting", () => {
    expect(noteFor(down("no_provider"))).toEqual({ tone: "quiet", icon: "info", text: "No installed app offers Voice here, so the island shows activities only." });
    expect(noteFor(down("disabled"))).toMatchObject({ tone: "quiet", icon: "info", text: "Voice is turned off, so the island shows activities only." });
    expect(noteFor(down("no_handler"))).toMatchObject({ tone: "quiet", icon: "info", text: "Voice is still starting." });
  });
  it("warns only for a real fault", () => {
    for (const reason of ["incompatible", "timeout", "crashed", "stopped", "refused", "missing_features"]) {
      expect(noteFor(down(reason))).toMatchObject({ tone: "warn", icon: "warn" });
    }
    expect(noteFor(down("incompatible")).text).toBe("This version of Voice is not compatible with the Island.");
  });
  it("does not claim Voice stopped or is retrying while disconnected", () => {
    expect(noteFor(down("stopped")).text).toBe("Voice isn’t connected to the Island.");
  });
  it("describes a lost connection without promising to retry", () => {
    expect(noteFor(down("crashed")).text).toBe("The Island lost its connection to Voice.");
  });
  it("falls back for an unknown or absent reason without assuming no provider", () => {
    expect(noteFor({ link: VOICE_SESSION_LINK, state: "down" }).text).toBe("Voice is not available.");
    expect(noteFor(down("something_new"))).toEqual({ tone: "warn", icon: "warn", text: "Voice is not available." });
  });
});
