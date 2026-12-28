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
interface Api { deals: { all(): Rec[]; update(id: string, v: object): void; remove(id: string): void }; firms: { all(): Rec[] }; draws: number; keys: number }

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
    dialog, title,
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
    h.choose("Where Name goes", "Leave out");
    await wait(() => expect(h.text()).toContain("Choose the column with the name of each deal."));
    expect([...h.dialog().querySelectorAll("button")].find((b) => b.textContent === "Next")?.disabled).toBe(true);
    h.choose("Each row is", "a deal");
    await wait(() => expect(selects()).toEqual(["Name", "Stage", "Value", "Firm"]));
    await h.press("Next");
    await h.title("Check before you bring them in");
    expect(h.text()).toContain("3 deals are added and 1 is left out. 2 firms are added too.");
    expect(h.text()).toContain("Row 4: Give the name of the deal.");
    expect(h.text()).toContain('Row 3: Value: "abc" is not a number.');
    expect(h.text()).toContain("1 word is not a stage here");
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
    expect(h.text()).toContain("It is as it was before. 1 record was changed since, so it stays.");
    expect(h.stored().map((r) => r.name)).toEqual(["Birch"]);
    expect(h.stored("firms")).toEqual([]);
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

describe("saving and putting back", () => {
  it("saves a table, keeps a copy, adds what is missing or replaces everything, and undoes both", async () => {
    const { h, p } = await alone([["tb:firms:f", { id: "f", name: "=Harbor", createdAt: 1, updatedAt: 1 }], ["tb:deals:a", { id: "a", name: "Acme", stage: "Won", value: 5, firm: "f", createdAt: 1, updatedAt: 1 }], ["tb:deals:b", { id: "b", name: "Birch", createdAt: 2, updatedAt: 2 }]]);
    await h.open();
    await h.title("Records");
    await h.press("Deals (2)");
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
  it("makes way while the person has something open in the line, and is back in it afterwards", async () => {
    const sam = await share(office(draft())), way = () => sam.win.document.querySelectorAll("[data-mini-records]");
    await wait(() => expect(sam.el("[data-mini-team-bar] .mt-row > [data-mini-records]")).toBeTruthy());
    sam.press("Manage"); await says(sam, "Stop sharing");
    await wait(() => expect(way()).toHaveLength(0));
    sam.press("Cancel");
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
    const eye = o.person("Vi", "viewer"), v = hand(eye);
    await says(eye, "Sam shares"); eye.press("Open the shared records"); await says(eye, "You can look but not change them.");
    await v.open();
    await wait(() => expect(v.text()).toContain("You can look at these records but not change them."));
    expect(o.portal.filter((c) => c.startsWith("Vi POST"))).toEqual([]);
  });
});
