// What it can touch, round ninety-four: Voice's debrief when the person takes the microphone away on Mini's map. A recording
// stops (its tracks stop, the audio is not kept), what was typed and a draft stay, one banner says so with a way to the
// Library, and Record works again once the microphone comes back, without starting by itself.
import { describe, expect, it } from "vitest";
import { cameBack, DEBRIEF_TAKEN, HELD_LINE, libraryTarget, MIC_CAP, micTakenBanner, nextTaken, wentAway } from "../src/accessTaken";
import { DebriefSession, type DebriefPlatform } from "../src/session/debrief";
import type { Clip, Recording } from "../src/platform/recorder";

describe("what Voice follows", () => {
  it("follows the microphone only, and a put-back", () => {
    expect(nextTaken([], { lost: ["net.fetch", MIC_CAP, "device.camera"], back: [] })).toEqual([MIC_CAP]);
    expect(nextTaken([MIC_CAP], { lost: [], back: [MIC_CAP] })).toEqual([]);
    expect(nextTaken([MIC_CAP], { lost: ["storage.kv"], back: [] })).toEqual([MIC_CAP]);
    expect(wentAway([], [MIC_CAP])).toBe(true);
    expect(wentAway([MIC_CAP], [MIC_CAP])).toBe(false);
    expect(cameBack([MIC_CAP], { lost: [], back: [MIC_CAP] })).toBe(true);
    expect(cameBack([], { lost: [], back: [MIC_CAP] })).toBe(false);
  });

  it("says what stopped, what stays and where to allow it again, in one banner", () => {
    expect(micTakenBanner(null)).toBeUndefined();
    const stopped = micTakenBanner({ stopped: true }, "typed");
    expect(stopped?.title).toBe("Mini can no longer use the microphone");
    expect(stopped?.body).toBe("The recording stopped, and its audio was not kept. What you typed stays here. You can still type or paste what you want to hand off, and record again once you allow the microphone on Voice's page in the Library.");
    expect(stopped?.held).toBeUndefined();
    expect(micTakenBanner({ stopped: false })?.body).toBe("You can still type or paste what you want to hand off, and record again once you allow the microphone on Voice's page in the Library.");
    expect(micTakenBanner({ stopped: false }, "draft")?.body).toMatch(/^Your draft stays here\. /);
    expect(micTakenBanner({ stopped: false, held: true })?.held).toBe(HELD_LINE);
  });

  it("opens Voice's own page in the Library, and nothing else", () => {
    expect(libraryTarget(5)).toEqual({ app: "core", view: "library", params: { appId: "dev.mini.voice", section: "granted", n: 5 } });
  });
});

function rig(o: { refuse?: boolean } = {}) {
  const log = { cancelled: 0, opened: 0 };
  let refuse = o.refuse ?? false;
  const rec: Recording = { stop: async () => ({ mime: "audio/webm", audio: async () => "", durationMs: 10, peak: 0 }) as Clip, cancel() { log.cancelled++; } };
  const p: DebriefPlatform = {
    now: () => 1, newId: () => "x", after: () => () => {}, canRecord: () => true,
    startRecording: async () => {
      log.opened++;
      if (refuse) throw Object.assign(new Error("You have not allowed this app to use the microphone."), { name: "NotAllowedError" });
      return rec;
    },
    projects: async () => [], members: async () => [], createItem: async () => ({ id: "t" }),
  };
  return { s: new DebriefSession(p), log, setRefuse: (v: boolean) => { refuse = v; } };
}

describe("a debrief when the microphone is taken away and put back", () => {
  it("stops the recording and keeps nothing it heard, then records again only on a press after the put-back", async () => {
    const { s, log } = rig();
    await s.start();
    expect(s.state.phase).toBe("capturing");
    s.access({ lost: [MIC_CAP], back: [] });
    expect(log.cancelled).toBe(1); // the tracks stop
    expect(s.state).toMatchObject({ phase: "failed", recordingSince: null, taken: { stopped: true }, error: { kind: "taken", message: DEBRIEF_TAKEN } });
    await s.stop(); // nothing left to stop or transcribe
    expect(s.state.phase).toBe("failed");

    s.access({ lost: [], back: [MIC_CAP] });
    expect(s.state).toMatchObject({ phase: "idle", taken: null, error: null });
    expect(log.opened).toBe(1); // nothing started by itself
    await s.start();
    expect(s.state.phase).toBe("capturing");
    expect(log.opened).toBe(2);
  });

  it("leaves a draft and its phase alone, and only shows the banner", () => {
    const { s } = rig();
    s.submitTranscript("We finished the export. Priya will write the runbook.");
    expect(s.state.phase).toBe("draft");
    const draft = s.state.draft;
    s.access({ lost: [MIC_CAP], back: [] });
    expect(s.state).toMatchObject({ phase: "draft", taken: { stopped: false }, error: null });
    expect(s.state.draft).toBe(draft);
    s.access({ lost: [], back: [MIC_CAP] });
    expect(s.state).toMatchObject({ phase: "draft", taken: null });
    expect(s.state.draft).toBe(draft);
  });

  it("ignores other areas and a put-back it never heard taken", () => {
    const { s } = rig();
    s.access({ lost: ["net.fetch"], back: [] });
    expect(s.state.taken).toBeNull();
    s.access({ lost: [], back: [MIC_CAP] });
    expect(s.state).toMatchObject({ phase: "idle", taken: null });
  });

  it("a press while still taken says nothing was recorded, beside the banner", async () => {
    const { s, setRefuse } = rig();
    s.access({ lost: [MIC_CAP], back: [] });
    setRefuse(true);
    await s.start();
    expect(s.state).toMatchObject({ phase: "failed", taken: { stopped: false, held: true }, error: { kind: "taken", message: HELD_LINE } });
    s.cancel(); // discarding keeps the banner: the microphone is still taken
    expect(s.state.taken).toEqual({ stopped: false, held: true });
  });

  it("a press that opens the microphone means it was allowed again: the banner goes", async () => {
    const { s } = rig();
    s.access({ lost: [MIC_CAP], back: [] });
    await s.start();
    expect(s.state).toMatchObject({ phase: "capturing", taken: null });
  });
});
