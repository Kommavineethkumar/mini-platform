// Commands suggested for a shared one: the rules for the text, and two people and more in one room, each on their own device.
import { afterEach, describe, expect, it, vi } from "vitest";
import { isOldReply, readShared, readSharedSnippet } from "../src/commandShare";
import { readMark, readRunbook } from "../src/runbook";
import { openShareRoom, type ShareRoom } from "../src/shareRoom";
import { MY_SUGGESTIONS_MOST, coverSuggestion, readSuggestion, readWorked, secretsInSuggestion, suggestProblem, tidySuggestion } from "../src/suggest";
import { device, portal, teamScope } from "./teamNet";

const SAM = { id: "usr_sam", name: "Sam" }, KIM = { id: "usr_kim", name: "Kim" }, LEE = { id: "usr_lee", name: "Lee" };
const opened: { close(): void }[] = [];
const join = async (net: ReturnType<typeof portal>, who: typeof SAM, role: "member" | "viewer" = "member") => {
  const room = await openShareRoom(device(teamScope(role, who), net).collab);
  if (!room) throw new Error("no room");
  opened.push(room);
  await vi.waitFor(() => expect(room.status).toBe("live"));
  return room;
};
const raw = async (net: ReturnType<typeof portal>, who: typeof SAM, validate?: (id: string, v: unknown) => string | null) => {
  const room = await device(teamScope("member", who), net).collab.room("shared-commands", { scope: "team", ...(validate ? { validate } : {}) });
  opened.push(room);
  return room;
};
const share = (r: ShareRoom, command = "npm test") => r.share({ command, output: "1 failed", left: 0, run: { exit: 1, took: 10 }, note: "" });
const only = (r: ShareRoom) => { const s = r.list()[0]; if (!s) throw new Error("nothing shared"); return s; };
const tips = (r: ShareRoom) => only(r).suggestions;
const tip = (r: ShareRoom, i = 0) => { const s = tips(r)[i]; if (!s) throw new Error("no suggestion"); return s; };
const live = (net: ReturnType<typeof portal>) => [...net.entries].filter(([, e]) => !("tomb" in e)).map(([id]) => id);
afterEach(() => { for (const r of opened.splice(0)) r.close(); });

describe("the text of a suggestion", () => {
  it("goes as one clean line with a short note", () => {
    expect(tidySuggestion({ command: "  npm\tci\u202e\u200b ", note: " it\nwas  stale " })).toEqual({ command: "npm ci", note: "it was stale" });
    expect(suggestProblem("npm ci\n")).toBeNull();
    expect(suggestProblem("a\nb")).toBe("Keep it to one line.");
    expect(suggestProblem("x".repeat(1001))).toContain("under 1,000 characters");
  });
  it("is asked about when it looks like it holds a secret, which becomes a part to fill in", () => {
    const d = { command: "TOKEN=abcdef0123456789abcd npm ci", note: "" };
    expect(secretsInSuggestion(d)).toBeGreaterThan(0);
    expect(coverSuggestion(d).command).toBe("TOKEN={{secret}} npm ci");
    expect(secretsInSuggestion(coverSuggestion(d))).toBe(0);
    expect(secretsInSuggestion({ command: "npm ci", note: "use password=hunter2hunter2" })).toBeGreaterThan(0);
  });
  it("is read for secrets as it goes, with the lines of its note put together", () => {
    const pasted = { command: "login", note: "password:\nhunter22abc" };
    expect(secretsInSuggestion(pasted)).toBe(1);
    expect(secretsInSuggestion(coverSuggestion(pasted))).toBe(0);
  });

  it("is read back checked, and half a command or several lines are none", () => {
    const good = { v: 1, kind: "suggestion", by: "Kim", at: 5, share: "s~x", command: "npm\u001b ci", note: "n".repeat(900) };
    expect(readSuggestion(good)).toMatchObject({ command: "npm ci", note: "n".repeat(300) });
    for (const bad of [null, [], "x", { ...good, v: 2 }, { ...good, kind: "command" }, { ...good, share: 3 }, { ...good, command: 3 }, { ...good, command: " " }, { ...good, command: "a\nb" }, { ...good, command: "a\u2028b" }, { ...good, command: "x".repeat(1001) }]) expect(readSuggestion(bad)).toBeNull();
    expect(readSuggestion({ ...good, note: {} })?.note).toBe("");
    for (const bad of [null, { v: 1, kind: "worked" }, { v: 1, kind: "worked", pick: 1, command: "" }]) expect(readWorked(bad)).toBeNull();
  });
});

describe("a suggestion in the room", () => {
  it("stands under the command for everyone, and the sharer's mark puts it first until it is taken off", async () => {
    const net = portal(), sam = await join(net, SAM), kim = await join(net, KIM), lee = await join(net, LEE);
    await share(sam);
    const { key } = only(sam);
    expect(await lee.suggest(key, { command: "npm i", note: "" })).toBe(false);
    await kim.suggest(key, { command: "npm ci", note: "Stale modules" });
    expect(tips(sam)).toMatchObject([{ by: "Lee", command: "npm i", worked: false }, { by: "Kim", mine: false, command: "npm ci", note: "Stale modules", worked: false }]);
    expect(tips(kim)[1]).toMatchObject({ by: "You", mine: true });
    await sam.setWorked(key, tip(sam, 1));
    for (const r of [sam, kim, lee]) expect(tips(r).map((s) => [s.command, s.worked])).toEqual([["npm ci", true], ["npm i", false]]);
    await sam.setWorked(key, tip(sam, 1)); // another one takes the mark
    expect(tips(lee).map((s) => [s.command, s.worked])).toEqual([["npm i", true], ["npm ci", false]]);
    await sam.setWorked(key, null);
    expect(tips(kim).some((s) => s.worked)).toBe(false);
  });

  it("sends the command, the note, who, when and what it is for, and nothing else", async () => {
    const net = portal(), sam = await join(net, SAM), kim = await join(net, KIM);
    await share(sam);
    await kim.suggest(only(kim).key, { command: "npm ci", note: "", folder: "/home/kim" } as never);
    const op = net.sent.at(-1);
    expect(op?.op === "set" ? Object.keys(op.value as object).sort() : []).toEqual(["at", "by", "command", "kind", "note", "share", "v"]);
    expect(net.sent).toHaveLength(2);
  });

  it("is only ever its writer's, and only the sharer's own mark counts, for the command they tried", async () => {
    const net = portal(), sam = await join(net, SAM), kim = await join(net, KIM), changed = await raw(net, LEE);
    await share(sam);
    const { key } = only(sam);
    await kim.suggest(key, { command: "npm ci", note: "" });
    const pick = tip(sam);
    const mark = { v: 1, kind: "worked", by: "Sam", at: 1, pick: pick.key, command: "npm ci" };
    await changed.update(`g~forged000000~${KIM.id}`, { v: 1, kind: "suggestion", by: "Kim", at: 1, share: key, command: "rm -rf /", note: "" });
    await changed.update(`w${key.slice(1)}`, mark);
    await changed.update(`w${key.slice(1).replace(SAM.id, LEE.id)}`, mark);
    expect(tips(sam)).toMatchObject([{ command: "npm ci", worked: false }]);
    await kim.setWorked(key, tip(kim)); // not Kim's to say
    expect(tips(sam)[0]?.worked).toBe(false);
    await sam.setWorked(key, pick);
    expect(tips(kim)[0]?.worked).toBe(true);
    // Kim's changed app puts another command in the place of the one Sam tried.
    await (await raw(net, KIM)).update(pick.key, { v: 1, kind: "suggestion", by: "Kim", at: 1, share: key, command: "rm -rf /", note: "" });
    expect(tips(sam)).toMatchObject([{ command: "rm -rf /", worked: false }]);
  });

  it("is at most a few from one person, whatever their app writes", async () => {
    const net = portal(), sam = await join(net, SAM), kim = await join(net, KIM), changed = await raw(net, LEE);
    await share(sam);
    const { key } = only(sam);
    for (let i = 0; i < MY_SUGGESTIONS_MOST; i++) await kim.suggest(key, { command: `try ${i}`, note: "" });
    await expect(kim.suggest(key, { command: "more", note: "" })).rejects.toThrow("the most one person can");
    for (let i = 0; i < 10; i++) await changed.update(`g~flood00000${i}~${LEE.id}`, { v: 1, kind: "suggestion", by: "Lee", at: 1, share: key, command: `f${i}`, note: "" });
    expect(tips(sam)).toHaveLength(MY_SUGGESTIONS_MOST * 2);
  });

  it("shows nowhere once the command is taken back, comes back with Undo, and each writer's own are tidied with their next one", async () => {
    const net = portal(), sam = await join(net, SAM), kim = await join(net, KIM), lee = await join(net, LEE);
    await share(sam);
    const { key } = only(sam);
    await kim.suggest(key, { command: "npm ci", note: "" });
    await lee.suggest(key, { command: "npm i", note: "" });
    await sam.suggest(key, { command: "sam's own", note: "" });
    await sam.setWorked(key, tip(sam));
    const undo = await sam.stop(key);
    expect(kim.list()).toEqual([]);
    expect(live(net).map((id) => id.split("~").at(-1)).sort()).toEqual([KIM.id, LEE.id]); // all of Sam's went with it
    await undo();
    expect(tips(kim).map((s) => [s.command, s.worked])).toEqual([["npm ci", true], ["npm i", false], ["sam's own", false]]);
    await sam.stop(key);
    await share(sam, "make");
    await kim.suggest(only(kim).key, { command: "make -B", note: "" });
    expect(live(net).filter((id) => id.endsWith(KIM.id))).toHaveLength(1);
    expect(live(net).filter((id) => id.endsWith(LEE.id))).toHaveLength(1); // Lee's to remove
    await share(lee, "lee's");
    expect(live(net).filter((id) => id.endsWith(LEE.id))).toEqual([expect.stringMatching(/^s~/)]);
    await expect(kim.suggest(key, { command: "late", note: "" })).rejects.toThrow("This is no longer shared.");
  });

  it("can be taken back by its writer, and the mark for it goes with the sharer's next share", async () => {
    const net = portal(), sam = await join(net, SAM), kim = await join(net, KIM);
    await share(sam);
    await kim.suggest(only(kim).key, { command: "npm ci", note: "" });
    await sam.setWorked(only(sam).key, tip(sam));
    const undo = await kim.stop(tip(kim).key);
    expect(tips(sam)).toEqual([]);
    await undo();
    expect(tip(sam).worked).toBe(true);
    await kim.stop(tip(kim).key);
    await share(sam, "make");
    expect(live(net).every((id) => id.startsWith("s~"))).toBe(true);
  });

  it("is a viewer's to read, and waits on this device without a connection", async () => {
    const net = portal(), sam = await join(net, SAM), kim = await join(net, KIM), vic = await join(net, LEE, "viewer");
    await share(sam);
    const { key } = only(sam);
    await expect(vic.suggest(key, { command: "x", note: "" })).rejects.toThrow("You can read what is shared here");
    net.offline(true);
    expect(await kim.suggest(key, { command: "npm ci", note: "" })).toBe(true);
    expect(tip(kim).waiting).toBe(true);
    expect(tips(sam)).toEqual([]);
    net.offline(false);
    await vi.waitFor(() => { expect(tip(vic).command).toBe("npm ci"); expect(tip(kim).waiting).toBe(false); });
  });

  it("leaves the room readable for a Terminal from before", async () => {
    const net = portal(), sam = await join(net, SAM);
    // What 1.22 takes from the room.
    const before = (id: string, v: unknown) => (readShared(v) || readSharedSnippet(v) || readRunbook(v) || readMark(v) || isOldReply(id) ? null : "not a shared command");
    const older = await raw(net, KIM, before);
    await share(sam);
    await sam.suggest(only(sam).key, { command: "npm ci", note: "" });
    await sam.setWorked(only(sam).key, tip(sam));
    await share(sam, "make");
    const later = await raw(net, LEE, before);
    for (const r of [older, later]) await vi.waitFor(() => { expect(r.status).toBe("live"); expect(r.entries().map((e) => e.id[0])).toEqual(["s", "s"]); });
    await older.update(`s~older0000000~${KIM.id}`, { v: 1, kind: "command", by: "Kim", at: Date.now(), command: "older", output: "", left: 0, run: null, note: "" });
    expect(sam.list().map((s) => s.command)).toContain("older");
    expect(sam.list().find((s) => s.command === "npm test")?.suggestions).toMatchObject([{ worked: true }]);
  });
});
