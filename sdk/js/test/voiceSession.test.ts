import { describe, expect, it } from "vitest";
import { closingSeconds, emptyVoiceSession, fitVoiceSession, isVoiceCall, parseVoiceSession } from "../src/voiceSession";

describe("voice.session state", () => {
  it("reads a full state and drops what it does not know", () => {
    const s = { ...emptyVoiceSession(), phase: "listening", face: "listening", mode: "hold", engine: "server", interim: "open the", future: { x: 1 } };
    const r = parseVoiceSession(s)!;
    expect(r).toMatchObject({ phase: "listening", face: "listening", mode: "hold", engine: "server", interim: "open the" });
    expect("future" in r).toBe(false);
  });
  it("fills missing or wrong fields with the empty value (a newer or older Voice still works)", () => {
    const r = parseVoiceSession({ phase: "fizzing", face: 7, muted: "yes", history: "x", action: { id: "format", label: "x" }, shortcut: 5 })!;
    expect(r).toEqual(emptyVoiceSession());
    expect(parseVoiceSession(null)).toBeNull();
    expect(parseVoiceSession([])).toBeNull();
  });
  it("cuts long strings and keeps at most five history rows", () => {
    const r = parseVoiceSession({ ...emptyVoiceSession(), reply: "x".repeat(5000), history: Array.from({ length: 9 }, (_, i) => ({ id: String(i), text: "t".repeat(500), at: i, agent: null })) })!;
    expect(r.reply).toHaveLength(800);
    expect(r.history).toHaveLength(5);
    expect(r.history[0]!.text).toHaveLength(200);
  });
  it("reads when a session closes for silence and each history row's answer, and an older Voice's state has neither (VOI-02, VOI-06)", () => {
    const r = parseVoiceSession({ ...emptyVoiceSession(), closesAt: 123_456, history: [{ id: "h1", text: "ask", at: 1, agent: null, reply: "a".repeat(900) }] });
    expect(r?.closesAt).toBe(123_456);
    expect(r?.history[0]?.reply).toHaveLength(300);
    const old = parseVoiceSession({ phase: "ready", history: [{ id: "h1", text: "ask", at: 1, agent: null }] });
    expect(old?.closesAt).toBeNull();
    expect(old?.history[0]?.reply).toBe("");
    for (const bad of ["soon", -5, 0, Number.NaN]) expect(parseVoiceSession({ closesAt: bad })?.closesAt).toBeNull();
    expect(closingSeconds(null, 1)).toBeNull();
    expect(closingSeconds(10_500, 0)).toBe(11);
    expect(closingSeconds(1_000, 9_000)).toBe(0);
  });
  it("only known calls are calls", () => {
    expect(isVoiceCall("keep")).toBe(true);
    expect(isVoiceCall("orb")).toBe(true);
    expect(isVoiceCall("rm -rf")).toBe(false);
  });
  it("carries what is being read aloud, and reads an older Voice as nothing", () => {
    expect(parseVoiceSession({ v: 1, reading: "r1" })?.reading).toBe("r1");
    expect(parseVoiceSession({ v: 1 })?.reading).toBe("");
    expect(parseVoiceSession({ v: 1, reading: { id: "r1" } })?.reading).toBe("");
    expect(parseVoiceSession({ v: 1, reading: "x".repeat(99) })?.reading).toHaveLength(40);
  });
  it("fits the 8 KB limit of a link state", () => {
    const big = { ...emptyVoiceSession(), reply: "r".repeat(800), text: "t".repeat(800), interim: "i".repeat(400), heard: "h".repeat(400), history: Array.from({ length: 5 }, (_, i) => ({ id: `h${i}`, text: "x".repeat(200), at: i, agent: "done", reply: "y".repeat(300) })) };
    expect(JSON.stringify(fitVoiceSession(big, 2500)).length).toBeLessThanOrEqual(2500);
    expect(JSON.stringify(fitVoiceSession(emptyVoiceSession())).length).toBeLessThan(8192);
    expect(JSON.stringify(big).length).toBeLessThan(8192);
  });
});

describe("error steps (VOI-05)", () => {
  it("keeps up to six plain steps of up to 160 characters, and leaves them out when there are none", () => {
    const long = "x".repeat(300);
    const s = parseVoiceSession({ phase: "error", error: { kind: "mic_denied", message: "Mini can't use the microphone.", steps: ["One.", 2, "", long, "A", "B", "C", "D", "E"] } });
    expect(s?.error?.steps).toEqual(["One.", long.slice(0, 160), "A", "B", "C", "D"]);
    expect(parseVoiceSession({ phase: "error", error: { kind: "send", message: "x", steps: "no" } })?.error).toEqual({ kind: "send", message: "x" });
    expect(parseVoiceSession({ phase: "error", error: { kind: "send", message: "x" } })?.error).toEqual({ kind: "send", message: "x" });
  });
});
