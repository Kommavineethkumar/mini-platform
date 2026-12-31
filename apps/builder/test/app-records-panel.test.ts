// @vitest-environment happy-dom
// Mini's own Records window (core/app/recordsPanel.ts) in the page Builder ships: bringing records in, taking that back, saving
// them and putting a copy back, alone and with a team. docs/design/builder-app-import.md
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { AppDraft, Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";
import { office } from "./office";

const TABLES = '<script type="application/json" data-mini-tables>{"firms":{"one":"firm","title":"name","fields":{"name":"text!"}},"deals":{"one":"deal","title":"name","fields":{"name":"text!","stage":"choice: New | Won","value":"number","firm":"link: firms"}}}</script>';
const SCRIPT = `
const deals = mini.table("deals"), firms = mini.table("firms"), list = document.getElementById("list");
window.api = { deals, firms, draws: 0, keys: 0 };
const draw = () => { window.api.draws++; list.textContent = deals.all().map((d) => d.name + ":" + d.stage).join(","); localStorage.setItem("app:widget", JSON.stringify({ label: "Deals", value: deals.all().length })); };
deals.examples([{ name: "Example" }]);
deals.onChange(draw); draw();
document.addEventListener("keydown", () => { window.api.keys++; });
document.getElementById("add").addEventListener("click", () => { deals.add({ name: document.getElementById("name").value }); });
document.body.setAttribute("data-started", "");
`;
const html = (tables = TABLES, script = SCRIPT) => `<!doctype html><html><head><title>Deals</title></head><body><main class="page"><ul id="list"></ul><input id="name"><button id="add">Add</button></main>${tables}<script>${script}</script></body></html>`;
const app = (page = html()): AppDraft => ({ html: page, header: { name: "Deals", description: "Deals.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} });
const draft = (page = html()): Draft => ({ ...withApp(draftOf("focus"), app(page)), name: "Deals" });

type Person = ReturnType<ReturnType<typeof office>["person"]>;
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
interface Rec { id: string; name: string; stage: string; value: number | null; firm: string | null }
interface Api { deals: { all(): Rec[]; update(id: string, v: object): void; remove(id: string): void; add(v: object): void }; firms: { all(): Rec[] }; draws: number; keys: number }

/** The window as a person uses it. */
function hand(p: Person) {
  const shadow = (s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot;
  const inside = () => shadow("[data-mini-records-window]");
  const dialog = () => inside().querySelector("dialog") as HTMLDialogElement;
  const title = (t: string) => wait(() => expect(inside().querySelector("h2")?.textContent).toBe(t));
  const file = (name: string, text: string) => { const bytes = new TextEncoder().encode(text); return { name, size: bytes.length, arrayBuffer: async () => bytes.buffer, text: async () => text }; };
  const self = {
    way: () => shadow("[data-mini-records]")?.querySelector("button") as HTMLButtonElement,
    api: () => (p.win as unknown as { api: Api }).api,
    dialog, title, file, win: p.win,
    text: () => dialog().textContent ?? "",
    open: async () => { await wait(() => expect(self.way()).toBeTruthy()); self.way().click(); },
    press: async (label: string) => {
      const b = await vi.waitFor(() => { const found = [...dialog().querySelectorAll("button")].find((x) => x.textContent?.startsWith(label) && !x.disabled); if (!found) throw new Error(`no "${label}" in "${self.text()}"`); return found; }, { timeout: 4000 });
      b.click();
    },
    choose: (name: string, option: string) => {
      const s = [...dialog().querySelectorAll("select")].find((x) => x.getAttribute("aria-label") === name) as HTMLSelectElement;
      s.selectedIndex = [...s.options].findIndex((o) => o.textContent === option);
      s.dispatchEvent(new p.win.Event("change", { bubbles: true }) as never);
    },
    drop: async (name: string, text: string) => {
      const e = new p.win.Event("drop", { bubbles: true, cancelable: true }) as unknown as { dataTransfer: unknown };
      e.dataTransfer = { files: [file(name, text)] };
      dialog().querySelector(".drop")?.dispatchEvent(e as never);
    },
    putBack: async (text: string) => {
      await self.press("Put a copy back");
      const input = inside().querySelector('input[type="file"]') as HTMLInputElement;
      Object.defineProperty(input, "files", { value: [file("copy.json", text)] });
      input.dispatchEvent(new p.win.Event("change") as never);
    },
    stored: (table = "deals") => [...p.kv].filter(([k]) => k.startsWith(`tb:${table}:`)).map(([, v]) => v as Rec),
  };
  return self;
}
const alone = async (kv?: [string, unknown][]) => {
  const p = office(draft()).person("Me", "member", { team: false, ...(kv ? { kv } : {}) });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  return { p, h: hand(p) };
};
const CSV = "Name,Status,Price,Firm\r\nAcme,won,\"1,200\",Harbor\r\nBirch,Lost,abc,Harbor\r\n,New,1,\r\nCedar,New,3,Pine\r\n";

describe("bringing records in", () => {
  it("says what to do about a name that a record needs and that is not there yet", async () => {
    const needs = TABLES.replace('"link:firms"', '"link!:firms"').replace('"link: firms"', '"link!: firms"');
    expect(needs).toContain("link!:");
    for (const [page, says] of [[needs, "Leave out the rows with them"], [needs.replace(/("firms":\{[^}]*"name":\s*"text!")/, '$1,"city":"text!"'), "Add them to firms first: every deal needs one."]] as const) {
      const p = office(draft(html(page))).person("Me", "member", { team: false });
      const h = hand(p);
      await h.open();
      await h.title("Bring in from a spreadsheet");
      await h.drop("deals.csv", CSV);
      await h.title("Match the columns");
      await h.press("Next");
      await h.title("Check before you bring them in");
      expect(h.text()).toContain(says);
      expect(h.text()).not.toMatch(/firm (is left )?empty/);
    }
  });
  it("goes from a file to records in three steps, saves nothing before the last, and takes it all back", async () => {
    const { p, h } = await alone();
    await wait(() => expect(h.way().textContent).toBe("Bring in from a spreadsheet"));
    await h.open();
    await h.title("Bring in from a spreadsheet");
    await h.drop("deals.csv", CSV);
    await h.title("Match the columns");
    const selects = () => [...h.dialog().querySelectorAll(".map select")].map((s) => (s as HTMLSelectElement).options[(s as HTMLSelectElement).selectedIndex]?.textContent);
    expect(selects()).toEqual(["Name", "Stage", "Value", "Firm"]);
    // Two columns cannot both be the price.
    h.choose("Where Status goes", "Value");
    await wait(() => expect(selects()).toEqual(["Name", "Value", "Leave out", "Firm"]));
    // What is not read is said again before anything is added.
    await h.press("Next");
    await wait(() => expect(h.text()).toContain("Price is not read. Go back to choose where it goes."));
    await h.press("Back");
    h.choose("Where Name goes", "Leave out");
    await wait(() => expect(h.text()).toContain('Choose a column for "name": each deal needs one.'));
    expect([...h.dialog().querySelectorAll("button")].find((b) => b.textContent === "Next")?.disabled).toBe(true);
    h.choose("Each row is", "a deal");
    await wait(() => expect(selects()).toEqual(["Name", "Stage", "Value", "Firm"]));
    await h.press("Next");
    await h.title("Check before you bring them in");
    expect(h.text()).toContain("3 deals are added and 1 is left out. 2 firms are added too.");
    expect(h.text()).toContain("Row 4: Give the name of the deal.");
    expect(h.text()).toContain('Row 3: Value: "abc" is not a number.');
    expect(h.text()).toContain("Stage: 1 word is new here");
    h.choose("What Lost means", "Won");
    h.choose("Names not in firms", "Leave the firm empty");
    await wait(() => expect(h.text()).not.toContain("firms are added too"));
    h.choose("Names not in firms", "Add them to firms");
    await wait(() => expect(h.text()).toContain("2 firms are added too"));
    expect(h.stored()).toEqual([]);
    const draws = h.api().draws;
    await h.press("Bring in 3 deals");
    await h.title("Done");
    expect(h.stored().map((r) => [r.name, r.stage, r.value]).sort()).toEqual([["Acme", "Won", 1200], ["Birch", "Won", null], ["Cedar", "New", 3]]);
    expect(h.stored("firms").map((r) => r.name).sort()).toEqual(["Harbor", "Pine"]);
    const harbor = h.api().firms.all().find((f) => f.name === "Harbor");
    expect(h.api().deals.all().map((d) => d.firm === harbor?.id)).toEqual([true, true, false]);
    expect(h.api().draws - draws).toBeLessThanOrEqual(2);
    expect(p.el("#list").textContent).toBe("Acme:Won,Birch:Won,Cedar:New");
    // Changed since: that one stays when the rest is taken back.
    h.api().deals.update(h.api().deals.all()[1].id, { value: 9 });
    await h.press("Undo");
    await h.title("Records");
    expect(h.text()).toContain("It is as it was before. 1 record was changed since, so it stays, with the 1 firm it needs.");
    expect(h.stored().map((r) => r.name)).toEqual(["Birch"]);
    // The firm it links to stays with it: without that the link would point to nothing.
    expect(h.stored("firms").map((r) => r.name)).toEqual(["Harbor"]);
    expect(h.way().textContent).toBe("Records");
  });

  it("offers to skip, update or add what is here already, and can be read from pasted cells", async () => {
    const { h, p } = await alone([["tb:deals:a", { id: "a", name: "Acme", stage: "New", value: 1, createdAt: 1, updatedAt: 1 }]]);
    await h.open();
    await h.press("Bring in from");
    const e = new p.win.Event("paste", { bubbles: true, cancelable: true }) as unknown as { clipboardData: unknown };
    e.clipboardData = { files: [], getData: () => "Name\tValue\nacme\t5\nBirch\t6" };
    h.dialog().dispatchEvent(e as never);
    await h.title("Match the columns");
    await h.press("Next");
    await h.title("Check before you bring them in");
    expect(h.text()).toContain("1 deal is added and 1 is skipped.");
    expect(h.text()).toContain("1 of these deals is here already");
    const pick = (n: number) => (h.dialog().querySelectorAll('input[name="found"]')[n] as HTMLInputElement).dispatchEvent(new p.win.Event("change", { bubbles: true }) as never);
    pick(2);
    await wait(() => expect(h.text()).toContain("2 deals are added."));
    pick(1);
    await wait(() => expect(h.text()).toContain("1 deal is added and 1 is updated."));
    await h.press("Bring in 2 deals");
    await h.title("Done");
    expect(h.stored().map((r) => [r.name, r.value])).toEqual([["Acme", 5], ["Birch", 6]]);
    await h.press("Undo");
    await h.title("Records");
    expect(h.stored()).toMatchObject([{ id: "a", name: "Acme", value: 1 }]);
  });

  it("leaves out the last row where it only adds up the others, and says so", async () => {
    const { h, p } = await alone();
    await h.open();
    await h.title("Bring in from a spreadsheet");
    const e = new p.win.Event("paste", { bubbles: true, cancelable: true }) as unknown as { clipboardData: unknown };
    e.clipboardData = { files: [], getData: () => "Name\tValue\nAcme\t1,200\nBirch\t6.5\nTotal\t1,206.5" };
    h.dialog().dispatchEvent(e as never);
    await h.title("Match the columns");
    expect(h.text()).toContain("2 rows. Row 4 only adds up the others, so it is left out.");
    await h.press("Next");
    await h.press("Bring in 2 deals");
    await h.title("Done");
    expect(h.stored().map((r) => [r.name, r.value])).toEqual([["Acme", 1200], ["Birch", 6.5]]);
  });

  it("says what is wrong with a file and asks for another", async () => {
    const { h } = await alone();
    await h.open();
    await h.title("Bring in from a spreadsheet");
    await h.drop("x.pdf", "%PDF\u0000");
    await wait(() => expect(h.dialog().querySelector('[role="alert"]')?.textContent).toContain("not a spreadsheet"));
    await h.drop("big.csv", `Name\n${"x\n".repeat(5005)}`);
    await h.title("Match the columns");
    expect(h.text()).toContain("This sheet has more than 5,000 rows.");
  });

  it("is all or nothing when Mini stops halfway", async () => {
    const { h, p } = await alone();
    await h.open();
    await h.drop("many.csv", `Name\n${Array.from({ length: 900 }, (_, i) => `D${i}`).join("\n")}`);
    await h.press("Next");
    await vi.waitFor(() => expect(h.text()).toContain("900 deals are added."), { timeout: 4000 });
    await new Promise((r) => setTimeout(r, 400));
    p.refuse = [2];
    await h.press("Bring in 900 deals");
    await h.title("It was not saved");
    expect(h.text()).toContain("Nothing was changed. Mini is starting again.");
    expect(h.stored()).toEqual([]);
    expect(h.api().deals.all()).toEqual([]);
    // And when it cannot even be taken back, it says how many are there.
    await h.press("Back");
    p.refuse = [2, 3];
    await h.press("Bring in 900 deals");
    await h.title("It was not saved");
    expect(h.text()).toContain("Only 500 of 900 records were saved.");
    expect(h.api().deals.all()).toHaveLength(500);
    expect(h.stored()).toHaveLength(500);
  });
});

/** The rows of the last step, as they are read there. */
const looked = (h: ReturnType<typeof hand>) => [...h.dialog().querySelectorAll(".look tr")].map((tr) => [...tr.children].map((c) => c.textContent?.replace(/\s+/g, " ").trim()).join(" | "));
const deal = (id: string, name: string, more: object = {}): [string, unknown] => [`tb:deals:${id}`, { id, name, stage: "New", value: 1, createdAt: 1, updatedAt: 1, ...more }];

describe("looking before anything changes", () => {
  it("shows the new records, what changes in the ones that are here, and the rows that bring nothing", async () => {
    const { h } = await alone([deal("a", "Acme"), deal("b", "Birch")]);
    await h.open();
    await h.press("Bring in from");
    await h.drop("deals.csv", "Name,Value,Firm\nCedar,3,Harbor\nacme,5,\nBirch,1,\n");
    await h.press("Next");
    await h.title("Check before you bring them in");
    expect(looked(h)).toEqual(["Row | Name | Value | Firm", "2 | Cedar | 3 | Harbor"]);
    await h.press("Here already (2)");
    expect(looked(h).slice(1)).toEqual(["3 | acme | 5 | ", "4 | Birch | 1 | "]);
    const update = [...h.dialog().querySelectorAll("label")].find((l) => l.textContent?.includes("Update"))?.querySelector("input") as HTMLInputElement;
    update.checked = true;
    update.dispatchEvent(new h.win.Event("change", { bubbles: true }) as never);
    await h.press("Changed (1)");
    expect(looked(h).slice(1)).toEqual(["3 | Acme | was 1 now 5 | "]);
    await h.press("Nothing new (1)");
    expect(looked(h).slice(1)).toEqual(["4 | Birch | 1 | "]);
    expect(h.stored().map((r) => r.value)).toEqual([1, 1]);
  });

  it("keeps the headings and links of a note whose .csv has it in plain words, but for the line that was changed", async () => {
    const page = html(TABLES.replace('"value":"number"', '"value":"number","notes":"long"'));
    const note = (id: string, name: string, notes: string) => deal(id, name, { notes });
    const p = office(draft(page)).person("Me", "member", { team: false, kv: [note("a", "Acme", "# Visit\n- cups\n[Plan](https://plan.example/a)"), note("b", "Birch", "## Later\nrest")] });
    await wait(() => expect(p.el("[data-started]")).toBeTruthy());
    const h = hand(p);
    await h.open();
    await h.press("Bring in from");
    await h.drop("deals.csv", 'Name,Notes\nAcme,"Visit\n\u2022 mugs\nPlan (https://plan.example/a)"\nBirch,"Later\nrest"\n');
    await h.press("Next");
    await h.title("Check before you bring them in");
    const update = [...h.dialog().querySelectorAll("label")].find((l) => l.textContent?.includes("Update"))?.querySelector("input") as HTMLInputElement;
    update.checked = true;
    update.dispatchEvent(new h.win.Event("change", { bubbles: true }) as never);
    await h.press("Nothing new (1)");
    await h.press("Update 1 deal");
    await wait(() => expect(h.stored().map((r) => (r as unknown as { notes: string }).notes)).toEqual(["# Visit\n\u2022 mugs\n[Plan](https://plan.example/a)", "## Later\nrest"]));
  });

  it("looks again when the records changed while the last step was open", async () => {
    const { h } = await alone();
    await h.open();
    await h.drop("deals.csv", "Name\nCedar\nPine\n");
    await h.press("Next");
    await h.title("Check before you bring them in");
    h.api().deals.add({ name: "cedar" });
    await h.press("Bring in 2 deals");
    await wait(() => expect(h.text()).toContain("Something here was changed in the meantime."));
    expect(h.text()).toContain("1 deal is added");
    await wait(() => expect(h.stored().map((r) => r.name)).toEqual(["cedar"]));
  });

  it("sends the columns where they went the last time, in the next opening of the app too", async () => {
    const { h, p } = await alone();
    const go = async (x: typeof h) => {
      await x.open();
      if (x.stored().length > 0) await x.press("Bring in from");
      await x.drop("deals.csv", `Name,Worth\nCedar${x.stored().length},7\n`);
      await x.title("Match the columns");
    };
    await go(h);
    h.choose("Where Worth goes", "Value");
    await h.press("Next");
    await h.press("Bring in 1 deal");
    await h.title("Done");
    await wait(() => expect(p.kv.has("mn:records")).toBe(true));
    const { h: next } = await alone([...p.kv]);
    await go(next);
    expect(next.text()).toContain("The columns go where you sent them last time.");
    await next.press("Next");
    await next.title("Check before you bring them in");
    expect(looked(next)).toEqual(["Row | Name | Value", "2 | Cedar1 | 7"]);
  });

  it("takes a spreadsheet that is dropped anywhere on the app, unless the app took it itself", async () => {
    const { h, p } = await alone();
    await wait(() => expect(h.way()).toBeTruthy());
    const drop = (name: string) => {
      const e = new p.win.Event("drop", { bubbles: true, cancelable: true }) as unknown as { dataTransfer: unknown; defaultPrevented: boolean };
      e.dataTransfer = { files: [h.file(name, "Name\nCedar\n")] };
      p.el("#list").dispatchEvent(e as never);
      return e.defaultPrevented;
    };
    expect(drop("photo.png")).toBe(false);
    const take = (e: Event) => e.preventDefault();
    p.el("#list").addEventListener("drop", take as never);
    drop("deals.csv");
    expect(p.el("[data-mini-records-window]")).toBeFalsy();
    p.el("#list").removeEventListener("drop", take as never);
    expect(drop("deals.csv")).toBe(true);
    await wait(() => expect(p.el("[data-mini-records-window]")).toBeTruthy());
    await h.title("Match the columns");
  });
});

describe("taking an import back later", () => {
  const brought = async () => {
    const { h, p } = await alone([deal("a", "Acme")]);
    await h.open();
    await h.press("Bring in from");
    await h.drop("deals.csv", "Name,Value,Firm\nAcme,5,\nBirch,6,Harbor\nCedar,7,Harbor\n");
    await h.press("Next");
    await h.title("Check before you bring them in");
    const update = [...h.dialog().querySelectorAll("label")].find((l) => l.textContent?.includes("Update"))?.querySelector("input") as HTMLInputElement;
    update.checked = true;
    update.dispatchEvent(new p.win.Event("change", { bubbles: true }) as never);
    await wait(() => expect(h.text()).toMatch(/2 deals are added.*1 is updated/));
    await h.press("Bring in");
    await h.title("Done");
    expect(h.text()).toContain("Brought in before");
    // The app is closed and opened again: only what is stored is left.
    return alone([...p.kv]);
  };
  it("is there after the app was closed, says what it does first, and can itself be undone", async () => {
    const { h } = await brought();
    expect(JSON.stringify(h.api().deals.all())).not.toContain("broughtIn");
    await h.open();
    await h.title("Records");
    expect(h.text()).toContain("2 deals and 1 firm, 1 deal updated");
    await h.press("Take back");
    await h.title("Take this back?");
    expect(h.text()).toContain("2 deals and 1 firm are removed and 1 goes back to what it was.");
    expect(h.stored()).toHaveLength(3);
    await h.press("Take it back");
    await h.title("Records");
    expect(h.stored().map((r) => [r.name, r.value])).toEqual([["Acme", 1]]);
    expect(h.stored("firms")).toEqual([]);
    expect(JSON.stringify(h.stored())).not.toContain("broughtIn");
    expect(h.text()).not.toContain("Brought in before");
    expect(h.text()).toContain("2 deals and 1 firm were removed and 1 went back to what it was.");
    await h.press("Undo");
    await wait(() => expect(h.stored().map((r) => [r.name, r.value]).sort()).toEqual([["Acme", 5], ["Birch", 6], ["Cedar", 7]]));
    expect(h.text()).toContain("Brought in before");
  });
  it("leaves what was changed since, unless the person wants that gone too", async () => {
    const { h } = await brought();
    h.api().deals.update(h.api().deals.all().find((d) => d.name === "Birch")?.id ?? "", { stage: "Won" });
    await h.open();
    await h.press("Take back");
    await h.title("Take this back?");
    expect(h.text()).toContain("1 deal is removed and 1 goes back to what it was.");
    expect(h.text()).toContain("1 was changed since and staysBirch");
    expect(h.text()).toContain("1 stays, because another record needs itHarbor");
    const all = h.dialog().querySelector('input[type="checkbox"]') as HTMLInputElement;
    all.checked = true;
    all.dispatchEvent(new h.win.Event("change", { bubbles: true }) as never);
    await wait(() => expect(h.text()).toContain("2 deals and 1 firm are removed"));
    await h.press("Take it back");
    await h.title("Records");
    expect(h.stored().map((r) => r.name)).toEqual(["Acme"]);
  });
});

describe("saving and putting back", () => {
  it("saves a table, keeps a copy, adds what is missing or replaces everything, and undoes both", async () => {
    const { h, p } = await alone([["tb:firms:f", { id: "f", name: "=Harbor", createdAt: 1, updatedAt: 1 }], ["tb:deals:a", { id: "a", name: "Acme", stage: "Won", value: 5, firm: "f", createdAt: 1, updatedAt: 1 }], ["tb:deals:b", { id: "b", name: "Birch", createdAt: 2, updatedAt: 2 }]]);
    await h.open();
    await h.title("Records");
    await h.press("Deals (2)");
    await h.title("Print or save deals");
    await h.press("Save as .csv instead");
    await wait(() => expect(p.saved).toHaveLength(1));
    await h.press("Back");
    await h.title("Records");
    expect(await p.saved[0]?.text()).toContain("Name,Stage,Value,Firm\r\nAcme,Won,5,'=Harbor\r\nBirch,New,,\r\n");
    await h.press("Save a copy of everything");
    await wait(() => expect(p.saved).toHaveLength(2));
    await wait(() => expect(h.text()).toMatch(/Saved as Deals copy \d{4}-\d\d-\d\d\.json, with 3 records/));
    const copy = (await p.saved[1]?.text()) ?? "";
    h.api().deals.remove("b");
    h.api().deals.update("a", { value: 6 });
    (p.win.document.getElementById("name") as unknown as HTMLInputElement).value = "New one";
    p.el("#add").click();
    await h.putBack(copy);
    await h.title("Put a copy back");
    expect(h.text()).toContain("Deals221");
    await h.press("Add 1 record");
    await h.title("Done");
    expect(h.api().deals.all().map((d) => [d.name, d.value])).toEqual([["Acme", 6], ["Birch", null], ["New one", null]]);
    await h.press("Undo");
    await h.title("Records");
    expect(h.api().deals.all().map((d) => d.name)).toEqual(["Acme", "New one"]);
    await h.putBack(copy);
    await h.title("Put a copy back");
    (h.dialog().querySelectorAll('input[name="how"]')[1] as HTMLInputElement).dispatchEvent(new p.win.Event("change", { bubbles: true }) as never);
    await h.press("Replace everything");
    await h.title("Done");
    await wait(() => expect(h.stored().map((d) => [d.name, d.value])).toEqual([["Acme", 5], ["Birch", null]]));
    await h.press("Undo");
    await h.title("Records");
    expect(h.stored().map((d) => [d.name, d.value]).sort()).toEqual([["Acme", 6], ["New one", null]]);
    await h.putBack('{"kind":"other"}');
    await wait(() => expect(h.dialog().querySelector('[role="alert"]')?.textContent).toContain("not a copy of an app's records"));
  });
});

describe("where it is", () => {
  it("stands at the top of the page, comes back when the app draws its page again, and keeps its keys to itself", async () => {
    const { h, p } = await alone();
    await wait(() => expect(p.el(".page > [data-mini-records]:first-child")).toBeTruthy());
    p.el(".page").innerHTML = "<h1>Again</h1>";
    await wait(() => expect(p.el(".page > [data-mini-records]:first-child")).toBeTruthy());
    await h.open();
    await h.title("Bring in from a spreadsheet");
    h.dialog().querySelector("textarea")?.dispatchEvent(new p.win.KeyboardEvent("keydown", { key: "n", bubbles: true, composed: true }) as never);
    expect(h.api().keys).toBe(0);
  });
  it("is in the package of an app with tables only, and never in a preview or its pictures", () => {
    const files = unzipStored(installPackage(draft()));
    expect(files["ui/index.html"]).toContain("data-mini-records");
    expect(files["ui/records.js"]).toContain("window.__mbRecords=");
    const none = unzipStored(installPackage(draft(html("", "document.title = localStorage.getItem('app:x') || 'x';"))));
    expect(none["ui/records.js"]).toBeUndefined();
    expect(none["ui/index.html"]).not.toContain("data-mini-records");
    expect(buildAppDoc(html(), {} as never)).not.toContain("data-mini-records");
  });
});

describe("while a workspace shares the records", () => {
  const says = (p: Person, text: string) => wait(() => expect(p.bar()).toContain(text));
  const share = async (o: ReturnType<typeof office>) => {
    const sam = o.person("Sam");
    await says(sam, "Only you");
    sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    return sam;
  };
  it("says who sees what is brought in, where that is not everyone", async () => {
    const o = office(draft(), { levels: true }), sam = await share(o), h = hand(sam);
    o.say("Sam", "none"); await says(sam, "Shared with some people in Sales");
    await h.open();
    await h.drop("deals.csv", "Name,Stage\nAcme,Won\n");
    await h.press("Next");
    await h.title("Check before you bring them in");
    expect(h.text()).toContain("Everyone who can see these records sees them.");
    await h.press("Bring in 1 deal"); await h.press("Done"); sam.el("#name").focus();
    await h.open();
    await wait(() => expect(h.text()).toContain("Everyone who can see these records sees what you bring in."));
  });
  it("puts back only what a person who may only add can add, and says so before the press", async () => {
    const o = office(draft(), { levels: true }), sam = await share(o), h = hand(sam);
    const kim = o.person("Kim"), k = hand(kim);
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    await k.open(); await k.drop("deals.csv", "Name,Stage\nAcme,Won\n"); await k.press("Next"); await k.press("Bring in 1 deal"); await k.title("Done"); await k.press("Done");
    await wait(() => expect(sam.list()).toBe("Acme:Won"));
    await h.open(); await h.press("Save a copy"); await wait(() => expect(sam.saved).toHaveLength(1));
    const copy = JSON.parse((await sam.saved[0]?.text()) ?? "") as { tables: { deals: Record<string, unknown>[] } }, row = copy.tables.deals[0] as Record<string, unknown>;
    copy.tables.deals.push({ ...row, id: "gone-1", name: "Birch" });
    o.say("Sam", "add");
    kim.el("#name").focus(); await k.open();
    await k.putBack(JSON.stringify(copy).replaceAll('"Kim"', '"Sam"'));
    await k.title("Put a copy back");
    await wait(() => expect(k.text()).toContain("1 of the missing ones was added by others, so only someone who can change everyone's records can put it back."));
    expect(k.text()).toContain("Nothing you can add");
    await k.press("Back");
    await k.putBack(JSON.stringify(copy));
    await k.press("Add 1 record");
    await wait(() => expect(sam.list()).toContain("Birch"));
  });
  it("stands in the line that says so, brings records in for everyone, and takes them back", async () => {
    const o = office(draft()), sam = await share(o), h = hand(sam);
    const kim = o.person("Kim");
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    await wait(() => expect(sam.el("[data-mini-team-bar] .mt-row > [data-mini-records]")).toBeTruthy());
    await h.open();
    await h.drop("deals.csv", "Name,Stage\nAcme,Won\nBirch,New\n");
    await h.press("Next");
    await h.title("Check before you bring them in");
    expect(h.text()).toContain("Everyone in Sales sees them.");
    await h.press("Bring in 2 deals");
    await h.title("Done");
    await wait(() => expect(kim.list()).toBe("Acme:Won,Birch:New"));
    expect(o.text()).toContain('"addedBy":"Sam"');
    expect(h.stored()).toEqual([]);
    // Putting a copy back only adds here: the rest is other people's work.
    await h.press("Done");
    // The pretend browser loses track of what has the focus when the line is drawn again.
    sam.el("#name").focus();
    await h.open();
    await h.press("Save a copy");
    await wait(() => expect(sam.saved).toHaveLength(1));
    await h.putBack((await sam.saved[0]?.text()) ?? "");
    await h.title("Put a copy back");
    expect(h.text()).toContain("only what is missing is added");
    expect(h.dialog().querySelectorAll('input[name="how"]')).toHaveLength(0);
    await h.press("Back");
    await h.press("Undo");
    await wait(() => expect(h.text()).toContain("It is as it was before."));
    await wait(() => expect(kim.list()).toBe(""));
  });
  it("says who brought them in, and takes it back for everyone in a later opening", async () => {
    const o = office(draft()), sam = await share(o), h = hand(sam);
    await h.open();
    await h.drop("deals.csv", "Name,Stage\nAcme,Won\nBirch,New\n");
    await h.press("Next");
    await h.press("Bring in 2 deals");
    await h.title("Done");
    const kim = o.person("Kim"), k = hand(kim);
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await says(kim, "Shared with");
    await wait(() => expect(kim.list()).toBe("Acme:Won,Birch:New"));
    await k.open();
    await k.title("Records");
    expect(k.text()).toMatch(/2 dealsSam, /);
    k.dialog().close();
    // Opened on Sam's other computer: nothing is left of the window that brought them in, and the shared records are there unasked.
    const again = o.person("Sam"), a = hand(again);
    await says(again, "Shared with"); expect(again.bar()).not.toContain("Open the shared records");
    await wait(() => expect(again.list()).toBe("Acme:Won,Birch:New"));
    await a.open();
    await a.title("Records");
    expect(a.text()).toMatch(/2 dealsYou, /);
    await a.press("Take back");
    await wait(() => expect(a.text()).toContain("2 deals are removed. Everyone in Sales sees that."));
    await a.press("Take it back");
    await wait(() => expect(kim.list()).toBe(""));
  });
  it("lets a person bring something in as soon as the connection is back, when it was opened before that", async () => {
    const o = office(draft()), sam = await share(o), h = hand(sam);
    sam.portal = "down";
    sam.add("From the train");
    await says(sam, "You are offline.");
    await h.open();
    await h.title("Records");
    expect(h.text()).toContain("You are offline.");
    sam.portal = "up";
    sam.win.dispatchEvent(new sam.win.Event("online") as never);
    await wait(() => { expect(h.text()).toContain("These records are shared with Sales."); });
    await h.press("Bring in from a spreadsheet");
    await h.title("Bring in from a spreadsheet");
  });
  it("makes way while the person has something open in the line, and is back in it afterwards", async () => {
    const sam = await share(office(draft())), way = () => sam.win.document.querySelectorAll("[data-mini-records]");
    await wait(() => expect(sam.el("[data-mini-team-bar] .mt-row > [data-mini-records]")).toBeTruthy());
    sam.press("Manage"); await says(sam, "Stop sharing");
    await wait(() => expect(way()).toHaveLength(0));
    sam.press("Close");
    await wait(() => expect(sam.el("[data-mini-team-bar] .mt-row > [data-mini-records]")).toBeTruthy());
    expect(way()).toHaveLength(1);
  });
  it("refuses more than a shared table holds, and a person who may only look", async () => {
    const o = office(draft()), sam = await share(o), h = hand(sam);
    await h.open();
    await h.drop("many.csv", `Name\n${Array.from({ length: 2001 }, (_, i) => `D${i}`).join("\n")}`);
    await h.press("Next");
    await h.title("Check before you bring them in");
    expect(h.text()).toContain("There is room for 2,000 deals, and this would make 2,001.");
    sam.add("Cedar");
    await wait(() => expect(o.portal.filter((c) => c.startsWith("Sam POST"))).not.toEqual([]));
    const eye = o.person("Vi", "viewer"), v = hand(eye);
    await says(eye, "Sam shares"); eye.press("Open the shared records"); await says(eye, "You can look but not change them.");
    await v.open();
    await wait(() => expect(v.text()).toContain("You can look at these records but not change them."));
    // Taking a list along on paper or in a file changes nothing.
    await v.press("Deals (");
    await v.title("Print or save deals");
    await v.press("Save as a spreadsheet");
    await wait(() => expect(eye.saved).toHaveLength(1));
    expect(o.portal.filter((c) => c.startsWith("Vi POST"))).toEqual([]);
  });
});
