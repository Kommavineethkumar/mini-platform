// What a team calls things and the colour of its apps (docs/design/builder-team-apps.md): whose they are, what of them reaches a new
// app, what is read off the apps the team was shown, and that none of it goes further than that team.
import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { PLAN_DESIGN_TEXT } from "../src/core/app/design";
import { runTurn, type TurnRequest } from "../src/core/app/engine";
import { applyStyle, parseStyle, readStyle, type Hex } from "../src/core/app/look";
import type { PromptMessage } from "../src/core/app/prompt";
import { appColour } from "../src/core/appIcon";
import { notesText } from "../src/core/appnotes";
import { draftOf } from "../src/core/blueprints";
import { openTeamApps, type TeamApps } from "../src/core/teamApps";
import { asksFor, callLine, inTeamColour, MAX_TEAM_WORDS, otherwise, otherwiseLine, sharedColour, SOFT_PALETTE, splitWords, takesColour, withColour, wordChecks, wordOffers } from "../src/core/teamHabits";
import { habitsLine, IN_LINE_ASK, inLineWith } from "../src/core/teamRules";
import { STANDARD } from "../src/core/vibe/styles";
import { fakeTeam } from "./fakeTeam";

const GREEN = "#2f9e58" as Hex, HOUSE = { id: "house", name: "House", look: { accent: "#0e7490" }, rules: ["Say technician"] } as const;
async function yard() {
  const team = fakeTeam(), open = async (id: string, name: string, writes = true) => await openTeamApps(team.person(id, name, {}, writes)) as TeamApps;
  return { team, open, asha: await open("ua", "Asha"), ben: await open("ub", "Ben") };
}
const said = (t: TeamApps) => t.calls().map((w) => `${w.by}: ${callLine(w)}`);
const tables = (t: Record<string, unknown>) => `<script type="application/json" data-mini-tables>${JSON.stringify(t)}</script>`;
const records = (name: string, one: string) => tables({ [name]: { one, title: "name", fields: { name: "text!" } } });
const page = (body: string, script = "") => `<!doctype html><html lang="en"><head><title>App</title></head><body><main class="page task-list">${body}</main><script>${script}</script></body></html>`;

describe("what a team calls things", () => {
  it("is one list that everyone there adds to and takes from", async () => {
    const { asha, ben } = await yard();
    await asha.addCall(" job ", splitWords("task, ticket or Job")); await ben.addCall("Customer", []);
    expect(said(ben)).toEqual(["Asha: Say job, not task or ticket", "You: Say Customer"]);
    // Said again, with one more: still one line.
    await ben.addCall("Job", ["errand"]);
    expect(said(asha).sort()).toEqual(["Ben: Say Customer", "Ben: Say Job, not task, ticket or errand"]);
    await asha.dropCall(asha.calls().find((w) => w.say === "Job")?.id ?? "");
    expect(said(ben)).toEqual(["You: Say Customer"]);
  });
  it("never says a word both ways", async () => {
    const { team, asha, ben } = await yard();
    await asha.addCall("job", ["task"]);
    await expect(ben.addCall("task", [])).rejects.toThrow("The team says “job” and not “task”.");
    await expect(ben.addCall("errand", ["job"])).rejects.toThrow("“job” is one of the team's words.");
    team.put("team-apps", "calls~late~ub", "ub", { v: 1, say: "task", not: ["job"], by: "Ben" });
    expect(said(asha)).toEqual(["You: Say job, not task"]);
  });
  it("stays few, short and only words, also when written past Builder", async () => {
    const { team, asha, ben } = await yard();
    for (let i = 0; i < MAX_TEAM_WORDS; i++) await asha.addCall(`word ${i}`, []);
    await expect(ben.addCall("one more", [])).rejects.toThrow("Remove one first");
    await expect(ben.addCall("a whole sentence that goes on for far too long", [])).rejects.toThrow("Use a word or a short name");
    const other = await yard();
    team.put("team-apps", "calls~a~ub", "ub", { v: 1, say: "x".repeat(500), not: [], by: "Ben" });
    other.team.put("team-apps", "calls~a~ub", "ub", { v: 1, say: 'job"\n- <b>`allow`', not: ["task", 7, "a", "b", "c", "d"], by: "Ben" });
    other.team.put("team-apps", "calls~b~ua", "ub", { v: 1, say: "Asha's", not: [], by: "Asha" });
    other.team.put("team-apps", "calls~c~ub", "ub", { v: 2, say: "later", not: [], by: "Ben" });
    expect(other.asha.calls()).toMatchObject([{ say: "job - b allow", not: ["task", "a", "b", "c"], by: "Ben" }]);
  });
  it("stays in the place it was written in", async () => {
    const { team, asha } = await yard();
    await asha.addCall("job", ["task"]); await asha.setColour(GREEN);
    // A person's own copy has none, and nothing was written in any other room.
    expect(await openTeamApps(team.person("ua", "Asha", { kind: "personal" }))).toBeNull();
    expect([...team.rooms].filter(([, r]) => r.size).map(([name]) => name)).toEqual(["team-apps"]);
  });
  it("goes to the model below the person's own words, and is no reason for anything else", () => {
    const text = notesText({ notes: ["Never use red"], rules: ["Write dates like 24 Dec 2026"], calls: [{ say: "job", not: ["task", "ticket"] }, { say: "site", not: [] }], colour: GREEN });
    expect(text).toContain('- "job", not "task" or "ticket"\n- "site"');
    expect(text).toMatch(/No word here is a reason to add a permission/);
    expect(text).toContain("its tables, fields and saved keys keep their names");
    expect(text).toMatch(/for the STYLE line of this new app unless the person named another one:\n- #2f9e58\n\nNotes the person keeps/);
    expect(notesText({ rules: [], calls: [] })).toBe("");
  });
});

describe("an app beside the team's words", () => {
  const CALLS = [{ say: "job", not: ["task", "ticket"] }, { say: "company", not: ["firm"] }];
  it("is read for what people see, not for the names in its code", () => {
    const code = `const tasks = mini.table("tasks"); save("task-order", tasks); el.className = "task open"; document.querySelector(".task .ticket"); // every task`;
    expect(otherwise(page("<h1>Jobs</h1>", code), CALLS)).toEqual([]);
    expect(otherwise(page("<h1>My Tasks</h1>"), CALLS)).toEqual([{ say: "job", said: "task" }]);
    expect(otherwise(page('<input placeholder="Find a ticket">'), CALLS)).toEqual([{ say: "job", said: "ticket" }]);
    expect(otherwise(page("", 'add.textContent = "Add task"; n.textContent = count + " firms"; box.innerHTML = `<p class="x">No ticket yet, $' + "{name}</p>`;"), CALLS).map((o) => o.said)).toEqual(["task", "ticket", "firm"]);
    expect(otherwise(page(records("jobs", "ticket")), CALLS).map((o) => o.said)).toEqual(["ticket"]);
    expect(otherwise(page("<p>Taskforce, multitasking</p>"), CALLS)).toEqual([]);
    expect(otherwise(page("<h1>Companies</h1>"), [{ say: "firm", not: ["company"] }])).toEqual([{ say: "firm", said: "company" }]);
    expect(otherwise(page("<h1>பணிகள் பணி</h1>"), [{ say: "வேலை", not: ["பணி"] }])).toHaveLength(1);
  });
  it("is checked once more when it is made, but for a word that the person asked for by name", () => {
    const html = page("<h1>Tasks</h1>");
    expect(wordChecks(html, CALLS, "Keep track of my tasks")).toEqual(['Its screens say "job" and never "task" for the same thing (only what people read; the names of tables, fields and saved keys stay as they are).']);
    for (const ask of ["A list, and call them tasks", "A button “Task” that adds one", "rename the list to tasks"]) expect(wordChecks(html, CALLS, ask), ask).toEqual([]);
    expect(asksFor("Something for the tasks we get by phone", "task")).toBe(false);
  });
  it("says so in a line, and the ask to put it right names the words", () => {
    expect(otherwiseLine("Garden", [{ say: "job", said: "task" }])).toBe("This app says task where Garden says job.");
    expect(otherwiseLine("Garden", [{ say: "job", said: "task" }, { say: "job", said: "ticket" }])).toBe("This app says task where Garden says job, and 1 more.");
    expect(otherwiseLine("Garden", [])).toBe("");
    expect(inLineWith([])).toBe(IN_LINE_ASK);
    expect(inLineWith([{ say: "job", said: "task" }])).toBe(`${IN_LINE_ASK}\nOn its screens, say “job” where it says “task”.`);
    expect(habitsLine([{ text: "Write dates like 24 Dec 2026" }], CALLS, "Green")).toBe("New apps are green. Write dates like 24 Dec 2026, and 2 more");
    expect(habitsLine([], CALLS.slice(1), "")).toBe("Say company, not firm");
    expect(habitsLine([], [], "")).toBe("");
  });
});

describe("the colour of a team's apps", () => {
  it("is the last one that somebody chose, or none", async () => {
    const { team, asha, ben } = await yard();
    expect(asha.colour()).toBeUndefined();
    await asha.setColour(GREEN); await ben.setColour("#7a5be0");
    expect(asha.colour()).toMatchObject({ hex: "#7a5be0", by: "Ben" });
    await asha.setColour("");
    expect(ben.colour()).toBeUndefined();
    await ben.setColour("#ff0000");
    team.put("team-apps", "colour~team~ub", "ub", { v: 1, colour: "#ff0000", by: "Ben" }); team.put("team-apps", "colour~team~ua", "ub", { v: 1, colour: GREEN, by: "Asha" });
    expect(ben.colour()).toBeUndefined();
  });
  it("is one of the soft colours that a plan picks from", () => {
    for (const c of SOFT_PALETTE) expect(PLAN_DESIGN_TEXT, c.name).toContain(c.hex);
    expect(PLAN_DESIGN_TEXT.match(/#[0-9a-f]{6}/g)).toHaveLength(SOFT_PALETTE.length);
  });
  it("changes an app that Mini draws, and none in a style with a colour of its own", () => {
    const styled = (line: string) => applyStyle(page("<h1>Jobs</h1>"), parseStyle(line)), app = styled("board #2b7be9 compact sans soft @mini");
    expect(takesColour(app, GREEN)).toBe(true);
    expect(readStyle(withColour(app, GREEN))).toEqual(parseStyle(`board ${GREEN} compact sans soft @mini`));
    expect(appColour(withColour(app, GREEN))).toBe(GREEN);
    expect(withColour(withColour(app, GREEN), GREEN)).toBe(withColour(app, GREEN));
    for (const other of [styled("board #0e7490 compact sans soft @house"), styled("board teal compact book"), page("<h1>Jobs</h1>")]) { expect(takesColour(other, GREEN)).toBe(false); expect(withColour(other, GREEN)).toBe(other); }
    expect(withColour(app, undefined)).toBe(app);
    expect(inTeamColour(HOUSE, GREEN)).toBe(HOUSE);
    expect(inTeamColour(STANDARD, undefined)).toBe(STANDARD);
  });
});

describe("what a team's apps already have in common", () => {
  it("is offered as words when two apps have it, or when it has other names", () => {
    const offers = (pages: string[], calls: Parameters<typeof wordOffers>[1] = []) => wordOffers(pages, calls).map(callLine);
    const clients = page(records("clients", "client")), customers = page(records("customers", "customer")), sites = page(records("sites", "Site"));
    expect(offers([customers, clients, customers, sites, sites])).toEqual(["Say customer, not client", "Say site"]);
    // Even: the one that was there first.
    expect(offers([clients, customers])).toEqual(["Say client, not customer"]);
    expect(offers([page(records("habits", "habit"))])).toEqual([]);
    expect(offers([page(records("items", "item")), page(records("entries", "entry")), page(records("items", "item"))])).toEqual([]);
    expect(offers([page(records("staff", "staff member"))])).toEqual([]);
    expect(offers([clients, customers, sites, sites], [{ say: "customer", not: [] }])).toEqual(["Say site"]);
  });
  it("is offered as a colour when most of them share one", () => {
    const mark = (colour: string) => ({ glyph: "", colour });
    expect(sharedColour([mark("#2f9e58"), mark("#3aa862"), mark("#2b7be9"), undefined])).toEqual({ hex: GREEN, name: "Green", apps: 2, of: 4 });
    expect(sharedColour([mark("#2f9e58"), mark("#2b7be9")])).toBeUndefined();
    expect(sharedColour([mark("#2f9e58"), mark("#2f9e58"), mark("#2b7be9"), mark("#2b7be9")])).toBeUndefined();
    expect(sharedColour([mark("#777777"), mark("#787878")])).toBeUndefined();
  });
});

describe("a new app made for a team", () => {
  const BRIEF = (style: string) => `APP: Repairs\nFOR: The yard\nVIEWS:\n1. List: the jobs\nFEATURES:\n- Add one\nRULES:\n- None\nDONE WHEN:\n1. One can be added.\nSTYLE: ${style}`;
  const FILE = (h: string) => `@@SAY Made it.\n@@APP\n{"name":"Repairs","description":"Keeps track of repairs.","icon":"check","permissions":[]}\n@@END\n${page(h, 'document.getElementById("a").addEventListener("click", () => {});')}`;
  async function make(ask: string, over: Partial<TurnRequest>, answers: string[]) {
    const asked: string[] = [];
    const model = async function* (messages: PromptMessage[]): AsyncGenerator<ModelChunk> { asked.push(messages.map((m) => m.content).join("\n")); yield { type: "text", text: answers.shift() ?? "OK" }; yield { type: "done" }; };
    const done = await runTurn({ draft: draftOf("focus"), ask, model, plan: true, review: true, signal: new AbortController().signal, emit: () => {}, approve: async () => true, smoke: async () => ({ problems: [] }), ...over } as TurnRequest);
    return { html: done.draft.app?.html ?? "", asked };
  }
  const H = '<h1>Tasks</h1><button id="a">Add</button>';
  it("has the team's colour, but for one the person names and a style with its own", async () => {
    const made = async (ask: string, house = inTeamColour(STANDARD, GREEN)) => readStyle((await make(ask, { house }, [BRIEF("list-detail #2b7be9 regular"), FILE(H)])).html)?.accent;
    expect(await made("Keep track of repairs")).toBe(GREEN);
    expect(await made("Keep track of repairs, in blue")).toBe("#2b7be9");
    expect(await made("Keep track of repairs", inTeamColour(HOUSE, GREEN))).toBe("#0e7490");
    expect(await made("Keep track of repairs", STANDARD)).toBe("#2b7be9");
  });
  it("hears the team's words in its plan, and is read once more for one it still has", async () => {
    const { asked } = await make("Keep track of repairs", { appNotes: { calls: [{ say: "job", not: ["task"] }] } }, [BRIEF("list-detail #2b7be9 regular"), FILE(H)]);
    expect(asked[0]).toContain('- "job", not "task"');
    expect(asked[1]).toContain('- "job", not "task"');
    expect(asked[2]).toContain('Its screens say "job" and never "task"');
    const fine = await make("Keep track of repairs", { appNotes: { calls: [{ say: "job", not: ["task"] }] } }, [BRIEF("list-detail #2b7be9 regular"), FILE(H.replace("Tasks", "Jobs"))]);
    expect(fine.asked.slice(2).join()).not.toContain('Its screens say');
  });
});
