// SET-19: the mic test's pure parts. Heard text needs recognition that runs on this device; anything else gets no recognizer.
import { describe, expect, it, vi } from "vitest";
import { HEARD_NEEDS_LOCAL, MIC_DENIED, MIC_MISSING, heardText, levelPercent, localRecognizer, micError, micTestLanguage, smoothLevel } from "./micTestModel";

class FakeRec {
  static available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
  lang = ""; continuous = false; interimResults = false; processLocally = false;
  onresult: ((ev: unknown) => void) | null = null; onerror = null; onend = null;
  start = vi.fn(); stop = vi.fn(); abort = vi.fn();
}

describe("mic test model", () => {
  it("maps the level to a meter and smooths it", () => {
    expect(levelPercent(0)).toBe(0);
    expect(levelPercent(Number.NaN)).toBe(0);
    expect(levelPercent(1)).toBe(100);
    expect(levelPercent(0.09)).toBe(41);
    expect(smoothLevel(0, 100)).toBe(60);
    expect(smoothLevel(100, 0)).toBe(82);
  });
  it("words microphone failures", () => {
    expect(micError(Object.assign(new Error("x"), { name: "NotAllowedError" }))).toBe(MIC_DENIED);
    expect(micError(Object.assign(new Error("x"), { name: "NotFoundError" }))).toBe(MIC_MISSING);
    expect(micError(new Error("Odd"))).toBe("Odd");
    expect(HEARD_NEEDS_LOCAL).toContain("on this computer");
  });
  it("listens in Voice's language, else the window's", () => {
    expect(micTestLanguage({ language: "de_DE" }, "en-GB")).toBe("de-DE");
    expect(micTestLanguage({ language: "bad lang" }, "en-GB")).toBe("en-GB");
    expect(micTestLanguage(undefined, undefined)).toBe("en-US");
  });
  it("joins what was heard", () => {
    expect(heardText([[{ transcript: "Remind me " }], [{ transcript: " to review" }]])).toBe("Remind me to review");
  });
});

describe("localRecognizer", () => {
  it("is null with no recognition, or recognition that cannot say it runs on this device", async () => {
    expect(await localRecognizer({}, "en-US")).toBeNull();
    class NoCheck extends FakeRec {}
    expect(await localRecognizer({ webkitSpeechRecognition: NoCheck }, "en-US")).toBeNull();
  });
  it("is null while the on-device model is only downloadable", async () => {
    class Later extends FakeRec { static override available = vi.fn(async () => "downloadable"); }
    expect(await localRecognizer({ SpeechRecognition: Later }, "en-US")).toBeNull();
    expect(Later.available).toHaveBeenCalledWith({ langs: ["en-US"], processLocally: true });
  });
  it("runs on this device when it is available, and passes on the words heard", async () => {
    const made: FakeRec[] = [];
    class Here extends FakeRec { static override available = vi.fn(async () => "available"); constructor() { super(); made.push(this); } }
    const r = await localRecognizer({ SpeechRecognition: Here }, "en-GB");
    const m = made[0] as FakeRec;
    if (!r) throw new Error("no recognizer");
    expect(m.processLocally).toBe(true);
    expect(m.lang).toBe("en-GB");
    const heard: string[] = [];
    r.start((t) => heard.push(t));
    expect(m.start).toHaveBeenCalled();
    m.onresult?.({ results: [[{ transcript: "hello there" }]] });
    expect(heard).toEqual(["hello there"]);
    r.stop();
    expect(m.abort).toHaveBeenCalled();
  });
});
