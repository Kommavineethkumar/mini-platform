// What a run-through of a runbook leaves behind: its notes and its record, alone and with several people in the room of a workspace.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readShared, readSharedSnippet, stored } from "../src/commandShare";
import { newStep, readMark, readRunbook, tickKey } from "../src/runbook";
import type { TeamRunbook } from "../src/runbookRoom";
import { RUNS_KEPT, STEP_NOTE_MAX, coverNote, dayWord, noteKey, readNote, readRecord, recordAt, recordKey, recordOf, secretsInNote, spanWords, tidyNote, type RunRecord } from "../src/runThrough";
import { UNDO_MS, openShareRoom, type ShareRoom } from "../src/shareRoom";
import { readSuggestion, readWorked } from "../src/suggest";
import { device, portal, teamScope } from "./teamNet";

const SAM = { id: "usr_sam", name: "Sam" }, KIM = { id: "usr_kim", name: "Kim" }, LEE = { id: "usr_lee", name: "Lee" };
const step = (text: string, command = "") => ({ ...newStep(), text, command });
const QUEUE = { title: "Restart the staging queue", steps: [step("Stop the worker", "systemctl stop queue"), step("Tell the channel"), step("Start it again", "systemctl start queue")] };
const opened: { close(): void }[] = [];
let net: ReturnType<typeof portal>;
const join = async (who: typeof SAM, role: "member" | "viewer" = "member") => {
  const room = await openShareRoom(device(teamScope(role, who), net).collab);
  if (!room) throw new Error("no room");
  opened.push(room);
  await vi.waitFor(() => expect(room.status).toBe("live"));
  return room;
};
const raw = async (who: typeof SAM) => { const r = await device(teamScope("member", who), net).collab.room("shared-commands", { scope: "team" }); opened.push(r); return r; };
const one = (r: ShareRoom): TeamRunbook => { const b = r.runbooks()[0]; if (!b) throw new Error("no runbook"); return b; };
const id = (r: ShareRoom, n: number) => one(r).steps[n]?.id ?? "";
const tick = (r: ShareRoom, ...all: number[]) => all.reduce((p, n) => p.then(() => r.tick(one(r).key, id(r, n), true)), Promise.resolve());
/** The records that the workspace holds. */
const held = () => [...net.entries].filter(([k, e]) => k.startsWith("h~") && "value" in e).map(([k]) => k);
beforeEach(() => { net = portal(); });
afterEach(() => { for (const r of opened.splice(0)) r.close(); vi.useRealTimers(); });

describe("a note", () => {
  it("is one short line, read for secrets as it goes", () => {
    expect(tidyNote(" used port\n8081\u202e ")).toBe("used port 8081");
    expect(tidyNote("x".repeat(500))).toHaveLength(STEP_NOTE_MAX);
    expect(secretsInNote("used port 8081")).toBe(0);
    expect(secretsInNote("PASSWORD=hunter22abc")).toBe(1);
    expect(coverNote("PASSWORD=hunter22abc")).not.toContain("hunter");
  });

  it("is nothing when Terminal could not have written it, and an older Terminal leaves the new kinds out", () => {
    const good = { v: 1, kind: "note", by: "Kim", at: 5, run: "", text: "a\u200b b" };
    expect(readNote(good)).toEqual({ ...good, text: "a b" });
    for (const bad of [null, { ...good, v: 2 }, { ...good, kind: "tick" }, { ...good, run: "../" }, { ...good, text: "\u200b" }, { ...good, text: 1 }]) expect(readNote(bad)).toBeNull();
    // What 1.27 reads an entry with. Its keys begin with neither letter.
    for (const v of [good, record()]) for (const read of [readShared, readSharedSnippet, readRunbook, readMark, readSuggestion, readWorked]) expect(read(v)).toBeNull();
  });
});

const record = (): RunRecord => ({ v: 1, kind: "run", by: "Kim", began: 5, ended: 9, people: [{ id: "usr_kim", name: "Kim" }], steps: [{ id: "a".repeat(8), who: [0] }, { id: "b".repeat(8), who: [] }], notes: [{ step: 1, who: 0, text: "later" }], left: 0 });

describe("a record", () => {
  it("is bounded, cleaned and whole, or nothing", () => {
    const good = record(), [s] = good.steps;
    expect(readRecord({ ...good, extra: 1 })).toEqual(good);
    expect(readRecord({ ...good, people: [{ id: "usr_kim", name: "K\u202eim" }], notes: [{ step: 0, who: 0, text: "a\nb" }] })).toMatchObject({ people: [{ name: "Kim" }], notes: [{ text: "a b" }] });
    for (const bad of [null, [], { ...good, v: 2 }, { ...good, steps: [] }, { ...good, steps: [s, s] }, { ...good, steps: [{ ...s, id: "__proto__" }] }, { ...good, steps: [{ ...s, who: [1] }] }, { ...good, steps: [{ ...s, who: [-1] }] }, { ...good, steps: [{ ...s, who: [] }] },
      { ...good, people: [{ id: 1, name: "x" }] }, { ...good, people: Array.from({ length: 31 }, () => ({ id: "x", name: "x" })) }, { ...good, notes: [{ step: 2, who: 0, text: "x" }] }, { ...good, notes: [{ step: 0, who: "constructor", text: "x" }] }, { ...good, notes: Array.from({ length: 21 }, () => good.notes[0]) }, { ...good, ended: 0 }, { ...good, began: 10 }]) expect(readRecord(bad)).toBeNull();
  });

  it("stays small, keeps the newest notes and counts the others, and no step looks skipped for want of room", () => {
    const who = (n: number) => ({ who: `usr_${n}`, by: `${"ப".repeat(50)}${n}`, mine: false, at: n + 1, seq: n, waiting: false });
    const steps = Array.from({ length: 20 }, (_, i) => ({ ...step("x"), ticks: Array.from({ length: 40 }, (_, k) => who((i + k) % 45)), notes: [0, 1].map((k) => ({ ...who((i + k) % 45), at: i, text: "ப".repeat(STEP_NOTE_MAX) })), last: [] }));
    const r = recordOf({ steps }, "Sam");
    expect(stored(r)).toBeLessThan(8 * 1024);
    expect(r.steps.every((s) => s.who.length > 0)).toBe(true);
    expect(r.notes.length + r.left).toBe(40);
    expect(readRecord(r)).toEqual(r);
    // Nothing of a step but its id: never its words or its command.
    expect(Object.keys(r.steps[0] ?? {})).toEqual(["id", "who"]);
  });

  it("has a key for its run-through and its writer", () => {
    const book = `b~${"c".repeat(16)}~usr_sam`;
    expect(recordAt(recordKey(book, "", "usr_kim"), "usr_kim")).toEqual({ book: "c".repeat(16), run: "" });
    expect(recordAt(recordKey(book, "d".repeat(16), "usr_kim"), "usr_kim")).toEqual({ book: "c".repeat(16), run: "d".repeat(16) });
    expect(recordAt(recordKey(book, "", "usr_kim"), "usr_sam")).toBeNull();
  });

  it("says when in words", () => {
    const now = new Date(2026, 11, 24, 0, 30).getTime(), at = (d: number, h = 23) => new Date(2026, 11, d, h).getTime();
    expect([at(24, 0), at(23), at(22), at(18), at(17)].map((t) => dayWord(t, now))).toEqual(["today", "yesterday", "Tuesday", "Friday", "Dec 17"]);
    expect(dayWord(new Date(2025, 11, 31).getTime(), now)).toBe("Dec 31, 2025");
    expect(spanWords(at(22, 14), at(22, 15), now)).toMatch(/^2:00\sPM to 3:00\sPM$/);
    expect(spanWords(at(22, 14), at(22, 14), now)).toMatch(/^2:00\sPM$/);
    expect(spanWords(at(22, 14), at(23, 9), now)).toMatch(/^Tuesday 2:00\sPM to yesterday 9:00\sAM$/);
  });
});

describe("in the room", () => {
  it("shows a note to the team in this run-through, one for each person and step, and only its writer changes or takes it back", async () => {
    const sam = await join(SAM), kim = await join(KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    expect(await kim.note(key, id(kim, 0), "used port 8081 ")).toBe(false);
    await sam.note(key, id(sam, 0), "same here");
    await kim.note(key, id(kim, 0), "used port 8082");
    expect(one(sam).steps[0]?.notes.map((n) => [n.by, n.text]).sort()).toEqual([["Kim", "used port 8082"], ["You", "same here"]]);
    expect(Object.keys(net.sent.find((op) => op.op === "set" && op.id.startsWith("n~"))?.op === "set" ? (net.sent.find((op) => op.op === "set" && op.id.startsWith("n~")) as { value: object }).value : {}).sort()).toEqual(["at", "by", "kind", "run", "text", "v"]);
    const back = await kim.takeNote(key, id(kim, 0));
    expect(one(sam).steps[0]?.notes).toHaveLength(1);
    await back();
    expect(one(sam).steps[0]?.notes).toHaveLength(2);
    await expect(kim.note(key, "f".repeat(16), "x")).rejects.toThrow("This step has changed or is gone.");
    // Another's app cannot put words in Sam's mouth.
    await (await raw(LEE)).update(noteKey(key, id(sam, 1), SAM.id), { v: 1, kind: "note", by: "Sam", at: 1, run: "", text: "forged" });
    expect(one(kim).steps[1]?.notes).toEqual([]);
  });

  it("keeps what a run-through that is started over left, tells the next one, and Undo takes the record back", async () => {
    const sam = await join(SAM), kim = await join(KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    await tick(kim, 0); await tick(sam, 1);
    await kim.note(key, id(kim, 0), "used port 8081");
    expect([one(sam).earlier, held()]).toEqual([[], []]); // not over
    const undo = await sam.startOver(key);
    expect(one(kim)).toMatchObject({ done: 0, lastDone: null, earlier: [{ run: "", by: "Sam", done: 2, steps: [{ done: true }, { done: true }, { done: false }], notes: [{ step: 0, by: "You", text: "used port 8081" }] }] });
    expect(one(kim).earlier[0]?.people).toEqual(expect.arrayContaining([{ by: "Sam", ticked: 1 }, { by: "You", ticked: 1 }]));
    expect(one(sam).steps.map((s) => s.last)).toEqual([[{ by: "Kim", text: "used port 8081" }], [], []]);
    await undo();
    expect(held()).toEqual([]);
    expect(one(kim)).toMatchObject({ done: 2, earlier: [], steps: [{ notes: [{ text: "used port 8081" }], last: [] }, {}, {}] });
    // A step that says something else has no word from last time, and the record says no more than its number.
    await sam.startOver(key);
    const [a, b, c] = one(sam).steps;
    if (!a || !b || !c) throw new Error("steps");
    await sam.shareRunbook({ title: "Q", steps: [{ ...a, command: "systemctl stop queue2" }, b, c] }, key);
    expect(one(kim).steps[0]?.last).toEqual([]);
    expect(one(kim).earlier[0]?.steps[0]?.id).toBe(a.id);
    // Starting over with nothing ticked leaves nothing.
    await kim.startOver(key);
    expect(held()).toHaveLength(1);
  });

  it("keeps one that is finished at once, by whoever ticked last, and says when it was last done", async () => {
    const sam = await join(SAM), kim = await join(KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    await tick(sam, 0, 1); await tick(kim, 2);
    await vi.waitFor(() => expect(held()).toEqual([recordKey(key, "", KIM.id)]));
    expect(one(sam)).toMatchObject({ earlier: [], lastDone: { people: ["You", "Kim"] } });
    // A note after it is in the record too, and there is still one. Sam then puts it into the step.
    await sam.note(key, id(sam, 0), "used port 8081");
    expect(held()).toEqual([recordKey(key, "", SAM.id)]);
    const [a, b, c] = one(sam).steps;
    if (!a || !b || !c) throw new Error("steps");
    await sam.shareRunbook({ title: "Q", steps: [{ ...a, command: "stop --port 8081" }, b, c] }, key);
    expect(one(kim)).toMatchObject({ done: 2, lastDone: { people: ["Sam", "You"] } });
    await kim.startOver(key);
    expect(one(kim).earlier).toMatchObject([{ done: 3, notes: [{ step: 0, text: "used port 8081" }] }]);
    expect(one(kim).lastDone?.people).toEqual(["Sam", "You"]);
  });

  it("is not done when somebody takes a tick back", async () => {
    const sam = await join(SAM), kim = await join(KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    await tick(sam, 0, 1); await tick(kim, 2);
    await vi.waitFor(() => expect(held()).toHaveLength(1));
    await sam.tick(key, id(sam, 0), false);
    expect(one(kim).lastDone).toBeNull();
    await kim.tick(key, id(kim, 2), false);
    expect(held()).toEqual([]);
    await sam.startOver(key);
    expect(one(kim)).toMatchObject({ lastDone: null, earlier: [{ done: 1 }] });
  });

  it("is one record when two finish or restart at the same moment", async () => {
    const sam = await join(SAM), kim = await join(KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    await tick(sam, 0);
    net.delay(20);
    await Promise.all([tick(sam, 1), tick(kim, 2)]);
    await vi.waitFor(() => expect(held()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 80));
    expect(held()).toHaveLength(1);
    await Promise.all([sam.startOver(key), kim.startOver(key)]);
    for (const r of [sam, kim]) expect(one(r)).toMatchObject({ done: 0, earlier: [{ run: "", done: 3 }] });
    // The spare one goes with the next tick, whoever kept it.
    await tick(sam, 0);
    expect(held()).toHaveLength(1);
  });

  it.each([0, 1])("comes back whole when two restarted at the same moment and either presses Undo", async (first) => {
    const sam = await join(SAM), kim = await join(KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    // Once from the first run-through, which has no start, and once from a later one that Sam started.
    for (const round of [1, 2]) {
      await tick(sam, 0); await tick(kim, 1);
      const { run } = one(sam);
      const had = held();
      net.delay(20);
      const undo = await Promise.all([sam.startOver(key), kim.startOver(key)]);
      net.delay(0);
      for (const r of [sam, kim]) expect(one(r).done).toBe(0);
      await undo[first]?.();
      for (const r of [sam, kim]) expect(one(r)).toMatchObject({ run, done: 2 });
      expect(held()).toEqual(had);
      // The other's Undo has nothing left to do, and undoes nothing.
      await undo[1 - first]?.();
      for (const r of [sam, kim]) expect(one(r)).toMatchObject({ run, done: 2 });
      if (round === 1) await sam.startOver(key);
    }
  });

  it("is not taken from under a teammate who has gone on with the new one", async () => {
    const sam = await join(SAM), kim = await join(KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    await tick(sam, 0, 1);
    const undo = await sam.startOver(key);
    await tick(kim, 0);
    await expect(undo()).rejects.toThrow("A teammate has gone on with the new run-through, so it stays.");
    expect(one(sam)).toMatchObject({ done: 1, steps: [{ ticks: [{ by: "Kim" }] }, {}, {}], earlier: [{ done: 2 }] });
  });

  it("keeps the newest few, whoever kept them", async () => {
    const sam = await join(SAM), kim = await join(KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    for (let i = 0; i < RUNS_KEPT + 2; i++) {
      const [r, other] = i % 2 ? [sam, kim] : [kim, sam];
      await tick(r, 0);
      await r.note(key, id(r, 0), `n${i}`);
      await other.startOver(key);
      await new Promise((done) => setTimeout(done, 3));
    }
    expect(one(sam).earlier.map((r) => r.notes[0]?.text)).toEqual(["n6", "n5", "n4", "n3", "n2"]);
    await tick(kim, 1);
    expect(held()).toHaveLength(RUNS_KEPT);
  });

  it("is its runbook's: the author takes one off or puts it back, and all go with the runbook and come back with it", async () => {
    const sam = await join(SAM), kim = await join(KIM), vic = await join(LEE, "viewer");
    const { key } = await sam.shareRunbook(QUEUE);
    await tick(kim, 0);
    await kim.note(key, id(kim, 0), "secret plan");
    await kim.startOver(key);
    await kim.forget(key, "");
    expect(one(vic).earlier).toHaveLength(1);
    const back = await sam.forget(key, "");
    expect([one(vic).earlier, held()]).toEqual([[], []]);
    await back();
    expect(one(vic).earlier).toMatchObject([{ by: "Sam", people: [{ by: "Kim" }] }]);
    await sam.note(key, id(sam, 1), "mine");
    const note = noteKey(key, id(sam, 1), SAM.id);
    const again = await sam.stop(key);
    expect([...net.entries].filter(([k, e]) => /^[hb]~/.test(k) && "value" in e)).toEqual([]);
    expect(net.entries.get(note)).toMatchObject({ tomb: true });
    await again();
    expect(one(vic)).toMatchObject({ earlier: [{ done: 1 }], steps: [{}, { notes: [{ text: "mine" }] }, {}] });
    await expect(vic.note(key, id(vic, 0), "x")).rejects.toThrow("not add to it");
  });

  it("leaves nothing that teammates wrote on a runbook once it is taken back and Undo is over", async () => {
    const sam = await join(SAM), kim = await join(KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    const { key: other } = await kim.shareRunbook({ ...QUEUE, title: "Kim's" });
    const about = (k: string) => [...net.entries].filter(([id, e]) => id.includes(`~${k.split("~")[1]}~`) && "value" in e).map(([id]) => id[0]).sort();
    await kim.tick(key, sam.runbooks().find((b) => b.key === key)?.steps[0]?.id ?? "", true);
    await kim.note(key, sam.runbooks().find((b) => b.key === key)?.steps[0]?.id ?? "", "used port 8081");
    await sam.tick(other, kim.runbooks().find((b) => b.key === other)?.steps[0]?.id ?? "", true);
    vi.useFakeTimers();
    const undo = await sam.stop(key);
    // Undo still has it whole, with the words of whoever wrote them.
    await vi.advanceTimersByTimeAsync(UNDO_MS - 1);
    expect(about(key)).toEqual(["n", "t"]);
    await undo();
    expect(kim.runbooks().find((b) => b.key === key)?.steps[0]).toMatchObject({ ticks: [{ by: "You" }], notes: [{ by: "You", text: "used port 8081" }] });
    await vi.advanceTimersByTimeAsync(UNDO_MS + 1);
    expect(about(key)).toEqual(["b", "n", "t"]);
    await sam.stop(key);
    await vi.advanceTimersByTimeAsync(UNDO_MS + 1);
    expect(about(key)).toEqual([]);
    expect(about(other)).toEqual(["b", "t"]);
  });

  it("clears a teammate's suggestion with the command it was for, also when Terminal closes before the minute is over", async () => {
    const sam = await join(SAM), kim = await join(KIM);
    await sam.share({ command: "make", output: "", left: 0, run: null, note: "" });
    const at = sam.list()[0]?.key ?? "";
    await kim.suggest(at, { command: "make all", note: "" });
    await sam.stop(at);
    expect([...net.entries].filter(([, e]) => "value" in e)).toHaveLength(1);
    sam.close();
    await vi.waitFor(() => expect([...net.entries].filter(([, e]) => "value" in e)).toEqual([]));
  });

  it("goes by who wrote it, and starting over stays whole when the room is full", async () => {
    const sam = await join(SAM), lee = await raw(LEE);
    const { key } = await sam.shareRunbook(QUEUE);
    await tick(sam, 0);
    await lee.update(recordKey(key, "a".repeat(16), SAM.id), record());
    expect(one(sam).earlier).toEqual([]);
    await lee.update(recordKey(key, "a".repeat(16), LEE.id), { ...record(), by: "Lee" });
    expect(one(sam).earlier).toMatchObject([{ by: "Lee", people: [{ by: "Kim" }] }]);
    net.fill(true);
    await expect(sam.startOver(key)).rejects.toThrow("There is no room left");
    expect(one(sam)).toMatchObject({ done: 1, run: "" });
  });

  it("waits with the ticks of someone who is offline, and is kept once they are sent", async () => {
    const sam = await join(SAM), kim = await join(KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    net.offline(true);
    await tick(kim, 0, 1, 2);
    expect(await kim.note(key, id(kim, 0), "from the train")).toBe(true);
    expect(one(kim).steps[0]?.notes).toMatchObject([{ waiting: true }]);
    expect(held()).toEqual([]);
    net.offline(false);
    await vi.waitFor(() => expect(one(sam)).toMatchObject({ done: 3, steps: [{ notes: [{ by: "Kim", waiting: false }] }, {}, {}] }));
    await vi.waitFor(() => expect(held()).toEqual([recordKey(key, "", KIM.id)]));
    expect(net.entries.has(tickKey(key, id(sam, 0), KIM.id))).toBe(true);
  });
});
