// A handoff shared with a workspace: what may leave (never a removed or flagged line, never more than the preview), what is believed when
// it comes back, and two people in one room.
import { describe, expect, it } from "vitest";
import { buildDraft, buildPreview, editLine, handoffNotes, renameTerm, setExcerptRemoved, setKeepTranscript, setProject, setTaskFor, taskFor, type Draft } from "../src/core/debrief";
import { ANSWER_MOST, ENTRY_MOST, KEEP_MOST, LINE_MOST, TRANSCRIPT_MOST, answerKey, byteLength, entryProblem, handoffKey, markKey, namesMe, parseKey, plain, readContent, readHandoffs, stillOpen, takeKey, toTrim, type HandoffContent, type RoomEntry } from "../src/core/teamHandoff";
import { DebriefSession, teamProject, type DebriefPlatform } from "../src/session/debrief";
import { HANDOFFS_ROOM, openHandoffTeam, type HandoffTeam } from "../src/session/handoffTeam";
import { PERSONAL, portal, scopeOf } from "./teamRoom";

const SPOKEN = "We finished the export pipeline. The vendor call was tense and stays between us. Who owns the rota? Priya will write the runbook. The build will need a second look. The admin password is hunter2hunter2.";
const TEAM = teamProject({ key: "w:acc/org/ws_1", name: "Design" });
const draft = (text = SPOKEN): Draft => setProject(buildDraft({ id: "d1", transcript: text, today: "2026-12-24" }), TEAM, []);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const preview = (d: Draft) => must(buildPreview(d));
const excerpt = (d: Draft, words: string) => must(d.excerpts.find((x) => x.text.includes(words))).id;

describe("what a workspace receives", () => {
  it("is every word of the preview and no other", () => {
    const p = preview(setKeepTranscript(draft(), true)), h = must(p.handoff);
    expect(h.title).toBe("Debrief 2026-12-24");
    expect(h.questions).toEqual([{ id: "q1", text: "Who owns the rota?" }]);
    expect(h.tasks.map((t) => [t.text, t.for])).toEqual([["Priya will write the runbook", "Priya"], ["The build will need a second look", undefined]]);
    const shown = p.items.map((i) => `${i.title}\n${i.notes}\n${i.assignee?.name ?? ""}`).join("\n");
    for (const t of [h.title, ...h.summary, ...h.questions.map((q) => q.text), ...h.tasks.flatMap((x) => [x.text, x.for ?? ""]), h.transcript ?? ""]) expect(shown).toContain(t);
    expect(handoffNotes(draft())).toBe(preview(draft()).items[0].notes);
  });

  it("never holds a line whose excerpt was removed or looked sensitive, with the transcript on or off, whatever is ticked again", () => {
    for (const keep of [false, true]) {
      let d = setKeepTranscript(draft(), keep);
      d = setExcerptRemoved(setExcerptRemoved(d, excerpt(d, "tense"), true), excerpt(d, "Priya"), true);
      for (const g of ["summary", "questions", "tasks"] as const) for (const l of d[g]) d = editLine(d, g, l.id, { included: true });
      const sent = JSON.stringify(preview(d).handoff);
      expect(sent).toContain("export pipeline");
      expect(byteLength(JSON.parse(sent))).toBeLessThan(ENTRY_MOST);
      expect(sent).not.toMatch(/tense|between us|Priya|hunter2|password/);
      expect(sent.includes("transcript")).toBe(keep);
    }
  });

  it("holds the transcript only when it was switched on, and stops at a name or a line that looks like a secret", () => {
    expect(preview(draft()).handoff).not.toHaveProperty("transcript");
    const typed = setTaskFor(draft(), "t1", "priya@example.com");
    expect(preview(typed).blocked.join()).toContain("looks like a secret");
    expect(preview(typed).digest).not.toBe(preview(draft()).digest);
  });

  it("guesses who a task is for only from a name, and keeps what the person typed", () => {
    const d = draft();
    expect(d.tasks.map(taskFor)).toEqual(["Priya", ""]);
    const none = setTaskFor(d, "t1", "");
    expect(taskFor(renameTerm(none, "Priya", "Pia").tasks[0])).toBe("");
    expect(taskFor(renameTerm(setTaskFor(d, "t1", "Pria"), "Pria", "Priya").tasks[0])).toBe("Priya");
    expect(taskFor(renameTerm(d, "Priya", "Pia").tasks[0])).toBe("Pia");
  });

  it("says what is too long instead of cutting it", () => {
    const long = `${"word ".repeat(700)}end.`;
    expect(preview(draft(long)).blocked.join()).toContain("too long");
    const many = Array.from({ length: 700 }, (_, i) => `We looked at part number ${i} and it was fine.`).join(" ");
    expect(preview(draft(many)).blocked).toEqual(["This has more than 60 lines in one part. Take some out first."]);
    const few = Array.from({ length: 50 }, (_, i) => `${"part ".repeat(120)}number ${i}.`).join(" "), all = preview(setKeepTranscript(draft(few), true));
    expect(must(all.handoff?.transcript).length).toBe(TRANSCRIPT_MOST + 1);
    expect(all.blocked.join()).toContain("Leave the transcript out");
    const wide = "எல்லாம் முடிந்தது ".repeat(100);
    expect(preview(setKeepTranscript(draft(Array.from({ length: 9 }, () => `${wide}.`).join(" ")), true)).blocked.join()).toContain("too long");
  });
});

describe("what comes back from the room", () => {
  const H = handoffKey("usr_sam", "d1"), ok = { v: 1, by: "Sam", title: "Friday", summary: ["Done"], questions: [{ id: "q1", text: "Who?" }], tasks: [{ id: "t1", text: "Do it", for: "Kim" }] };
  const e = (id: string, by: string, value: unknown, seq = 1): RoomEntry => ({ id, by, value, seq, at: seq * 1000 });

  it("is text and nothing else: control, hidden and reordering marks go, joiners stay where letters need them", () => {
    expect(plain(" a\u0000b\nc\u2028d ", 50)).toBe("a b c d");
    expect(plain("safe\u202Egpj.exe\u200B\uFEFF\u2066x", 50)).toBe("safegpj.exex");
    expect(plain("\u200D\u200Dx \u200C y", 50)).toBe("x y");
    for (const kept of ["க்‌ஷ", "क्‍ष", "👩‍💻", "👩🏽‍💻"]) expect(plain(kept, 50)).toBe(kept);
    expect(plain("😀😀", 3)).toBe("😀");
    expect(plain("x".repeat(9_000_000), 10)).toBe("x".repeat(10));
    for (const v of [null, 3, {}, ["a"], undefined]) expect(plain(v, 50)).toBe("");
  });

  it("is refused when it is not a handoff, and cut to size when it is", () => {
    for (const bad of [null, "x", [], {}, { v: 2, title: "a" }, { v: 1 }, { v: 1, title: "\u200B" }, { v: 1, title: 5 }]) expect(readContent(bad)).toBeNull();
    const got = must(readContent({ v: 1, by: 7, title: "t".repeat(999), summary: [1, null, "a".repeat(9999), ...Array(500).fill("b")], questions: [{ id: "q~1", text: "x" }, { id: "q1", text: "one" }, { id: "q1", text: "two" }, { id: "q2", text: "  " }, "no"], tasks: { length: 5 }, transcript: ["x"], html: "<img>" }));
    expect(got.title).toHaveLength(200);
    expect(got.summary[0]).toHaveLength(LINE_MOST);
    expect(got.summary.length).toBeLessThanOrEqual(60);
    expect(got).toMatchObject({ by: "", questions: [{ id: "q1", text: "one" }], tasks: [] });
    expect(got).not.toHaveProperty("transcript"); expect(got).not.toHaveProperty("html");
    for (const id of ["", "x", "h~a", "h~a~b~c", "h~~d1", "h~a~__proto__!", "a~s~d~q", "a~s~d~q~w~z", "c~s~d", `h~a~${"d".repeat(41)}`]) expect(entryProblem(id, ok), id).not.toBeNull();
    expect([entryProblem(H, ok), entryProblem(answerKey(H, "q1", "usr_kim"), { v: 1, text: "me" }), entryProblem(markKey(H, "q1"), { v: 1, settled: true }), entryProblem(takeKey(H, "t1"), { v: 1 })]).toEqual([null, null, null, null]);
    expect(entryProblem(answerKey(H, "q1", "usr_kim"), { v: 1, text: " " })).not.toBeNull();
    expect(entryProblem(markKey(H, "q1"), { v: 1, settled: "yes" })).not.toBeNull();
    expect(parseKey(answerKey(H, "q1", "usr_kim"))).toMatchObject({ kind: "a", handoff: H, author: "usr_sam", part: "q1", writer: "usr_kim" });
  });

  it("counts only when the portal says its writer is the person it names", () => {
    const a = answerKey(H, "q1", "usr_kim"), m = markKey(H, "q1"), c = takeKey(H, "t1");
    const list = (...more: RoomEntry[]) => readHandoffs([e(H, "usr_sam", ok), ...more], "usr_me", 9);
    expect(list()[0]).toMatchObject({ by: "Sam", mine: false, open: 1 });
    expect(readHandoffs([e(H, "usr_eve", { ...ok, title: "Forged" })], "usr_me", 9)).toEqual([]);
    expect(list(e(a, "usr_eve", { v: 1, by: "Kim", text: "forged" }))[0].questions[0].answers).toEqual([]);
    expect(list(e(m, "usr_eve", { v: 1, settled: true }))[0].open).toBe(1);
    expect(list(e(m, "usr_sam", { v: 1, settled: true }))[0].open).toBe(0);
    expect(list(e(c, "usr_kim", { v: 1, by: "Kim" }))[0].tasks[0].taken).toEqual({ by: "Kim", mine: false, waiting: false });
    expect(list(e(c, "usr_me", { v: 1, by: "Someone" }))[0].tasks[0].taken).toMatchObject({ by: "You", mine: true });
  });

  it("a task is done when the one who has it says so in their own entry, and anything else in it is not", () => {
    const task = (value: unknown, by = "usr_kim") => readHandoffs([e(H, "usr_sam", ok), e(takeKey(H, "t1"), by, value, 7)], "usr_me", 9)[0];
    expect(task({ v: 1, by: "Kim", done: true })).toMatchObject({ left: 0, finished: false, tasks: [{ taken: { by: "Kim", mine: false, doneAt: 7000 } }] });
    for (const done of [undefined, false, "yes", 1, { at: 5 }]) expect(task({ v: 1, by: "Kim", done }).tasks[0].taken).toEqual({ by: "Kim", mine: false, waiting: false });
    // What a later Voice may add is ignored here, as an entry of a kind this one does not know.
    expect(entryProblem(`d~${H.slice(2)}~t1`, { v: 1, by: "Kim" })).not.toBeNull();
    expect(readHandoffs([e(H, "usr_sam", ok), e(`d~${H.slice(2)}~t1`, "usr_kim", { v: 1 })], "usr_me", 9)).toMatchObject([{ left: 1, tasks: [{ taken: null }] }]);
  });

  it("is finished when its questions are settled and its tasks done, and never when it asked for nothing", () => {
    const done = e(takeKey(H, "t1"), "usr_kim", { v: 1, by: "Kim", done: true }), settled = e(markKey(H, "q1"), "usr_sam", { v: 1, settled: true });
    const finished = (...more: RoomEntry[]) => readHandoffs([e(H, "usr_sam", ok), ...more], "usr_me", 9)[0].finished;
    expect([finished(), finished(done), finished(settled), finished(done, settled)]).toEqual([false, false, false, true]);
    expect(readHandoffs([e(H, "usr_sam", { v: 1, title: "News" })], "usr_me", 9)[0].finished).toBe(false);
  });

  it("what is still open is mine first, then tasks to take, then questions, and leaves out what is somebody else's", () => {
    const tasks = [["t1", "Free"], ["t2", "Mine"], ["t3", "For me", "priya"], ["t4", "For Lee", "Lee"], ["t5", "Kim has it"], ["t6", "Done"]].map(([id, text, who]) => ({ id, text, ...(who ? { for: who } : {}) }));
    const list = readHandoffs([e(H, "usr_sam", { ...ok, tasks }), e(takeKey(H, "t2"), "usr_me", { v: 1 }), e(takeKey(H, "t5"), "usr_kim", { v: 1 }), e(takeKey(H, "t6"), "usr_me", { v: 1, done: true })], "usr_me", 9, "Priya Rao");
    const points = stillOpen(list);
    expect(points.map((p) => [p.why, p.text, p.point])).toEqual([["mine", "Mine", "task~t2"], ["forMe", "For me", "task~t3"], ["free", "Free", "task~t1"], ["question", "Who?", "question~q1"]]);
    expect([namesMe("PRIYA RAO", "Priya Rao"), namesMe("Pri", "Priya Rao"), namesMe("Rao", "Priya Rao"), namesMe("", "Priya Rao"), namesMe("Zoe\u0308", "Zo\u00EB")]).toEqual([true, false, false, false, true]);
  });

  it("opened again stays open until someone answers after that", () => {
    const a = (seq: number) => e(answerKey(H, "q1", "usr_kim"), "usr_kim", { v: 1, by: "Kim", text: "me" }, seq), again = e(markKey(H, "q1"), "usr_sam", { v: 1, settled: false }, 5);
    const open = (...more: RoomEntry[]) => readHandoffs([e(H, "usr_sam", ok), ...more], "usr_me", 9)[0].open;
    expect([open(a(2)), open(a(2), again), open(a(6), again), open(again)]).toEqual([0, 1, 0, 1]);
  });

  it("lists the newest first, and what still waits before all, even when the portal's clock is ahead", () => {
    const at = (id: string, by: string, seq: number, more = {}) => ({ ...e(handoffKey(by, id), by, { ...ok, title: id }, seq), ...more });
    expect(readHandoffs([at("old", "usr_sam", 1), at("waits", "usr_me", 0, { at: 0, pending: true }), at("new", "usr_kim", 3)], "usr_me", 9).map((h) => [h.title, h.waiting])).toEqual([["waits", true], ["new", false], ["old", false]]);
  });

  it("clears only one's own oldest, with what hangs under them, and one's own leftovers", () => {
    const mine = Array.from({ length: KEEP_MOST + 2 }, (_, i) => e(handoffKey("me", `d${i}`), "me", ok, i + 1));
    const theirs = Array.from({ length: KEEP_MOST + 5 }, (_, i) => e(handoffKey("kim", `k${i}`), "kim", ok, i + 1));
    const under = e(answerKey(handoffKey("me", "d0"), "q1", "kim"), "kim", { v: 1, text: "x" }, 90), lost = (by: string) => e(answerKey(handoffKey("sam", "gone"), "q1", by), by, { v: 1, text: "x" }, 91);
    expect(toTrim([...theirs, ...mine, under, lost("me"), lost("kim")], "me").sort()).toEqual([mine[0].id, mine[1].id, under.id, lost("me").id].sort());
    expect(toTrim(theirs, "me")).toEqual([]);
  });
});

describe("two people in one workspace", () => {
  const CONTENT: HandoffContent = { title: "Friday", summary: ["Done"], questions: [{ id: "q1", text: "Who owns the rota?" }], tasks: [{ id: "t1", text: "Write the runbook" }] };
  const both = async () => {
    const net = portal(), sam = must(await openHandoffTeam(net.collab(scopeOf("Sam")))), kim = must(await openHandoffTeam(net.collab(scopeOf("Kim"))));
    return { net, sam, kim };
  };
  const only = (t: HandoffTeam) => t.list()[0];

  it("nothing is opened in a person's own workspace", async () => {
    const net = portal();
    expect(await openHandoffTeam(net.collab(PERSONAL))).toBeNull();
    expect(net.open).toBe(0);
    expect(HANDOFFS_ROOM).toMatch(/^[a-z]+$/);
  });

  it("one shares, both answer without writing over each other, and the one who shared settles it", async () => {
    const { sam, kim } = await both();
    expect(await sam.share("d1", CONTENT)).toBe(only(sam).key);
    expect(only(sam).waiting).toBe(false);
    expect(only(kim)).toMatchObject({ by: "Sam", mine: false, open: 1, title: "Friday" });
    const h = only(kim).key;
    await Promise.all([kim.answer(h, "q1", "  I do\n"), sam.answer(h, "q1", "Ask Lee")]);
    expect(only(sam).questions[0].answers.map((a) => [a.by, a.text]).sort()).toEqual([["Kim", "I do"], ["You", "Ask Lee"]]);
    expect(only(sam).open).toBe(0);
    await kim.settle(h, "q1", false); // not hers to say
    expect(only(kim).open).toBe(0);
    await sam.settle(h, "q1", false);
    expect(only(kim).open).toBe(1);
    await kim.answer(h, "q1", "It is me");
    expect(only(sam).open).toBe(0);
    await kim.removeAnswer(must(only(kim).questions[0].answers.find((a) => !a.mine)).key); // not hers to remove
    expect(only(sam).questions[0].answers).toHaveLength(2);
  });

  it("the first to take a task has it, the other hears who, and it can be let go", async () => {
    const { sam, kim } = await both();
    await sam.share("d1", CONTENT);
    const h = only(kim).key, heard: string[] = [];
    sam.onBeaten((b) => heard.push(`${b.task} ${b.by}`)); kim.onBeaten((b) => heard.push(`${b.task} ${b.by}`));
    await Promise.all([kim.take(h, "t1"), sam.take(h, "t1")]);
    expect([only(kim).tasks[0].taken?.by, only(sam).tasks[0].taken?.by]).toEqual(["You", "Kim"]);
    expect(heard).toEqual(["t1 Kim"]);
    await sam.letGo(h, "t1");
    expect(only(kim).tasks[0].taken?.mine).toBe(true);
    await kim.letGo(h, "t1");
    await sam.take(h, "t1");
    expect(only(kim).tasks[0].taken?.by).toBe("Sam");
  });

  it("only the one who has a task says that it is done, takes it back, and letting go forgets it", async () => {
    const { sam, kim } = await both(), h = await sam.share("d1", CONTENT);
    await sam.finish(h, "t1", true); // nobody has it
    expect(only(kim).tasks[0].taken).toBeNull();
    await kim.take(h, "t1"); await sam.finish(h, "t1", true); // not his to say
    expect(only(kim).left).toBe(1);
    await kim.finish(h, "t1", true);
    expect(only(sam).tasks[0].taken).toMatchObject({ by: "Kim", doneAt: expect.any(Number) });
    await sam.take(h, "t1"); // nor to take
    expect(only(kim).tasks[0].taken).toMatchObject({ mine: true, doneAt: expect.any(Number) });
    await kim.finish(h, "t1", false);
    expect(only(sam).tasks[0].taken).toEqual({ by: "Kim", mine: false, waiting: false });
    await kim.finish(h, "t1", true); await kim.letGo(h, "t1"); await kim.take(h, "t1");
    expect(only(sam).left).toBe(1);
  });

  it("a task finished without a connection waits, and never goes over a teammate who took it meanwhile", async () => {
    const { net, sam, kim } = await both(), h = await sam.share("d1", CONTENT);
    net.connect(false);
    await kim.take(h, "t1"); await kim.finish(h, "t1", true);
    expect(only(kim).tasks[0].taken).toMatchObject({ mine: true, waiting: true, doneAt: expect.any(Number) });
    net.write("usr_lee", takeKey(h, "t1"), { v: 1, by: "Lee" });
    net.connect(true); await new Promise((r) => setTimeout(r, 5));
    for (const t of [sam, kim]) expect(only(t).tasks[0].taken).toEqual({ by: "Lee", mine: false, waiting: false });
    const again = await sam.share("d2", CONTENT);
    net.connect(false); await kim.take(again, "t1"); await kim.finish(again, "t1", true);
    net.connect(true); await new Promise((r) => setTimeout(r, 5));
    expect(must(sam.list().find((x) => x.key === again)).tasks[0].taken).toMatchObject({ by: "Kim", doneAt: expect.any(Number) });
  });

  it("stop sharing takes it away for everyone, with what hangs under it, and only for its author", async () => {
    const { net, sam, kim } = await both();
    await sam.share("d1", CONTENT); await kim.share("k1", CONTENT);
    const h = must(kim.list().find((x) => !x.mine)).key;
    await kim.answer(h, "q1", "me"); await kim.take(h, "t1");
    await kim.stop(h);
    expect(sam.list()).toHaveLength(2);
    await sam.stop(h);
    expect(kim.list().map((x) => x.mine)).toEqual([true]);
    expect([...net.rows].filter(([, r]) => !r.tomb).map(([id]) => id)).toEqual([handoffKey("usr_kim", "k1")]);
    expect(JSON.stringify([...net.rows.values()].filter((r) => r.tomb))).not.toContain("Friday");
  });

  it("a viewer reads and cannot write, and says why", async () => {
    const { net, sam } = await both();
    await sam.share("d1", CONTENT);
    const lee = must(await openHandoffTeam(net.collab(scopeOf("Lee", "viewer"))));
    expect([lee.canWrite(), only(lee).title]).toEqual([false, "Friday"]);
    await expect(lee.answer(only(lee).key, "q1", "me")).rejects.toThrow("can read these handoffs");
  });

  it("without a connection says what waits, and sends it when there is one, a task someone else took by then included", async () => {
    const { net, sam, kim } = await both();
    await sam.share("d0", CONTENT);
    const h = only(kim).key, heard: string[] = [];
    sam.onBeaten((b) => heard.push(b.by));
    net.connect(false);
    await sam.share("d1", { ...CONTENT, title: "Later" });
    await sam.answer(h, "q1", "me"); await kim.take(h, "t1"); await sam.take(h, "t1");
    const mine = (t: HandoffTeam) => must(t.list().find((x) => x.key === h));
    expect(sam.list()[0]).toMatchObject({ title: "Later", waiting: true });
    expect([mine(sam).questions[0].answers[0].waiting, mine(sam).tasks[0].taken]).toEqual([true, { by: "You", mine: true, waiting: true }]);
    expect(kim.list()).toHaveLength(1);
    net.connect(true); await new Promise((r) => setTimeout(r, 5));
    expect(kim.list().map((x) => x.title).sort()).toEqual(["Friday", "Later"]);
    expect(sam.list().some((x) => x.waiting)).toBe(false);
    const holders = [mine(sam), mine(kim)].map((x) => x.tasks[0].taken);
    expect(holders.map((t) => t?.mine).sort()).toEqual([false, true]);
    expect(heard).toEqual(holders[0]?.mine ? [] : ["Kim"]);
  });

  it("holds back an answer that looks like a secret or is too long, as a message is held back", async () => {
    const { net, sam, kim } = await both(), h = await sam.share("d1", CONTENT), before = net.rows.size;
    await expect(kim.answer(h, "q1", "The password is hunter2hunter2")).rejects.toThrow("looks like a secret");
    await expect(kim.answer(h, "q1", "a ".repeat(ANSWER_MOST))).rejects.toThrow("too long");
    expect(net.rows.size).toBe(before);
  });

  it("gives back what waited since before Voice was closed, though it is refused before anyone here listens", async () => {
    const net = portal(); net.refuse = "forbidden";
    net.left = [{ op: "set", id: handoffKey("usr_sam", "d1"), value: { v: 1, by: "Sam", ...CONTENT } }, { op: "set", id: answerKey(handoffKey("usr_kim", "k1"), "q1", "usr_sam"), value: { v: 1, by: "Sam", text: "I do" } }];
    const sam = must(await openHandoffTeam(net.collab(scopeOf("Sam")))), back: unknown[] = [];
    await new Promise((r) => setTimeout(r, 5));
    sam.onReturned((r) => back.push(r));
    expect(back).toMatchObject([{ content: { title: "Friday" } }, { place: `${handoffKey("usr_kim", "k1")}~q1`, text: "I do" }]);
  });

  it("keeps a person's newest and clears the rest as they share", async () => {
    const { sam, kim } = await both();
    await kim.share("k1", CONTENT);
    for (let i = 0; i < KEEP_MOST + 1; i++) await sam.share(`d${i}`, { ...CONTENT, title: `No ${i}` });
    const titles = kim.list().map((h) => h.title);
    expect(titles).toHaveLength(KEEP_MOST + 1);
    expect(titles).not.toContain("No 0"); expect(titles).toContain("Friday");
  });

  it("one entry stays inside what a room takes", () => {
    const c: HandoffContent = { ...CONTENT, summary: Array.from({ length: 5 }, () => "x".repeat(LINE_MOST)) };
    expect(byteLength({ v: 1, by: "Sam", ...c })).toBeLessThan(ENTRY_MOST);
  });
});

describe("sharing a draft with the workspace", () => {
  let n = 0;
  const p: DebriefPlatform = {
    now: () => 0, newId: () => `d${++n}`, after: () => () => {}, canRecord: () => false, startRecording: async () => { throw new Error("no"); },
    projects: async () => [], members: async () => [], createItem: async () => { throw new Error("nothing goes to Board"); },
  };
  const open = async () => { const net = portal(); return { net, team: must(await openHandoffTeam(net.collab(scopeOf("Sam")))) }; };

  it("goes there by itself, sends nothing before Share, and then the preview as one entry", async () => {
    const { net, team } = await open(), s = new DebriefSession(p);
    s.setTeam(team);
    s.submitTranscript(SPOKEN);
    expect(s.state.draft?.project).toEqual(TEAM);
    expect(s.showPreview()).toBe(true);
    expect(net.rows.size).toBe(0);
    const shown = must(s.state.preview).handoff;
    expect(await s.publish()).toBe(true);
    expect(s.state).toMatchObject({ phase: "published", draft: null, published: { project: "Design", handoff: team.list()[0].key } });
    expect([...net.rows.values()].map((r) => r.value)).toEqual([{ v: 1, by: "Sam", ...shown }]);
    expect(JSON.stringify([...net.rows.values()])).not.toMatch(/hunter2|password/);
  });

  it("stops when Voice is in another workspace by then, and the draft survives with nowhere to go", async () => {
    const { net, team } = await open(), s = new DebriefSession(p);
    s.setTeam(team); s.submitTranscript(SPOKEN); s.showPreview();
    s.setTeam({ key: "w:other", name: "Sales", share: async () => { throw new Error("must not be asked"); } });
    expect(s.state).toMatchObject({ phase: "draft", preview: null, draft: { project: { name: "Sales" } } });
    s.setTeam(null);
    expect(s.state.draft?.project).toBeNull();
    expect(s.showPreview()).toBe(false);
    expect(net.rows.size).toBe(0);
  });

  it("a refused share keeps the draft, says why, and lets the person go back to it", async () => {
    const s = new DebriefSession(p);
    s.setTeam({ key: TEAM.id, name: "Design", share: async () => { throw new Error("There is no room left for this."); } });
    s.submitTranscript(SPOKEN); s.showPreview();
    expect(await s.publish()).toBe(false);
    expect(s.state.error?.message).toContain("There is no room left for this. Nothing is lost");
    s.backToDraft();
    expect(s.state).toMatchObject({ phase: "draft", preview: null });
    expect(s.state.draft).not.toBeNull();
  });
});
