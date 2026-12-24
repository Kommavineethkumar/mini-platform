// Import and export of tasks: every tool's file as tasks, where each list goes, what is left out and said, damaged and hostile
// files, the way back, and a CSV that comes back as it went out.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { FileRefusal } from "@mini/bring/text";
import worker from "../src/worker";
import type { Brought } from "../src/bringBasket";
import { bytesOf } from "../src/boardParts";
import { BOARD_BYTES, importInto, planOnBoard, takeBack } from "../src/bringBoard";
import { dayOrder, readDay } from "../src/bringDates";
import { boardCsv, joinLabels, splitLabels } from "../src/bringExport";
import { addWords, cardsOf, fromWords, groupsOf, leftWords, lostWords, otherWords, takenBackWords, targetOf, type NewCard, type PlanChoices, type Target } from "../src/bringPlan";
import { readTasks } from "../src/bringRead";
import { guessKind, NOWHERE } from "../src/bringStatus";
import { webAddress } from "../src/bringText";
import { ownersOwn, personalBoard, personalBoardMeta, personalKey, seedState, type KvStore, type PersonalState } from "../src/personal";
import { fileText } from "../src/bringFile";
import { zipFile } from "@mini/bring/zip";
import { linkOf, stored } from "../src/linkedWork";
import { privateKey } from "../src/privateWork";
import { fakePortal } from "./fake-portal";
import { asanaCsv, githubIssues, googleTakeout, jiraCsv, linearCsv, microsoftLists, todoistCsv, trelloBoard } from "./bring-files";

const WS = "local:ws_1", TODAY = "2026-12-24";
const read = (text: unknown, name = "tasks.csv", o: { dayFirst?: boolean; roles?: object } = {}): Brought => readTasks(typeof text === "string" ? text : JSON.stringify(text), name, { today: TODAY, ...o });
const mine: Target = targetOf(personalBoardMeta(WS));
const team = (o: Partial<Target> = {}): Target => ({ ...mine, personal: false, fields: [], columns: [{ id: "a", name: "Backlog" }, { id: "b", name: "Building" }, { id: "c", name: "In progress" }, { id: "d", name: "Shipped" }], doneColumn: "d", ...o });
const empty = (): PersonalState => ({ v: 1, seq: 0, createdAt: 1, tasks: [], comments: [] });
const cards = (b: Brought, c: PlanChoices = {}, t = mine): NewCard[] => cardsOf(b, t, c).cards;
const card = (b: Brought, title: string, c: PlanChoices = {}, t = mine): NewCard => { const x = cards(b, c, t).find((i) => i.title === title); if (!x) throw new Error(`no card ${title}`); return x; };
const add = (s: PersonalState, b: Brought, c: PlanChoices = {}, milestone?: string, now = 1000) => importInto(s, WS, now, { ...cardsOf(b, mine, c), from: fromWords(b), milestone });

describe("files of other tools", () => {
  it("reads a Trello board: lists in their order, checklists, labels, days, links and people as words", () => {
    const b = read(trelloBoard(), "x.json");
    expect([b.tool, b.name, b.lists]).toEqual(["trello", "Trip to Lisbon", ["To Do", "Doing", "Done ✅", "Food places", "Old"]]);
    expect(cards(b).map((c) => [c.title, c.column])).toEqual([["Pack", "todo"], ["Book flights", "todo"], ["Learn some words", "doing"], ["Renew passport", "done"], ["Pastel shop", "done"], ["Tram 28", "todo"]]);
    expect(card(b, "Pack").notes).toBe("Bags\n- [x] Coat\n- [ ] Shoes\n\nPapers\n- [x] Passport");
    const flights = card(b, "Book flights");
    expect(flights).toMatchObject({ due: "2027-03-05", labels: ["Bookings", "red dark"] });
    expect(flights.notes).toBe("Morning if possible\n\n- [ ] Compare prices\n\nFares: https://example.test/fares\nPeople: Ana Diaz, Sam Okoro");
    // a list that is a subject stays as a label, and only then
    expect(card(b, "Tram 28").labels).toEqual(["Food places"]);
    expect(card(b, "Tram 28", { keepNames: false }).labels).toEqual([]);
    expect(leftWords(cardsOf(b, mine, {}).left)).toEqual(["2 are archived."]);
    expect(cards(b, { archived: true })).toHaveLength(8);
    expect(lostWords(b, cards(b))).toEqual(["3 comments", "2 attached files", "the time of day of due dates"]);
    expect(otherWords(b, cards(b))).toContain("Names of people are kept in the notes. Nobody is given a task.");
    expect(addWords(6, b)).toBe("6 tasks to add from “Trip to Lisbon” in Trello.");
  });

  it("reads an Asana CSV: sections, sub-tasks as steps, finished tasks to Done", () => {
    const b = read(asanaCsv, "Site.csv");
    expect([b.tool, b.name, b.lists]).toEqual(["asana", "Site", ["Planning", "In progress"]]);
    const brief = card(b, "Write the brief");
    expect(brief).toMatchObject({ column: "todo", due: "2027-01-15", labels: ["Copy", "Website"], fields: { priority: "high" } });
    expect(brief.notes).toBe("Two pages,\nno more\n\n- [x] Ask Sam (due 2027-01-10)\n- [ ] Read the old one\n  It is long\n\nPeople: Ana Diaz");
    expect(card(b, "Buy the domain")).toMatchObject({ column: "done", fields: { priority: "low" } });
    expect(groupsOf(b, mine, {}).map((g) => [g.name, g.tasks, g.to])).toEqual([["Planning", 1, "todo"], ["Finished tasks", 1, "done"]]);
    expect(b.columnsLeft).toEqual(["Budget"]);
  });

  it("reads a Todoist CSV: sections, labels in the name, indents as steps, and keeps a repeating date in words", () => {
    const b = read(todoistCsv, "Home [2203306141].csv");
    expect(b.tool).toBe("todoist");
    expect(card(b, "Water the plants")).toMatchObject({ column: "todo", due: null, labels: ["home", "weekly jobs"], fields: { priority: "high" }, notes: "Not the cactus\n\nPeople: Sam\nDue: every Monday" });
    expect(card(b, "Plant bulbs")).toMatchObject({ due: "2027-02-01", labels: ["Garden"], fields: { priority: "urgent" }, notes: "- [ ] Buy soil\n  Two bags\n- [ ] Check the shed (@garden, due 5 Feb 2027)" });
    expect(otherWords(b, cards(b))).toContain("1 date is not one day, so it is kept in the notes.");
    expect(lostWords(b, cards(b))).toEqual(["1 comment"]);
  });

  it("reads a Jira CSV: a status goes by its category, labels come from every column", () => {
    const b = read(jiraCsv);
    expect(card(b, "Sign-in fails")).toMatchObject({ column: "doing", due: "2027-01-12", labels: ["login", "mobile"], fields: { priority: "urgent" }, notes: "h2. Steps\n\nJira: WEB-12\nPart of: Accounts\nPeople: Ana Diaz" });
    expect(card(b, "Old page")).toMatchObject({ column: "done", fields: { priority: "low" } });
    expect(lostWords(b, cards(b))).toEqual(["2 comments", "the column Custom field (Story Points)"]);
  });

  it("reads a Linear CSV: a called-off task and an archived one are left out, and said", () => {
    const b = read(linearCsv);
    expect(cards(b).map((c) => [c.title, c.column])).toEqual([["Faster start", "doing"]]);
    expect(card(b, "Faster start")).toMatchObject({ due: "2027-01-20", labels: ["Bug", "Perf"], fields: { priority: "urgent" } });
    expect(leftWords(cardsOf(b, mine, {}).left)).toEqual(["1 is in a list that is left out.", "1 is archived."]);
    expect(cards(b, { archived: true, to: new Map([["Canceled", "done"]]) }).map((c) => c.column)).toEqual(["doing", "done", "todo"]);
  });

  it("reads Google Tasks, Microsoft To Do and GitHub issues", () => {
    const g = read(googleTakeout, "Tasks.json");
    expect(cards(g).map((c) => [c.title, c.column, c.due, c.labels])).toEqual([["Call the bank", "todo", "2027-01-08", ["My Tasks"]], ["Post the letter", "done", null, ["My Tasks"]], ["Rice", "todo", null, ["Shopping"]]]);
    expect(card(g, "Call the bank").notes).toBe("Before 5\n\n- [x] Find the card\n\nhttps://mail.example.test/1");
    const m = read(microsoftLists);
    expect(m.tool).toBe("microsoft");
    expect(card(m, "Send the invoice")).toMatchObject({ due: "2027-01-12", fields: { priority: "high" }, notes: "For May & June\n\n- [x] Check the sum" });
    expect(card(m, "Fix the tap").column).toBe("done");
    const one = read(microsoftLists.slice(0, 1));
    expect([one.name, card(one, "Send the invoice").labels]).toEqual(["Work", []]);
    const h = read(githubIssues);
    expect(cards(h).map((c) => [c.title, c.column, c.labels])).toEqual([["Crash on save", "todo", ["bug"]]]);
    expect(leftWords(cardsOf(h, mine, {}).left)).toEqual(["1 is a pull request.", "1 is in a list that is left out."]);
  });

  it("reads any table, and the person can say which column is which", () => {
    const text = "Nr;Was;Phase;Bis\n1;Fenster putzen;In Arbeit;3.1.2027\n2;Rechnung;Erledigt;\n";
    const b = read(text, "Liste.csv");
    expect(b.table).toMatchObject({ columns: ["Nr", "Was", "Phase", "Bis"], roles: { title: 1, status: -1, due: -1 } });
    expect(cards(b).map((c) => c.column)).toEqual(["todo", "todo"]);
    const said = read(text, "Liste.csv", { roles: { status: 2, due: 3 } });
    expect(cards(said).map((c) => [c.title, c.column, c.due])).toEqual([["Fenster putzen", "doing", "2027-01-03"], ["Rechnung", "done", null]]);
    expect(read(text, "x", { roles: { title: 99, status: 1.5 } }).table?.roles).toMatchObject({ title: 1, status: -1 });
  });

  it("asks about 03/04 only when no date of the file settles it", () => {
    const table = (...dates: string[]) => `Task,Due\n${dates.map((d, i) => `T${i},${d}`).join("\n")}`;
    const unclear = read(table("03/04/2027"));
    expect([unclear.unclearDate, unclear.items[0]?.due]).toEqual(["03/04/2027", "2027-04-03"]);
    expect(read(table("03/04/2027"), "x", { dayFirst: false }).items[0]?.due).toBe("2027-03-04");
    const settled = read(table("03/04/2027", "03/25/2027"));
    expect([settled.unclearDate, settled.items[0]?.due]).toEqual([null, "2027-03-04"]);
    expect(dayOrder(["1/1/2027", "x"])).toEqual({ dayFirst: null, unclear: null });
  });
});

it("reads a day only when it is certain", () => {
  const day = (s: string, moments = false) => readDay(s, { today: TODAY, dayFirst: true, moments })?.day ?? null;
  expect(["2027-02-30", "tomorrow", "every day", "Friday", "13", "", "next week", "0000-01-01", "31/31/2027"].map((s) => day(s))).toEqual(Array(9).fill(null));
  expect(["2027-1-5", "12-Jan-27", "Jan 12, 2027", "Tue Jan 12 2027 10:00:00", "12/01/27 5:00 PM", "2027/01/12", "5 Mar"].map((s) => day(s))).toEqual(["2027-01-05", "2027-01-12", "2027-01-12", "2027-01-12", "2027-01-12", "2027-01-12", "2027-03-05"]);
  const at = new Date(2027, 0, 5, 1, 30);
  expect(day(at.toISOString(), true)).toBe("2027-01-05");
});

it("keeps only addresses that open a page, with no help from a browser", () => {
  const { URL: kept } = globalThis;
  try {
    // The worker has no URL.
    Reflect.deleteProperty(globalThis, "URL");
    expect(["https://example.test/a?b=1#c", "http://10.0.0.1:8080", "HTTPS://X.test"].map(webAddress)).not.toContain(null);
    expect(["javascript:alert(1)", " file:///etc/passwd", "https://", "https://bank.test@evil.test/", "https://a b", "https://a\\b", "data:text/html,x", "//x.test", 'https://x.test/"onload=', ""].map(webAddress)).toEqual(Array(10).fill(null));
  } finally { globalThis.URL = kept; }
});

it("guesses what a list means, and only from words that say it", () => {
  const all = ["Done this week", "🚀 In progress (max 3)", "To do", "1. Backlog", "Waiting for the bank", "Won't do", "En cours", "Terminé"].map(guessKind);
  expect(all).toEqual(["done", "doing", "todo", "todo", "doing", "off", "doing", "done"]);
  expect(["Kitchen", "Live music", "Not done", "Performance review", "", "__proto__", "constructor"].map(guessKind)).toEqual(Array(7).fill(null));
});

it("fits a board with its own columns, fields and a review", () => {
  const b = read(trelloBoard());
  expect(groupsOf(b, team(), {}).map((g) => [g.name, g.to, g.sure])).toEqual([["To Do", "a", true], ["Doing", "c", true], ["Done ✅", "d", true], ["Food places", "a", false], ["Finished tasks", "d", true]]);
  const reviewed = groupsOf(b, team({ reviewed: true }), { to: new Map([["Done ✅", "d"]]) });
  expect(reviewed.filter((g) => g.to === NOWHERE).map((g) => g.name)).toEqual(["Done ✅", "Finished tasks"]);
  const fields = [{ id: "p", name: "Priority", type: "select" as const, options: [{ id: "1", label: "P1", color: "red" }, { id: "2", label: "Low", color: "gray" }] }];
  expect(card(read(asanaCsv), "Write the brief", {}, team({ fields })).fields).toEqual({ p: "1" });
  expect(lostWords(read(asanaCsv), cards(read(asanaCsv), {}, team()))).toContain("priorities, which this board has no place for");
});

describe("damaged and hostile files", () => {
  const refused = (text: string) => { try { read(text); } catch (e) { return e instanceof FileRefusal ? e.message : `threw ${String(e)}`; } return "read"; };
  it("refuses what is not a list of tasks, in words", () => {
    for (const text of ["", "   ", "{", '{"a":1}', "[]", "[1,2,null]", '"x"', "{\"cards\":[],\"lists\":[]}", "just words", "<html><body>hi</body></html>", '{"items":[[[]]]}']) expect(refused(text), text).toMatch(/^(There are no tasks|This file is damaged)/);
    expect(refused("x".repeat(31_457_281))).toBe("This file is larger than 30 MB.");
    expect(refused(`${"[".repeat(200_000)}`)).toMatch(/damaged/);
  });
  it("reads what is before the damage and says where it starts", () => {
    const b = read('Title,Notes\nOne,ok\nTwo,"never closed\nThree,x\n');
    expect(b.items.map((i) => i.title)).toEqual(["One"]);
    expect(otherWords(b, cards(b))).toEqual(["This file is damaged from line 3 on, so nothing after that was read."]);
  });
  it("keeps words as words, with no hidden characters, and never an address that runs", () => {
    const b = read(trelloBoard({ cards: [{ id: "c", name: "<img src=x onerror=alert(1)>\u202e\u0000 =1+1", desc: "a\r\nb\u0007", idList: "l1", labels: [{ name: "a,b" }, { name: "x".repeat(60) }, ...Array.from({ length: 12 }, (_, i) => ({ name: `n${i}` }))], attachments: [{ name: "x", url: "JavaScript:alert(1)" }, { name: "y", url: "file:///etc/passwd" }, { url: "data:text/html,x" }] }] }));
    const [c] = cards(b);
    expect(c).toMatchObject({ title: "<img src=x onerror=alert(1)> =1+1", notes: "a\nb" });
    expect(c?.labels).toEqual(["a b", "x".repeat(24), "n0", "n1", "n2", "n3", "n4", "n5"]);
    expect(lostWords(b, cards(b))).toEqual(["3 attached files", "7 labels past 8 on a task or 24 letters"]);
  });
  it("takes no harm from ids and names every object has, wrong kinds, loops and the same id twice", () => {
    const raw = `{"name":{"x":1},"lists":[{"id":"__proto__","name":"__proto__"},{"id":"constructor","name":"constructor"},null,7],"cards":[
      {"id":"a","name":"One","idList":"__proto__","labels":"x","pos":"1"},{"id":"a","name":"One again","idList":"constructor"},{"id":"b","name":"   ","idList":"toString"},{"id":"d","name":"Two","idList":"toString","due":{"x":1},"idMembers":[1,{"a":2},"__proto__"]}],"checklists":[{"idCard":"a","checkItems":[null,{"name":7}]}],"__proto__":{"polluted":true}}`;
    const b = read(raw);
    expect(b.items.map((i) => [i.title, i.list, i.due])).toEqual([["One", "__proto__", null], ["Two", "", null]]);
    expect(leftWords(b.left)).toEqual(["1 is in the file twice.", "1 has no name."]);
    expect(cards(b, { to: new Map([["__proto__", "doing"]]) })[0]?.column).toBe("doing");
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    const loop = read({ kind: "tasks#taskLists", items: [{ title: "L", items: [{ id: "1", title: "A", parent: "1" }, { id: "2", title: "B", parent: "zz" }] }] });
    expect(loop.items.map((i) => i.title)).toEqual(["A", "B"]);
  });
  it("cuts a long name and long notes, keeping the whole name in the notes", () => {
    const b = read({ value: [{ title: "word ".repeat(80), description: "y".repeat(12_000) }] });
    const [c] = cards(b);
    expect(c?.title.length).toBeLessThanOrEqual(200);
    expect(c?.notes.length).toBe(10_000);
    expect(c?.notes.startsWith("word word")).toBe(true);
    expect(lostWords(b, cards(b))).toEqual(["the end of 1 very long note"]);
  });
  it("stops at ten thousand tasks and says so", () => {
    const b = read(`Task\n${Array.from({ length: 10_050 }, (_, i) => `T${i}`).join("\n")}`);
    expect(b.items).toHaveLength(10_000);
    expect(otherWords(b, cards(b))[0]).toMatch(/^This file has more than 10,000 tasks/);
  });
});

it("is not held up by a file made to do that", () => {
  // Each of these took minutes while every part was looked for among all the others.
  const many = <T,>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));
  const html = (content: string) => JSON.stringify([{ displayName: "L", tasks: [{ title: "a", body: { contentType: "html", content } }] }]);
  for (const text of [
    `TYPE,CONTENT,INDENT\ntask,"x ${"@a ".repeat(200_000)}",1\n`,
    html("<".repeat(400_000)), html("<br ".repeat(100_000)),
    JSON.stringify(many(100_000, (i) => ({ tasks: [{ title: `t${i}` }] }))),
    JSON.stringify({ lists: [{ id: "l", name: "L" }], cards: [{ id: "c", name: "C", idList: "l" }], checklists: many(150_000, () => ({ idCard: "c", name: "z", checkItems: [] })) }),
  ]) {
    const began = performance.now();
    readTasks(text, "x", { today: "2026-12-24" });
    expect(performance.now() - began).toBeLessThan(4_000);
  }
}, 30_000);

describe("on the personal board", () => {
  it("adds in order after what is there, as words that are not the owner's own", () => {
    const s = seedState(WS, 5), before = structuredClone(s.tasks);
    const { plan } = add(s, read(trelloBoard()));
    expect(plan.add).toHaveLength(6);
    expect(s.tasks.slice(0, 3)).toEqual(before);
    expect(s.tasks.filter((t) => t.column === "todo").map((t) => [t.title, t.order]).slice(2)).toEqual([["Pack", 2], ["Book flights", 3], ["Tram 28", 4]]);
    expect(new Set(s.tasks.map((t) => t.id)).size).toBe(9);
    expect(s.tasks.every((t) => /^tsk_[a-z0-9]+$/.test(t.id))).toBe(true);
    const made = s.tasks[3];
    expect(made && ownersOwn({ ...made, assignedVia: "me" })).toBe(false);
    expect(s.imports).toMatchObject([{ from: "“Trip to Lisbon” in Trello", count: 6 }]);
  });

  it("knows the same file again, by id or by name and list, even after a task was renamed or moved here", () => {
    const s = empty(), b = read(trelloBoard());
    add(s, b);
    const first = s.tasks[0];
    if (first) { first.title = "Renamed"; first.column = "done"; }
    expect(planOnBoard(s, WS, cards(b), [])).toMatchObject({ add: [], known: 6 });
    const more = trelloBoard();
    more.cards.push({ id: "new", name: "One more", desc: "", idList: "l2", closed: false, pos: 5, due: null, labels: [], badges: {} });
    expect(add(s, read(more)).plan.add.map((c) => c.title)).toEqual(["One more"]);
    const rows = read("Task,Status\nCall,Todo\nCall,Todo\nCall,Done"), t = empty();
    expect(add(t, rows).plan.add).toHaveLength(3); // the same words twice are two tasks
    expect(add(t, read("Task,Status\nCall,Todo\nCall,Todo\nCall,Done\nCall,Todo")).plan).toMatchObject({ known: 3, add: [{ title: "Call" }] });
  });

  it("keeps them together under a milestone, and takes everything back but what was changed since", () => {
    const s = empty(), { id } = add(s, read(trelloBoard()), {}, "Trip to Lisbon");
    expect(s.milestones).toMatchObject([{ title: "Trip to Lisbon", status: "open" }]);
    expect(s.tasks.every((t) => t.milestoneId === s.milestones?.[0]?.id)).toBe(true);
    const [edited, said, waits, on, linked] = s.tasks;
    if (!edited || !said || !waits || !on || !linked) throw new Error("tasks");
    edited.updatedAt = 2000; said.commentCount = 1;
    s.deps = [{ taskId: waits.id, dependsOn: on.id }];
    const back = takeBack(s, id, (t) => t === linked.id);
    expect(back).toMatchObject({ removed: 1, kept: 5 });
    expect(s.tasks).toHaveLength(5);
    expect(s.milestones).toHaveLength(1);
    expect(back && takenBackWords(back, back.from)).toBe("Took back 1 task from “Trip to Lisbon” in Trello. 5 tasks were changed or linked to something since, so they stay.");
    expect(takeBack(s, id)).toBeNull();
    const clean = empty(), again = add(clean, read(trelloBoard()), {}, "Trip");
    takeBack(clean, again.id);
    expect(clean).toMatchObject({ tasks: [], milestones: [], imports: [] });
  });

  it("adds what fits and says what does not, always under what storage holds", () => {
    const s = empty(), big = read(`Task,Notes\n${Array.from({ length: 300 }, (_, i) => `T${i},${"é".repeat(4000)}`).join("\n")}`);
    const { plan } = add(s, big);
    expect(plan.add.length).toBeGreaterThan(50);
    expect(plan.add.length + plan.left.length).toBe(300);
    expect(leftWords(plan.left)[0]).toMatch(/do not fit on this board/);
    expect(bytesOf(JSON.stringify(s))).toBe(Buffer.byteLength(JSON.stringify(s)));
    expect(Buffer.byteLength(JSON.stringify(s))).toBeLessThanOrEqual(BOARD_BYTES);
    expect(add(empty(), read(`Task\n${Array.from({ length: 4500 }, (_, i) => `T${i}`).join("\n")}`)).plan.add.length).toBeLessThanOrEqual(4000);
  });
});

describe("the CSV a board gives", () => {
  const board = (s: PersonalState) => ({ board: personalBoardMeta(WS), tasks: s.tasks, people: [] });
  const shown = (s: PersonalState) => s.tasks.map((t) => ({ title: t.title, notes: t.notes, column: t.column, due: t.due, labels: t.labels, fields: t.fields })).sort((a, b) => a.title.localeCompare(b.title));

  it("comes back the same: statuses, dates, priorities, labels, checklists and awkward words", () => {
    const s = empty();
    add(s, read(trelloBoard()));
    add(s, read(asanaCsv));
    for (const [i, title] of ["=HYPERLINK(\"http://x\")", "-1", "'quoted'", "'=1", "+49 170, call", "@home", "a \"b\" c", "Ünï 🚀"].entries()) {
      s.tasks.push({ ...(s.tasks[0] ?? (() => { throw new Error("none"); })()), id: `tsk_x${i}`, title, column: i % 2 ? "doing" : "done", order: 50 + i, notes: `- [ ] ${title}\n- [x] done, "that"\n\n  =SUM(A1)`, labels: [title, "b, c", "plain"], due: "2027-01-01", fields: { priority: "urgent" } });
    }
    const csv = boardCsv(board(s));
    expect(csv).not.toMatch(/(^|,)[=+@]/m);
    const b = read(csv, "My board 2026-12-24.csv"), back = empty();
    expect(b.tool).toBe("mini");
    expect(add(back, b).plan).toMatchObject({ known: 0, left: [] });
    expect(shown(back)).toEqual(shown(s));
    expect(add(s, b).plan).toMatchObject({ known: s.tasks.length, add: [] }); // on the same board everything is there
    expect(lostWords(b, cards(b))).toEqual([]);
  });
  it("keeps labels apart whatever is in them", () => {
    for (const labels of [[], ["a"], ["a", "b c"], ["a,b", "c"], ['say "hi"', "x"], ['"', ","], [" a ", "b"]]) expect(splitLabels(joinLabels(labels)), JSON.stringify(labels)).toEqual(labels);
    expect(splitLabels('"never closed, x')).toEqual(['"never closed', "x"]);
  });
  it("names the fields, milestone and person of a team's board", async () => {
    const p = fakePortal();
    await worker["teamboard.task.create.v1"]({ title: "Ship", column: "Review", assignee: "priya" }, p.ctxFor());
    const out = await worker["teamboard.export.v1"]({}, p.ctxFor());
    expect(out.tasks).toBe(1);
    expect(out.name).toMatch(/ \d{4}-\d\d-\d\d\.csv$/);
    const [head, row] = out.csv.slice(1).split("\r\n");
    expect(head).toMatch(/^Title,Status,Due date,Labels,Notes,Checklist,.*Milestone,Assigned to,Created,Board task$/);
    expect(row).toMatch(/^Ship,Review,.*Priya Raman/);
  });
});

describe("the actions", () => {
  const ctxOf = (workspace = WS) => {
    const kv = new Map<string, unknown>();
    const ctx = { actor: { kind: "agent" }, context: { workspace }, settings: {}, log: () => {}, invoke: async () => ({}),
      cap: async (_c: string, op: string, a: { key: string; value?: unknown }) => { if (op === "get") return { value: structuredClone(kv.get(a.key)) ?? null }; if (op === "set") { kv.set(a.key, structuredClone(a.value)); return {}; } if (op === "getPrefix") { const { prefix } = a as unknown as { prefix: string }; return { entries: [...kv].flatMap(([key, value]) => (key.startsWith(prefix) ? [{ key, value }] : [])) }; } throw new Error(`unknown op ${op}`); } } as unknown as WorkerCtx;
    return { ctx, kv, tasks: () => ((kv.get(personalKey(workspace)) as PersonalState | undefined)?.tasks ?? []) };
  };
  it("previews without making a board, imports, knows the file again and takes it back", async () => {
    const { ctx, kv, tasks } = ctxOf(), text = JSON.stringify(trelloBoard());
    const seen = await worker["teamboard.import.preview.v1"]({ text, lists: { "food places": "Doing", doing: null } }, ctx);
    expect(seen).toMatchObject({ adds: 5, alreadyHere: 0, leftOut: 3, lists: [{ name: "To Do", tasks: 2, column: "To do" }, { name: "Doing", column: null }, { name: "Done ✅", column: "Done" }, { name: "Food places", column: "Doing" }, { name: "Finished tasks", column: "Done" }] });
    expect(kv.size).toBe(0);
    const done = await worker["teamboard.import.v1"]({ text, milestone: true }, ctx);
    expect(done).toMatchObject({ added: 6, message: "Added 6 tasks from “Trip to Lisbon” in Trello.", undo: { action: "teamboard.import.undo.v1", input: { id: done.id } } });
    expect(tasks()).toHaveLength(9);
    expect(await worker["teamboard.import.v1"]({ text }, ctx)).toMatchObject({ added: 0, alreadyHere: 6, message: "Nothing was added. 6 tasks are already here, so they are not added again." });
    expect((await worker["teamboard.export.v1"](undefined, ctx)).tasks).toBe(9);
    expect(await worker["teamboard.import.undo.v1"]({ id: done.id }, ctx)).toEqual({ removed: 6, kept: 0, message: "Took back 6 tasks from “Trip to Lisbon” in Trello." });
    expect(tasks()).toHaveLength(3);
    await expect(worker["teamboard.import.undo.v1"]({ id: done.id }, ctx)).rejects.toThrow("can no longer be taken back");
  });
  it("leaves a task that a note or a file is linked to, as the window does, and takes nothing back when it cannot look", async () => {
    const { ctx, kv, tasks } = ctxOf(), done = await worker["teamboard.import.v1"]({ text: JSON.stringify(trelloBoard()) }, ctx), mine = tasks().filter((t) => t.brought), [shared, own] = mine;
    if (!shared || !own) throw new Error("no tasks");
    const link = linkOf(shared.id, { from: "notes", title: "Packing", back: { noteId: "n_1" } } as never, 1);
    if (!link) throw new Error("no link");
    kv.set(`collab/v1/p/board.work/e/${link.key}`, { value: stored(link), seq: 1, by: "me", at: 1 });
    kv.set(privateKey({ account: undefined, project: undefined, workspace: WS } as never), { v: 1, links: [{ task: own.id, app: "dev.mini.files", title: "ticket.pdf", back: { view: "main", params: { path: "ticket.pdf" } }, at: 1 }] });
    const cap = ctx.cap;
    ctx.cap = (async (c: string, op: string, a: never) => { if (op === "getPrefix") throw new Error("offline"); return cap(c, op, a); }) as typeof ctx.cap;
    await expect(worker["teamboard.import.undo.v1"]({ id: done.id }, ctx)).rejects.toThrow("nothing was taken back. Take the import back in Board");
    expect(tasks().filter((t) => t.brought)).toHaveLength(mine.length);
    ctx.cap = cap;
    expect(await worker["teamboard.import.undo.v1"]({ id: done.id }, ctx)).toMatchObject({ removed: mine.length - 2, kept: 2 });
    expect(tasks().filter((t) => t.brought).map((t) => t.id).sort()).toEqual([shared.id, own.id].sort());
  });
  it("turns down what it cannot do, in words", async () => {
    const { ctx } = ctxOf(), preview = worker["teamboard.import.preview.v1"];
    await expect(preview({ text: "" }, ctx)).rejects.toThrow('"text" is required');
    await expect(preview({ text: "x".repeat(1_000_001) }, ctx)).rejects.toThrow("too large");
    await expect(preview({ text: "Task\nA", lists: { Nope: "To do" } }, ctx)).rejects.toThrow("has no list “Nope”");
    await expect(preview({ text: "Task,Status\nA,x", lists: { x: "Nowhere" } }, ctx)).rejects.toThrow(/no column "Nowhere"/);
    await expect(worker["teamboard.import.undo.v1"]({ id: "../x" }, ctx)).rejects.toThrow('"id" must be');
    const p = fakePortal();
    await expect(worker["teamboard.import.v1"]({ text: "Task\nA" }, p.ctxFor())).rejects.toThrow("import tasks in Board itself");
    expect(p.calls).toEqual([]);
  });
  it("keeps what another writer added while it was planning", async () => {
    const map = new Map<string, unknown>();
    let raced = false;
    const store: KvStore = { get: async (k) => structuredClone(map.get(k)) as never, set: async (k, v) => { map.set(k, structuredClone(v)); }, compareExchange: async (k, a, b) => {
      if (!raced && map.has(k)) { raced = true; const s = structuredClone(map.get(k)) as PersonalState; s.tasks = s.tasks.slice(0, 1); map.set(k, s); }
      if (JSON.stringify(map.get(k)) !== JSON.stringify(a)) return false;
      map.set(k, structuredClone(b)); return true;
    } };
    await personalBoard(store, { workspace: WS }).change((s, now) => importInto(s, WS, now, { ...cardsOf(read(trelloBoard()), mine, {}), from: "x" }));
    expect((map.get(personalKey(WS)) as PersonalState).tasks).toHaveLength(7);
  });
});

describe("the file a person gives", () => {
  const file = (name: string, data: BlobPart) => new File([data], name);
  const zip = (...entries: [string, string][]) => file("takeout.zip", zipFile(entries));
  it("opens a Takeout ZIP for the tasks in it, and says so when it cannot tell which file", async () => {
    const got = await fileText(zip(["Takeout/archive_browser.html", "<p>"], ["Takeout/Tasks/Tasks.json", JSON.stringify(googleTakeout)], ["Takeout/x.csv", "a"]));
    expect(got.name).toBe("Tasks.json");
    expect(read(got.text).tool).toBe("google");
    await expect(fileText(zip(["a.csv", "Task"], ["b.csv", "Task"]))).rejects.toThrow("holds several files");
    await expect(fileText(zip(["xl/workbook.xml", "<x/>"], ["xl/worksheets/sheet1.xml", "<x/>"]))).rejects.toThrow("damaged");
    const book = await fileText(zip(["xl/workbook.xml", '<w xmlns:r="r"><sheet name="A" r:id="a"/></w>'], ["xl/_rels/workbook.xml.rels", '<R><Relationship Id="a" Target="s.xml"/></R>'], ["xl/s.xml", '<s><row><c t="str"><v>Task</v></c><c t="str"><v>Status</v></c></row><row><c t="str"><v>Paint</v></c><c t="str"><v>Done</v></c></row></s>']));
    expect(read(book.text).items.map((i) => i.title)).toEqual(["Paint"]);
    await expect(fileText(zip(["photo.jpg", "x"]))).rejects.toThrow("holds no task list");
  });
  it("turns a file down by its size before it is read", async () => {
    let touched = false;
    const huge = { name: "x.json", size: 31_457_281, arrayBuffer: async () => { touched = true; return new ArrayBuffer(0); } } as unknown as File;
    await expect(fileText(huge)).rejects.toThrow("larger than 30 MB");
    expect(touched).toBe(false);
  });
});
