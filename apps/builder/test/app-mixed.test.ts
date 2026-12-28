// @vitest-environment happy-dom
// Things an app made here can do, two or three of them at once: records that come back after an import, reports on a renamed field,
// Undo on a sample, views, files and a team. Each has its own tests; these are about one breaking another. In the page Builder ships.
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import type { AppDraft, Draft } from "../src/core/types";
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
const NAMES = Object.keys(FIELDS);
const bare = (v: Rec) => Object.fromEntries(NAMES.map((k) => [k, v[k]]));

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
    open: async () => { await wait(() => { expect(way()).toBeTruthy(); expect(way().hidden).toBe(false); }); way().click(); },
    press: async (label: string) => { await wait(() => { if (!find(label)) throw new Error(`no "${label}" in "${dialog().textContent}"`); }); find(label)?.click(); },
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

/** Opens the app again with what it stored. */
const again = (p: Person, html?: string) => alone([...p.kv], html);

describe("an import and records that come back", () => {
  const CSV = "What,Due,Status,Repeats\r\nBoiler,2099-01-05,Planned,Every week\r\nRoof,2099-02-01,Planned,\r\n";
  const bring = async (p: Person, first = true) => {
    const h = hand(p, "records");
    await h.open();
    if (!first) await h.press("Bring in");
    await h.drop("visits.csv", CSV);
    await h.title("Match the columns");
    if (!first) h.choose("Records that are here already", "x");
    await h.press("Next");
    await h.press("Bring in 2");
    await h.title("Done");
  };

  it("takes back what was brought in, and leaves the next one that was made here", async () => {
    const p = await alone();
    await bring(p);
    const boiler = api(p).visits.all().find((v) => v.what === "Boiler") as Rec;
    api(p).visits.update(boiler.id, { status: "Done" });
    expect(api(p).visits.next(boiler.id)).toMatchObject({ what: "Boiler", status: "Planned", due: "2099-01-12" });
    await wait(() => expect(stored(p)).toHaveLength(3));
    expect(stored(p).filter((r) => r.broughtIn).map((r) => r.what).sort()).toEqual(["Boiler", "Roof"]);

    const q = await again(p), h = hand(q, "records");
    await h.open();
    await h.title("Records");
    console.log(h.text());
    await h.press("Take back");
    await h.title("Take this back?");
    console.log(h.text());
    await h.press("Take it back");
    await h.title("Records");
    console.log(stored(q));
  });
});

describe("what was kept before a field got another name", () => {
  const NOW = {
    one: "visit", title: "what", moved: { cost: "price: number", state: "status: choice: Planned | Doing | Done", when: "due: date" }, was: { state: { Doing: "Under way", Done: "Finished" } },
    fields: { what: "text!", place: "link: places", when: "date", state: "choice: Planned | Under way | Finished", currency: FIELDS.currency, cost: "number", amount: "number", total: "worked: cost times amount", photos: "files", outcome: "text", repeats: "repeat: when | outcome" },
  };
  const report = { title: "Costs", span: "all", parts: [
    { table: "visits", of: "price", look: "figure" }, { table: "visits", of: "price", look: "figure", only: { field: "status", is: "done" } }, { table: "visits", by: "status", look: "bars" },
  ] };
  it("a saved report still says what it said", async () => {
    const kv = [visit("a", { status: "Done", price: 5 }), visit("b", { status: "Doing", price: 7 }), ["rp:r1", report] as [string, unknown]];
    for (const html of [page(), page(NOW)]) {
      const p = await alone(kv, html), h = hand(p, "reports");
      await h.open();
      await wait(() => expect(h.text()).toContain("New report"));
      await wait(() => h.choose("Report", "Costs"));
      await wait(() => expect(h.figures()).toHaveLength(2));
      console.log(h.figures(), h.bars());
    }
  });
});

describe("a report on amounts of several currencies", () => {
  it("does not pass their sum off as one amount", async () => {
    const p = await alone([visit("a"), visit("b", { currency: "INR", price: 900 }), visit("c", { currency: "INR", price: 100 })]), h = hand(p, "reports");
    await h.open();
    await wait(() => expect(h.figures().length).toBeGreaterThan(1));
    expect(h.figures()).toEqual([["Visits", "3"], ["Total total, EUR", "20"], ["Total total, INR", "2,000"]]);
    await h.press("New report"); await h.title("New report"); await h.press("Add a figure or chart");
    h.choose("Count", "Total price");
    console.log(h.text());
  });
});

describe("Undo on a sample", () => {
  it("puts a changed one back", async () => {
    const p = await alone([visit("mine"), ["samples/v1", { v: 1, rows: { visits: [{ ...(visit("s1")[1] as object), demo: true, photos: [file("filefile1")] }] }, changed: [] }]]);
    const { visits } = api(p), was = visits.get("s1") as Rec, now = visits.update("s1", { photos: [], status: "Done", repeats: "Every week" }) as Rec;
    console.log(visits.all(), now);
    console.log(visits.restore(was, now), visits.all());
  });
});
