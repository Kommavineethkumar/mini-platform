// @vitest-environment happy-dom
// The first page of an app a team shares (core/app/yours.ts): each person's own over all its tables, what waits on them first, and
// everyone's one press away. The packaged page, for two people over one pretend Portal.
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { type AppRecord, recordTools, RECORD_LIMITS, tablesOf } from "../src/core/app/records";
import { type Yours, yourRecords } from "../src/core/app/yours";
import { draftOf } from "../src/core/blueprints";
import type { AppDraft, Draft } from "../src/core/types";
import { composePage } from "../src/core/ready/made";
import helpers from "../src/core/ready/pages/helpers";
import { office } from "./office";

const iso = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const DECLARED = {
  projects: { one: "project", title: "name", fields: { name: "text!", owner: "text" } },
  tasks: { one: "task", title: "title", fields: { title: "text!", owner: "text", askedBy: "text", approver: "text", status: "choice: Open | Doing | Done", due: "date", project: "link: projects", closedBy: "text" } },
};
const page = (script = "", body = '<ul id="list"></ul>') => `<!doctype html><html><head><title>Team</title></head><body><main class="page"><header><h1>Team</h1><button id="new">New task</button></header><div data-mini-team></div><section id="everyone">${body}</section></main><dialog id="form"></dialog><script type="application/json" data-mini-tables>${JSON.stringify(DECLARED)}</script><script>
const tasks = mini.table("tasks"), projects = mini.table("projects"), list = document.getElementById("list");
window.api = { tasks, projects, mini };
const draw = () => { list.textContent = tasks.all().map((t) => t.title).join(", "); };
tasks.onChange(draw); draw();
document.getElementById("new").addEventListener("click", () => { window.pressed = true; if (window.dialog) document.getElementById("form").setAttribute("open", ""); });
${script}
document.body.setAttribute("data-started", "");
</script></body></html>`;
const draft = (html = page()): Draft => ({ ...withApp(draftOf("focus"), { html, header: { name: "Team", description: "Work.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} } as AppDraft), name: "Team" });
const wait = (what: () => void) => vi.waitFor(what, { timeout: 3000, interval: 10 });
type P = ReturnType<ReturnType<typeof office>["person"]>;
// biome-ignore lint/suspicious/noExplicitAny: the page's own functions, as its script has them
const api = (p: P) => (p.win as any).api;
const at = (p: P) => {
  const host = () => p.el("[data-mini-yours]"), root = () => host()?.shadowRoot as unknown as ShadowRoot | undefined;
  const buttons = () => [...(root()?.querySelectorAll("button") ?? [])];
  return {
    host, root,
    shown: () => host()?.getAttribute("data-mini-yours") ?? null,
    text: () => root()?.querySelector(".card")?.textContent ?? "",
    groups: () => [...(root()?.querySelectorAll("section") ?? [])].map((s) => [s.querySelector("h2")?.textContent, ...[...s.querySelectorAll("b")].map((b) => b.textContent)]),
    count: () => root()?.querySelector(".n")?.textContent ?? "",
    press: (words: string) => { const b = buttons().find((x) => x.textContent?.startsWith(words)); if (!b) throw new Error(`no "${words}" in "${root()?.textContent}"`); b.click(); },
  };
};
/** Priya shares an app with four tasks in it, and Ben opens it and joins. */
async function team(o: { html?: string; fill?: (a: ReturnType<typeof api>) => void; role?: string } = {}) {
  const all = office(draft(o.html)), priya = all.person("Priya Nair");
  await wait(() => expect(priya.el("[data-started]")).toBeTruthy());
  const a = api(priya), p = a.projects.add({ name: "Autumn fair" });
  if (o.fill) o.fill(a);
  else {
    a.tasks.add({ title: "Book the hall", owner: "Ben Ode", due: iso(-2), project: p.id });
    a.tasks.add({ title: "Print posters", owner: "Ben", due: iso(1) });
    a.tasks.add({ title: "Order cups", owner: "Priya Nair", askedBy: "Ben Ode" });
    a.tasks.add({ title: "Budget", owner: "Priya Nair", approver: "Ben Ode", due: iso(3) });
    a.tasks.add({ title: "Old one", owner: "Ben Ode", status: "Done", due: iso(-9) });
    a.tasks.add({ title: "Closed by him", owner: "Priya Nair", closedBy: "Ben Ode" });
  }
  await wait(() => expect(priya.bar()).toContain("Share"));
  expect(at(priya).host()).toBeNull();
  priya.press("Share");
  await wait(() => priya.press(/Share with my \d+ records?/.exec(priya.bar())?.[0] ?? "Share with my records"));
  await wait(() => expect(priya.bar()).toContain("Shared with"));
  const open = async (kv?: [string, unknown][], first?: (p: P) => void) => {
    const ben = all.person("Ben Ode", o.role ?? "member", kv ? { kv } : {});
    await wait(() => expect(ben.el("[data-started]")).toBeTruthy());
    first?.(ben);
    if (!kv) await wait(() => ben.press("Open the shared records"));
    await wait(() => expect(api(ben).tasks.all().length).toBeGreaterThan(0));
    return ben;
  };
  return { all, priya, open };
}

describe("the first page of a shared app", () => {
  it("is nowhere while records are private, and starts with what waits on each person once they are shared", async () => {
    const { open, priya } = await team();
    const ben = await open(), h = at(ben);
    await wait(() => expect(h.shown()).toBe("mine"));
    expect(h.groups()).toEqual([["Waiting for your answer1", "Budget"], ["Late1", "Book the hall"], ["Next 7 days1", "Print posters"], ["You asked for1", "Order cups"]]);
    expect(h.count()).toBe("3");
    expect(h.text()).toContain("Task · Autumn fair · Open2 days late");
    expect(h.text()).toContain("Tomorrow");
    // The same app shows Priya hers.
    await wait(() => expect(at(priya).groups()).toEqual([["Next 7 days1", "Budget"], ["Later, or with no date2", "Order cups", "Closed by him"], ["You asked for2", "Book the hall", "Print posters"]]));
  });

  it("keeps the app's name and Mini's line in view, and everyone's is one press away and back", async () => {
    const { open } = await team();
    const ben = await open(), h = at(ben);
    await wait(() => expect(h.shown()).toBe("mine"));
    const kids = [...ben.el(".page").children].map((c) => c.tagName + (c.id || c.getAttributeNames().join()));
    expect(kids.filter((k) => !/samples/.test(k))).toEqual(["HEADER", "DIVdata-mini-team", "DIVdata-mini-yours", "SECTIONeveryone"]);
    h.press("Everyone's");
    expect(h.shown()).toBe("all");
    expect(h.groups()).toEqual([]);
    h.press("Yours");
    expect(h.shown()).toBe("mine");
  });

  it("follows the team's changes, and says so when the last one is finished", async () => {
    const { open, priya } = await team({ fill: (a) => { a.tasks.add({ title: "Book the hall", owner: "Ben Ode" }); } });
    const ben = await open(), h = at(ben);
    await wait(() => expect(h.count()).toBe("1"));
    api(priya).tasks.add({ title: "Chairs", owner: "Ben Ode", due: iso(0) });
    await wait(() => expect(h.groups()).toEqual([["Next 7 days1", "Chairs"], ["Later, or with no date1", "Book the hall"]]));
    for (const t of api(ben).tasks.all()) api(ben).tasks.update(t.id, { status: "Done" });
    await wait(() => expect(h.text()).toContain("Nothing waits for you"));
    expect(h.shown()).toBe("mine");
    h.press("Everyone's");
    expect(h.shown()).toBe("all");
  });

  it("does not turn the page somebody reads when they are given something later", async () => {
    const { open, priya } = await team({ fill: (a) => { a.tasks.add({ title: "Cups", owner: "Priya Nair" }); } });
    const ben = await open(), h = at(ben);
    ben.win.document.dispatchEvent(new ben.win.Event("pointerdown"));
    api(priya).tasks.add({ title: "Chairs", owner: "Ben Ode" });
    await wait(() => expect(h.shown()).toBe("all"));
    expect(h.count()).toBe("1");
  });

  it("does not turn when the first thing somebody presses is the line that opens the shared records, and the next makes something theirs", async () => {
    const { open } = await team({ fill: (a) => { a.tasks.add({ title: "Cups", owner: "Priya Nair" }); } });
    const down = (p: P) => p.win.document.dispatchEvent(new p.win.Event("pointerdown"));
    const ben = await open(undefined, down), h = at(ben);
    down(ben);
    api(ben).tasks.add({ title: "Chairs", owner: "Ben Ode" });
    await wait(() => expect(h.count()).toBe("1"));
    expect(h.shown()).toBe("all");
  });

  it("gives way to the tour of the app, also when it would come up during it, and is there after", async () => {
    const { open } = await team();
    const says = (p: P, up: boolean) => p.win.document.dispatchEvent(new p.win.CustomEvent("mini-tour", { detail: up as never }) as never);
    const ben = await open(), h = at(ben);
    await wait(() => expect(h.shown()).toBe("mine"));
    says(ben, true);
    expect(h.shown()).toBe("all");
    says(ben, false);
    expect(h.shown()).toBe("mine");
    says(ben, true);
    h.press("Yours");
    h.press("Everyone's");
    says(ben, false);
    expect(h.shown()).toBe("all");
  });
  it("waits for a tour that began before the records were there", async () => {
    const { open } = await team();
    const says = (p: P, up: boolean) => p.win.document.dispatchEvent(new p.win.CustomEvent("mini-tour", { detail: up as never }) as never);
    const ben = await open(undefined, (p) => says(p, true)), h = at(ben);
    await wait(() => expect(h.shown()).toBe("all"));
    says(ben, false);
    expect(h.shown()).toBe("mine");
  });

  it("remembers who would rather start with everyone's", async () => {
    const { open } = await team();
    const ben = await open(), h = at(ben);
    await wait(() => expect(h.shown()).toBe("mine"));
    h.press("Open this app with everyone's first");
    await wait(() => expect(ben.kv.get("app:view:#start") ?? [...ben.kv.values()].includes("all")).toBeTruthy());
    const again = at(await open([...ben.kv]));
    await wait(() => expect(again.shown()).toBe("all"));
    again.press("Yours");
    again.press("Open this app with yours first");
    expect(again.shown()).toBe("mine");
  });

  it("opens one where the app shows it, and comes back when the app closes it", async () => {
    const { open } = await team({ html: page('mini.onOpen((r) => { window.opened = r.title; mini.viewing("tasks", r.id); });') });
    const ben = await open(), h = at(ben);
    await wait(() => expect(h.shown()).toBe("mine"));
    h.press("Budget");
    await wait(() => expect((ben.win as unknown as { opened?: string }).opened).toBe("Budget"));
    expect(h.shown()).toBe("all");
    api(ben).mini.viewing();
    expect(h.shown()).toBe("mine");
    // Closing something the app opened itself leads nowhere else.
    h.press("Everyone's");
    api(ben).mini.viewing("tasks", api(ben).tasks.all()[0].id);
    api(ben).mini.viewing();
    expect(h.shown()).toBe("all");
  });

  it("stays behind Mini's own window for an app that has no page for a record", async () => {
    const { open } = await team({ html: page("mini.onOpen(() => false);") });
    const ben = await open(), h = at(ben);
    await wait(() => expect(h.shown()).toBe("mine"));
    h.press("Budget");
    await wait(() => expect(ben.el("mini-record")).toBeTruthy());
    expect(h.shown()).toBe("mine");
  });

  it("gives way when the app's own button shows something below, and stays when that opens a window", async () => {
    const { open } = await team();
    const ben = await open(), h = at(ben), form = ben.el("#form");
    await wait(() => expect(h.shown()).toBe("mine"));
    (ben.win as unknown as { dialog: boolean }).dialog = true;
    form.getClientRects = () => [{}] as unknown as DOMRectList;
    ben.el("#new").click();
    await new Promise((r) => setTimeout(r, 120));
    expect(h.shown()).toBe("mine");
    form.removeAttribute("open");
    (ben.win as unknown as { dialog: boolean }).dialog = false;
    ben.el("#new").click();
    await wait(() => expect(h.shown()).toBe("all"));
  });

  it("stays when somebody presses Manage in the team's line, which draws that line again", async () => {
    const { open } = await team();
    const ben = await open(), h = at(ben);
    await wait(() => expect(h.shown()).toBe("mine"));
    // A real press lets the line be drawn again before the click has come all the way up.
    ben.el("[data-mini-team-bar]").addEventListener("click", (e) => (e.target as Element).remove(), { once: true });
    ben.press("Manage");
    await wait(() => expect(ben.bar()).toContain("can see these records"));
    await new Promise((r) => setTimeout(r, 120));
    expect(h.shown()).toBe("mine");
  });

  it("comes back when the app draws its whole page again, and leaves an app alone that has no place for it", async () => {
    const { open } = await team();
    const ben = await open(), h = at(ben);
    await wait(() => expect(h.shown()).toBe("mine"));
    ben.el(".page").innerHTML = '<h1>Team</h1><section id="everyone"></section>';
    await wait(() => expect([...ben.el(".page").children].map((c) => c.tagName + c.id + c.getAttributeNames().join())).toEqual(["SECTIONdata-mini-team-bar,aria-label", "H1", "DIVdata-mini-yours", "SECTIONeveryoneid"]));
    ben.el(".page").innerHTML = "<h1>Team</h1>";
    await wait(() => expect(h.host()).toBeNull());
  });

  it("is there for who may only look", async () => {
    const { open } = await team({ role: "viewer" });
    const h = at(await open());
    await wait(() => expect(h.shown()).toBe("mine"));
    expect(h.count()).toBe("3");
  });
});

describe("an app in another language", () => {
  it("opens as it is where Mini does not know the words for a status, so it cannot tell what is finished", async () => {
    const { open } = await team({ html: page().replace("<html", '<html lang="kn"') });
    const ben = await open();
    expect(ben.win.document.documentElement.lang).toMatch(/^kn/);
    await new Promise((r) => setTimeout(r, 200));
    expect(at(ben).host()).toBeNull();
  });
});

describe("whose a record is", () => {
  const read = (declared: object, rows: Record<string, unknown>[], people = [{ name: "Priya Nair", me: true }, { name: "Ben Ode", me: false }], asks = false) => {
    const tables = tablesOf(`<script type="application/json" data-mini-tables>${JSON.stringify(declared)}</script>`);
    const tools = recordTools(RECORD_LIMITS);
    const all = rows.map((r, i) => ({ id: `r${i}`, createdAt: i, updatedAt: i, ...r }) as AppRecord);
    return yourRecords(tools).list({ tables, rows: () => all, people: () => people, asks: () => asks }, new Date(2027, 0, 10)).map((y: Yours) => `${y.group} ${y.title}`);
  };
  const one = (fields: object) => ({ jobs: { one: "job", title: "name", fields: { name: "text!", ...fields } } });
  it("goes by who has it, not by who did something to it or only follows it", () => {
    const names = { takenBy: "text", approvedBy: "text", updatedBy: "text", watchers: "list", team: "list" };
    expect(read(one(names), [
      { name: "a", takenBy: "priya nair" }, { name: "b", approvedBy: "Priya Nair" }, { name: "c", updatedBy: "Priya Nair" }, { name: "d", watchers: ["Priya Nair"] }, { name: "e", team: ["Ben Ode", "Priya Nair"] }, { name: "Priya Nair" }, { name: "g", takenBy: "Ben, Priya" },
    ])).toEqual(["own a", "own e", "own g"]);
  });
  it("takes a first name only while one person has it", () => {
    const rows = [{ name: "a", owner: "Priya" }];
    expect(read(one({ owner: "text" }), rows)).toEqual(["own a"]);
    expect(read(one({ owner: "text" }), rows, [{ name: "Priya Nair", me: true }, { name: "Priya Shah", me: false }])).toEqual([]);
    expect(read(one({ owner: "text" }), rows, [{ name: "", me: true }])).toEqual([]);
  });
  it("leaves out what is finished, by a status, a tick or a day, and samples", () => {
    expect(read(one({ owner: "text", status: "choice: New | Won | Lost", paid: "yesno" }), [{ name: "a", owner: "Priya", status: "Won" }, { name: "b", owner: "Priya", status: "New", paid: true }, { name: "c", owner: "Priya", status: "New", demo: true }])).toEqual(["rest b"]);
    expect(read(one({ owner: "text", done: "yesno" }), [{ name: "a", owner: "Priya", done: true }, { name: "b", owner: "Priya", done: false }])).toEqual(["rest b"]);
    expect(read(one({ owner: "text", returnedOn: "date" }), [{ name: "a", owner: "Priya", returnedOn: "2027-01-01" }, { name: "b", owner: "Priya" }])).toEqual(["rest b"]);
  });
  it("asks whoever checks something only while it is to be checked", () => {
    const rows = ["Draft", "To review", "Published"].map((status) => ({ name: status, reviewer: "Priya", who: "Ben", status }));
    expect(read(one({ reviewer: "text", who: "text", status: "choice: Draft | To review | To change | Published" }), rows)).toEqual(["answer To review"]);
    expect(read(one({ checks: "text", status: "choice: With us | To check | Done" }), [{ name: "a", checks: "Priya", status: "With us" }, { name: "b", checks: "Priya", status: "To check" }])).toEqual(["answer b"]);
    // Without a word for that, a reviewer hears of it from the start, and whoever checks a list has it to do.
    expect(read(one({ reviewer: "text", status: "choice: Draft | Published" }), [{ name: "a", reviewer: "Priya", status: "Draft" }])).toEqual(["answer a"]);
    expect(read(one({ checks: "text", status: "choice: Open | Done" }), [{ name: "a", checks: "Priya", status: "Open" }])).toEqual(["rest a"]);
  });
  it("looks after a client or a car until it is gone, and has nothing to finish there", () => {
    expect(read(one({ who: "text", left: "yesno" }), [{ name: "a", who: "Priya", left: false }, { name: "b", who: "Priya", left: true }])).toEqual(["own a"]);
  });
  it("puts the day that asks for something before others, and a birthday or a start is none", () => {
    expect(read(one({ owner: "text", startedOn: "date", dueBack: "date" }), [{ name: "a", owner: "Priya", startedOn: "2026-12-01", dueBack: "2027-01-12" }, { name: "b", owner: "Priya", startedOn: "2026-12-01" }, { name: "c", owner: "Priya", dueBack: "2027-01-09" }])).toEqual(["late c", "soon a", "own b"]);
  });
  const more = (tables: object, all: Record<string, Record<string, unknown>[]>) => mineIn(tablesOf(`<script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script>`), all);
  const mineIn = (at: ReturnType<typeof tablesOf>, all: Record<string, Record<string, unknown>[]>) => {
    return yourRecords(recordTools(RECORD_LIMITS)).list({ tables: at, rows: (t) => (all[t] ?? []).map((r, i) => ({ id: `${t}${i}`, createdAt: i, updatedAt: i, ...r }) as AppRecord), people: () => [{ name: "Priya Nair", me: true }, { name: "Ben Ode", me: false }], asks: () => false }, new Date(2027, 0, 10)).map((y) => `${y.group} ${y.title}${y.due ? ` ${y.due}` : ""}`);
  };
  it("asks for an answer whoever says yes to what a request belongs to, until somebody has", () => {
    const at = {
      budgets: { one: "budget", title: "name", fields: { name: "text!", owner: "text" }, labels: { owner: "who says yes" } },
      buys: { one: "purchase", title: "what", fields: { what: "text!", budget: "link: budgets", who: "text", by: "date", state: "choice: Waiting | Approved | Ordered | Arrived | Sent back" } },
    };
    expect(more(at, { budgets: [{ name: "Office", owner: "Priya Nair" }, { name: "Travel", owner: "Ben Ode" }], buys: [
      { what: "Chairs", budget: "budgets0", state: "Waiting" }, { what: "Train", budget: "budgets1", state: "Waiting" }, { what: "Desk", budget: "budgets0", state: "Ordered", who: "Ben Ode" }, { what: "Lamp", budget: "budgets0", state: "Approved", who: "Priya Nair", by: "2027-01-12" }, { what: "Cups", budget: "budgets0", state: "Arrived", who: "Priya Nair" },
    ] })).toEqual(["answer Chairs", "soon Lamp 2027-01-12", "own Office"]);
  });
  it("asks for an answer that is a record of its own, until it is there or nobody needs it any more", async () => {
    const { default: legal } = await import("../src/core/ready/pages/legal");
    const day = "2027-01-02", contract = (contract: string, more: object = {}) => ({ contract, other: "Hill Garage", ...more });
    const all = {
      contracts: [contract("Van hire", { who: "Ben Ode", need: "2027-01-12" }), contract("Coffee", { who: "Priya Nair", need: day, signedOn: day }), contract("Shop", { who: "Priya Nair", need: day, stopped: "Too dear" }), contract("Website", { who: "Priya Nair", need: "2027-01-14" })],
      drafts: [0, 0, 1, 2].map((n, i) => ({ what: `Draft ${i + 1}`, contract: `contracts${n}`, state: "Here" })),
      asks: [{ draft: "drafts0", closedOn: day }, { draft: "drafts1" }, { draft: "drafts1" }, { draft: "drafts2" }, { draft: "drafts3" }].map((a) => ({ who: "Priya Nair", ...a })),
      answers: [{ ask: "asks2", who: "Priya Nair", yes: true }],
    };
    expect(mineIn(tablesOf(composePage(legal).html), all)).toEqual(["answer Van hire", "soon Website 2027-01-14"]);
  });
  it("lists a job to go to, not what somebody wrote down about it", async () => {
    const { default: jobs } = await import("../src/core/ready/pages/jobs");
    const at = { who: "Priya Nair", on: "2027-01-09T09:00" };
    expect(mineIn(tablesOf(composePage(jobs).html), {
      jobs: [{ what: "Cold radiator", who: "Priya Nair", day: "2027-01-12" }, { what: "Mend the tap", who: "Priya Nair", day: "2027-01-08", done: true }],
      logs: [{ line: "Arrived", job: "jobs0", what: "Started", ...at }, { line: "Left", job: "jobs0", what: "Stopped", left: "Change the valve", ...at }],
      parts: [{ line: "1 valve", job: "jobs0", amount: 1, ...at }],
    })).toEqual(["soon Cold radiator 2027-01-12"]);
  });
  it("keeps an idea with whoever builds it until it is out, and an interview until it is over", async () => {
    const { default: research } = await import("../src/core/ready/pages/research");
    expect(mineIn(tablesOf(composePage(research).html), {
      ideas: [{ idea: "A tour", who: "Priya Nair", decision: "Build it" }, { idea: "An example", who: "Priya Nair", decision: "Build it", done: true }, { idea: "Colors", who: "Priya Nair", decision: "Not now" }],
      talks: [{ who: "Noor", by: "Priya Nair", at: "2027-01-12T10:00" }, { who: "Leo", by: "Priya Nair", at: "2027-01-08T10:00" }],
    })).toEqual(["soon Noor 2027-01-12T10:00", "rest A tour"]);
    expect(more({ orders: { one: "order", title: "what", fields: { what: "text!", who: "text", state: "choice: Ordered | Delivered", paid: "yesno" } } }, { orders: [{ what: "Lamp", who: "Priya Nair", state: "Ordered", paid: true }] })).toEqual(["rest Lamp"]);
  });
  it("knows a shift by the person it is linked to, a loan by who has it, and a helper's day by what they help with", () => {
    expect(more({
      people: { one: "person", many: "people", title: "name", fields: { name: "text!" } },
      shifts: { one: "shift", title: "shift", fields: { shift: "text!", person: "link: people", starts: "datetime" } },
      items: { one: "item", title: "name", fields: { name: "text!" } },
      loans: { one: "loan", title: "who", fields: { who: "text!", item: "link: items", dueBack: "date", returned: "date" } },
      events: { one: "event", title: "what", fields: { what: "text!", at: "datetime" } },
      helpers: { one: "helper", title: "title", fields: { title: "text!", event: "link: events", who: "text", state: "choice: Coming | Can't come" } },
      updates: { one: "update", title: "text", fields: { text: "text!", who: "text" }, labels: { who: "who says so" } },
    }, {
      people: [{ name: "Priya Nair" }, { name: "Ben Ode" }],
      shifts: [{ shift: "Early", person: "people0", starts: "2027-01-11T07:00" }, { shift: "Gone", person: "people0", starts: "2027-01-02T07:00" }, { shift: "Late", person: "people1", starts: "2027-01-11T14:00" }],
      items: [{ name: "Drill" }], loans: [{ who: "Priya Nair", item: "items0", dueBack: "2027-01-08" }],
      events: [{ what: "Fair", at: "2027-01-14T09:00" }, { what: "Last fair", at: "2026-01-14T09:00" }],
      helpers: [{ title: "Stall", event: "events0", who: "Priya", state: "Coming" }, { title: "Doors", event: "events0", who: "Priya", state: "Can't come" }],
      updates: [{ text: "All well", who: "Priya Nair" }],
    })).toEqual(["late Drill 2027-01-08", "soon Early 2027-01-11T07:00", "soon Stall 2027-01-14T09:00"]);
  });
  it("knows who asked from who added it when the box was left empty, and an approval that waits", () => {
    const rows = [{ name: "a", mine: true, requestedBy: "" }, { name: "b", mine: true, requestedBy: "Ben Ode" }, { name: "c", mine: false, requestedBy: "" }];
    expect(read(one({ requestedBy: "text" }), rows)).toEqual(["asked a"]);
    expect(read(one({ owner: "text" }), [{ name: "a", owner: "Ben Ode" }], undefined, true)).toEqual(["answer a"]);
  });
});

describe("the ready-made Helpers", () => {
  it("opens on its own page for who helps, since that says when a job has moved", () => {
    const tables = tablesOf(composePage(helpers).html), at = `${iso(3)}T11:00`;
    const mine = (lead: string) => yourRecords(recordTools(RECORD_LIMITS)).list({ tables, people: () => [{ name: "Tom Reed", me: true }], asks: () => false, rows: (t) => [{ createdAt: 0, updatedAt: 0, ...(t === "jobs" ? { id: "j", what: "Cake stall", at, needed: 2, lead } : { id: "n", title: "Cake stall", job: "j", who: "Tom Reed", state: "Coming" }) } as AppRecord] }, new Date()).map((y) => `${y.table.name} ${y.group}`);
    expect(mine("")).toEqual([]);
    expect(mine("Tom Reed")).toEqual(["jobs soon"]);
  });
});

describe("after an option got another word", () => {
  it("what is finished still leaves", () => {
    const renamed = tablesOf(`<script type="application/json" data-mini-tables>${JSON.stringify({ jobs: { one: "job", title: "what", was: { status: { Done: "Wrapped up" } }, fields: { what: "text!", owner: "text", status: "choice: Open | Wrapped up" } } })}</script>`);
    const own = (all: object[]) => yourRecords(recordTools(RECORD_LIMITS)).list({ tables: renamed, people: () => [{ name: "Tom Reed", me: true }], asks: () => false, rows: () => all.map((r, i) => ({ id: `${i}`, createdAt: i, updatedAt: i, ...r }) as AppRecord) }, new Date(2027, 0, 10));
    expect(own([{ what: "Roof", owner: "Tom Reed", status: "Open" }, { what: "Fence", owner: "Tom Reed", status: "Wrapped up" }]).map((y) => y.title)).toEqual(["Roof"]);
  });
  it("a yes is no end while more comes after it, whatever the end is called now", () => {
    const posts = tablesOf(`<script type="application/json" data-mini-tables>${JSON.stringify({ posts: { one: "post", title: "what", was: { status: { Published: "On the site" } }, fields: { what: "text!", owner: "text", status: "choice: Idea | Ready | On the site" } } })}</script>`);
    const own = yourRecords(recordTools(RECORD_LIMITS)).list({ tables: posts, people: () => [{ name: "Tom Reed", me: true }], asks: () => false, rows: () => [{ id: "1", createdAt: 1, updatedAt: 1, what: "Spring menu", owner: "Tom Reed", status: "Ready" }, { id: "2", createdAt: 2, updatedAt: 2, what: "New oven", owner: "Tom Reed", status: "On the site" }] as AppRecord[] }, new Date(2027, 0, 10));
    expect(own.map((y) => y.title)).toEqual(["Spring menu"]);
  });
});
