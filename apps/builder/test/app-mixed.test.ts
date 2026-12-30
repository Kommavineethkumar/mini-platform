// @vitest-environment happy-dom
// Things an app made here can do, two or three of them at once: records that come back after an import, reports on a renamed field,
// Undo on a sample, views, files and a team. Each has its own tests; these are about one breaking another. In the page Builder ships.
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { recordsFor } from "../src/core/takeRecords";
import type { AppDraft, Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";
import { office } from "./office";

type Rec = Record<string, unknown> & { id: string; what: string; status: string };
interface Table { all(): Rec[]; get(id: string): Rec | null; next(id: string): Rec | null; add(v: object): Rec; update(id: string, v: object, opened?: object): Rec | null; remove(id: string): Rec | null; restore(r: object, saved?: object): Rec | null }
const PLACES = { one: "place", title: "name", fields: { name: "text!" } };
const FIELDS = {
  what: "text!", place: "link: places", due: "date", status: "choice: Planned | Doing | Done", currency: "choice: EUR | USD | INR", price: "number", amount: "number",
  total: "worked: price times amount", photos: "files", outcome: "text", repeats: "repeat: due | outcome",
};
const VISITS = { one: "visit", title: "what", fields: FIELDS };
const page = (visits: object = VISITS, more = "") => `<!doctype html><html><head><title>Upkeep</title></head><body><main class="page"><ul id="list"></ul><input id="name"><button id="add">Add</button></main>
<script type="application/json" data-mini-tables>${JSON.stringify({ places: PLACES, visits })}</script><script>
const visits = mini.table("visits"), places = mini.table("places"), list = document.getElementById("list");
window.api = { visits, places, views: mini.views("visits") };
const draw = () => { list.textContent = visits.all().map((v) => v.what + ":" + v.status).join(","); };
${more}visits.onChange(draw); draw();
document.getElementById("add").addEventListener("click", () => { visits.add({ what: document.getElementById("name").value }); });
document.body.setAttribute("data-started", "");
</script></body></html>`;
const draft = (html = page()): Draft => ({ ...withApp(draftOf("focus"), { html, header: { name: "Upkeep", description: "Visits.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} } as AppDraft), name: "Upkeep" });
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });

type Person = ReturnType<ReturnType<typeof office>["person"]>;
const file = (id: string) => ({ id, name: `${id}.png`, type: "image/png", size: 3 });
const visit = (id: string, more: object = {}): [string, unknown] => [`tb:visits:${id}`, { id, createdAt: 1, updatedAt: 1, what: id, place: null, due: "2099-01-05", status: "Planned", currency: "EUR", price: 10, amount: 2, photos: [], outcome: "", repeats: "Does not repeat", ...more }];

/** One of Mini's own windows in the app, as a person uses it. */
function hand(p: Person, which: "records" | "reports") {
  const shadow = (s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot;
  const inside = () => shadow(`[data-mini-${which}-window]`);
  const dialog = () => inside().querySelector("dialog") as HTMLDialogElement;
  const way = () => shadow("[data-mini-records]")?.querySelectorAll("button")[which === "records" ? 0 : 1] as HTMLButtonElement;
  const find = (label: string) => [...dialog().querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(label) && !b.disabled);
  const send = (el: Element | null | undefined, type: string) => void el?.dispatchEvent(new p.win.Event(type, { bubbles: true, cancelable: true }) as never);
  return {
    text: () => dialog().textContent ?? "",
    title: (t: string) => wait(() => expect(inside().querySelector("h2")?.textContent).toBe(t)),
    open: async () => { await wait(() => { expect(way()).toBeTruthy(); expect(way().hidden).toBe(false); }); p.el("#name").focus(); way().click(); },
    press: async (label: string) => { await wait(() => { if (!find(label)) throw new Error(`no "${label}" in "${dialog().textContent}"`); }); find(label)?.click(); },
    say: (words: string) => wait(() => expect(dialog().textContent).toContain(words)),
    pick: async (words: string) => {
      const label = () => [...dialog().querySelectorAll("label")].find((l) => l.textContent?.startsWith(words))?.querySelector("input") as HTMLInputElement;
      await wait(() => expect(label()).toBeTruthy());
      label().checked = true;
      send(label(), "change");
    },
    give: async (name: string, text: string) => {
      const input = inside().querySelector('input[type="file"]') as HTMLInputElement, bytes = new TextEncoder().encode(text);
      Object.defineProperty(input, "files", { value: [{ name, size: bytes.length, arrayBuffer: async () => bytes.buffer, text: async () => text }] });
      send(input, "change");
    },
    rows: () => [...dialog().querySelectorAll(".rows .line")].map((x) => x.textContent ?? ""),
    all: (s: string) => [...dialog().querySelectorAll(s)] as HTMLElement[],
    choose: (name: string, option: string) => {
      const s = [...dialog().querySelectorAll("select")].find((x) => x.getAttribute("aria-label") === name) as HTMLSelectElement;
      s.selectedIndex = [...s.options].findIndex((o) => o.textContent === option);
      if (s.selectedIndex < 0) throw new Error(`no "${option}" in ${[...s.options].map((o) => o.textContent).join(", ")}`);
      send(s, "change");
    },
    drop: async (name: string, text: string) => {
      const bytes = new TextEncoder().encode(text), e = new p.win.Event("drop", { bubbles: true, cancelable: true }) as unknown as { dataTransfer: unknown };
      e.dataTransfer = { files: [{ name, size: bytes.length, arrayBuffer: async () => bytes.buffer, text: async () => text }] };
      await wait(() => expect(dialog().querySelector(".drop")).toBeTruthy());
      dialog().querySelector(".drop")?.dispatchEvent(e as never);
    },
    figures: () => [...dialog().querySelectorAll(".fig")].map((f) => [...f.querySelectorAll("p")].map((x) => x.textContent)),
    bars: () => [...dialog().querySelectorAll(".bars li")].map((x) => [x.querySelector(".name")?.textContent, x.querySelector("b")?.textContent]),
  };
}
const api = (p: Person) => (p.win as unknown as { api: { visits: Table; places: Table; views: { list(): { id: string; name: string }[]; save(v: object, team?: boolean): Promise<string> } } }).api;
const alone = async (kv: [string, unknown][] = [], html = page()) => {
  const p = office(draft(html)).person("Me", "member", { team: false, kv });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  return p;
};
const stored = (p: Person, table = "visits") => [...p.kv].filter(([k]) => k.startsWith(`tb:${table}:`)).map(([, v]) => v as Rec);
const all = (p: Person) => api(p).visits.all().map((v) => `${v.what} ${v.status} ${v.due}`);
/** Opens the app again with what it stored, as a later version of it when `html` is given. */
const again = (p: Person, html?: string) => alone([...p.kv], html);

/** A later version of the app: three fields have another name, and two words of a choice too. */
const NOW = {
  one: "visit", title: "what", moved: { cost: "price: number", state: "status: choice: Planned | Doing | Done", when: "due: date" }, was: { state: { Doing: "Under way", Done: "Finished" } },
  fields: { what: "text!", place: "link: places", when: "date", state: "choice: Planned | Under way | Finished", currency: FIELDS.currency, cost: "number", amount: "number", total: "worked: cost times amount", photos: "files", outcome: "text", repeats: "repeat: when | outcome" },
};
const LATER = page(NOW);

const WEEKLY = visit("a", { repeats: "Every week", photos: [file("filefile1"), file("filefile2")], outcome: "ok" });

/** Brings a spreadsheet in from the Records window, up to what the check says. */
const bring = async (p: Person, csv: string, same?: string) => {
  const h = hand(p, "records");
  await h.open();
  if (p.kv.size) await h.press("Bring in from");
  await h.drop("visits.csv", csv);
  await h.title("Match the columns");
  await h.press("Next");
  if (same) { await h.title("Check before you bring them in"); await h.pick(same); }
  return h;
};
const takeBack = async (p: Person) => {
  const h = hand(p, "records");
  await h.open();
  await h.title("Records");
  await h.press("Take back");
  await h.title("Take this back?");
  const asked = h.text();
  await h.press("Take it back");
  await h.title("Records");
  return asked;
};

describe("an import and records that come back", () => {
  it("takes back what was brought in, and leaves the next one that was made here", async () => {
    const p = await alone(), h = await bring(p, "What,Due,Status,Repeats\r\nBoiler,2099-01-05,Planned,Every week\r\nRoof,2099-02-01,Planned,\r\n");
    await h.press("Bring in 2");
    await h.title("Done");
    const boiler = api(p).visits.all().find((v) => v.what === "Boiler") as Rec;
    api(p).visits.update(boiler.id, { status: "Done" });
    expect(api(p).visits.next(boiler.id)).toMatchObject({ what: "Boiler", status: "Planned", due: "2099-01-12" });
    await wait(() => expect(stored(p)).toHaveLength(3));
    // The next one is this app's own: it did not come from the spreadsheet.
    expect(stored(p).filter((r) => r.broughtIn).map((r) => r.what).sort()).toEqual(["Boiler", "Roof"]);

    const q = await again(p);
    expect(await takeBack(q)).toContain("1 visit is removed.");
    await wait(() => expect(all(q)).toEqual(["Boiler Done 2099-01-05", "Boiler Planned 2099-01-12"]));
  });

  it("makes the next one when a spreadsheet says that one is done, and takes that back too", async () => {
    const p = await alone([WEEKLY]), h = await bring(p, "What,Status\r\na,Done\r\n", "Update them");
    await h.say("1 visit comes back on the next date.");
    await h.press("Update 1");
    await h.title("Done");
    await wait(() => expect(all(p)).toEqual(["a Done 2099-01-05", "a Planned 2099-01-12"]));
    // What a visit is done with stays with it.
    expect(api(p).visits.all()[1]).toMatchObject({ repeats: "Every week", photos: [], outcome: "" });

    const q = await again(p);
    await takeBack(q);
    await wait(() => expect(all(q)).toEqual(["a Planned 2099-01-05"]));
    expect(api(q).visits.get("a")).toMatchObject({ repeats: "Every week", photos: [{ id: "filefile1" }, { id: "filefile2" }] });
  });

  it("changes the one a row means where the same visit is there several times", async () => {
    const p = await alone([visit("a", { repeats: "Every week" })]);
    api(p).visits.update("a", { status: "Done" });
    await wait(() => expect(stored(p)).toHaveLength(2));
    // Without a date it is the one that is still to be done; with the date of an earlier one, that one.
    const h = await bring(p, "What,Due,Price\r\na,,30\r\na,2099-01-05,20\r\n", "Update them");
    await h.press("Update 2");
    await h.title("Done");
    await wait(() => expect(api(p).visits.all().map((v) => [v.due, v.price])).toEqual([["2099-01-05", 20], ["2099-01-12", 30]]));
  });

  it("does both with Undo at once", async () => {
    const p = await alone([WEEKLY]), h = await bring(p, "What,Status\r\na,Done\r\n", "Update them");
    await h.press("Update 1");
    await h.title("Done");
    await wait(() => expect(all(p)).toHaveLength(2));
    await h.press("Undo");
    await wait(() => expect(all(p)).toEqual(["a Planned 2099-01-05"]));
  });
});

describe("what was kept before fields and words got other names", () => {
  it("a saved report still says what it said", async () => {
    const report = { title: "Costs", span: "all", parts: [
      { table: "visits", of: "price", look: "figure" }, { table: "visits", of: "price", look: "figure", only: { field: "status", is: "done" } }, { table: "visits", by: "status", look: "bars" },
    ] };
    const kv = [visit("a", { status: "Done", price: 5 }), visit("b", { status: "Doing", price: 7 }), ["rp:r1", report] as [string, unknown]];
    for (const [html, now] of [[page(), [["Doing", "1"], ["Done", "1"]]], [LATER, [["Under way", "1"], ["Finished", "1"]]]] as const) {
      const h = hand(await alone(kv, html), "reports");
      await h.open();
      await h.say("New report");
      await wait(() => h.choose("Report", "Costs"));
      await wait(() => expect(h.figures().map((f) => f[1])).toEqual(["12", "5"]));
      expect(h.bars().filter(([, n]) => n !== "0")).toEqual(now);
    }
  });

  it("a saved copy is put back whole", async () => {
    const p = await alone([WEEKLY, visit("b", { due: "2099-01-31", repeats: "Every month" }), ["fl:filefile1", { type: "image/png", data: "AAAA" }]]), h = hand(p, "records");
    api(p).visits.update("b", { status: "Done" });
    await wait(() => expect(stored(p)).toHaveLength(3));
    await h.open();
    await h.press("Save a copy of everything");
    await wait(() => expect(p.saved).toHaveLength(1));

    const q = await alone([], LATER), k = hand(q, "records");
    await k.open();
    if (k.text().startsWith("Bring in from")) await k.press("Back");
    await k.press("Put a copy back");
    await k.give("copy.json", await (p.saved[0] as { text(): Promise<string> }).text());
    await k.press("Add 3");
    await k.title("Done");
    const visits = api(q).visits.all() as (Rec & { state: string; when: string; cost: number })[];
    expect(visits.map((v) => [v.id, v.state, v.when, v.cost, v.repeats])).toEqual([["a", "Planned", "2099-01-05", 10, "Every week"], ["b", "Finished", "2099-01-31", 10, "Does not repeat"], ["b_r2", "Planned", "2099-02-28", 10, "Every month"]]);
    expect(visits[0]?.photos).toHaveLength(2);
    // The day of the month that it started from came along: March has a 31st again.
    api(q).visits.update("b_r2", { state: "Finished" });
    expect(api(q).visits.next("b_r2")).toMatchObject({ when: "2099-03-31" });
  });

  it("a spreadsheet saved from the earlier version fits by itself", async () => {
    const p = await alone([WEEKLY, visit("b", { currency: "INR", status: "Doing", price: 1234.5 })]), h = hand(p, "records");
    await h.open();
    await h.press("Print or save the visits");
    await h.press("Save as .csv");
    await wait(() => expect(p.saved).toHaveLength(1));
    const q = await alone([], LATER), k = await bring(q, await (p.saved[0] as { text(): Promise<string> }).text());
    await k.press("Bring in 2");
    await k.title("Done");
    expect(api(q).visits.all()).toMatchObject([{ what: "a", state: "Planned", when: "2099-01-05", cost: 10, currency: "EUR", repeats: "Every week" }, { what: "b", state: "Under way", when: "2099-01-05", cost: 1234.5, currency: "INR" }]);
  });

  it("an import from before is taken back", async () => {
    const p = await alone([WEEKLY]), h = await bring(p, "What,Due,Status,Price,Currency\r\nx,2099-01-05,Done,5,EUR\r\na,2099-01-05,Doing,99,INR\r\n", "Update them");
    await h.press("Bring in 2");
    await h.title("Done");
    await wait(() => expect(stored(p)).toHaveLength(2));
    const q = await again(p, LATER);
    expect(api(q).visits.get("a")).toMatchObject({ state: "Under way", cost: 99, currency: "INR" });
    const asked = await takeBack(q);
    expect(asked).toContain("1 visit is removed and 1 goes back to what it was.");
    expect(asked).not.toContain("changed since");
    await wait(() => expect(api(q).visits.all()).toMatchObject([{ id: "a", state: "Planned", cost: 10, currency: "EUR", repeats: "Every week" }]));
  });

  it("but not what somebody changed since", async () => {
    const p = await alone([visit("mine")]), h = await bring(p, "What,Due,Status\r\nx,2099-01-05,Doing\r\ny,2099-01-05,Doing\r\n");
    await h.press("Bring in 2");
    await h.title("Done");
    await wait(() => expect(stored(p)).toHaveLength(3));
    const q = await again(p, LATER), x = api(q).visits.all().find((v) => v.what === "x") as Rec;
    api(q).visits.update(x.id, { state: "Finished" });
    expect(await takeBack(q)).toContain("1 was changed since and stays");
    await wait(() => expect(api(q).visits.all().map((v) => v.what)).toEqual(["mine", "x"]));
  });
});

describe("a report on amounts of several currencies", () => {
  it("does not pass their sum off as one amount", async () => {
    const p = await alone([visit("a"), visit("b", { currency: "INR", price: 900 }), visit("c", { currency: "INR", price: 100 })]), h = hand(p, "reports");
    await h.open();
    await wait(() => expect(h.figures().length).toBeGreaterThan(1));
    expect(h.figures()).toEqual([["Visits", "3"], ["Total, EUR", "20"], ["Total, INR", "2,000"]]);
  });
});

describe("Undo on a sample", () => {
  it("puts a changed one back once the person has records of their own", async () => {
    const p = await alone([visit("mine"), ["samples/v1", { v: 1, rows: { visits: [{ ...(visit("s1")[1] as object), demo: true, photos: [file("filefile1")] }] }, changed: [] }]]);
    const { visits } = api(p), was = visits.get("s1") as Rec, now = visits.update("s1", { photos: [], status: "Done", repeats: "Every week" }) as Rec;
    expect(visits.restore(was, now)).toMatchObject({ status: "Planned" });
    expect(visits.get("s1")).toMatchObject({ status: "Planned", repeats: "Does not repeat", photos: [{ id: "filefile1" }] });
  });
});

describe("the same one twice", () => {
  it("is not a visit and the next time it comes back", async () => {
    const p = await alone([visit("a", { repeats: "Every week" }), visit("b", { what: "Roof" }), visit("c", { what: "roof", price: null, outcome: "leaks" })]), h = hand(p, "records");
    api(p).visits.update("a", { status: "Done" });
    await wait(() => expect(stored(p)).toHaveLength(4));
    await h.open();
    await h.press("Open the table");
    await h.title("Look after many at once");
    await h.press("Find the same visit twice");
    await h.say("These 2 have the same what.");
    expect(h.text()).toContain("Roofroof");
    // A total goes by what the one that is kept will hold.
    expect(h.text()).toContain("Total20");
    await h.press("Join into one");
    await h.say("No two visits have the same what.");
    await wait(() => expect(all(p)).toEqual(["a Done 2099-01-05", "Roof Planned 2099-01-05", "a Planned 2099-01-12"]));
    expect(api(p).visits.get("b")).toMatchObject({ outcome: "leaks", price: 10 });
  });
  it("is one visit that comes back once, and only that one stands for the ones it was joined from", async () => {
    const p = await alone([visit("a", { what: "Roof", repeats: "Every week" }), visit("b", { what: "roof", repeats: "Every week" })]), h = hand(p, "records");
    await h.open();
    await h.press("Open the table");
    await h.title("Look after many at once");
    await h.press("Find the same visit twice");
    await h.press("Join into one");
    await wait(() => expect(stored(p)).toHaveLength(1));
    const [one] = stored(p) as Rec[], id = String(one?.id);
    api(p).visits.update(id, { status: "Done" });
    await wait(() => expect(stored(p)).toHaveLength(2));
    expect(stored(p).filter((r) => (r as Rec)["~:joined"]).map((r) => (r as Rec).id)).toEqual([id]);
    expect(api(p).visits.all().map((v: Rec) => [v.status, v.due])).toEqual([["Done", "2099-01-05"], ["Planned", "2099-01-12"]]);
  });
});

describe("a worked-out field in the table of many", () => {
  it("is shown, found and sorted by, and cannot be set", async () => {
    const p = await alone([visit("a"), visit("b", { price: 3 }), visit("c", { price: 7, amount: 111 })]), h = hand(p, "records");
    await h.open();
    await h.press("Open the table");
    await h.title("Look after many at once");
    await wait(() => expect(h.rows()).toHaveLength(3));
    expect(h.rows().map((r) => /(20|6|777)\D*$/.exec(r.replace(/,/g, ""))?.[1] ?? r)).toEqual(["20", "6", "777"]);
    h.all(".rows .line span")[0]?.click();
    await h.press("Change a field");
    const field = h.all("select").find((x) => x.getAttribute("aria-label") === "Field to change") as HTMLSelectElement;
    expect([...field.options].map((o) => o.textContent)).toEqual(expect.arrayContaining(["Price", "Amount"]));
    expect([...field.options].map((o) => o.textContent)).not.toContain("Total");
  });
});

describe("a team", () => {
  const team = async (kv: [string, unknown][], more: object = {}) => {
    const o = office(draft(), more), a = o.person("Asha", "member", { kv }), b = o.person("Ben");
    const bar = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
    await bar(a, "Only you");
    a.press("Share");
    await bar(a, "Share this app");
    a.press(`Share with my ${kv.filter(([k]) => k.startsWith("tb:")).length} record`);
    await bar(a, "Shared with Sales");
    await bar(b, "Asha shares");
    b.press("Open the shared records");
    await wait(() => expect(all(b)).toEqual(all(a)));
    return { o, a, b, bar };
  };
  const photos = (p: Person, id: string) => ((api(p).visits.get(id)?.photos ?? []) as { id: string }[]).map((f) => f.id).sort();

  for (const [how, offline] of [["at the same moment as", false], ["without a connection, while", true]] as const) it(`finishes a visit that comes back ${how} somebody adds a photo to it`, async () => {
    const { a, b, bar } = await team([visit("a", { repeats: "Every week", photos: [file("filefile1")] }), ["fl:filefile1", { type: "image/png", data: "AAAA" }]]);
    if (offline) a.portal = "down";
    api(a).visits.update("a", { status: "Done", photos: [file("filefile1"), file("filefile2")] });
    if (offline) await bar(a, "You are offline");
    api(b).visits.update("a", { photos: [file("filefile1"), file("filefile3")], outcome: "ok" });
    await wait(() => expect(photos(b, "a")).toHaveLength(2));
    if (offline) await new Promise((r) => setTimeout(r, 50));
    a.portal = "up";
    a.win.dispatchEvent(new a.win.Event("online") as never);
    for (const p of [a, b]) {
      await vi.waitFor(() => expect(photos(p, "a")).toEqual(["filefile1", "filefile2", "filefile3"]), { timeout: 8000, interval: 20 });
      expect(all(p)).toEqual(["a Done 2099-01-05", "a Planned 2099-01-12"]);
      expect(api(p).visits.get("a")).toMatchObject({ outcome: "ok" });
    }
  }, 15_000);

  it("takes an import back that a teammate has worked on, and leaves the rest of the team's work", async () => {
    const { a, b } = await team([visit("a")]), h = hand(a, "records");
    await h.open();
    await h.press("Bring in from");
    await h.drop("visits.csv", "What,Due,Status,Repeats\r\nx,2099-01-05,Planned,Every week\r\ny,2099-01-05,Planned,\r\n");
    await h.press("Next");
    await h.press("Bring in 2");
    await h.title("Done");
    await h.press("Done");
    await wait(() => expect(all(b)).toHaveLength(3));
    api(b).visits.update(api(b).visits.all().find((v) => v.what === "x")?.id ?? "", { status: "Done" });
    await wait(() => expect(all(a)).toHaveLength(4));
    expect(await takeBack(a)).toContain("1 was changed since and stays");
    for (const p of [a, b]) await wait(() => expect(all(p)).toEqual(["a Planned 2099-01-05", "x Done 2099-01-05", "x Planned 2099-01-12"]));
  });

  it("finishes a visit that a teammate finished too, with no connection: one next visit, and nobody hears that something was not saved", async () => {
    const { a, b, bar } = await team([visit("a", { repeats: "Every week" })]);
    a.portal = "down";
    api(a).visits.update("a", { status: "Done", price: 99 });
    await bar(a, "You are offline");
    api(b).visits.update("a", { status: "Done", amount: 7 });
    await wait(() => expect(all(b)).toHaveLength(2));
    a.portal = "up"; a.win.dispatchEvent(new a.win.Event("online") as never);
    for (const p of [a, b]) await wait(() => expect(api(p).visits.get("a")).toMatchObject({ status: "Done", price: 99, amount: 7 }));
    for (const p of [a, b]) await wait(() => expect(all(p)).toEqual(["a Done 2099-01-05", "a Planned 2099-01-12"]));
    await new Promise((r) => setTimeout(r, 200));
    expect(a.el("[data-mini-saves]")?.shadowRoot?.querySelector("section")?.textContent ?? "").toBe("");
    expect(a.bar()).not.toContain("changed this first");
  }, 20_000);
  it("has one next visit, also when a finished one is put back from its history and finished again", async () => {
    const { o, a, b } = await team([visit("a", { repeats: "Every week" })], { levels: true });
    api(a).visits.update("a", { status: "Done" });
    await wait(() => expect(all(b)).toHaveLength(2));
    const [name, room] = [...o.rooms].find(([n]) => n.endsWith(".t-visits")) as [string, { head: number; entries: Record<string, { value: object }> }];
    const was = room.entries.a as { value: object };
    room.entries.a = { ...was, value: { ...was.value, status: "Planned", repeats: "Every week" }, seq: ++room.head, at: Date.now(), by: "Ben" } as never;
    o.changed(name, room.head, "older");
    for (const p of [a, b]) await wait(() => expect(all(p)).toEqual(["a Planned 2099-01-05", "a Planned 2099-01-12"]));
    api(b).visits.update("a", { status: "Done" });
    for (const p of [a, b]) await wait(() => expect(all(p)).toEqual(["a Done 2099-01-05", "a Planned 2099-01-12"]));
  });
});

describe("while the app is closed", () => {
  /** The package's worker over `kv`, as Mini's Agent calls it. */
  const agent = (kv: Map<string, unknown>, html = page()) => {
    const cap = async (_c: string, op: string, a: Record<string, unknown> = {}) => {
      const keys = [...kv.keys()].filter((k) => k.startsWith(String(a.prefix ?? ""))).sort();
      if (op === "getPrefix") return { entries: keys.map((key) => ({ key, value: structuredClone(kv.get(key)) })) };
      if (op === "list") return { keys };
      if (op === "get") return { value: structuredClone(kv.get(String(a.key)) ?? null) };
      if (op === "getMany") return { values: Object.fromEntries((a.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, structuredClone(kv.get(k))])) };
      if (op === "set") kv.set(String(a.key), a.value);
      if (op === "setMany") for (const [k, v] of Object.entries(a.entries as object)) kv.set(k, v);
      if (op === "delete") kv.delete(String(a.key));
      if (op === "deleteMany") for (const k of a.keys as string[]) kv.delete(k);
      return { ok: true };
    };
    const text = unzipStored(installPackage(draft(html)))["worker.js"] ?? "";
    const table = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<unknown>>;
    return (name: string, input: unknown) => { const id = Object.keys(table).find((k) => k.endsWith(`.visits.${name}.v1`)); if (!id) throw new Error(`no ${name}`); return table[id]?.(input, { cap, log: () => {} }); };
  };
  const BOILER = visit("v1", { what: "Boiler", repeats: "Every week" });
  const kept = (kv: Map<string, unknown>) => [...kv].filter(([k]) => k.startsWith("tb:visits:")).map(([, v]) => v as Rec).sort((a, b) => (a.id < b.id ? -1 : 1));

  it("the Agent finishes the visit that is to be done, also once there were earlier ones of that name", async () => {
    const kv = new Map([BOILER]), run = agent(kv);
    for (const due of ["2099-01-12", "2099-01-19"]) expect(await run("update", { id: "boiler", status: "Done" })).toMatchObject({ next: { due, repeats: "Every week" } });
    expect(kept(kv).map((v) => [v.due, v.status])).toEqual([["2099-01-05", "Done"], ["2099-01-12", "Done"], ["2099-01-19", "Planned"]]);
  });

  it("the Agent brings rows in by the names that fields and words have now, over what was kept under the old ones", async () => {
    const kv = new Map([BOILER]), run = agent(kv, LATER);
    expect(await run("import", { match: "what", records: [{ what: "Boiler", state: "Finished", cost: 25 }, { what: "Roof", state: "Under way", when: "2099-03-01" }] })).toMatchObject({ added: 1, updated: 1 });
    const p = await alone([...kv], LATER);
    expect(api(p).visits.all()).toMatchObject([{ what: "Boiler", state: "Finished", cost: 25, when: "2099-01-05" }, { what: "Roof", state: "Under way" }, { what: "Boiler", state: "Planned", cost: 25, when: "2099-01-12", repeats: "Every week" }]);
    // An older version of the app shows the same.
    expect(kv.get("tb:visits:v1")).toMatchObject({ price: 25 });
  });
});

describe("an app in another language", () => {
  const PRUEFUNGEN = {
    one: "Prüfung", many: "Prüfungen", title: "was", labels: { faellig: "Fällig", waehrung: "Währung", wieder: "Wiederholt sich" }, defaults: { stand: "In Arbeit" },
    fields: { was: "text!", faellig: "date", stand: "choice: Offen | In Arbeit | Erledigt", waehrung: "choice: EUR | INR", betrag: "number", wieder: "repeat: faellig" },
  };
  const deutsch = page(PRUEFUNGEN, 'window.form = () => fields(document.body.appendChild(document.createElement("div")), "visits", {});\n').replace("<html>", '<html lang="de">').replace(/v\.what/g, "v.was").replace("v.status", "v.stand");
  const row = (id: string, more: object = {}): [string, unknown] => [`tb:visits:${id}`, { id, createdAt: 1, updatedAt: 1, was: id, faellig: "2099-01-05", stand: "Offen", waehrung: "EUR", betrag: 20, wieder: "Does not repeat", ...more }];

  it("knows that work is finished, and starts the next one as its form does", async () => {
    const p = await alone([row("Kessel", { wieder: "Every week" })], deutsch), { visits } = api(p);
    visits.update("Kessel", { stand: "Erledigt" });
    expect(visits.all()).toMatchObject([{ stand: "Erledigt", wieder: "Does not repeat" }, { stand: "In Arbeit", faellig: "2099-01-12", wieder: "Every week" }]);
  });

  it("says how often in its own words, and keeps what everything else goes by", async () => {
    const p = await alone([], deutsch), form = (p.win as unknown as { form(): { read(): Rec } }).form();
    const pick = [...p.win.document.querySelectorAll("select")].find((x) => x.name === "wieder") as unknown as HTMLSelectElement;
    expect([...pick.options].map((o) => o.textContent)).toContain("Jede Woche");
    pick.selectedIndex = 3;
    p.win.document.querySelector("#mini-field-1")?.setAttribute("value", "x");
    (p.win.document.querySelector("#mini-field-1") as unknown as HTMLInputElement).value = "Kessel";
    expect(form.read()).toMatchObject({ was: "Kessel", stand: "In Arbeit", wieder: "Every week" });
  });

  it("keeps the amounts of a report apart, whatever the field for the money is called", async () => {
    for (const [name, label] of [["waehrung", "Währung"], ["geld", "Geld"]] as const) {
      const { waehrung, ...rest } = PRUEFUNGEN.fields, spec = { ...PRUEFUNGEN, labels: { [name]: label }, fields: { ...rest, [name]: waehrung } };
      const p = await alone([row("a", { [name]: "EUR" }), row("b", { [name]: "INR", betrag: 900 })], deutsch.replace(JSON.stringify(PRUEFUNGEN), JSON.stringify(spec))), h = hand(p, "reports");
      await h.open();
      await wait(() => expect(h.figures().length).toBeGreaterThan(1));
      expect(h.figures().slice(1).map((f) => f[0])).toEqual([expect.stringContaining("EUR"), expect.stringContaining("INR")]);
    }
  });
});

describe("a copy that took its records along", () => {
  it("still knows which visit is to be done", async () => {
    const p = await alone([WEEKLY]), { visits } = api(p);
    visits.update("a", { status: "Done" });
    const got = recordsFor(page(), [{ table: "visits", rows: visits.all() }], "copy", true);
    const rows = (got?.held?.parts ?? []).flatMap((x) => x.records) as Rec[];
    expect(rows.map((r) => [r.what, r.status, r.repeats])).toEqual([["a", "Done", "Does not repeat"], ["a", "Planned", "Every week"]]);
    const copy = await alone(rows.map((r, i) => visit(`copy-0-${i}`, { ...r, id: `copy-0-${i}`, createdAt: i + 1 }))), h = hand(copy, "records");
    await h.open();
    await h.press("Open the table");
    await h.title("Look after many at once");
    await h.press("Find the same visit twice");
    await h.say("No two visits have the same what.");
  });
});

describe("a form that was left half filled in", () => {
  const FORM = 'window.form = (id) => { const h = document.body.appendChild(document.createElement("div")); return fields(h, "visits", id ? visits.get(id) : {}); };\n';
  const form = (p: Person, id?: string) => (p.win as unknown as { form(id?: string): { read(): Rec } }).form(id);
  const type = (p: Person, name: string, v: string) => {
    const el = [...p.win.document.querySelectorAll(`[name="${name}"]`)].pop() as unknown as HTMLInputElement;
    el.value = v;
    el.dispatchEvent(new p.win.Event("input", { bubbles: true }) as never);
    el.dispatchEvent(new p.win.Event("change", { bubbles: true }) as never);
  };
  it("has all of it back after fields and words got other names", async () => {
    const p = await alone([visit("a")], page(VISITS, FORM));
    form(p, "a");
    for (const [name, v] of [["price", "33"], ["status", "Doing"], ["outcome", "half"], ["due", "2099-02-02"]] as const) type(p, name, v);
    await wait(() => expect([...p.kv.keys()].filter((k) => k.startsWith("df:"))).toHaveLength(1));
    form(p);
    type(p, "what", "Roof");
    type(p, "price", "7");
    await wait(() => expect([...p.kv.keys()].filter((k) => k.startsWith("df:"))).toHaveLength(2));
    const q = await again(p, page(NOW, FORM));
    expect(form(q, "a").read()).toMatchObject({ cost: 33, state: "Under way", outcome: "half", when: "2099-02-02" });
    expect(q.win.document.body.textContent).toContain("is back. Only you see it.");
    expect(q.win.document.body.textContent).not.toContain("Changed meanwhile");
    expect(form(q).read()).toMatchObject({ what: "Roof", cost: 7 });
  });
});

describe("a list that says what fits and what a new one starts with", () => {
  const CHECKED = page({ ...VISITS, checks: { due: "today or later", price: "1 or more" }, defaults: { status: "Doing", due: "in 7 days" } });
  const OLD = visit("a", { due: "2020-01-06", price: 0, repeats: "Every week" });

  it("lets Undo put back what would not fit today, and nothing else", async () => {
    const p = await alone([OLD], CHECKED), { visits } = api(p);
    visits.restore(visits.remove("a") as Rec);
    const was = visits.get("a") as Rec, now = visits.update("a", { price: 5, due: "2099-01-05" }) as Rec;
    expect(() => visits.update("a", { due: "2020-01-07" })).toThrow("The due cannot be before today.");
    expect(visits.restore(was, now)).toMatchObject({ due: "2020-01-06", price: 0 });
    // As a board and a calendar do it: they move the card back.
    visits.update("a", { due: "2099-01-05" });
    expect(visits.update("a", { due: "2020-01-06" })).toMatchObject({ due: "2020-01-06" });
  });

  it("makes the next one of a record from before the check, and takes it back", async () => {
    const p = await alone([OLD], CHECKED), { visits } = api(p), was = visits.get("a") as Rec, done = visits.update("a", { status: "Done" }) as Rec;
    expect(visits.all()).toMatchObject([{ status: "Done", price: 0 }, { status: "Doing", price: 0, repeats: "Every week" }]);
    visits.restore(was, done);
    expect(visits.all()).toMatchObject([{ status: "Planned", repeats: "Every week" }]);
  });

  it("gives rows of a spreadsheet that say no status the one a new record starts with, and guesses no date", async () => {
    const p = await alone([], CHECKED), h = await bring(p, "what,price,status\nRoof,0,\nWall,4,Done\n");
    await h.press("Bring in");
    await wait(() => expect(all(p)).toEqual(["Roof Doing null", "Wall Done null"]));
  });
});

describe("Mini's own window and what fits a field", () => {
  const TRIPS = { one: "trip", title: "goingTo", fields: { goingTo: "text!", leaves: "date", backOn: "date", rating: "number", seats: "number", starts: "datetime", stage: "choice: Planned | Signed off", days: "number" },
    checks: { goingTo: "at most 12 characters", leaves: "today or later", backOn: "after leaves", rating: "1 to 5", seats: "at most days", starts: "after now" }, defaults: { leaves: "in 3 days", rating: 4, stage: "Signed off" }, renamed: { stage: { "Signed off": "Done" } } };
  const html = page(VISITS).replace('"visits":{', `"trips":${JSON.stringify(TRIPS)},"visits":{`);
  it("says no to the same as the app's form does, in the same words, and starts a record the same", async () => {
    const { draftToManifest } = await import("../src/core/generate"), { madeTables } = await import("@mini/sdk/madeRecords"), { misfit, startsWith } = await import("@mini/types/recordSays");
    const { RECORD_LIMITS, recordTools, tablesOf } = await import("../src/core/app/records");
    const d = { ...draft(html), teamKey: "k3y9k3y9" }, spec = tablesOf(html).find((t) => t.name === "trips");
    const made = madeTables((draftToManifest(d) as unknown as { actions: object[] }).actions.map((a) => ({ ...a, appId: d.id, appName: "Trips" })) as never).find((t) => t.table === "trips");
    if (!spec || !made) throw new Error("no trips");
    expect(made.says).toMatchObject({ rating: { checks: [{ op: ">=" }, { op: "<=" }], start: 4 }, leaves: { start: "in 3 days" } });
    const tools = recordTools(RECORD_LIMITS), own = (to: object, was: object | null) => { try { tools.rules(spec, { id: "a", ...to } as never, was as never); return null; } catch (e) { return (e as Error).message; } };
    const day = (n: number, time = "") => { const at = new Date(); at.setDate(at.getDate() + n); return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}${time}`; };
    const tries: [object, object | null][] = [[{ goingTo: "Constantinople" }, null], [{ goingTo: "Oslo" }, null], [{ leaves: day(-2) }, null], [{ leaves: day(-2) }, { leaves: day(-2) }], [{ leaves: day(2), backOn: day(2) }, null], [{ leaves: day(2), backOn: day(4) }, null],
      [{ rating: 9 }, null], [{ rating: 0 }, { rating: 9 }], [{ rating: 5 }, null], [{ seats: 4, days: 2 }, null], [{ seats: 4, days: 4 }, null], [{ seats: 4 }, null], [{ starts: day(-1, "T10:00") }, null], [{ starts: day(1, "T10:00") }, null]];
    const said = tries.map(([to, was]) => own(to, was));
    expect(tries.map(([to, was]) => misfit(made.says, made.fields, to as never, was ? [was as never] : []))).toEqual(said);
    expect(said.filter(Boolean)).toHaveLength(7);
    const start = tools.start(spec, {}) as Record<string, unknown>;
    expect(startsWith(made.says, made.fields)).toEqual({ leaves: start.leaves, rating: start.rating, stage: start.stage });
  });
});

describe("what a list comes to, in more than one currency", () => {
  const some = [visit("a"), visit("b", { currency: "INR", price: 3 }), visit("c", { currency: "INR", price: 7 }), visit("d", { price: null })];
  it("is a figure for each: in the app's own words, on a record's page and under the table of many", async () => {
    const p = await alone(some), h = hand(p, "records");
    const table = api(p).visits as unknown as { total(f: string, of?: object[]): Record<string, unknown> };
    expect(table.total("total")).toMatchObject({ sum: null, average: null, count: 3, missing: 1, text: "20 INR, 20 EUR (1 has no total)" });
    expect(table.total("total", api(p).visits.all().filter((v) => v.currency === "INR"))).toMatchObject({ sum: 20, average: 10, text: "20" });
    await h.open();
    await h.press("Open the table");
    await wait(() => expect(h.rows()).toHaveLength(4));
    const foot = () => h.all(".foot > *").map((x) => x.textContent);
    await wait(() => expect(foot()).toContain("20 INR, 20 EUR1 empty"));
    h.choose("What the line under the numbers says", "Highest of 4");
    await wait(() => expect(foot()).toContain("14 INR, 20 EUR1 empty"));
    const { RECORD_LIMITS, recordTools, tablesOf } = await import("../src/core/app/records"), { recordWords } = await import("../src/core/app/openRecord");
    const tools = recordTools(RECORD_LIMITS), spec = tablesOf(page()).find((t) => t.name === "visits");
    if (!spec) throw new Error("no visits");
    const list = api(p).visits.all() as never[];
    expect(recordWords(tools).totals(spec, list)[0]).toBe("Total: 20 INR, 20 EUR (1 has no total)");
    // Of what is no money there is one number, whatever the records are paid in.
    const hours = { fields: [...spec.fields, { name: "hours", type: "number", required: false }] } as never;
    expect(tools.apart(hours, { name: "hours", type: "number", required: false } as never, [{ hours: 1, currency: "EUR" }, { hours: 2, currency: "INR" }])).toEqual([]);
  });
});

describe("a list that is a board and a calendar too", () => {
  const WAYS = 'const ways = document.createElement("div"); document.querySelector("main").append(ways); const show = () => recordViews(ways, "visits", { list }); visits.onChange(show); show(); window.edit = (id) => editor("visits", visits.get(id));\n';
  const buttons = (p: Person) => ([...p.win.document.querySelectorAll("button")] as unknown as HTMLElement[]).filter((b) => !b.closest("[hidden]"));
  const press = (p: Person, words: string) => wait(() => { const b = buttons(p).find((x) => x.textContent === words); if (!b) throw new Error(`no ${words}`); b.click(); });
  it("starts the next one when a card is moved to Done, and Undo takes both back", async () => {
    const p = await alone([visit("a", { repeats: "Every week" })], page(VISITS, WAYS)), card = () => p.el("[data-k='o:a']");
    await press(p, "Board");
    for (const status of ["Doing", "Done"]) {
      await wait(() => { if (!all(p).includes(`a ${status} 2099-01-05`)) card()?.dispatchEvent(new p.win.KeyboardEvent("keydown", { key: "]", bubbles: true, cancelable: true }) as never); expect(all(p)).toContain(`a ${status} 2099-01-05`); });
    }
    await wait(() => expect(all(p)).toEqual(["a Done 2099-01-05", "a Planned 2099-01-12"]));
    await press(p, "Undo");
    await wait(() => expect(all(p)).toEqual(["a Planned 2099-01-05"]));
  });
  it.each([
    ["es", { nombre: "text!", tipo: "choice: Casa | Taller", etapa: "choice: Nuevo | Hecho", nacimiento: "date", fechaInicio: "date", fechaFin: "date" }, "Nuevo"],
    ["de", { nombre: "text!", art: "choice: Haus | Werk", fortschritt: "choice: Neu | Fertig", geburtstag: "date", beginn: "date", ende: "date" }, "Neu"],
  ])("finds how far and when in an app whose fields have %s names", async (_lang, fields, first) => {
    const [, , how, , from = "", to = ""] = Object.keys(fields);
    const p = await alone([], page({ one: "visita", title: "nombre", fields }, `${WAYS}visits.add(${JSON.stringify({ nombre: "Asha", [from]: "2027-01-30", [to]: "2027-02-02" })});`));
    await press(p, "Board");
    await wait(() => expect(p.el(".mk-lanes").textContent).toContain(first));
    expect(how).toBeTruthy();
    await press(p, "Calendar");
    await press(p, "Go to January 2027");
    await wait(() => expect(p.el("[data-at='2027-01-31'] .mk-item")).toBeTruthy());
  });
});
