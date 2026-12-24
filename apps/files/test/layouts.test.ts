// Start a folder the way you always do (Labs): what a name says, what is kept, what will be made, and what an Undo takes back.
import { describe, expect, it } from "vitest";
import { cut, fill, offerBlanks, valuesIn, type Blank, type Part } from "../src/layouts/blanks";
import { findDates, offerDates, writeDate } from "../src/layouts/dates";
import { EXAMPLES, exampleBody } from "../src/layouts/examples";
import { firstName, fromLayout, wordsFrom } from "../src/layouts/keep";
import { allSeen, firstPicks, layoutFrom, leftWords, lookThrough, safeName, starterWhy, togglePick, tooMuch, type Listed } from "../src/layouts/look";
import { bytesFor, make, madeWords, stateOf, type MakeSteps } from "../src/layouts/make";
import { amount, countOf, filesOf, lookHere, readBody, readLayout, rowsOf, toMake, type Layout } from "../src/layouts/model";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const offers = (name: string, beside: string[], parent = "") => offerBlanks(name, beside, parent).filter((o) => o.on).map((o) => [o.name, o.value]);

describe("dates in names", () => {
  const form = (text: string, langs?: string[]) => findDates(text, langs).map((d) => [d.text, d.form]);
  it("reads the usual ways to write one", () => {
    expect(form("Harbour cafe 2026")).toEqual([["2026", "yyyy"]]);
    expect(form("2026-03 Shoot")).toEqual([["2026-03", "yyyy-MM"]]);
    expect(form("2026-03-14 Wedding")).toEqual([["2026-03-14", "yyyy-MM-dd"]]);
    expect(form("Lisbon, March 2026")).toEqual([["March 2026", "MMMM yyyy"]]);
    expect(form("Tax 2025-26")).toEqual([["2025-26", "yyyy-NN"]]);
    expect(form("Q3 2026 report")).toEqual([["Q3 2026", "Qq yyyy"]]);
    expect(form("東京2026年")).toEqual([["2026", "yyyy"]]);
    expect(form("Reise März 2026", ["en", "de"])).toEqual([["März 2026", "MMMM yyyy"]]);
  });
  it("takes no other number for a date", () => {
    expect(form("Order 120260")).toEqual([]);
    expect(form("Flat 14, 99-13")).toEqual([]);
  });
  it("offers this one and the next in the same form", () => {
    const day = { y: 2026, m: 12, d: 31 };
    expect(offerDates({ form: "yyyy" }, day)).toEqual(["2026", "2027"]);
    expect(offerDates({ form: "yyyy-MM" }, day)).toEqual(["2026-12", "2027-01"]);
    expect(offerDates({ form: "MMMM yyyy", lang: "en" }, day)).toEqual(["December 2026", "January 2027"]);
    expect(offerDates({ form: "dd.MM.yyyy" }, day)).toEqual(["31.12.2026", "01.01.2027"]);
    expect(offerDates({ form: "yyyy-NN" }, day)).toEqual(["2026-27", "2027-28"]);
    expect(offerDates({ form: "Qq yyyy" }, day)).toEqual(["Q4 2026", "Q1 2027"]);
    expect(writeDate({ form: "d MMM yyyy", lang: "en" }, day)).toBe("31 Dec 2026");
  });
});

describe("which words change", () => {
  it("finds the client and the year by the folder beside it", () => {
    expect(offers("Harbour cafe 2026", ["North bakery 2025", "Templates"], "Clients")).toEqual([["Client", "Harbour cafe"], ["Year", "2026"]]);
  });
  it("leaves words that are always there", () => {
    expect(offers("Trip to Lisbon", ["Trip to Oslo", "Trip to Rome"], "Trips")).toEqual([["Place", "Lisbon"]]);
    expect(offers("Household papers 2026", ["Household papers 2025"])).toEqual([["Year", "2026"]]);
    expect(offers("Acme - Website - 2026", ["Acme - Logo - 2025", "Acme - Shop - 2024"], "Projects")).toEqual([["Project", "Website"], ["Year", "2026"]]);
  });
  it("offers what it can when nothing is like it", () => {
    expect(offers("Lisbon", [])).toEqual([["Name", "Lisbon"]]);
    expect(offerBlanks("Harbour cafe 2026", [], "Clients").map((o) => [o.name, o.on])).toEqual([["Client", false], ["Year", true]]);
  });
  it("gives two blanks two names", () => {
    expect(offers("Harbour, Menu", ["North, Sign"])).toEqual([["Name", "Harbour"], ["Name 2", "Menu"]]);
  });
});

describe("words taken out and put back", () => {
  const client = { id: "c", value: "Harbour cafe" }, year = { id: "y", value: "2026", form: "yyyy" };
  const again = (text: string, words = "North bakery", prose = false) => fill(cut(text, [client, year], prose), (id) => id === "c" ? words : "2027");
  it("keeps the way they are written", () => {
    expect(again("Harbour cafe brief 2026.docx")).toBe("North bakery brief 2027.docx");
    expect(again("harbour-cafe-logo.svg")).toBe("north-bakery-logo.svg");
    expect(again("HARBOUR_CAFE.ai")).toBe("NORTH_BAKERY.ai");
    expect(again("Harbour Cafe menu")).toBe("North Bakery menu");
  });
  it("leaves other words alone", () => {
    expect(again("Harbour cafeteria 12026")).toBe("Harbour cafeteria 12026");
    expect(again("Photos 2026-03-14")).toBe("Photos 2026-03-14");
    const summit = [{ id: "s", value: "Summit" }];
    expect(cut("Summit reached the summit", summit, true)).toEqual([{ blank: "s" }, " reached the summit"]);
  });
  it("finds words in scripts that write without spaces", () => { expect(cut("東京旅行の計画", [{ id: "p", value: "東京" }])).toEqual([{ blank: "p" }, "旅行の計画"]); });
  it("reads the words back from a name made this way", () => {
    const blanks: Blank[] = [{ id: "c", name: "Client", example: "" }, { id: "y", name: "Year", example: "", form: "yyyy" }], parts: Part[] = [{ blank: "c" }, " ", { blank: "y" }];
    expect(valuesIn(parts, blanks, "Quay (2) & sons 2027")).toEqual({ c: "Quay (2) & sons", y: "2027" });
    expect(valuesIn(parts, blanks, "Photos")).toBeUndefined();
  });
});

const TREE: Record<string, Listed[]> = {
  "Clients/Harbour cafe 2026": [
    { name: "Final files", kind: "dir", size: 0 }, { name: "Brief", kind: "dir", size: 0 }, { name: ".git", kind: "dir", size: 0 }, { name: ".DS_Store", kind: "file", size: 9 }, { name: ".env", kind: "file", size: 9 },
    { name: "README.md", kind: "file", size: 40 }, { name: "menu.psd", kind: "file", size: 9_000_000 }, { name: "passwords link", kind: "symlink", size: 0 },
  ],
  "Clients/Harbour cafe 2026/Brief": [{ name: "Brief template.docx", kind: "file", size: 20_000 }, { name: "Notes: first call.md", kind: "file", size: 300 }],
};
const look = async (tree = TREE, folder = "Clients/Harbour cafe 2026") => (await lookThrough(folder, async (path) => tree[path] ?? [], () => true))!;

describe("looking through a folder", () => {
  it("ticks folders and starters, and never takes secrets, .git or clutter", async () => {
    const found = await look(), picks = firstPicks(found);
    expect([...picks].map((p) => p.split("/").slice(2).join("/"))).toEqual(["Brief", "Brief/Brief template.docx", "Final files", "README.md"]);
    expect(allSeen(found.root).map((one) => one.name)).not.toContain(".env");
    expect(leftWords(found.left)).toBe("Never kept: 1 item that may hold passwords or keys, 2 items your computer or a program made and 1 link.");
    expect(allSeen(found.root).find((one) => one.name === "menu.psd")?.cannot).toMatch(/500 KB/);
  });
  it("mends a name Windows would refuse", async () => {
    expect(allSeen((await look()).root).find((one) => one.was)?.name).toBe("Notes - first call.md");
    expect(safeName("10:30 call")).toBe("10-30 call");
    expect(safeName("Why?")).toBe("Why");
    expect(safeName("???")).toBe("Untitled");
    expect(safeName("CON")).toBe("CON -");
  });
  it("says why a file looks like a starter", () => {
    expect(starterWhy("Packing checklist.md")).toBe("“checklist” in its name");
    expect(starterWhy("Offer.dotx")).toBe("It is a Word template");
    expect(starterWhy("Invoice 14.pdf")).toBeUndefined();
    expect(starterWhy("To-do.txt")).toBe("“To-do” in its name");
  });
  it("takes a folder's insides along, and a file's folders", async () => {
    const { root } = await look(), brief = root.kids[0]!, none = togglePick(root, new Set(), brief, false);
    expect(togglePick(root, none, brief, true)).toEqual(new Set([brief.path, `${brief.path}/Brief template.docx`]));
    expect(togglePick(root, new Set(), brief.kids[1]!, true)).toEqual(new Set([brief.path, brief.kids[1]!.path]));
  });
  it("tells a folder that is far too big and does not stop there", async () => {
    const many = await look({ F: Array.from({ length: 5000 }, (_, i) => ({ name: `Case ${i}`, kind: "dir", size: 0 })) }, "F");
    expect(firstPicks(many).size).toBe(400);
    expect(tooMuch(many.root, new Set(many.root.kids.map((k) => k.path)))).toMatch(/up to 400 folders/);
  });
});

async function kept(): Promise<Layout> {
  const found = await look(), words = wordsFrom(offerBlanks("Harbour cafe 2026", ["North bakery 2025"], "Clients"), () => `w${n++}`);
  let i = 0;
  expect(firstName(words, found.root)).toBe("Client project");
  return { id: "l1", name: "Client project", at: 1, from: found.root.path, blanks: words.map(({ id, name, value, form }) => ({ id, name, example: value, ...(form ? { form } : {}) })), root: layoutFrom(found.root, firstPicks(found), words, (file) => ({ body: `b${i++}`, size: file.size })) };
}
let n = 0;

describe("what will be made", () => {
  const value = (layout: Layout, words: Record<string, string>) => (id: string) => words[layout.blanks.find((b) => b.id === id)?.name ?? ""] ?? "";
  it("is the whole tree with the new words, and what is there is marked", async () => {
    const layout = await kept(), v = value(layout, { Client: "Quay books", Year: "2027" }), goal = { base: "Clients" };
    expect(rowsOf(layout, v, goal).map((row) => row.path)).toEqual(["Clients/Quay books 2027", "Clients/Quay books 2027/Brief", "Clients/Quay books 2027/Brief/Brief template.docx", "Clients/Quay books 2027/Final files", "Clients/Quay books 2027/README.md"]);
    const disk: Record<string, Listed[]> = { Clients: [{ name: "Quay books 2027", kind: "dir", size: 0 }], "Clients/Quay books 2027": [{ name: "brief", kind: "dir", size: 0 }, { name: "Final files", kind: "file", size: 1 }], "Clients/Quay books 2027/brief": [] };
    const rows = rowsOf(layout, v, goal, new Set(), await lookHere(layout, v, goal, async (path) => disk[path] ?? []));
    expect(rows.map((row) => [row.path.split("/").slice(2).join("/"), row.state])).toEqual([["", "here"], ["brief", "here"], ["brief/Brief template.docx", "new"], ["Final files", "clash"], ["README.md", "new"]]);
    expect(rowsOf(layout, v, { base: "Clients", straight: true })[0]?.path).toBe("Clients/Brief");
  });
  it("refuses names that Windows would, and two that are the same", async () => {
    const layout = await kept(), problem = (client: string) => rowsOf(layout, value(layout, { Client: client, Year: "2027" }), { base: "" })[0]?.problem;
    expect(problem("Quay: books")).toMatch(/Windows does not allow :/);
    expect(problem("A/B")).toBeTruthy();
    expect(problem("x".repeat(260))).toMatch(/too long/);
    expect(problem("Zoë и друзья")).toBeUndefined();
    const twins: Layout = { ...layout, root: { name: ["T"], files: [], folders: [{ name: [{ blank: layout.blanks[0]!.id }], folders: [], files: [] }, { name: ["Docs"], folders: [], files: [] }] } };
    expect(rowsOf(twins, value(layout, { Client: "docs" }), { base: "" })[2]?.problem).toBe("Two items here would have this name.");
  });
  it("leaves out what is unticked, with all that is in it", async () => {
    const layout = await kept();
    expect(toMake(rowsOf(layout, () => "x", { base: "" }, new Set(["r/0"]))).map((row) => row.name)).toEqual(["x x", "Final files", "README.md"]);
  });
  it("comes back from storage the same, and nothing broken does", async () => {
    const layout = await kept();
    expect(readLayout(JSON.parse(JSON.stringify(layout)))).toEqual(layout);
    for (const bad of [null, 4, {}, { id: "a" }, { id: "a", name: "b", root: { name: [{ blank: "nobody" }] } }, { id: "a", name: "b", root: { name: "x" } }]) expect(readLayout(bad)).toBeUndefined();
    expect(readBody({ text: [{ blank: "nobody" }] }, [])).toBeUndefined();
  });
  it("has examples that are whole", () => {
    for (const layout of EXAMPLES) {
      expect(readLayout(JSON.parse(JSON.stringify(layout)))).toEqual(layout);
      for (const file of filesOf(layout.root)) expect(exampleBody(file.body)).toBeDefined();
      expect(rowsOf(layout, (id) => layout.blanks.find((b) => b.id === id)?.example ?? "", { base: "" }).filter((row) => row.problem)).toEqual([]);
      expect(amount(countOf(layout.root).folders, countOf(layout.root).files)).toMatch(/folders and \d files?/);
    }
  });
  it("finds the same blanks and items again in a folder made with it", async () => {
    const layout = await kept();
    const found = await look({ "Work/Quay books 2027": [{ name: "Brief", kind: "dir", size: 0 }, { name: "Invoices", kind: "dir", size: 0 }, { name: "README.md", kind: "file", size: 4 }] }, "Work/Quay books 2027");
    const old = fromLayout(layout, found.root, () => `x${n++}`)!;
    expect(old.words.map((w) => [w.name, w.value])).toEqual([["Client", "Quay books"], ["Year", "2027"]]);
    expect([...old.picks]).toEqual(["Work/Quay books 2027/Brief", "Work/Quay books 2027/README.md"]);
    expect([...old.fresh]).toEqual(["Work/Quay books 2027/Invoices"]);
  });
});

describe("making it", () => {
  const disk = (files: Record<string, string> = {}) => {
    const fake = fakeCtx(files), at = (path: string) => `\${workspace}/${path}`;
    const steps: MakeSteps = {
      folder: async (path) => (await fake.ctx.cap<{ created?: boolean }>("host.fs", "mkdir", { path: at(path) })).created === true,
      create: async (path, bytes) => { await fake.ctx.cap("host.fs", "create", { path: at(path), content: Buffer.from(bytes).toString("base64"), encoding: "base64" }); },
      kind: async (path) => (await fake.ctx.cap<{ kind?: string }>("host.fs", "stat", { path: at(path) })).kind,
      words: (e) => (e as Error).message,
    };
    return { fake, steps };
  };
  const client = EXAMPLES[0]!, value = (id: string) => id === "client" ? "Quay books" : "2027";
  const all = (rows: ReturnType<typeof rowsOf>) => new Map(rows.flatMap((row) => row.file ? [[row.key, bytesFor(exampleBody(row.file.body)!, value, client.blanks)] as const] : []));
  const watch = { go: () => true, progress: () => {} };

  it("makes all of it, with the words filled in inside the texts", async () => {
    const { fake, steps } = disk(), rows = rowsOf(client, value, { base: "" }), made = await make(rows, all(rows), steps, watch);
    expect(made.done).toEqual([{ from: "Quay books 2027", to: "Quay books 2027" }]);
    expect(madeWords(made, rows.length, "Quay books 2027", true)).toBe("Made “Quay books 2027” with 6 folders and 3 files.");
    expect(fake.files.get("Quay books 2027/README.md")?.content).toMatch(/^# Quay books\n\nWork for Quay books, 2027\./);
    expect(fake.dirs.has("Quay books 2027/Messages")).toBe(true);
  });
  it("never replaces what came in between, and says what was made when a step fails", async () => {
    const { fake, steps } = disk({ "Quay books 2027/README.md": "mine" }), rows = rowsOf(client, value, { base: "" });
    const flaky: MakeSteps = { ...steps, folder: async (path) => { if (path.endsWith("Brief")) throw new Error("The disk is full."); return steps.folder(path); } };
    const made = await make(rows, all(rows), flaky, watch);
    expect(fake.files.get("Quay books 2027/README.md")?.content).toBe("mine");
    expect(made.failed).toEqual([{ path: "Quay books 2027/Brief", why: "The disk is full. What goes in it was not made either." }]);
    expect(madeWords(made, rows.length, "Quay books 2027", false)).toBe("Made 5 folders and 1 file of 10 items in “Quay books 2027”. 2 were already here and were left alone.");
  });
  it("says so when a text blank was left empty", () => { expect(new TextDecoder().decode(bytesFor({ text: ["For ", { blank: "client" }] }, () => "", client.blanks))).toBe("For [Client]"); });
  it("stops between two items", async () => {
    const { steps } = disk(), rows = rowsOf(client, value, { base: "" });
    let left = 3;
    const made = await make(rows, all(rows), steps, { go: () => left-- > 0, progress: () => {} });
    expect(madeWords(made, rows.length, "Quay books 2027", true)).toBe("Made 2 folders and 1 file of 10 items in “Quay books 2027”. Stopped before the rest.");
  });
  it("describes what it made as the move to Trash does, so a change since stops the Undo", async () => {
    const { fake, steps } = disk(), rows = rowsOf(client, value, { base: "" });
    await make(rows, all(rows), steps, watch);
    const cap = (op: string) => (path: string) => fake.ctx.cap<any>("host.fs", op, { path: `\${workspace}/${path}` });
    const state = await stateOf("Quay books 2027", { stat: cap("stat"), list: async (path) => (await cap("list")(path)).entries });
    const file = fake.files.get("Quay books 2027/README.md")!;
    fake.files.set("Quay books 2027/README.md", { content: `${file.content} more`, kind: "file", mtime: file.mtime });
    await expect(worker["files.trash.v1"]({ path: "Quay books 2027", expectedState: state }, fake.ctx)).rejects.toThrow(/changed since/);
    fake.files.set("Quay books 2027/README.md", file);
    await expect(worker["files.trash.v1"]({ path: "Quay books 2027", expectedState: state }, fake.ctx)).resolves.toMatchObject({ item: { from: "Quay books 2027" } });
  });
});
