// @vitest-environment happy-dom
// What is new in a ready-made app, joined with a copy that draws its page in a way of its own (core/ready/renew.ts). The two copies here are
// pages as Builder really wrote them: the Project tracker of the first day, and an Event day from before its Before and After screens.
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { checkApp } from "../src/core/app/check";
import type { AppHeader } from "../src/core/app/format";
import { lossesBetween } from "../src/core/app/keeps";
import { applyStyle, readStyle } from "../src/core/app/look";
import { readTables, tablesOf } from "../src/core/app/records";
import { appBootSource } from "../src/core/app/runtime";
import { surfacesOf } from "../src/core/app/surfaces";
import { declare, declared, readFields } from "../src/core/fieldsEdit";
import { renameInPage } from "../src/core/naming";
import { makeReady, READY } from "../src/core/ready";
import { newsOf, renewal, type Renewed } from "../src/core/ready/renew";
import { gainedSince } from "../src/core/ready/since";
import { mergeMine } from "../src/core/teamMerge";
import { openApp } from "./smokeRun";
import trackerThen from "./fixtures/ready-tracker-dec24.txt?raw";
import leaveThen from "./fixtures/ready-leave-dec30.txt?raw";
import runsheetThen from "./fixtures/ready-runsheet-dec28.txt?raw";

const THEN: Record<string, { name: string; html: string }> = { tracker: { name: "Project tracker", html: trackerThen }, runsheet: { name: "Event day", html: runsheetThen }, leave: { name: "Team leave", html: leaveThen } };
const header = (name: string): AppHeader => ({ name, description: "", icon: "check", permissions: ["storage.kv"] });
async function offer(id: string, mine = THEN[id].html, name = THEN[id].name, had: string[] = []) {
  const { name: ready, html } = THEN[id];
  return renewal({ base: { html, header: header(ready) }, mine: { html: mine, header: header(name) }, today: await makeReady(id), name: ready, had });
}
async function got(id: string, mine?: string, name?: string): Promise<Renewed> {
  const r = await offer(id, mine, name);
  if ("no" in r) throw new Error(r.no);
  return r;
}
const inScript = (html: string, lines: string) => { const i = html.lastIndexOf("</script>"); return `${html.slice(0, i)}${lines}\n${html.slice(i)}`; };

type Rec = Record<string, unknown> & { id: string };
interface Table { all(): Rec[]; get(id: string): Rec; add(r: object): Rec; update(id: string, patch: object): Rec }
/** Opens a version of the app over what another one kept, does something in it and closes it again. */
async function run<T>(kv: Map<string, unknown>, html: string, act: (table: (name: string) => Table) => T): Promise<T> {
  const win = new Window(), copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  Object.defineProperty(win, "parent", { value: { postMessage: () => undefined } });
  new Function("window", "document", appBootSource(surfacesOf(html)))(win, win.document);
  const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(fn: (l: unknown, s: unknown, m: { table(n: string): Table }) => void): Promise<void>; flush(): Promise<void> } }).__mb;
  mb.kv({ watch: () => undefined, cap: async (_c: string, op: string, args: Record<string, unknown> = {}) => {
    const starts = [...kv.keys()].filter((k) => k.startsWith(String(args.prefix ?? ""))).sort();
    if (op === "getPrefix") return { entries: starts.map((key) => ({ key, value: copy(kv.get(key)) })) };
    if (op === "list") return { keys: starts };
    if (op === "get") return { value: copy(kv.get(String(args.key))) };
    if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, copy(kv.get(k))])) };
    if (op === "set") kv.set(String(args.key), copy(args.value));
    if (op === "setMany") for (const [k, v] of Object.entries(args.entries as object)) kv.set(k, copy(v));
    if (op === "delete") kv.delete(String(args.key));
    return { ok: true };
  } });
  let out: T | undefined;
  await mb.start((_l, _s, m) => { out = act((n) => m.table(n)); });
  await mb.flush();
  return out as T;
}

describe("a copy that nobody changed", () => {
  it.each(["tracker", "runsheet", "leave"])("%s becomes the app of today, and is offered nothing more", async (id) => {
    const was = THEN[id].html, today = await makeReady(id), r = await got(id);
    const plain = (html: string) => html.replace(/<style data-mini-style[\s\S]*?<\/style>/, "").replace(/<script[^>]*data-mini-tables[\s\S]*?<\/script>/, "");
    expect(plain(r.html)).toBe(plain(today.html));
    expect(readTables(r.html)).toEqual(readTables(today.html));
    expect(lossesBetween(was, r.html)).toEqual([]);
    expect(checkApp(r.html, r.header).filter((p) => p.severity === "error")).toEqual([]);
    expect(r.header.permissions).toEqual(expect.arrayContaining(today.header.permissions));
    expect(r.idea.id).toBe("renewed");
    expect(await offer(id, r.html)).toHaveProperty("no");
    expect(gainedSince(r.html, today.html, THEN[id].name)).toBeNull();
  });
  it("is told what comes, in words", async () => {
    expect((await got("tracker")).news).toMatchObject({ softer: true, goes: [], comes: expect.arrayContaining(["Repeats, for each task", "The “Hand over…” button", "Save a search and its filters as a view, and select several at once"]) });
    const { comes } = (await got("runsheet")).news;
    expect(comes).toEqual(expect.arrayContaining(["A list of things to do", "The “Before” tab", "The “After” tab"]));
    expect(comes.filter((c) => /before/i.test(c))).toHaveLength(1);
  });
});

// A list that Mini still composes got single fields and shared lines from since.ts, and nothing else: a new list, or a sum that is worked out
// another way, reached nobody who had the app.
describe("a list that Mini composes", () => {
  const PAGE = { "tb:people:a": { id: "a", createdAt: 5, updatedAt: 5, name: "Ana Costa", daysAYear: 25, notes: "" } };
  it("gets the lists and fields that came since, with a field and a word of the person's own", async () => {
    const defs = declared(THEN.leave.html) ?? {}, mine = declare(THEN.leave.html, { ...defs, leave: { ...defs.leave, fields: { ...defs.leave.fields, answer: "choice: Asked | Agreed | Not possible", cover: "text" } } });
    expect(readFields(mine)?.byHand).toBe(true);
    expect(gainedSince(mine, (await makeReady("leave")).html, "Team leave")).toBeNull();
    const r = await got("leave", mine), fields = (name: string) => tablesOf(r.html).find((t) => t.name === name)?.fields.map((f) => f.name);
    expect(r.news).toEqual({ comes: ["How much of each day, for each time off", "A list of extra days", "A list of days off for all", "The “Days off for all” tab"], goes: [], softer: false });
    expect(fields("leave")).toEqual(["person", "what", "from", "until", "answer", "cover", "dayPart"]);
    expect(fields("extra")).toBeDefined();
    expect(r.html).toContain("Asked | Agreed | Not possible");
    const { win, close } = await openApp(r.html, { "app:seeded": "1", ...PAGE } as unknown as Record<string, string>);
    try {
      (win.document.querySelector('[data-view="people"]') as unknown as HTMLElement).click();
      expect(win.document.querySelector("#people-list")?.textContent).toContain("25 of 25 days left");
      expect(win.document.querySelector('[data-view="holidays"]')?.textContent).toBe("Days off for all");
    } finally { await close(); }
  });
  it("hears of a button that only shows where it is needed", async () => {
    const { html } = await makeReady("rooms");
    expect(newsOf(html.replaceAll("changeLater(", "later("), html).comes).toEqual(["Change a booking on all later weeks at once, or remove the later ones"]);
  });
});

describe("a copy that was changed", () => {
  it.each(["tracker", "runsheet"])("%s keeps its name, colour, font, rules of its own, part and field, and gets what is new", async (id) => {
    const was = THEN[id].html, defs = declared(was) ?? {}, [first = ""] = Object.keys(defs);
    let mine = applyStyle(renameInPage(was, [THEN[id].name], "Shop floor"), { ...(readStyle(was) as NonNullable<ReturnType<typeof readStyle>>), accent: "#b4235a", display: "book" });
    mine = declare(mine, { ...defs, [first]: { ...defs[first], fields: { ...defs[first].fields, floor: "text" }, labels: { ...defs[first].labels, floor: "which floor" } } });
    mine = mine.replace("</head>", "<style>\n.panel { border: 2px dashed #b4235a; }\n</style>\n</head>");
    const i = mine.search(/<\/main>/);
    mine = `${mine.slice(0, i)}<section class="panel" id="ours"><h2>Our own count</h2><button type="button" id="our-go">Count again</button></section>\n${mine.slice(i)}`;
    mine = inScript(mine, 'function ourCount() { return document.querySelectorAll("li").length; }\n$("our-go").addEventListener("click", ourCount);');
    const r = await got(id, mine, "Shop floor");
    for (const own of ["Shop floor", ".panel { border: 2px dashed #b4235a; }", "Our own count", "function ourCount()", '$("our-go").addEventListener']) expect(r.html).toContain(own);
    expect(readStyle(r.html)).toMatchObject({ accent: "#b4235a", display: "book" });
    // Its look was made their own, so it is not made softer.
    expect(readStyle(r.html)?.soft).toBeUndefined();
    expect(r.news.softer).toBe(false);
    expect(r.header.name).toBe("Shop floor");
    expect(tablesOf(r.html).find((t) => t.name === first)?.fields.find((f) => f.name === "floor")).toMatchObject({ label: "which floor" });
    expect(lossesBetween(mine, r.html)).toEqual([]);
    expect(newsOf(mine, r.html).goes).toEqual([]);
    expect(checkApp(r.html, r.header).filter((p) => p.severity === "error")).toEqual([]);
  });
  it("keeps the person's words where both changed the line", async () => {
    const mine = THEN.runsheet.html.replace("<h2>No event yet</h2>", "<h2>Plan the first market</h2>");
    const { html } = await got("runsheet", mine);
    expect(html).toContain("<h2>Plan the first market</h2><p>Add the event and its day. Then write down what to do before");
  });
  it("leaves away a button that was taken away, with what it did", async () => {
    const line = THEN.tracker.html.split("\n").find((l) => l.includes(".panel")) ?? "";
    expect(line).not.toBe("");
    expect((await got("tracker", THEN.tracker.html.replace(`${line}\n`, ""))).html).not.toContain(line);
  });
  it("is offered nothing when the two pages would not work as one", async () => {
    // The person's page has a function under a name that Mini's own page has now for something else.
    expect(await offer("tracker", inScript(THEN.tracker.html, "function nextWords() { return 1; }"))).toEqual({ no: expect.stringContaining("twice nextWords") });
    // It keeps nothing any more.
    expect(await offer("tracker", THEN.tracker.html.replace(/<script[^>]*data-mini-tables[\s\S]*?<\/script>/, ""))).toHaveProperty("no");
  });
  it("is not offered what was brought in and taken back", async () => {
    const r = await got("tracker");
    expect(await offer("tracker", undefined, undefined, [r.html])).toEqual({ no: "taken back" });
    expect(await offer("tracker", undefined, undefined, [THEN.tracker.html])).toHaveProperty("html");
  });
});

describe("what people put in", () => {
  it("reads the same in the new version, can be changed there, and is there after Undo", async () => {
    const kv = new Map<string, unknown>(), was = THEN.tracker.html, next = (await got("tracker")).html;
    const ids = await run(kv, was, (t) => {
      const project = t("projects").add({ name: "Spring fair" }), task = t("tasks").add({ title: "Book the hall", project: project.id, who: "Asha", status: "Doing", due: "2027-02-01" });
      return { project: project.id, task: task.id };
    });
    const before = await run(kv, was, (t) => t("tasks").get(ids.task));
    await run(kv, next, (t) => {
      expect(t("projects").get(ids.project)).toMatchObject({ name: "Spring fair" });
      expect(t("tasks").get(ids.task)).toMatchObject({ title: "Book the hall", who: "Asha", status: "Doing", due: "2027-02-01" });
      expect(t("tasks").all()).toHaveLength(1);
      t("tasks").update(ids.task, { who: "Ben" });
      t("tasks").add({ title: "Send the invitations", project: ids.project, repeats: "Every month" });
    });
    await run(kv, was, (t) => {
      expect(t("tasks").get(ids.task)).toMatchObject({ title: before.title, who: "Ben", due: before.due });
      expect(t("tasks").all().map((r) => r.title).sort()).toEqual(["Book the hall", "Send the invitations"]);
    });
  });
});

it("a list with nothing new in it is offered nothing", async () => {
  const today = await makeReady("desk"), page = { html: today.html, header: header("Request desk") };
  expect(readFields(today.html)?.byHand).toBe(true);
  expect(renewal({ base: page, mine: page, today, name: "Request desk" })).toHaveProperty("no");
});
it("nothing is offered to an app of today", async () => {
  for (const r of READY) { const today = await makeReady(r.id); expect(renewal({ base: today, mine: today, today, name: r.name }), r.id).toHaveProperty("no"); }
});

describe("one person's text and a newer one", () => {
  it("has both, and the person's where they cannot both be", () => {
    expect(mergeMine("a\nb\nc\nd", "a\nB\nc\nd", "a\nb\nc\nD")).toBe("a\nB\nc\nD");
    expect(mergeMine("a\nb", "a\nmine\nb", "a\ntheirs\nb")).toBe("a\nmine\ntheirs\nb");
    expect(mergeMine("say hello now", "say goodbye now", "say hello later")).toBe("say goodbye later");
    expect(mergeMine("say hello now", "say goodbye now", "say welcome now")).toBe("say goodbye now");
    expect(mergeMine("a\nb\nc", "a\nc", "a\nb!\nc")).toBe("a\nc");
  });
});
