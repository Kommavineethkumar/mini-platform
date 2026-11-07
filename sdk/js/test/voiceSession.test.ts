import { describe, expect, it } from "vitest";
import { emptyVoiceSession, fitVoiceSession, isVoiceCall, parseVoiceSession } from "../src/voiceSession";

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
  it("only known calls are calls", () => {
    expect(isVoiceCall("orb")).toBe(true);
    expect(isVoiceCall("rm -rf")).toBe(false);
  });
  it("fits the 8 KB limit of a link state", () => {
    const big = { ...emptyVoiceSession(), reply: "r".repeat(800), text: "t".repeat(800), interim: "i".repeat(400), heard: "h".repeat(400), history: Array.from({ length: 5 }, (_, i) => ({ id: `h${i}`, text: "x".repeat(200), at: i, agent: "done" })) };
    expect(JSON.stringify(fitVoiceSession(big, 2500)).length).toBeLessThanOrEqual(2500);
    expect(JSON.stringify(fitVoiceSession(emptyVoiceSession())).length).toBeLessThan(8192);
    expect(JSON.stringify(big).length).toBeLessThan(8192);
  });
});
