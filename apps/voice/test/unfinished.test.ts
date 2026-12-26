import { describe, expect, it } from "vitest";
import { buildDraft } from "../src/core/debrief";
import { keepPlan, nothingKept } from "../src/core/debriefKeep";
import { madeOf, readDebrief, readStored, readTalk, unfinishedKey, UNFINISHED_MS } from "../src/core/unfinished";
import { DebriefSession, type DebriefPlatform } from "../src/session/debrief";
import { stillToDo } from "../src/ui/Debrief";
import manifest from "../manifest.json";

const TEXT = "We finished the export. The admin password is hunter2hunter2. Who owns the rota? Priya will write the runbook.";
const draft = () => buildDraft({ id: "d1", transcript: TEXT, today: "24 December 2026" });
const stored = <T,>(v: T): unknown => JSON.parse(JSON.stringify(v));
const platform: DebriefPlatform = { now: () => 0, newId: () => "n1", after: () => () => {}, canRecord: () => true, startRecording: async () => { throw new Error("not here"); }, projects: async () => [], members: async () => [{ id: "u1", name: "Priya" }], createItem: async () => ({ id: "t" }) };
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };

describe("what is kept of an unfinished debrief", () => {
  it("is each person's own in a team's workspace, and leaves after the same days as the manifest says", () => {
    expect(unfinishedKey("talk", "")).toBe("voice.unfinished.talk");
    expect(unfinishedKey("debrief", "usr:a/b")).toBe("voice.unfinished.debrief:usr%3Aa%2Fb");
    const rule = must(manifest.retention.find((r) => r.prefix === "voice.unfinished."));
    expect((rule.days ?? 0) * 86_400_000).toBe(UNFINISHED_MS);
    expect(readStored({ at: 1, value: "x" }, UNFINISHED_MS)?.value).toBe("x");
    expect(readStored({ at: 1, value: "x" }, UNFINISHED_MS + 1)).toBeNull();
    expect(readStored("x", 0)).toBeNull();
  });

  it("comes back as it was left: every line, what was taken out, and what was made already", () => {
    const d = draft();
    expect(readDebrief(stored({ draft: d }))).toEqual({ draft: d });
    expect(readDebrief(stored({ draft: { ...d, said: 5 } }))).toEqual({ draft: { ...d, said: 5 } });
    expect(readDebrief(stored({ draft: { ...d, said: "now" } }))).toEqual({ draft: d });
    const w = must(readDebrief(stored({ draft: d, made: { note: "n1", tasks: [["t1", "task_1"]] } })));
    expect(madeOf(w)).toEqual({ draft: "d1", note: "n1", tasks: new Map([["t1", "task_1"]]) });
    // An excerpt that does not say whether it was ticked stays out of what is sent.
    const loose = stored(d) as { excerpts: { removed?: boolean }[] };
    for (const x of loose.excerpts) delete x.removed;
    const back = must(readDebrief({ draft: loose }));
    expect("draft" in back && back.draft.excerpts.every((x) => x.removed)).toBe(true);
  });

  it("is nothing when it is damaged or holds no words", () => {
    for (const v of [null, 3, [], {}, { text: "  " }, { draft: {} }, { draft: { id: "d", title: "x", summary: "no" } }]) expect(readDebrief(v)).toBeNull();
    for (const v of [null, {}, { text: " " }, { text: 4 }]) expect(readTalk(v)).toBeNull();
    expect(readTalk({ text: "Call Priya", last: "nowhere", spoken: 1 })).toEqual({ text: "Call Priya", last: "ask" });
  });

  it("stops being unfinished once it went, or could go twice", () => {
    const d = draft(), at = { phase: "draft" as const, draft: d, sent: 0 };
    expect(stillToDo(at, "", null, null)).toEqual({ draft: d });
    expect(stillToDo(at, "", d, null)).toBeNull();
    expect(stillToDo(at, "", draft(), null)).not.toBeNull();
    expect(stillToDo({ ...at, phase: "publish_failed", sent: 1 }, "", null, null)).toBeNull();
    expect(stillToDo({ ...at, phase: "publishing" }, "", null, null)).toBeNull();
    expect(stillToDo({ ...at, phase: "publishing", draft: { ...d, project: { id: "w", name: "Design", team: true } } }, "", null, null)).not.toBeNull();
    const tasks = new Map(must(keepPlan(d, 0)).tasks.map((t) => [t.id, "made"]));
    expect(stillToDo(at, "", null, { draft: "d1", note: "n1", tasks })).toBeNull();
    expect(stillToDo(at, "", null, { ...nothingKept("d1"), note: "n1" })).toMatchObject({ made: { note: "n1", tasks: [] } });
    expect(stillToDo({ phase: "idle", draft: null, sent: 0 }, " ", null, null)).toBeNull();
  });

  it("a restored draft gives new lines new numbers, reads its project's people again, and is not put over other work", async () => {
    const a = new DebriefSession(platform);
    a.submitTranscript(TEXT); a.addLine("summary", "One more"); a.addLine("summary", "Another");
    const was = must(a.state.draft), b = new DebriefSession(platform);
    expect(b.restore({ ...was, project: { id: "p1", name: "Apollo" }, members: [] })).toBe(true);
    b.addLine("summary", "A third");
    const ids = must(b.state.draft).summary.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    await Promise.resolve(); await Promise.resolve();
    expect(b.state.draft?.members).toEqual([{ id: "u1", name: "Priya" }]);
    expect(b.restore(was)).toBe(false);
    b.leave();
    expect(b.state).toMatchObject({ phase: "idle", draft: null });
    b.undoCancel();
    expect(b.state.draft).toBeNull();
  });
});
