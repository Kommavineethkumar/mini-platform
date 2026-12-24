// Who a message or a task is for: the people a name fits, what is kept of the one who was picked, and on whose screen it is "For you".
import { describe, expect, it } from "vitest";
import { buildDraft, buildPreview, draftAgain, handoffContent, looksSensitive, renameTerm, setProject, setTaskFor, termSensitive, type Draft } from "../src/core/debrief";
import { inOrder } from "../src/core/listenNew";
import { calledIn, fitting, peopleMet, readPeople, type Person } from "../src/core/people";
import { isForMe, readHandoffs, stillOpen, type RoomEntry } from "../src/core/teamHandoff";
import { readTeamMessages } from "../src/core/teamSay";
import { shareProblem } from "../src/core/teamWords";
import { askPeople } from "../src/session/people";
import { teamProject } from "../src/session/debrief";
import { openSayTeam, type Unsent } from "../src/session/sayTeam";
import { portal, scopeOf } from "./teamRoom";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const entry = (id: string, value: unknown, seq = 1): RoomEntry => ({ id, by: id.split("~")[id.startsWith("t~") || id.startsWith("h~") ? 1 : 3] ?? "", value, seq, at: seq * 1000, pending: false }) as RoomEntry;
const PEOPLE: Person[] = [{ id: "usr_a", name: "Priya Nair" }, { id: "usr_b", name: "Sam Lee", email: "sam.lee@example.com" }, { id: "usr_c", name: "Sam Lee", email: "sam2@example.com" }, { id: "usr_d", name: "Zoë-Ann Park" }, { id: "usr_e", name: "Sam" }];
const names = (typed: string) => fitting(typed, PEOPLE).map((p) => p.id);

describe("the people a name fits", () => {
  it("is one, several or nobody, by the start of any part of the name, who is called exactly that first", () => {
    expect([names("priya"), names("Nair"), names("ann"), names("Zoe\u0308")]).toEqual([["usr_a"], ["usr_a"], ["usr_d"], ["usr_d"]]);
    expect(names("sam")).toEqual(["usr_e", "usr_b", "usr_c"]); expect(names("Sam Lee")).toEqual(["usr_b", "usr_c"]);
    expect([names("riya"), names("Pryia")]).toEqual([[], []]); expect(names("  ")).toHaveLength(5);
    expect(PEOPLE.map((p) => calledIn(p, PEOPLE))).toEqual(["Priya Nair", "Sam Lee (sam.lee@example.com)", "Sam Lee (sam2@example.com)", "Zoë-Ann Park", "Sam"]);
  });

  it("comes from Board's list, cleaned, and only when that is a list of this place", async () => {
    const people = [{ id: "user:usr_kim", name: "Kim\u202e\nLee" }, { id: "usr_sam", name: "Sam", email: "sam@example.com" }, { id: "usr_sam", name: "Sam", email: "sam@example.com" }, { id: "a~b", name: "Forged" }, { id: "usr_x", name: " " }, null, 7];
    expect(readPeople({ people }, "usr_sam")).toEqual([{ id: "usr_kim", name: "Kim Lee" }, { id: "usr_sam", name: "Sam", email: "sam@example.com" }]);
    expect([readPeople({ people }, "usr_other"), readPeople(null, "usr_sam"), readPeople({ people: "all" }, "usr_sam")]).toEqual([null, null, null]);
    const mini = (list: unknown, r: unknown) => ({ actions: { list: async () => list }, invoke: async () => { if (r instanceof Error) throw r; return r; } }) as never;
    const board = [{ id: "teamboard.project.people.v1" }], ok = { status: "ok", output: { people } };
    expect(await askPeople(mini(board, ok), "usr_sam")).toHaveLength(2);
    for (const m of [mini([], ok), mini(null, ok), mini(board, { status: "denied" }), mini(board, new Error("gone"))]) expect(await askPeople(m, "usr_sam")).toBeNull();
  });

  it("without Board is who wrote here, each once, and this person", () => {
    const messages = readTeamMessages([entry("t~usr_kim~a", { v: 1, by: "Kim", text: "Hi" }), entry("r~usr_kim~a~usr_lee", { v: 1, by: "Lee", text: "Yes" }, 2), entry("t~usr_kim~b", { v: 1, by: "Kim", text: "Again" }, 3)], { id: "usr_sam", name: "Sam" }, 0);
    const handoffs = readHandoffs([entry("h~usr_ada~k", { v: 1, by: "Ada", title: "Notes", summary: ["x"], questions: [], tasks: [] })], "usr_sam", 0);
    expect(peopleMet(messages, handoffs, { id: "usr_sam", name: "Sam" })).toEqual([{ id: "usr_ada", name: "Ada" }, { id: "usr_kim", name: "Kim" }, { id: "usr_lee", name: "Lee" }, { id: "usr_sam", name: "Sam" }]);
  });
});

describe("for you", () => {
  it("goes by who was picked, and by the name where nobody was", () => {
    const at = (id: string, m: object) => readTeamMessages([entry("t~usr_kim~a", { v: 1, by: "Kim", text: "Hi", ...m })], { id, name: "Sam" }, 0)[0];
    // Two are called Sam: the one who was picked has it, and what an older Voice wrote is for both, as before.
    expect([at("usr_sam", { to: "Sam", toId: "usr_sam" }), at("usr_sam2", { to: "Sam", toId: "usr_sam" })].map((m) => [m?.forMe, m?.to])).toEqual([[true, "Sam"], [false, "Sam"]]);
    expect([at("usr_sam", { to: "Sam" }), at("usr_sam2", { to: "sam" })].map((m) => m?.forMe)).toEqual([true, true]);
    // Something that is no id counts for nothing, and an id with no name beside it is for nobody.
    expect(at("usr_sam", { to: "Sam", toId: { id: "usr_kim" } })?.forMe).toBe(true); expect(at("usr_sam", { to: "Sam", toId: "a~b" })?.forMe).toBe(true); expect(at("usr_sam", { toId: "usr_sam" })).toMatchObject({ forMe: false, to: "" });
    expect(isForMe("", undefined, "usr_sam", "")).toBe(false);
  });

  it("holds for a handoff's tasks, in what is still open too, and those are read before the rest", () => {
    const tasks = [{ id: "t1", text: "One", for: "Sam", forId: "usr_sam" }, { id: "t2", text: "Two", for: "Sam", forId: "usr_sam2" }, { id: "t3", text: "Three", for: "Sam" }, { id: "t4", text: "Four" }];
    const read = (id: string, key = "h~usr_kim~k") => readHandoffs([entry(key, { v: 1, by: "Kim", title: "Notes", summary: [], questions: [], tasks })], id, 0, "Sam");
    expect(read("usr_sam")[0]?.tasks.map((t) => t.forMe)).toEqual([true, false, true, false]);
    expect(stillOpen(read("usr_sam"))).toMatchObject({ points: [{ why: "forMe", text: "One" }, { why: "forMe", text: "Three" }, { why: "free", text: "Four" }], others: 1 });
    const mine = must(read("usr_sam")[0]), other = { ...mine, key: "h~x", at: 0, tasks: mine.tasks.map((t) => ({ ...t, forMe: false })) };
    const [plain, forMe] = readTeamMessages([entry("t~usr_kim~a", { v: 1, by: "Kim", text: "Hi" }, 5), entry("t~usr_kim~b", { v: 1, by: "Kim", text: "You", to: "Sam", toId: "usr_sam" }, 4)], { id: "usr_sam", name: "Sam" }, 0);
    expect(inOrder([must(plain), must(forMe)], [other, mine])).toEqual(["t~usr_kim~b", "h~usr_kim~k", "t~usr_kim~a", "h~x"]);
  });

  it("goes to the room as the name with the id beside it, comes back with both when it is refused, and a picked person may be called an address", async () => {
    const net = portal(), sam = must(await openSayTeam(net.collab(scopeOf("Sam")))), kim = must(await openSayTeam(net.collab(scopeOf("Kim"))));
    await sam.send("a", { text: "Hi", to: "kim@example.com", toId: "usr_kim" });
    expect([...net.rows.values()][0]?.value).toEqual({ v: 1, by: "Sam", text: "Hi", to: "kim@example.com", toId: "usr_kim" }); expect(kim.list()[0]?.forMe).toBe(true);
    await expect(sam.send("b", { text: "Hi", to: "kim@example.com" })).rejects.toThrow("secret");
    const back: Unsent[] = []; sam.onUnsent((u) => back.push(u));
    net.connect(false); await sam.send("c", { text: "Later", to: "Kim", toId: "usr_kim" }); net.refuse = "too_large"; net.connect(true);
    await new Promise((r) => setTimeout(r, 20)); expect(back).toEqual([{ text: "Later", to: "Kim", toId: "usr_kim" }]);
    sam.close(); kim.close();
  });
});

describe("a draft's task", () => {
  const DESIGN = teamProject({ key: "w:a/o/1", name: "Design" }), SALES = teamProject({ key: "w:a/o/2", name: "Sales" });
  const draft = (): Draft => setProject(buildDraft({ id: "d", transcript: "Priya will write the runbook.", today: "2026-12-24" }), DESIGN, []);
  const task = (d: Draft) => handoffContent(d).tasks[0];
  it("keeps who was picked until the name is written over or the draft goes to another workspace", () => {
    const d = setTaskFor(draft(), "t1", "Priya Nair", "usr_a");
    expect(task(d)).toMatchObject({ for: "Priya Nair", forId: "usr_a" }); expect(task(renameTerm(d, "Priya", "Pia"))).toMatchObject({ for: "Priya Nair", forId: "usr_a" });
    expect(task(draftAgain("e", handoffContent(d)))).toMatchObject({ for: "Priya Nair", forId: "usr_a" });
    expect(task(setTaskFor(d, "t1", "Priya N"))).toEqual({ id: "t1", text: "Priya will write the runbook", for: "Priya N" });
    expect(task(setProject(d, SALES, []))).toEqual({ id: "t1", text: "Priya will write the runbook", for: "Priya Nair" });
    // The person approves who it is for, so another person of that name is another preview.
    expect(buildPreview(d)?.digest).not.toBe(buildPreview(setTaskFor(d, "t1", "Priya Nair", "usr_z"))?.digest);
    expect(buildPreview(setTaskFor(d, "t1", "priya@example.com", "usr_a"))?.blocked).toEqual([]);
  });
});

it("a word to share is checked for secrets, while a term that only names one may go", () => {
  for (const [from, to] of [["A P I key", "API key"], ["tolkien", "token"], ["Pria", "Priya"]] as const) expect([to, shareProblem({ from, to })]).toEqual([to, null]);
  const secret = "sk-abcdefgh12345678"; expect(shareProblem({ from: "skabcdefgh12345678", to: secret })).not.toBeNull();
  expect([termSensitive("API key"), looksSensitive("API key"), termSensitive("password hunter2"), termSensitive("ghp_abcdefgh1234"), termSensitive("98765 43210")]).toEqual([false, true, true, true, true]);
});
