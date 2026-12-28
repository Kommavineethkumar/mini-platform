// @vitest-environment happy-dom
// What has to be done before a record of a made app is finished (sdk/types/recordSteps.ts): declared, ticked by a team, in the way of the
// finish wherever it comes from, and shown where people work.
import { describe, expect, it, vi } from "vitest";
import { readFields } from "../src/core/fieldsEdit";
import { withApp } from "../src/core/app/history";
import { type AppRecord, readTables, type StepsHere, tablesOf } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import type { Draft } from "../src/core/types";
import { STEP_KEY } from "@mini/types/recordSteps";
import { office } from "./office";

const JOBS = { one: "job", title: "what", steps: ["Photos taken", "Client told"], fields: { what: "text!", due: "date", status: "choice: Planned | Doing | Done | Cancelled", repeats: "repeat: due" } };
const NOTES = { one: "note", title: "text", fields: { text: "text!" } };
const html = (tables: object = { jobs: JOBS, notes: NOTES }) => `<!doctype html><html><head><title>Site jobs</title></head><body><main class="page"><ul id="list"></ul><div id="steps"></div><button id="finish">Finish</button></main>
<script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script><script>
const jobs = mini.table("jobs"), list = document.getElementById("list");
window.api = { jobs, steps: (id, table) => mini.steps(table || "jobs", id) };
const draw = () => { list.textContent = jobs.all().map((v) => v.what + ":" + v.status).join(","); };
jobs.onChange(draw); draw();
document.body.setAttribute("data-started", "");
</script></body></html>`;
const draftFor = (page: string): Draft => ({ ...withApp(draftOf("focus"), { html: page, header: { name: "Site jobs", description: "Jobs.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: [] } as never) }) as Draft;
const job = (id: string, o: object = {}): AppRecord => ({ id, createdAt: 1, updatedAt: 1, what: "Boiler", due: "2030-01-07", status: "Planned", repeats: "Never", ...o }) as AppRecord;
const key = (id: string) => `tb:jobs:${id}`;
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
interface Table { all(): AppRecord[]; get(id: string): AppRecord | null; next(id: string): AppRecord | null; add(v: object): AppRecord; update(id: string, v: object, opened?: object): AppRecord }
type Person = ReturnType<ReturnType<typeof office>["person"]>;
const api = (p: Person) => (p.win as unknown as { api: { jobs: Table; steps(id: string, table?: string): StepsHere | null } }).api;
const alone = async (kv: AppRecord[], page = html()) => {
  const p = office(draftFor(page)).person("Me", "member", { team: false, kv: kv.map((r) => [key(r.id), r] as [string, unknown]) });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  return p;
};
const told = (s: StepsHere | null) => s?.list.map((x) => `${x.text}: ${x.at === null ? "open" : x.by}`);

describe("the declaration", () => {
  it("names the steps in order, and says when they cannot be used", () => {
    expect(tablesOf(html())[0]?.steps).toEqual([{ id: "photos-taken", text: "Photos taken" }, { id: "client-told", text: "Client told" }]);
    expect(tablesOf(html())[1]?.steps).toBeUndefined();
    const problems = (more: object) => readTables(html({ jobs: { ...JOBS, ...more } })).problems.join(" ");
    expect(problems({})).toBe("");
    expect(problems({ steps: "Photos" })).toContain('"steps" of the table');
    expect(problems({ fields: { what: "text!" } })).toContain("no way to say that one is finished");
    expect(problems({ steps: { photos: "Photos taken" } })).toBe("");
  });
  it("stays where the fields are changed by hand", () => {
    expect(readFields(html())!.tables?.[0]).toBeTruthy();
  });
});

describe("one person", () => {
  it("cannot finish one while a step is open, and can once all are done", async () => {
    const p = await alone([job("a")]), { jobs, steps } = api(p);
    expect(told(steps("a"))).toEqual(["Photos taken: open", "Client told: open"]);
    expect(() => jobs.update("a", { status: "Done" })).toThrow("Still to do before this job is finished: Photos taken, Client told.");
    expect(jobs.get("a")?.status).toBe("Planned");
    jobs.update("a", { status: "Cancelled" });
    jobs.update("a", { status: "Doing" });
    steps("a")?.set("photos-taken", true);
    expect(() => jobs.update("a", { status: "Done" })).toThrow("Still to do before this job is finished: Client told.");
    steps("a")?.set("client-told", true);
    expect(steps("a")).toMatchObject({ left: 0, finished: false, can: true });
    jobs.update("a", { status: "Done" });
    expect(steps("a")?.finished).toBe(true);
    // The app's own code sees its fields and nothing else.
    expect(Object.keys(jobs.get("a") ?? {}).filter((k) => k.startsWith("~"))).toEqual([]);
    // Kept with the record.
    await wait(() => expect(Object.keys((p.kv as unknown as Map<string, AppRecord>).get(key("a")) ?? {}).filter((k) => k.startsWith(STEP_KEY)).sort()).toEqual([`${STEP_KEY}client-told`, `${STEP_KEY}photos-taken`]));
  });
  it("cannot add one as finished, and one that is finished already stays editable", async () => {
    const { jobs, steps } = api(await alone([job("a", { status: "Done" })]));
    expect(() => jobs.add({ what: "Roof", status: "Done" })).toThrow("Still to do before this job is finished");
    jobs.update("a", { what: "Boiler room" });
    expect(steps("a")?.left).toBe(2);
    expect((jobs as unknown as { older(id: string): object }).older("a")).not.toHaveProperty("status");
  });
  it("lets an Undo make one finished again that was so before it had steps, and asks for what was added since", async () => {
    const { jobs, steps } = api(await alone([job("a", { status: "Done" })]));
    jobs.update("a", { status: "Doing" });
    expect(jobs.update("a", { status: "Done" }).status).toBe("Done");
    jobs.update("a", { status: "Doing" });
    steps("a")?.add("Keys returned");
    expect(() => jobs.update("a", { status: "Done" })).toThrow("Still to do before this job is finished: Keys returned.");
  });
  it("is not finished by what the app does by itself while something is left to do", async () => {
    const jobs = { ...JOBS, fields: { what: "text!", status: JOBS.fields.status, paid: "yesno", next: "text" }, rules: { "paid: yes": { status: "Done", next: "Send the bill" } } };
    const { jobs: table, steps } = api(await alone([job("a", { paid: false }), job("b", { paid: false })], html({ jobs, notes: NOTES })));
    expect(table.update("a", { paid: true })).toMatchObject({ paid: true, status: "Planned", next: "Send the bill" });
    for (const s of steps("b")?.list ?? []) steps("b")?.set(s.id, true);
    expect(table.update("b", { paid: true })).toMatchObject({ paid: true, status: "Done" });
  });
  it("adds a step to one record alone, and takes it away again", async () => {
    const { jobs, steps } = api(await alone([job("a"), job("b")]));
    steps("a")?.add("  Keys   returned ");
    steps("a")?.add("");
    expect(told(steps("a"))).toEqual(["Photos taken: open", "Client told: open", "Keys returned: open"]);
    expect(steps("b")?.list).toHaveLength(2);
    for (const s of steps("a")?.list ?? []) if (!s.added) steps("a")?.set(s.id, true);
    expect(() => jobs.update("a", { status: "Done" })).toThrow("finished: Keys returned.");
    const own = steps("a")?.list.at(-1);
    steps("a")?.drop(own?.id ?? "");
    expect(steps("a")?.list).toHaveLength(2);
    jobs.update("a", { status: "Done" });
  });
  it("can add steps where the app names none, but not where nothing is ever finished", async () => {
    const { steps, jobs } = api(await alone([job("a")], html({ jobs: { ...JOBS, steps: undefined }, notes: NOTES })));
    expect(steps("a")).toMatchObject({ list: [], left: 0, can: true });
    jobs.update("a", { status: "Done" });
    jobs.update("a", { status: "Doing" });
    steps("a")?.add("Keys returned");
    expect(() => jobs.update("a", { status: "Done" })).toThrow("Keys returned");
    expect(steps("n", "notes")).toBeNull();
    expect(steps("nobody")).toBeNull();
  });
  it("starts the next one of work that comes back with the same steps, none of them done", async () => {
    const { jobs, steps } = api(await alone([job("a", { repeats: "Every week" })]));
    steps("a")?.add("Keys returned");
    for (const s of steps("a")?.list ?? []) steps("a")?.set(s.id, true);
    jobs.update("a", { status: "Done" });
    const next = jobs.next("a");
    expect(next?.status).toBe("Planned");
    expect(told(steps(next?.id ?? ""))).toEqual(["Photos taken: open", "Client told: open", "Keys returned: open"]);
    // Somebody has begun with the next one, so it stays when the first is opened again.
    steps(next?.id ?? "")?.set("photos-taken", true);
    jobs.update("a", { status: "Doing" });
    expect(jobs.all()).toHaveLength(2);
  });
});

const bar = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
/** Three of a team over the same jobs, one of whom may only look. */
const team = async () => {
  const o = office(draftFor(html())), asha = o.person("Asha"), ben = o.person("Ben"), vera = o.person("Vera", "viewer");
  await bar(asha, "Only you"); asha.press("Share"); await bar(asha, "Share this app"); asha.press("Share with Sales"); await bar(asha, "Shared with Sales");
  await bar(ben, "Asha shares"); ben.press("Open the shared records"); await bar(ben, "Shared with");
  await bar(vera, "Asha shares"); vera.press("Open the shared records"); await bar(vera, "Shared with");
  const { id } = api(asha).jobs.add({ what: "Boiler", due: "2030-01-07" });
  for (const p of [ben, vera]) await wait(() => expect(api(p).steps(id)?.list).toHaveLength(2));
  return { asha, ben, vera, id };
};

describe("a team", () => {
  it("sees who did what, and two who tick at once keep both", async () => {
    const { asha, ben, vera, id } = await team(), all = [asha, ben, vera];
    api(asha).steps(id)?.set("photos-taken", true);
    api(ben).steps(id)?.set("client-told", true);
    for (const p of all) await wait(() => expect(told(api(p).steps(id))).toEqual(["Photos taken: Asha", "Client told: Ben"]));
    expect([api(asha).steps(id)?.can, api(vera).steps(id)?.can]).toEqual([true, false]);
    api(ben).jobs.update(id, { status: "Done" });
    for (const p of all) await wait(() => expect(api(p).steps(id)?.finished).toBe(true));
  });
  it("is asked nothing when two did the same step at once: whoever was first did it", async () => {
    const { asha, ben, id } = await team();
    api(asha).steps(id)?.set("photos-taken", true);
    api(ben).steps(id)?.set("photos-taken", true);
    await wait(() => expect(told(api(asha).steps(id))).toEqual(told(api(ben).steps(id))));
    await new Promise((r) => setTimeout(r, 300));
    expect(told(api(asha).steps(id))?.[0]).toMatch(/^Photos taken: (Asha|Ben)$/);
    expect(told(api(asha).steps(id))).toEqual(told(api(ben).steps(id)));
    for (const p of [asha, ben]) expect(p.bar()).not.toMatch(/both changed|Choose/);
  });
  it("holds each of them to the steps the other added", async () => {
    const { asha, ben, id } = await team();
    for (const s of api(asha).steps(id)?.list ?? []) api(asha).steps(id)?.set(s.id, true);
    api(asha).steps(id)?.add("Keys returned");
    await wait(() => expect(told(api(ben).steps(id))).toEqual(["Photos taken: Asha", "Client told: Asha", "Keys returned: open"]));
    expect(() => api(ben).jobs.update(id, { status: "Done" })).toThrow("finished: Keys returned.");
  });
});

/** What Mini draws is its own: a test alone gets to it. */
const opened = (p: Person): { at: ShadowRoot | null } => {
  const was = p.win.Element.prototype.attachShadow, out: { at: ShadowRoot | null } = { at: null };
  p.win.Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) { return (out.at = was.call(this as never, { ...init, mode: "open" }) as unknown as ShadowRoot); } as never;
  return out;
};
const place = async (p: Person, id: string) => {
  const root = opened(p);
  const at = p.el("#steps") as HTMLElement;
  at.setAttribute("data-mini-record", id);
  at.setAttribute("data-mini-steps", "jobs");
  await wait(() => expect(root.at).toBeTruthy());
  return { at, root: root.at as ShadowRoot };
};

describe("on the page", () => {
  it("shows them where the app has a place for them, with a tick for each", async () => {
    const p = await alone([job("a")]), { root, at } = await place(p, "a");
    await wait(() => expect(root.querySelector(".count")?.textContent).toBe("0 of 2 done"));
    const tick = root.querySelector<HTMLInputElement>("input[type=checkbox]") as HTMLInputElement;
    tick.checked = true;
    tick.dispatchEvent(new (p.win as any).Event("change"));
    await wait(() => expect(root.querySelector(".count")?.textContent).toBe("1 of 2 done"));
    expect(root.querySelector("li .who")?.textContent).toMatch(/\d/);
    (root.querySelector("button.plus") as HTMLElement).click();
    const line = root.querySelector<HTMLInputElement>("form input") as HTMLInputElement;
    line.value = "Keys returned";
    line.dispatchEvent(new (p.win as any).Event("input"));
    (root.querySelector("form") as HTMLFormElement).dispatchEvent(new (p.win as any).Event("submit", { cancelable: true }));
    await wait(() => expect(root.querySelector(".count")?.textContent).toBe("1 of 3 done"));
    expect(root.querySelector<HTMLInputElement>("form input")?.value).toBe("");
    (root.querySelector("button.off") as HTMLElement).click();
    await wait(() => expect(root.querySelector(".count")?.textContent).toBe("1 of 2 done"));
    at.setAttribute("data-mini-record", "nobody");
    await wait(() => expect(at.style.display).toBe("none"));
  });
  it("comes up when a press wants to finish one too soon, and finishes it from there", async () => {
    const p = await alone([job("a")]), { jobs, steps } = api(p), root = opened(p);
    Object.defineProperty(p.win.navigator, "userActivation", { value: { isActive: true }, configurable: true });
    let no: { shown?: boolean } = {};
    try { jobs.update("a", { status: "Done", what: "Boiler room" }); } catch (err) { no = err as typeof no; }
    expect(no.shown).toBe(true);
    const dialog = () => root.at?.querySelector("dialog"), finish = () => root.at?.querySelector<HTMLButtonElement>("button.main") as HTMLButtonElement;
    expect(dialog()?.querySelector("h2")?.textContent).toBe("Still to do first: Boiler");
    expect(finish().disabled).toBe(true);
    for (const id of ["photos-taken", "client-told"]) steps("a")?.set(id, true);
    await wait(() => expect(finish().disabled).toBe(false));
    finish().click();
    expect(jobs.get("a")).toMatchObject({ status: "Done", what: "Boiler room" });
    expect(p.el("mini-steps")).toBeNull();
  });
});
