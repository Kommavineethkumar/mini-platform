// From sentence to app (Labs): the app is made the way "Draft with Agent" makes it, and the reading says which words made which
// part, which parts came with the blueprint, and which words Builder could not make, each with a reason.
import { describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { review } from "../src/core/capabilities";
import { writeAppFolder, type FolderFs } from "../src/core/exportFolder";
import { agentPrompt, applyPlan, planFromPrompt } from "../src/core/scaffold";
import {
  EXAMPLES, LABS_SENTENCE_APP, audiences, couldNotMake, exportFolder, findPhrase, formApp, litBy, partsOfApp, phrasesFor, readSentence,
  segments, sentenceAppOn, touchLines,
} from "../src/core/sentenceApp";
/** The value, or the test fails here: it should be there. */
const at = <T,>(v: T | null | undefined): T => { if (v === undefined || v === null) throw new Error("expected a value"); return v; };


const me = { publisherId: "ada", publisherName: "Ada" };
const TIMER = at(EXAMPLES[0]).text;
const STANDUP = at(EXAMPLES[2]).text;

describe("the switch", () => {
  it("is Builder's own setting, off unless it is exactly true", () => {
    expect(LABS_SENTENCE_APP).toBe("labsSentenceApp");
    expect(sentenceAppOn(undefined)).toBe(false);
    expect(sentenceAppOn({})).toBe(false);
    expect(sentenceAppOn({ labsSentenceApp: "true" })).toBe(false);
    expect(sentenceAppOn({ labsSentenceApp: true })).toBe(true);
  });
});

describe("forming the app", () => {
  it("without a model, makes exactly what Draft with Agent makes from the same sentence", async () => {
    const f = await formApp(TIMER, me, null);
    expect(f.plan).toEqual(planFromPrompt(TIMER));
    expect(f.draft).toEqual(applyPlan(planFromPrompt(TIMER), me));
    expect(f.plan.blueprint).toBe("focus");
    expect(f.note).toMatch(/without a model/);
  });

  it("asks Mini's agent the very same question once, and checks its answer", async () => {
    const ask = vi.fn(async () => JSON.stringify({ blueprint: "live", name: "Session log", description: "Logs sessions.", ns: "sessions", surfaces: ["main"], why: "it keeps a list" }));
    const f = await formApp(`  ${TIMER}  `, me, ask);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith(agentPrompt(TIMER));
    expect(f.plan.source).toBe("agent");
    expect(f.draft.name).toBe("Session log");
    expect(f.note).toMatch(/agent picked/);
  });

  it("falls back to Builder's own reading when the agent's answer is unusable or the agent is not there", async () => {
    const bad = await formApp(TIMER, me, async () => "no idea");
    expect(bad.plan).toEqual(planFromPrompt(TIMER));
    expect(bad.note).toMatch(/not a plan/);
    const gone = await formApp(TIMER, me, async () => { throw new Error("not installed"); });
    expect(gone.plan).toEqual(planFromPrompt(TIMER));
    expect(gone.note).toMatch(/not available/);
  });
});

describe("reading the sentence against the app", () => {
  it("lights the part each phrase made", async () => {
    const f = await formApp(TIMER, me, null);
    const r = readSentence(f.sentence, f.draft, f.plan);
    expect(findPhrase(r, "focus timer")?.parts).toEqual(["page"]);
    expect(findPhrase(r, "logs my sessions")?.parts).toEqual(["touch:storage.kv", `action:${f.plan.ns}.session.log.v1`]);
    expect(findPhrase(r, "tells me when one ends")?.parts).toEqual(["touch:notify"]);
    expect(couldNotMake(r)).toEqual([]);
    // The widget came with the blueprint: no word asked for it, and it says so.
    expect(r.unasked).toContain("widget:today");
    expect(litBy(r, "widget:today")).toBe("Came with the blueprint");
    expect(litBy(r, "touch:notify")).toBe("From “tells me when one ends”");
  });

  it("goes both ways: a part names the words that made it", async () => {
    const f = await formApp(TIMER, me, null);
    const r = readSentence(f.sentence, f.draft, f.plan);
    const i = phrasesFor(r, "touch:storage.kv");
    expect(i.map((n) => at(r.phrases[n]).text)).toEqual(["logs my sessions"]);
    expect(phrasesFor(r, "widget:today")).toEqual([]);
  });

  it("says plainly what it could not make, and why", async () => {
    const f = await formApp(STANDUP, me, null);
    const r = readSentence(f.sentence, f.draft, f.plan);
    const missed = couldNotMake(r);
    expect(missed.map((p) => p.text)).toEqual(["asks everyone", "at 09:30", "posts one summary"]);
    expect(missed.every((p) => p.parts.length === 0 && (p.missing ?? "").length > 20)).toBe(true);
    expect(findPhrase(r, "posts one summary")?.missing).toMatch(/posts or sends messages/);
    expect(findPhrase(r, "at 09:30")?.missing).toMatch(/schedule/);
    expect(findPhrase(r, "bot")?.parts).toEqual(["bot"]);
  });

  it("lights what a checking app reaches and when it runs", async () => {
    const s = "Check that status.example.com is up every 5 minutes and alert me";
    const f = await formApp(s, me, null);
    expect(f.plan.blueprint).toBe("watch");
    const r = readSentence(f.sentence, f.draft, f.plan);
    expect(findPhrase(r, "status.example.com")?.parts).toEqual(["touch:net.fetch"]);
    expect(findPhrase(r, "every 5 minutes")?.parts).toEqual(["schedule", "touch:schedule"]);
    expect(findPhrase(r, "alert me")?.parts).toEqual(["alert:endpoint-down"]);
    expect(r.parts.find((p) => p.id === "schedule")?.detail).toBe("Every 5 minutes, while Mini is open");
  });

  it("keeps the sentence whole, phrases in order and apart, and gives the same reading every time", async () => {
    for (const { text } of EXAMPLES) {
      const f = await formApp(text, me, null);
      const r = readSentence(f.sentence, f.draft, f.plan);
      expect(segments(f.sentence, r.phrases).map((s) => s.text).join("")).toBe(f.sentence);
      r.phrases.forEach((p, i) => { if (i) expect(p.start).toBeGreaterThanOrEqual(at(r.phrases[i - 1]).end); });
      expect(readSentence(f.sentence, f.draft, f.plan)).toEqual(r);
      // Every lit part is a real part of the app.
      const ids = new Set(r.parts.map((p) => p.id));
      for (const p of r.phrases) for (const id of p.parts) expect(ids.has(id)).toBe(true);
    }
  });

  it("lists every part of the app, with what it can touch in the install review's words", () => {
    const d = draftOf("watch");
    const parts = partsOfApp(d);
    expect(parts.map((p) => p.kind)).toEqual(expect.arrayContaining(["alert", "page", "schedule", "action", "touch"]));
    for (const c of d.capabilities) expect(parts.find((p) => p.id === `touch:${c.id}`)?.label).toBe(review(c).sentence);
  });
});

describe("the review sheet", () => {
  it("says what the app can touch in the install review's own words", () => {
    const d = draftOf("watch");
    const lines = touchLines(d);
    expect(lines.map((l) => l.sentence)).toEqual(d.capabilities.map((c) => review(c).sentence));
    expect(lines.find((l) => l.id === "storage.kv")?.asks).toBe(false);
    expect(lines.find((l) => l.id === "net.fetch")?.asks).toBe(true);
  });

  it("offers only what Builder can do: Just me, and says who approves the rest", () => {
    const d = { name: "Focus timer" };
    const opts = audiences(d, { folder: exportFolder(d) });
    expect(opts.map((o) => o.id)).toEqual(["me", "project", "workspace", "org"]);
    expect(opts.filter((o) => o.available).map((o) => o.id)).toEqual(["me"]);
    expect(at(opts[0]).why).toMatch(/exports\/focus-timer\//);
    expect(at(opts[0]).why).toMatch(/Nothing leaves this device/);
    expect(at(audiences(d, { folder: null })[0]).why).toMatch(/focus-timer\.zip/);
    expect(at(opts.find((o) => o.id === "project")).why).toMatch(/Workshop/);
    expect(at(opts.find((o) => o.id === "org")).why).toMatch(/org admin/);
  });
});

describe("writing the app folder", () => {
  const fake = (exists: boolean) => {
    const written: string[] = [];
    const fs: FolderFs = {
      stat: vi.fn(async () => ({ exists })),
      mkdir: vi.fn(async () => {}),
      write: vi.fn(async (p: string) => { written.push(p); }),
    };
    return { fs, written };
  };

  it("writes every file, and stops before writing over an app folder unless told to", async () => {
    const files = { "manifest.json": "{}", "src/worker.ts": "x" };
    const empty = fake(false);
    expect(await writeAppFolder(empty.fs, "/exports/a/", files, false)).toEqual({ status: "written", n: 2, folder: "exports/a" });
    expect(empty.written).toEqual(["exports/a/manifest.json", "exports/a/src/worker.ts"]);
    const full = fake(true);
    expect(await writeAppFolder(full.fs, "exports/a", files, false)).toEqual({ status: "exists" });
    expect(full.written).toEqual([]);
    expect((await writeAppFolder(full.fs, "exports/a", files, true)).status).toBe("written");
    await expect(writeAppFolder(empty.fs, "exports/../x", files, true)).rejects.toThrow(/\.\./);
  });
});
