// @vitest-environment happy-dom
// Quick actions on a record of a made app (core/app/quickActs.ts): which ones a table gets, what a record offers to whom, and the
// buttons in the packaged page, for one person and for two over one pretend Portal.
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { quickActs, type QuickIo, quickPlans } from "../src/core/app/quickActs";
import { tablesOf } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import { makeReady, READY } from "../src/core/ready";
import type { AppDraft, Draft } from "../src/core/types";
import { office } from "./office";

const iso = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
type Fields = Record<string, string>;
const declared = (tables: Record<string, Fields>) => `<script type="application/json" data-mini-tables>${JSON.stringify(Object.fromEntries(Object.entries(tables).map(([n, fields]) => [n, { one: n, title: Object.keys(fields)[0], fields }])))}</script>`;
const plan = (fields: Fields) => quickPlans(tablesOf(declared({ things: { title: "text!", ...fields } }))).things;
const NOW = new Date(2026, 11, 28, 9, 5);
const words = (fields: Fields, r: Record<string, unknown>, io: Partial<QuickIo> = {}) => quickActs(plan(fields), r, { now: NOW, me: "Priya Nair", ...io }).map((a) => a.words);

describe("what a table's records can be done with", () => {
  it("takes the next step in the app's own words, and Done at once while the way is short", () => {
    const f = { status: "choice: Open | Doing | Done" };
    expect(words(f, { status: "Open" })).toEqual(["Doing", "Done"]);
    expect(words(f, { status: "Doing" })).toEqual(["Done"]);
    expect(words(f, { status: "Done" })).toEqual([]);
    expect(words({ stage: "choice: New | Call | Visit | Offer | Closed" }, { stage: "New" })).toEqual(["Call"]);
  });

  it("knows an option by what it was called before a person gave it another word", () => {
    const of = (was: Fields, status: string, r: Record<string, unknown>) => {
      const html = `<script type="application/json" data-mini-tables>${JSON.stringify({ jobs: { one: "job", title: "title", was: { status: was }, fields: { title: "text!", askedBy: "text", status } } })}</script>`;
      return quickActs(quickPlans(tablesOf(html)).jobs, r, { now: NOW, me: "Priya Nair" }).map((a) => a.words);
    };
    const short: [Fields, string] = [{ Done: "Wrapped up" }, "choice: Open | Doing | Wrapped up"];
    expect(of(...short, { status: "Open" })).toEqual(["Doing", "Wrapped up"]);
    expect(of(...short, { status: "Wrapped up" })).toEqual([]);
    const asked: [Fields, string] = [{ Approved: "Go ahead", "Sent back": "Rework" }, "choice: Waiting | Go ahead | Rework"];
    expect(of(...asked, { status: "Waiting", askedBy: "Ben Ode" })).toEqual(["Go ahead", "Rework"]);
    expect(of(...asked, { status: "Waiting", askedBy: "Priya Nair" })).toEqual([]);
  });

  it("goes round what nobody works towards, and leaves alone what only says how things are", () => {
    const deal = { stage: "choice: New | Talking | Won | Lost" };
    expect(plan(deal)?.steps?.Talking ?? ["Won"]).toEqual(["Won"]);
    expect(words({ status: "choice: Planned | In progress | Waiting | Done" }, { status: "In progress" })).toEqual(["Done"]);
    expect(plan({ state: "choice: Works | In repair | Missing | No longer used" })).toBeUndefined();
    expect(plan({ status: "choice: Decided | Thinking about it | Changed" })).toBeUndefined();
    expect(plan({ kind: "choice: Blog | Video", size: "number", on: "date" })).toBeUndefined();
  });

  it("never offers to say that something goes worse, or better", () => {
    const health = { health: "choice: Good | Watch | At risk | Left", owner: "text" }, going = { status: "choice: On track | At risk | Done" };
    for (const is of ["Good", "Watch", "At risk"]) expect(words(health, { health: is })).toEqual([]);
    expect(words(going, { status: "On track" })).toEqual(["Done"]);
  });

  it("moves no line of a log on, and nobody who is what the list is of", async () => {
    expect(quickPlans(tablesOf(declared({ logs: { line: "text!", what: "choice: Started | Stopped | Done" } })))).toEqual({});
    expect(quickPlans(tablesOf(declared({ member: { name: "text!", state: "choice: Member | Trying it out | Left" } })))).toEqual({});
    expect(Object.keys(quickPlans(tablesOf((await makeReady("jobs")).html)))).toEqual(["jobs"]);
  });

  it("ends what has only a tick or a day for it, once", () => {
    expect(words({ done: "yesno" }, { done: false })).toEqual(["Done"]);
    expect(words({ done: "yesno" }, { done: true })).toEqual([]);
    const lent = plan({ returned: "date", dueBack: "date" });
    expect(quickActs(lent, { dueBack: "2026-12-20" }, { now: NOW, me: "" }).map((a) => [a.words, a.values])).toEqual([["Returned", { returned: "2026-12-28" }], ["Tomorrow", { dueBack: "2026-12-29" }]]);
    expect(quickActs(lent, { returned: "2026-12-27", dueBack: "2026-12-20" }, { now: NOW, me: "" })).toEqual([]);
  });

  it("offers to take what nobody has, and only to somebody whose name is known", () => {
    const f = { owner: "text", status: "choice: Open | Doing | Done" };
    expect(words(f, { status: "Open" })).toEqual(["Take it", "Doing", "Done"]);
    expect(words(f, { status: "Open" }, { me: "" })).toEqual(["Doing", "Done"]);
    expect(words(f, { status: "Open", owner: "Ben Ode" })).toEqual(["Doing", "Done"]);
    expect(quickActs(plan(f), { status: "Open" }, { now: NOW, me: "Priya Nair" })[0]?.values).toEqual({ owner: "Priya Nair" });
  });

  it("moves a day to tomorrow when it is late or today, and only one's own", () => {
    const f = { owner: "text", due: "date", done: "yesno" };
    expect(words(f, { owner: "Priya", due: "2026-12-28" })).toEqual(["Done", "Tomorrow"]);
    expect(words(f, { owner: "Priya Nair", due: "2026-12-29" })).toEqual(["Done"]);
    expect(words(f, { owner: "Ben Ode", due: "2026-12-01" })).toEqual(["Done"]);
    // The day a contract ends is not the person's to move.
    expect(plan({ status: "choice: Open | Done", expires: "date" })?.due).toBeUndefined();
    expect(quickActs(plan({ due: "datetime", done: "yesno" }), { due: "2026-12-28T14:30" }, { now: NOW, me: "" })[1]?.values).toEqual({ due: "2026-12-29T14:30" });
  });

  it("shows a yes with its no, to who is to answer, and never to who asked", () => {
    const f = { askedBy: "text", approver: "text", state: "choice: Waiting | Approved | Sent back | Ordered" };
    const r = { state: "Waiting", askedBy: "Ben Ode", approver: "Priya Nair" };
    expect(words(f, r)).toEqual(["Approved", "Sent back"]);
    expect(words(f, r, { me: "Ben Ode" })).toEqual([]);
    expect(words(f, r, { me: "Cara Lind" })).toEqual([]);
    // Shared, and nobody knows who this is: in the launcher.
    expect(words(f, r, { me: "", unsaid: true })).toEqual([]);
    expect(words({ owner: "text", due: "date", done: "yesno" }, { owner: "Ben Ode", due: "2026-12-01" }, { me: "", unsaid: true })).toEqual(["Done"]);
    const open = { askedBy: "text", state: "choice: Waiting | Approved | Sent back" };
    expect(words(open, { state: "Waiting", askedBy: "Ben Ode" })).toEqual(["Approved", "Sent back"]);
    expect(words(open, { state: "Waiting", askedBy: "Priya Nair" })).toEqual([]);
    expect(words(open, { state: "Waiting", mine: true })).toEqual([]);
  });

  it("gives every ready-made app values that its own table takes", async () => {
    let some = 0;
    for (const app of READY) {
      const tables = tablesOf((await makeReady(app.id)).html);
      for (const [name, p] of Object.entries(quickPlans(tables))) {
        some++;
        const t = tables.find((x) => x.name === name), options = t?.fields.find((x) => x.name === p.field)?.options ?? [];
        for (const w of [...Object.entries(p.steps ?? {}).flat(2), ...(p.end ? [p.end] : [])]) expect(options, `${app.id} ${name}`).toContain(w);
        for (const f of [p.who, p.due, p.done]) if (f) expect(t?.fields.map((x) => x.name), `${app.id} ${name}`).toContain(f);
      }
    }
    expect(some).toBeGreaterThan(20);
  }, 60000);
});

const TASKS = { tasks: { title: "text!", owner: "text", status: "choice: Open | Doing | Done", due: "date" } };
const page = (lang = "en", script = "") => `<!doctype html><html lang="${lang}"><head><title>Team</title></head><body><main class="page"><header><h1>Team</h1></header><div data-mini-team></div><ul id="list"></ul></main>${declared(TASKS)}<script>
const tasks = mini.table("tasks"), list = document.getElementById("list");
window.api = { tasks, mini };
const draw = () => { list.replaceChildren(...tasks.all().map((t) => { const li = document.createElement("li"), open = document.createElement("button"); open.dataset.key = "open " + t.id; open.textContent = t.title; open.onclick = () => { window.opened = t.id; }; li.onclick = () => { window.under = true; }; li.append(open, mini.quick("tasks", t)); return li; })); };
tasks.onChange(draw); draw();
${script}
document.body.setAttribute("data-started", "");
</script></body></html>`;
const draft = (html = page()): Draft => ({ ...withApp(draftOf("focus"), { html, header: { name: "Team", description: "Work.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} } as AppDraft), name: "Team" });
/** The same page as somebody who writes German has it: English names in the code, German words on the page. */
const german = () => page("de").replace("choice: Open | Doing | Done", "choice: Offen | In Arbeit | Erledigt");
const wait = (what: () => void) => vi.waitFor(what, { timeout: 3000, interval: 10 });
type P = ReturnType<ReturnType<typeof office>["person"]>;
// biome-ignore lint/suspicious/noExplicitAny: the page's own functions, as its script has them
const api = (p: P) => (p.win as any).api;
const doc = (p: P) => (p.win as unknown as Window).document;
const buttons = (p: P) => [...doc(p).querySelectorAll<HTMLButtonElement>("#list .mini-quick:not([hidden]) button")];
const names = (p: P) => buttons(p).map((b) => b.getAttribute("aria-label"));
const press = (p: P, label: string) => { const b = buttons(p).find((x) => x.getAttribute("aria-label") === label); if (!b) throw new Error(`no "${label}" in ${names(p).join(", ")}`); b.focus(); b.click(); };
async function one(html?: string) {
  const p = office(draft(html)).person("Priya Nair");
  await wait(() => expect(doc(p).querySelector("[data-started]")).toBeTruthy());
  return p;
}

describe("the buttons at the end of a row", () => {
  it("change the record in place, say so with Undo, and leave the row under them alone", async () => {
    const p = await one();
    const t = api(p).tasks.add({ title: "Book the hall", status: "Open" });
    await wait(() => expect(names(p)).toEqual(["Doing: Book the hall", "Done: Book the hall"]));
    expect(buttons(p).map((b) => b.textContent)).toEqual(["Doing", ""]);
    press(p, "Done: Book the hall");
    expect(api(p).tasks.get(t.id).status).toBe("Done");
    await wait(() => expect(names(p)).toEqual([]));
    // biome-ignore lint/suspicious/noExplicitAny: set by the page
    expect((p.win as any).under).toBeUndefined();
    const said = () => doc(p).querySelector("[data-mini-quick-said]");
    await wait(() => expect(said()?.textContent).toBe("Book the hall: DoneUndo"));
    // Whoever goes by keyboard is still at that record.
    await wait(() => expect(doc(p).activeElement?.textContent).toBe("Book the hall"));
    said()?.querySelector("button")?.click();
    expect(api(p).tasks.get(t.id).status).toBe("Open");
  });

  it("take one step for a double press", async () => {
    const p = await one();
    const t = api(p).tasks.add({ title: "Posters", status: "Open" });
    await wait(() => expect(names(p).length).toBe(2));
    press(p, "Doing: Posters");
    await wait(() => expect(names(p)).toEqual(["Done: Posters"]));
    press(p, "Done: Posters");
    expect(api(p).tasks.get(t.id).status).toBe("Doing");
  });

  it("take back with their Undo what the app set by itself for that step", async () => {
    const ruled = page().replace('"title":"title"', '"title":"title","rules":{"status: Done":{"finished?":"today"}}').replace('"due":"date"', '"due":"date","finished":"date"');
    const p = await one(ruled), t = api(p).tasks.add({ title: "Flyers", status: "Doing" });
    await wait(() => expect(names(p)).toEqual(["Done: Flyers"]));
    press(p, "Done: Flyers");
    expect(api(p).tasks.get(t.id).finished).toBe(iso(0));
    await wait(() => expect(doc(p).querySelector("[data-mini-quick-said] button")).toBeTruthy());
    expect(doc(p).querySelector("[data-mini-acted]")).toBeTruthy();
    doc(p).querySelector<HTMLButtonElement>("[data-mini-quick-said] button")?.click();
    expect(api(p).tasks.get(t.id)).toMatchObject({ status: "Doing", finished: null });
    await wait(() => expect(doc(p).querySelector("[data-mini-acted]")).toBeNull());
  });

  it("speak the app's language, with its own words for a status", async () => {
    const p = await one(german());
    const t = api(p).tasks.add({ title: "Saal", status: "Offen", due: iso(-1) });
    await wait(() => expect(names(p)).toEqual(["In Arbeit: Saal", "Erledigt: Saal"]));
    expect(buttons(p).map((b) => b.title)).toEqual(["Auf „In Arbeit“ setzen", "Auf „Erledigt“ setzen"]);
    expect(api(p).mini.quick("tasks", api(p).tasks.get(t.id), { most: 3, words: true }).textContent).toBe("In ArbeitErledigtMorgen");
    press(p, "Erledigt: Saal");
    expect(api(p).tasks.get(t.id).status).toBe("Erledigt");
    const said = () => doc(p).querySelector("[data-mini-quick-said]");
    await wait(() => expect(said()?.textContent).toBe("Saal: ErledigtRückgängig"));
    said()?.querySelector("button")?.click();
    expect(api(p).tasks.get(t.id).status).toBe("Offen");
    // Not a second press on the same record in one go.
    await new Promise((r) => setTimeout(r, 550));
    api(p).mini.quick("tasks", api(p).tasks.get(t.id), { most: 3 }).querySelectorAll("button")[2]?.click();
    expect(api(p).tasks.get(t.id).due).toBe(iso(1));
    await wait(() => expect(said()?.textContent).toBe("Saal auf morgen verschobenRückgängig"));
  });

  it("are not there in a language Mini has no words of", async () => {
    const p = await one(page("cy"));
    api(p).tasks.add({ title: "Neuadd", status: "Open" });
    await wait(() => expect(doc(p).querySelectorAll("#list li").length).toBe(1));
    expect(names(p)).toEqual([]);
  });
});

describe("two people on one app", () => {
  async function team(role?: string, html?: string, first = ["Doing: Book the hall", "Done: Book the hall"], status = "Open") {
    const all = office(draft(html)), priya = all.person("Priya Nair");
    await wait(() => expect(doc(priya).querySelector("[data-started]")).toBeTruthy());
    api(priya).tasks.add({ title: "Book the hall", status, due: iso(-1) });
    // Private records have nobody to take them from.
    await wait(() => expect(names(priya)).toEqual(first));
    // The line above them speaks the app's language too.
    const words = html ? { share: "Teilen", mine: /Mit meine[mn] \d+ Eintr[aä]g(en)? teilen/, own: "Mit meinen Einträgen teilen", shared: /Mit .+ geteilt/, open: "Geteilte Einträge öffnen" } : { share: "Share", mine: /Share with my \d+ records?/, own: "Share with my records", shared: /Shared with/, open: "Open the shared records" };
    await wait(() => expect(priya.bar()).toContain(words.share));
    priya.press(words.share);
    await wait(() => priya.press(words.mine.exec(priya.bar())?.[0] ?? words.own));
    await wait(() => expect(priya.bar()).toMatch(words.shared));
    const ben = all.person("Ben Ode", role ?? "member");
    await wait(() => ben.press(words.open));
    await wait(() => expect(api(ben).tasks.all().length).toBe(1));
    return { priya, ben };
  }

  it("take what nobody has, and the other sees who has it", async () => {
    const { priya, ben } = await team();
    await wait(() => expect(names(ben)[0]).toBe("Take it: Book the hall"));
    press(ben, "Take it: Book the hall");
    await wait(() => expect(api(priya).tasks.all()[0].owner).toBe("Ben Ode"));
    await wait(() => expect(names(priya)).toEqual(["Doing: Book the hall", "Done: Book the hall"]));
  });

  it("tell the second of two who take it in the same moment who has it", async () => {
    const { priya, ben } = await team(), take = "Take it: Book the hall";
    await wait(() => expect([names(ben)[0], names(priya)[0]]).toEqual([take, take]));
    press(ben, take);
    press(priya, take);
    const said = (p: typeof ben) => doc(p).querySelector("[data-mini-quick-said]")?.textContent;
    await wait(() => expect([said(ben), said(priya)]).toEqual(["Book the hall is yoursUndo", "Ben Ode already has Book the hall"]));
    expect(api(priya).tasks.all()[0].owner).toBe("Ben Ode");
  });

  it("take it in the app's language", async () => {
    const { priya, ben } = await team(undefined, german(), ["In Arbeit: Book the hall", "Erledigt: Book the hall"], "Offen");
    await wait(() => expect(names(ben)[0]).toBe("Übernehmen: Book the hall"));
    press(ben, "Übernehmen: Book the hall");
    await wait(() => expect(doc(ben).querySelector("[data-mini-quick-said]")?.textContent).toBe("Book the hall ist jetzt Ihre AufgabeRückgängig"));
    await wait(() => expect(api(priya).tasks.all()[0].owner).toBe("Ben Ode"));
  });

  it("offer nothing to who can only look", async () => {
    const { ben } = await team("viewer");
    await wait(() => expect(doc(ben).querySelectorAll("#list li").length).toBe(1));
    expect(api(ben).mini.can("edit", "tasks", api(ben).tasks.all()[0].id)).toBe(false);
    expect(names(ben)).toEqual([]);
  });
});

describe("the other places", () => {
  it("choose which ones, how many and in words, and say what was done themselves", async () => {
    const p = await one();
    const t = api(p).tasks.add({ title: "Chairs", status: "Open", due: iso(-3) });
    expect(api(p).mini.quick("tasks", api(p).tasks.get(t.id), { most: 3, words: true }).textContent).toBe("DoingDoneTomorrow");
    expect(api(p).mini.quick("tasks", api(p).tasks.get(t.id), { skip: ["next", "done"] }).textContent).toBe("Tomorrow");
    expect(() => api(p).mini.quick("nothing", {})).toThrow(/no table/);
    const said: unknown[] = [];
    const box = api(p).mini.quick("tasks", api(p).tasks.get(t.id), { most: 3, said: (text: string, undo: () => void) => said.push([text, undo]) }) as HTMLElement;
    box.querySelectorAll("button")[2]?.click();
    expect(api(p).tasks.get(t.id).due).toBe(iso(1));
    const [text, undo] = said[0] as [string, () => void];
    expect(text).toBe("Chairs moved to tomorrow");
    // What a teammate changed in the meantime is not taken back with it.
    api(p).tasks.update(t.id, { due: iso(5) });
    undo();
    expect(api(p).tasks.get(t.id).due).toBe(iso(5));
  });
});
