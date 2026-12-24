// A team runbook: its rules, and several people on one in the room of a workspace.
import { afterEach, describe, expect, it, vi } from "vitest";
import { COVERED } from "../src/commandShare";
import { MY_BOOKS_MOST, type TeamRunbook } from "../src/runbookRoom";
import { STEPS_MAX, bookId, bookProblem, coverBook, newStep, readMark, readRunbook, secretsInBook, startKey, tickKey } from "../src/runbook";
import { openShareRoom, type ShareRoom } from "../src/shareRoom";
import { device, portal, teamScope } from "./teamNet";

const SAM = { id: "usr_sam", name: "Sam" }, KIM = { id: "usr_kim", name: "Kim" }, LEE = { id: "usr_lee", name: "Lee" };
const step = (text: string, command = "") => ({ ...newStep(), text, command });
const QUEUE = { title: "Restart the staging queue", steps: [step("Stop the worker", "systemctl stop queue"), step("Tell the channel"), step("Start it again", "systemctl start queue")] };
const opened: { close(): void }[] = [];
const join = async (net: ReturnType<typeof portal>, who: typeof SAM, role: "member" | "viewer" = "member") => {
  const room = await openShareRoom(device(teamScope(role, who), net).collab);
  if (!room) throw new Error("no room");
  opened.push(room);
  await vi.waitFor(() => expect(room.status).toBe("live"));
  return room;
};
const raw = async (net: ReturnType<typeof portal>, who: typeof SAM) => { const r = await device(teamScope("member", who), net).collab.room("shared-commands", { scope: "team" }); opened.push(r); return r; };
const one = (r: ShareRoom): TeamRunbook => { const b = r.runbooks()[0]; if (!b) throw new Error("no runbook"); return b; };
const id = (r: ShareRoom, n: number) => one(r).steps[n]?.id ?? "";
const who = (r: ShareRoom) => one(r).steps.map((s) => s.ticks.map((t) => t.by).join("+"));
afterEach(() => { for (const r of opened.splice(0)) r.close(); });

describe("what may go", () => {
  it("needs a name, words for each step, and one line for a command", () => {
    expect(bookProblem({ title: " ", steps: [step("x")] })).toBe("Give it a name first.");
    expect(bookProblem({ title: "x".repeat(61), steps: [step("x")] })).toContain("Keep the name under 60");
    expect(bookProblem({ title: "A", steps: [step(""), step(" ")] })).toBe("Write at least one step.");
    expect(bookProblem({ title: "A", steps: [step("x"), step("", "ls")] })).toBe("Say in a few words what step 2 does.");
    expect(bookProblem({ title: "A", steps: [step("x", "cd x\nrm -rf y")] })).toContain("Step 1: Keep it to one line");
    expect(bookProblem({ title: "A", steps: [step("x", "y".repeat(1001))] })).toContain("under 1,000 characters");
    expect(bookProblem({ title: "A", steps: Array.from({ length: STEPS_MAX }, () => step("\u0ba4".repeat(300), "\u0ba4".repeat(1000))) })).toContain("too long to share");
    expect(bookProblem({ title: "A", steps: [step("x", "ls\n"), step("")] })).toBeNull();
  });

  it("finds a secret in the name, the words and the commands, and covers each", () => {
    const d = { title: "API_KEY=abcdef0123456789abcd", steps: [step("Use PASSWORD=hunter22 here", "deploy --token abc123def456 {{env}}")] };
    expect(secretsInBook(d)).toBe(3);
    const covered = coverBook(d);
    expect(JSON.stringify(covered)).not.toMatch(/abcdef|hunter22|abc123/);
    expect(covered.steps[0]?.command).toBe("deploy --token {{secret}} {{env}}");
    expect(secretsInBook(covered)).toBe(0);
  });
});

describe("what comes in", () => {
  const good = { v: 1, kind: "runbook", by: "Kim", at: 5, title: "A", steps: [{ id: "a".repeat(8), text: "Do it", command: "make" }] };
  it("is read for secrets as it goes, with the lines of a step put together", () => {
    const pasted = { title: "a", steps: [{ id: "aaaaaaaa", text: "Log in, password:\nhunter22abc", command: "" }] };
    expect(secretsInBook(pasted)).toBe(1);
    expect(coverBook(pasted).steps[0]?.text).toBe(`Log in, password: ${COVERED}`);
  });

  it("is cleaned of what cannot be seen", () => {
    const b = readRunbook({ ...good, title: "A\u202e\nb", steps: [{ id: "a".repeat(8), text: "Do\u200b\n it\u0007", command: "ls\t-la\u001b[A\u202e\r\n" }], extra: 1 });
    expect(b).toEqual({ ...good, title: "A b", steps: [{ id: "a".repeat(8), text: "Do it", command: "ls -la[A" }] });
  });
  it("is nothing when Terminal could not have written it", () => {
    const s = good.steps[0];
    for (const bad of [null, [], { ...good, v: 2 }, { ...good, kind: "stream" }, { ...good, title: "\u200b" }, { ...good, steps: {} }, { ...good, steps: [] }, { ...good, steps: [null] }, { ...good, steps: [s, s] }, { ...good, steps: [{ ...s, id: "__proto__" }] },
      { ...good, steps: [{ ...s, command: "true\nrm -rf /" }] }, { ...good, steps: [{ ...s, command: "true\u2028rm" }] }, { ...good, steps: [{ ...s, command: 1 }] }, { ...good, steps: [{ ...s, text: "" }] }, { ...good, steps: Array.from({ length: 21 }, (_, i) => ({ ...s, id: `aaaaaa${String(i).padStart(2, "0")}` })) }]) expect(readRunbook(bad)).toBeNull();
    for (const bad of [null, { v: 1, kind: "start", run: "" }, { v: 1, kind: "tick", run: 1 }, { v: 1, kind: "tick", run: "../" }]) expect(readMark(bad)).toBeNull();
  });
});

describe("in the room", () => {
  it("shows a teammate the steps, and everyone who ticked which", async () => {
    const net = portal(), sam = await join(net, SAM), kim = await join(net, KIM);
    await sam.shareRunbook({ ...QUEUE, folder: "/home/sam" } as typeof QUEUE);
    const op = net.sent[0];
    if (op?.op !== "set") throw new Error("not a set");
    expect(Object.keys(op.value as object).sort()).toEqual(["at", "by", "kind", "steps", "title", "v"]);
    expect(one(kim)).toMatchObject({ by: "Sam", mine: false, title: QUEUE.title, done: 0, started: null, steps: QUEUE.steps.map(({ text, command }) => ({ text, command, ticks: [] })) });
    // Both tick the same step at once: two entries, and each takes off only their own.
    await Promise.all([sam.tick(one(sam).key, id(sam, 0), true), kim.tick(one(kim).key, id(kim, 0), true), kim.tick(one(kim).key, id(kim, 1), true)]);
    expect(one(sam).done).toBe(2);
    expect(one(sam).steps[0]?.ticks.map((t) => t.by).sort()).toEqual(["Kim", "You"]);
    await kim.tick(one(kim).key, id(kim, 0), false);
    expect(who(kim)).toEqual(["Sam", "You", ""]);
    expect(one(kim).steps[0]?.ticks[0]?.at).toBeGreaterThan(0);
  });

  it("starts over for everyone, takes that back, and does not count a tick from before", async () => {
    const net = portal(), sam = await join(net, SAM), kim = await join(net, KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    await kim.tick(key, id(kim, 0), true);
    const undo = await sam.startOver(key);
    expect(one(kim)).toMatchObject({ done: 0, started: { by: "Sam" } });
    await undo();
    expect(who(kim)).toEqual(["You", "", ""]);
    await sam.startOver(key);
    // Kim ticks another step; her old one goes from the room with it.
    await kim.tick(key, id(kim, 1), true);
    expect(who(sam)).toEqual(["", "Kim", ""]);
    expect([...net.entries].filter(([k, e]) => k.startsWith("t~") && "value" in e)).toHaveLength(1);
    // Undo does nothing once somebody else has started over.
    const late = await sam.startOver(key);
    await kim.startOver(key);
    await late();
    expect(one(sam)).toMatchObject({ done: 0, started: { by: "Kim" } });
  });

  it("does not count a tick that waited while the others started over", async () => {
    const net = portal(), sam = await join(net, SAM), kim = await join(net, KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    net.offline(true);
    await kim.tick(key, id(kim, 0), true);
    expect(one(kim).steps[0]?.ticks).toMatchObject([{ by: "You", waiting: true }]);
    await sam.startOver(key);
    net.offline(false);
    await vi.waitFor(() => expect(one(kim).started).toMatchObject({ by: "Sam", waiting: false }));
    expect(who(sam)).toEqual(["", "", ""]);
    expect(who(kim)).toEqual(["", "", ""]);
  });

  it("keeps the ticks of steps that stay as they were when its author changes it", async () => {
    const net = portal(), sam = await join(net, SAM), kim = await join(net, KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    await kim.tick(key, id(kim, 0), true);
    await kim.tick(key, id(kim, 2), true);
    const at = one(sam).at, [a, b, c] = one(sam).steps;
    if (!a || !b || !c) throw new Error("steps");
    await sam.shareRunbook({ title: "Queue", steps: [b, a, { ...c, command: "systemctl start --now queue" }] }, key);
    expect(one(kim)).toMatchObject({ title: "Queue", at, done: 1 });
    expect(who(kim)).toEqual(["", "You", ""]);
    // The runbook goes; Kim's marks go with her next tick, and nobody else's do.
    await sam.stop(key);
    expect(kim.runbooks()).toEqual([]);
    const next = await sam.shareRunbook(QUEUE);
    await kim.tick(next.key, id(kim, 0), true);
    expect([...net.entries].filter(([k, e]) => k.startsWith("t~") && "value" in e).map(([k]) => k)).toEqual([tickKey(next.key, id(kim, 0), KIM.id)]);
  });

  it("goes by who wrote an entry, never by what stands in it", async () => {
    const net = portal(), sam = await join(net, SAM), lee = await raw(net, LEE);
    const { key } = await sam.shareRunbook(QUEUE);
    const value = net.entries.get(key), tick = { v: 1, kind: "tick", by: "Sam", at: 1, run: "" };
    if (!value || !("value" in value)) throw new Error("nothing there");
    await lee.update(`b~${"c".repeat(16)}~${SAM.id}`, value.value);
    await lee.update(tickKey(key, id(sam, 0), SAM.id), tick);
    await lee.update(startKey(key, SAM.id), { ...tick, kind: "start", run: "d".repeat(16) });
    await lee.update(tickKey(key, "e".repeat(16), LEE.id), tick); // no such step
    expect(sam.runbooks()).toHaveLength(1);
    expect(one(sam)).toMatchObject({ done: 0, started: null });
    await lee.update(tickKey(key, id(sam, 0), LEE.id), { ...tick, by: "You" });
    expect(who(sam)).toEqual(["A teammate", "", ""]);
    for (let i = 0; i < MY_BOOKS_MOST + 5; i++) await lee.update(`b~${String(i).padStart(16, "0")}~${LEE.id}`, value.value);
    expect(sam.runbooks()).toHaveLength(MY_BOOKS_MOST + 1);
    expect(bookId(key)).toMatch(/^[a-z0-9]{16}$/);
  });

  it("is a viewer's to read and not to tick", async () => {
    const net = portal(), sam = await join(net, SAM), vic = await join(net, LEE, "viewer");
    const { key } = await sam.shareRunbook(QUEUE);
    await expect(vic.tick(key, id(vic, 0), true)).rejects.toThrow("You can read what is shared here, but not add to it");
    await expect(vic.startOver(key)).rejects.toThrow("not add to it");
    expect(net.sent).toHaveLength(1);
  });
});
