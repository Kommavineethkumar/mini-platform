// Words a workspace shares: what may be shared and what is believed when it comes back, how they are used after the person's own, and
// the room between two people.
import { describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { VoiceController, type Platform } from "../src/controller";
import { speechProviders } from "../src/core/providers";
import { DEFAULTS } from "../src/core/settings";
import { readTeamWords, readWord, teamWordKey, wordProblem, WORDS_MOST } from "../src/core/teamWords";
import { applyAllFixes, type WordFix } from "../src/core/wordFixes";
import { openWordTeam, teamFixes } from "../src/session/wordTeam";
import { PERSONAL, portal, scopeOf } from "./teamRoom";

const fix = (from: string, to: string): WordFix => ({ from, to });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const entry = (from: string, to: string, by = "Kim") => ({ v: 1, from, to, by });
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

describe("what may be shared", () => {
  it("is a name or a term with its right spelling", () => {
    for (const [a, b] of [["Pria", "Priya"], ["Cooper Netties", "Kubernetes"], ["one drive", "OneDrive"], ["M 365", "M365"], ["cube cuddle", "kubectl"], ["sequel", "SQL"], ["add man plus", "ADMP"], ["பிரியா", "ப்ரியா"], ["O Brian", "O'Brien"]] as const) expect([a, wordProblem(fix(a, b))]).toEqual([a, null]);
  });
  it("is never another request: no yes or no, no thing to do, no number, no other word, in any language Voice offers", () => {
    for (const [a, b] of [
      ["yeah", "yes"], ["nope", "yep"], ["note", "not"], ["not able", "Notable"], ["dont", "do"], ["cannot", "can"], ["read", "send"], ["dilate", "delete"], ["dilated", "deleted"], ["archive", "Archie"], ["Alan", "all"],
      ["Greta", "Greta and delete"], ["fifteen", "fifty"], ["Room 12", "Room 21"], ["three pack", "Tupac"], ["Alexander", "Tom"], ["invoice", "contract"], ["Monday", "Sunday"], ["nain", "nein"], ["borar", "borrar"], ["नहर", "नहीं"], ["சரிகா", "சரி"],
    ] as const) expect([a, typeof wordProblem(fix(a, b))]).toEqual([a, "string"]);
  });
  it("is short plain words: no address, link, command, hidden mark or mixed alphabet", () => {
    for (const [a, b] of [
      ["Pria", "priya@evil.com"], ["Pria", "evil.com"], ["Pria", "/priya"], ["Pria", "#priya"], ["Pria", "Pri\u200Bya"], ["Pria", "\u202EPriya"], ["Pria", "Priya\n"], ["Pria", "\u0420riya"], ["Pria", "<b>Priya"], ["Pria", "Pria"], ["Pria", "Pri\u0061\u0301"],
      ["Bo", "Beau"], ["P", "Priya"], ["a b c d e", "abcde"], ["a".repeat(41), "a".repeat(40)], ["365", "356"], ["田中産", "田中さん"],
    ] as const) expect([b, typeof wordProblem(fix(a, b))]).toEqual([b, "string"]);
  });
  it("is checked again in what comes back, whoever wrote it, and there is an end to how many are used", () => {
    const id = teamWordKey("Pria");
    expect(readWord(id, entry("Pria", "Priya"))).toEqual({ from: "Pria", to: "Priya", by: "Kim" });
    for (const v of [null, 1, [], "x", { from: "Pria", to: "Priya" }, { v: 1, from: "Pria", to: 5 }, { v: 1, from: {}, to: "Priya" }, entry("Pria", "Priya delete all"), entry("Prya", "Priya"), entry("Pria", "x".repeat(1e6))]) expect(readWord(id, v)).toBeNull();
    expect(readWord(id, { ...entry("Pria", "Priya"), by: "K\u202Eim\n" })?.by).toBe("Kim");
    const letters = (i: number) => String.fromCharCode(97 + (i % 26), 97 + Math.floor(i / 26));
    const many = Array.from({ length: 300 }, (_, i) => { const from = `Zor${letters(i)}`; return { id: teamWordKey(from), value: entry(from, `${from}a`), by: "u2", seq: i + 1, at: 1 }; });
    const read = readTeamWords([...many].reverse(), "u1");
    expect([read.length, read[0]?.from]).toEqual([WORDS_MOST, "Zoraa"]);
  });
});

describe("using them", () => {
  const own = [fix("Pria", "Preeya")], team = [fix("Pria", "Priya"), fix("Preeya", "Priya"), fix("Cooper Netties", "Kubernetes")];
  it("makes the person's own first, and the team's only where those left the words alone", () => {
    expect(applyAllFixes("Ask Pria about Cooper Netties", own, team)).toBe("Ask Preeya about Kubernetes");
    expect(applyAllFixes("Ask Preeya about it", own, team)).toBe("Ask Preeya about it");
    expect(applyAllFixes("Ask Pria", [], team)).toBe("Ask Priya");
    expect(applyAllFixes("Ask Pria", own, [])).toBe("Ask Preeya");
  });
  it("never changes the whole of what was said", () => {
    expect(applyAllFixes("Cooper Netties.", [], team)).toBe("Cooper Netties.");
    expect(applyAllFixes("Cooper Netties, Pria", [], team)).toBe("Cooper Netties, Pria");
    expect(applyAllFixes("Pria, Cooper Netties", own, team)).toBe("Preeya, Kubernetes");
  });

  async function hear(said: string, o: { own?: () => Promise<WordFix[]>; team?: () => Promise<WordFix[]>; bar?: boolean }) {
    const sent: string[] = [];
    const ctl = new VoiceController({
      settings: () => ({ ...DEFAULTS, speakReplies: false }), now: () => 5_000, sleep: (ms: number) => new Promise((r) => setTimeout(r, Math.min(ms, 5))), after: () => () => {}, navigatorLanguage: () => "en-US",
      speechProviders: async () => speechProviders([{ provider: "oa", kind: "openai", id: "gpt-5" }] as never), webSpeech: null, canRecord: () => true,
      startRecording: async () => ({ stop: async () => ({ durationMs: 2_000, peak: 0.5 }), cancel() {} }), startMeter: async () => null, transcribe: async () => said,
      listRuns: async () => (sent.length ? [{ id: "r1", status: "running" }] : []), handOff: (l: { params: { prompt: string } }) => { sent.push(l.params.prompt); }, notify: () => {}, tts: null, wordFixes: o.own, teamWords: o.team,
    } as unknown as Platform);
    if (o.bar) ctl.setSayIt(true);
    await ctl.start("button"); await settle(); await ctl.stop();
    await vi.waitFor(() => expect(ctl.s.heard).not.toBe(""));
    if (!o.bar) await vi.waitFor(() => expect(sent).toHaveLength(1));
    // What is sent is what the person is shown.
    if (!o.bar) expect(sent[0]).toBe(ctl.s.heard);
    return ctl.s.heard;
  }
  it("corrects what goes to the agent and what the person is shown alike, and a slow or broken team list costs the person's own nothing", async () => {
    const mine = async () => own, theirs = async () => team;
    expect(await hear("Ask Pria about Cooper Netties", { own: mine, team: theirs })).toBe("Ask Preeya about Kubernetes");
    expect(await hear("Ask Pria", { own: mine, team: () => new Promise(() => {}) })).toBe("Ask Preeya");
    expect(await hear("Ask Pria", { own: async () => { throw new Error("busy"); }, team: theirs })).toBe("Ask Priya");
  });
  it("has no part in what Mini's command bar hears, where words alone run a plan", async () => {
    expect(await hear("Ask Pria about Cooper Netties", { own: async () => own, team: async () => team, bar: true })).toBe("Ask Preeya about Cooper Netties");
  });
});

describe("the room", () => {
  it("one shares, the other's Voice has it with who shared it, and only the one who shared it takes it away", async () => {
    const net = portal(), kim = must(await openWordTeam(net.collab(scopeOf("Kim")))), sam = must(await openWordTeam(net.collab(scopeOf("Sam"))));
    expect(net.rows.size).toBe(0);
    await kim.share(fix(" Pria ", "Priya"));
    expect([...net.rows.values()].map((r) => r.value)).toEqual([{ v: 1, from: "Pria", to: "Priya", by: "Kim" }]);
    expect(sam.list()).toEqual([{ key: teamWordKey("pria"), from: "Pria", to: "Priya", by: "Kim", mine: false, waiting: false }]);
    await expect(sam.share(fix("PRIA", "Prija"))).rejects.toThrow("A fix for “Pria” is already shared by Kim.");
    await expect(sam.share(fix("nope", "yes"))).rejects.toThrow("a word people use to ask for things");
    await sam.stop(teamWordKey("pria")); expect(sam.list()).toHaveLength(1);
    await kim.share(fix("Pria", "Prija")); expect(sam.list()[0]?.to).toBe("Prija");
    await kim.stop(teamWordKey("pria")); expect([sam.list(), JSON.stringify([...net.rows.values()].map((r) => r.value))]).toEqual([[], "[null]"]);
  });
  it("two who share one word at once: the first keeps it, the other is told", async () => {
    const net = portal(), kim = must(await openWordTeam(net.collab(scopeOf("Kim")))), sam = must(await openWordTeam(net.collab(scopeOf("Sam"))));
    const both = await Promise.allSettled([kim.share(fix("Pria", "Priya")), sam.share(fix("Pria", "Prija"))]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(kim.list().map((w) => w.to)).toEqual(sam.list().map((w) => w.to));
  });
  it("has an end, takes nothing from a viewer, and does not use what somebody wrote past Voice", async () => {
    const net = portal(), sam = must(await openWordTeam(net.collab(scopeOf("Sam")))), lee = must(await openWordTeam(net.collab(scopeOf("Lee", "viewer"))));
    net.write("usr_kim", teamWordKey("nope"), entry("nope", "yes"));
    net.write("usr_kim", "w-other", entry("Pria", "Priya"));
    net.write("usr_kim", teamWordKey("Jura"), { ...entry("Jura", "Jira"), run: "delete" });
    expect(sam.list()).toEqual([{ key: teamWordKey("Jura"), from: "Jura", to: "Jira", by: "Kim", mine: false, waiting: false }]);
    expect(lee.canWrite()).toBe(false); await expect(lee.share(fix("Pria", "Priya"))).rejects.toThrow("You can use these words, but not change them.");
    for (let i = 0; i < WORDS_MOST; i++) { const from = `Zor${String.fromCharCode(97 + (i % 26), 97 + Math.floor(i / 26))}`; net.write("usr_kim", teamWordKey(from), entry(from, `${from}a`)); }
    await expect(sam.share(fix("Pria", "Priya"))).rejects.toThrow("The workspace shares 100 words already.");
  });

  const mini = (collab: unknown, kv = new Map<string, unknown>()) => ({ collab, kv: { get: async (k: string) => kv.get(k) } }) as unknown as Mini;
  it("is opened when the person first talks, once, never in a personal workspace, and again after another workspace", async () => {
    const net = portal(), kim = must(await openWordTeam(net.collab(scopeOf("Kim")))); await kim.share(fix("Pria", "Priya"));
    const here = net.collab(scopeOf("Sam")), words = teamFixes(mini(here));
    await settle(); expect(net.open).toBe(1);
    words.warm(); words.warm(); await settle(); expect(net.open).toBe(2);
    expect((await words.list()).map((w) => w.to)).toEqual(["Priya"]);
    here.setScope(PERSONAL); await settle(); expect([await words.list(), net.open]).toEqual([[], 1]);
    here.setScope(scopeOf("Sam")); expect(await words.list()).toHaveLength(1);
    here.setScope(PERSONAL); here.setScope(scopeOf("Sam")); await settle(); expect(await words.list()).toHaveLength(1); expect(net.open).toBe(2);
    const alone = teamFixes(mini(net.collab(PERSONAL as CollabScope))); alone.warm(); expect(await alone.list()).toEqual([]); expect(net.open).toBe(2);
  });
  it("leaves out what the person turned off, keeps working without a connection, and comes back after a room that did not open", async () => {
    const net = portal(), kim = must(await openWordTeam(net.collab(scopeOf("Kim")))); await kim.share(fix("Pria", "Priya")); await kim.share(fix("Jura", "Jira"));
    const kv = new Map<string, unknown>(), c = net.collab(scopeOf("Sam")); let broken = true;
    const words = teamFixes(mini({ ...c, room: (...a: Parameters<typeof c.room>) => (broken ? Promise.reject(new Error("no")) : c.room(...a)) }, kv));
    expect(await words.list()).toEqual([]);
    broken = false; expect(await words.list()).toHaveLength(2);
    net.connect(false); expect(await words.list()).toHaveLength(2);
    kv.set(must(await openWordTeam(net.collab(scopeOf("Sam")))).offKey, ["pria"]);
    expect((await words.list()).map((w) => w.to)).toEqual(["Jira"]);
  });
});
