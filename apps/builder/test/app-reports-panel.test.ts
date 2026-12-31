// @vitest-environment happy-dom
// Mini's own Reports window (core/app/reportsPanel.ts) in the page Builder ships: looking, making, changing, saving the numbers and
// printing, alone and with a team. docs/design/builder-app-reports.md
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import type { AppDraft, Draft } from "../src/core/types";
import { office } from "./office";

const TABLES = '<script type="application/json" data-mini-tables>{"firms":{"one":"firm","title":"name","fields":{"name":"text!"}},"deals":{"one":"deal","title":"name","fields":{"name":"text!","stage":"choice: New | Won","value":"number","firm":"link: firms"}}}</script>';
const SCRIPT = `
const deals = mini.table("deals"), list = document.getElementById("list");
window.api = { deals, keys: 0, opened: "" };
mini.onOpen((r, table) => { window.api.opened = table + ":" + r.id; });
const draw = () => { list.textContent = deals.all().map((d) => d.name + ":" + d.stage).join(","); };
deals.examples([{ name: "Example", value: 5 }]);
deals.onChange(draw); draw();
document.addEventListener("keydown", () => { window.api.keys++; });
document.getElementById("add").addEventListener("click", () => { deals.add({ name: document.getElementById("name").value }); });
document.body.setAttribute("data-started", "");
`;
const html = `<!doctype html><html><head><title>Deals</title></head><body><main class="page"><ul id="list"></ul><input id="name"><button id="add">Add</button></main>${TABLES}<script>${SCRIPT}</script></body></html>`;
const app: AppDraft = { html, header: { name: "Deals", description: "Deals.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} };
const draft = (): Draft => ({ ...withApp(draftOf("focus"), app), name: "Deals" });

type Person = ReturnType<ReturnType<typeof office>["person"]>;
interface Api { deals: { add(v: object): unknown; update(id: string, v: object): void; all(): { id: string; name: string }[] }; keys: number; opened: string }
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
const deal = (id: string, more: object = {}): [string, unknown] => [`tb:deals:${id}`, { id, createdAt: 1, updatedAt: 1, name: id, stage: "New", value: null, firm: null, ...more }];
const THREE = [deal("a", { value: 100 }), deal("b", { stage: "Won", value: 50.5 }), deal("c", { stage: "Won" })];

function hand(p: Person) {
  const shadow = (s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot;
  const inside = () => shadow("[data-mini-reports-window]");
  const dialog = () => inside().querySelector("dialog") as HTMLDialogElement;
  const select = (name: string) => [...dialog().querySelectorAll("select")].find((x) => x.getAttribute("aria-label") === name) as HTMLSelectElement;
  const find = (label: string) => [...dialog().querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === label);
  const self = {
    way: () => shadow("[data-mini-records]")?.querySelectorAll("button")[1] as HTMLButtonElement,
    api: () => (p.win as unknown as { api: Api }).api,
    dialog, find, select,
    text: () => dialog().textContent ?? "",
    says: (t: string) => wait(() => expect(self.text()).toContain(t)),
    title: (t: string) => wait(() => expect(inside().querySelector("h2")?.textContent).toBe(t)),
    open: async () => { await wait(() => expect(self.way()?.hidden).toBe(false)); self.way().click(); },
    press: async (label: string) => { await wait(() => { if (!find(label) || find(label)?.disabled) throw new Error(`no "${label}" in "${self.text()}"`); }); find(label)?.click(); },
    choose: (name: string, option: string) => {
      const s = select(name);
      s.selectedIndex = [...s.options].findIndex((o) => o.textContent === option);
      if (s.selectedIndex < 0) throw new Error(`no "${option}" in ${[...s.options].map((o) => o.textContent).join(", ")}`);
      s.dispatchEvent(new p.win.Event("change", { bubbles: true }) as never);
    },
    name: (v: string) => { const i = dialog().querySelector('input[aria-label="Name"]') as HTMLInputElement; i.value = v; i.dispatchEvent(new p.win.Event("input") as never); },
    figures: () => [...dialog().querySelectorAll(".fig")].map((f) => [...f.querySelectorAll("p")].map((x) => x.textContent)),
    bars: () => [...dialog().querySelectorAll(".bars li")].map((x) => [x.querySelector(".name")?.textContent, x.querySelector("b")?.textContent]),
    kept: () => [...p.kv].filter(([k]) => k.startsWith("rp:")).map(([, v]) => v as { title: string; parts: unknown[] }),
    /** A report with one figure and one chart. */
    make: async (title: string) => {
      await self.press("New report");
      await self.title("New report");
      self.name(title);
      await self.press("Add a figure or chart");
      self.choose("Count", "Total value");
      await self.press("Add");
      await self.press("Add a figure or chart");
      self.choose("Split by", "Stage");
      await self.press("Add");
    },
  };
  return self;
}
const alone = async (kv: [string, unknown][] = THREE) => {
  const p = office(draft()).person("Me", "member", { team: false, kv });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  return { p, h: hand(p) };
};

describe("reports of an app one person uses", () => {
  it("are there once there are records, and start with one Mini makes from them", async () => {
    const { p, h } = await alone([]);
    await wait(() => expect(h.way()).toBeTruthy());
    expect(h.way().hidden).toBe(true);
    p.add("First");
    await h.open();
    await h.title("Reports");
    expect(h.figures()[0]).toEqual(["Deals", "1"]);
    expect(h.text()).toContain("Mini makes this one from what Deals keeps.");
    expect(h.kept()).toEqual([]);
  });

  it("show what the records say now", async () => {
    const { h } = await alone();
    await h.open();
    expect(h.figures()).toEqual([["Deals", "3"], ["Total value", "150.5", "1 of 3 deals has no value."]]);
    expect(h.bars()).toEqual([["New", "1"], ["Won", "2"]]);
    h.api().deals.add({ name: "d", stage: "Won", value: 10 });
    await wait(() => expect(h.figures()[0]).toEqual(["Deals", "4"]));
    expect(h.bars()).toEqual([["New", "1"], ["Won", "3"]]);
    await h.press("Show the numbers: Deals by stage");
    expect([...h.dialog().querySelectorAll("tbody tr")].map((r) => r.textContent)).toEqual(["New1", "Won3"]);
  });

  it("are made, kept, changed and removed, and removing can be taken back", async () => {
    const { p, h } = await alone();
    await h.open();
    await h.press("New report");
    await h.press("Save");
    await h.says("Give the report a name.");
    await h.press("Cancel");
    await h.make("  Money  so far ");
    await h.press("Save");
    await h.title("Money so far");
    expect(h.kept()).toEqual([{ title: "Money so far", span: "all", parts: [{ table: "deals", look: "figure", of: "value" }, { table: "deals", look: "bars", by: "stage" }] }]);
    await h.press("Change");
    await h.press("Take out: Deals by stage");
    await h.press("Save");
    await h.says("Saved.");
    expect(h.kept()[0]?.parts).toHaveLength(1);
    await h.press("Change");
    await h.press("Remove this report");
    await h.press("Remove");
    await h.says("“Money so far” was removed.");
    expect(h.kept()).toEqual([]);
    await h.press("Undo");
    await h.says("It is back.");
    expect(h.kept()).toHaveLength(1);
    // It is there the next time the app opens.
    const again = await alone([...p.kv]);
    await again.h.open();
    await wait(() => expect([...(again.h.select("Report")?.options ?? [])].map((o) => o.textContent)).toEqual(["Overview", "Money so far"]));
    again.h.choose("Report", "Money so far");
    expect(again.h.figures()).toEqual([["Total value", "150.5", "1 of 3 deals has no value."]]);
  });

  it("are split twice as a table with a column for each, and kept that way", async () => {
    const { h } = await alone([...THREE, [`tb:firms:f`, { id: "f", createdAt: 1, updatedAt: 1, name: "Harbor" }], deal("e", { firm: "f", value: 10 })]);
    const table = () => [...h.dialog().querySelectorAll(".across tr")].map((r) => [...r.children].map((c) => c.textContent));
    await h.open();
    await h.press("New report");
    h.name("Firms");
    await h.press("Add a figure or chart");
    h.choose("About", "Deals");
    h.choose("Count", "Total value");
    expect(h.select("And by")).toBeUndefined();
    h.choose("Split by", "Firm");
    expect([...h.select("And by").options].map((o) => o.textContent)).toEqual(["Nothing else", "Name", "Stage"]);
    h.choose("And by", "Stage");
    expect(table()).toEqual([["Firm", "New", "Won", "Total"], ["Harbor", "10", "", "10"], ["No firm", "100", "50.5", "150.5"], ["Total", "110", "50.5", "160.5"]]);
    // The first split becomes the second one: that one is not kept beside itself.
    h.choose("Split by", "Stage");
    expect([h.select("And by").selectedOptions[0]?.textContent, h.bars().length]).toEqual(["Nothing else", 2]);
    h.choose("And by", "Firm");
    await h.press("Add");
    await h.says("Total value by stage and firm");
    await h.press("Save");
    await h.says("Saved.");
    expect(h.kept()[0]?.parts).toEqual([{ table: "deals", of: "value", by: "stage", and: "firm", look: "table" }]);
    expect(table()[0]).toEqual(["Stage", "Harbor", "No firm", "Total"]);
  });

  describe("say which records a number is", () => {
    const list = (h: ReturnType<typeof hand>) => [...h.dialog().querySelectorAll(".those li")].map((x) => [x.querySelector(".what")?.firstChild?.textContent, x.querySelector("b")?.textContent]);

    it("behind a bar, a figure, a cell of a table split twice, and what is left out of a total", async () => {
      const { h } = await alone([...THREE, deal("e", { firm: "f", stage: "Won", value: 10 }), ["tb:firms:f", { id: "f", createdAt: 1, updatedAt: 1, name: "Harbor" }]]);
      await h.open();
      await h.says("Press a number to see its records.");
      await h.press("Deals by stage, Won: 3. Show the records");
      await h.title("Deals by stage: Won");
      expect(h.dialog().querySelector("[role=status]")?.textContent).toBe("3 deals");
      expect(list(h).map(([name]) => name)).toEqual(["b", "c", "e"]);
      await h.press("Back");
      await h.title("Reports");
      // The largest first, and the one that a total has nothing of says so.
      await h.press("Total value: 160.5. Show the records");
      expect(list(h)).toEqual([["a", "100"], ["b", "50.5"], ["e", "10"], ["c", "No value"]]);
      await h.press("Back");
      await h.press("New report");
      h.name("Firms");
      await h.press("Add a figure or chart");
      h.choose("About", "Deals"); h.choose("Split by", "Firm"); h.choose("And by", "Stage");
      // While one is made, its numbers only show how it looks.
      expect(h.dialog().querySelector("button.n")).toBeNull();
      await h.press("Add"); await h.press("Save"); await h.says("Saved.");
      await h.press("Deals by firm and stage, No firm, Won: 2. Show the records");
      await h.title("Deals by firm and stage: No firm, Won");
      expect(list(h).map(([name]) => name)).toEqual(["b", "c"]);
      await h.press("Back");
      await h.press("Deals by firm and stage, Total, Total: 4. Show the records");
      expect(list(h)).toHaveLength(4);
    });

    it("and open one, change several, and find the list again", async () => {
      const { p, h } = await alone();
      await h.open();
      await h.press("Deals by stage, Won: 2. Show the records");
      const [first] = h.dialog().querySelectorAll<HTMLButtonElement>(".those button");
      first?.click();
      await wait(() => expect(h.api().opened).toBe("deals:b"));
      expect(h.dialog().open).toBe(false);
      p.el("#name").focus();
      await h.open();
      await h.title("Deals by stage: Won");
      await h.press("Select several");
      p.el("#name").focus();
      const records = () => p.el("[data-mini-records-window]")?.shadowRoot as unknown as ShadowRoot;
      await wait(() => expect(records()?.querySelector("h2")?.textContent).toBe("Select several deals"));
      expect([...records().querySelectorAll(".rows .f")].map((x) => x.textContent)).toEqual(["b", "c"]);
    });

    it("a hundred at a time, and as they are now", async () => {
      const { h } = await alone(Array.from({ length: 130 }, (_, i) => deal(`d${String(i).padStart(3, "0")}`, { value: i })));
      await h.open();
      await h.press("Deals: 130. Show the records");
      expect(list(h)).toHaveLength(100);
      await h.press("Show 30 more");
      expect(list(h)).toHaveLength(130);
      expect(h.find("Show 30 more")).toBeUndefined();
      h.api().deals.update("d000", { name: "Renamed" });
      await wait(() => expect(h.text()).toContain("Renamed"));
    });
  });

  it("put the numbers of one chart on the clipboard, as cells", async () => {
    const { p, h } = await alone();
    const copied: string[] = [];
    Object.defineProperty(p.win.navigator, "clipboard", { value: { writeText: async (t: string) => void copied.push(t) }, configurable: true });
    await h.open();
    expect(h.find("Copy the numbers: Deals by stage")?.hidden).toBe(true);
    await h.press("Show the numbers: Deals by stage");
    await h.press("Copy the numbers: Deals by stage");
    await h.says("Copied");
    expect(copied).toEqual(["Stage\tDeals\nNew\t1\nWon\t2"]);
  });

  it("are about days of one's own, which are kept with the report", async () => {
    const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();
    const { h } = await alone([deal("a", { createdAt: at(2024, 3, 1) }), deal("b", { createdAt: at(2024, 6, 1) }), deal("c", { createdAt: at(2025, 1, 1) })]);
    const day = (name: string) => h.dialog().querySelector(`input[type=date][aria-label="${name}"]`) as HTMLInputElement;
    const pick = (name: string, v: string) => { day(name).value = v; day(name).dispatchEvent(new Event("change")); };
    await h.open();
    expect(day("From")).toBeNull();
    h.choose("Time", "Other dates…");
    pick("From", "2024-04-01"); pick("To", "2024-12-31");
    expect(h.figures()[0]?.[1]).toBe("1");
    // Typed, a year goes through 0002: nothing is counted before the person is done.
    day("From").dispatchEvent(new Event("keydown")); pick("From", "0202-04-01");
    expect(h.figures()[0]?.[1]).toBe("1");
    day("From").value = "2024-01-01"; day("From").dispatchEvent(new Event("blur"));
    expect(h.figures()[0]?.[1]).toBe("2");
    await h.press("Make your own from this");
    expect([day("From").value, day("To").value]).toEqual(["2024-01-01", "2024-12-31"]);
    pick("To", "2025-01-01"); h.name("Two years");
    await h.press("Save"); await h.says("Saved.");
    expect(h.kept()[0]).toMatchObject({ title: "Two years", span: "2024-01-01..2025-01-01" });
    expect(h.figures()[0]?.[1]).toBe("3");
    // A first day after the last one is a new stretch that begins there, and not the days between the two.
    pick("From", "2025-02-01");
    expect([day("From").value, day("To").value]).toEqual(["2025-02-01", "2025-02-01"]);
    pick("To", "2025-02-28");
    expect([day("From").value, day("To").value, h.figures()[0]?.[1]]).toEqual(["2025-02-01", "2025-02-28", "0"]);
    pick("To", "2024-03-31"); pick("From", "2024-03-01");
    expect([day("From").value, day("To").value, h.figures()[0]?.[1]]).toEqual(["2024-03-01", "2024-03-31", "1"]);
    h.choose("Time", "All time");
    expect(day("From")).toBeNull();
  });

  it("are about several values at once, ticked, and stay that way", async () => {
    const three = TABLES.replace("New | Won", "New | Talking | Won | Lost");
    const more = { ...withApp(draftOf("focus"), { ...app, html: html.replace(TABLES, three) }), name: "Deals" };
    const p = office(more).person("Me", "member", { team: false, kv: [...THREE, deal("d", { stage: "Talking" }), deal("e", { stage: "Lost" })] });
    await wait(() => expect(p.el("[data-started]")).toBeTruthy());
    const h = hand(p);
    const box = (name: string) => h.dialog().querySelector(`.any input[aria-label="${name}"]`) as HTMLInputElement;
    const tick = (name: string) => { box(name).checked = !box(name).checked; box(name).dispatchEvent(new p.win.Event("change", { bubbles: true }) as never); };
    await h.open(); await h.press("New report"); h.name("Open"); await h.press("Add a figure or chart");
    h.choose("Only those with", "Stage");
    expect(box("New")).toBeNull();
    h.choose("That is", "Several of them…");
    // One of them stays ticked: a report on nothing says nothing.
    expect([box("New").checked, box("New").disabled, box("Lost").disabled]).toEqual([true, true, false]);
    tick("Talking");
    expect(h.figures()).toEqual([["Deals, New or Talking", "2"]]);
    await h.press("Add"); await h.press("Save"); await h.says("Saved.");
    expect(h.kept()[0]?.parts).toEqual([{ table: "deals", look: "figure", only: { field: "stage", in: ["new", "talking"] } }]);
    await h.press("Change"); await h.press("Change: Deals, New or Talking");
    expect([box("New").checked, box("Talking").checked, box("Won").checked]).toEqual([true, true, false]);
    tick("New");
    expect(h.figures()[0]?.[0]).toBe("Deals, Talking");
    h.choose("That is", "Won");
    expect([h.figures(), box("Won")]).toEqual([[["Deals, Won", "2"]], null]);
  });

  it("say whether archived records count, only where there are some", async () => {
    const { h } = await alone();
    const old = () => [...(h.select("Archived")?.options ?? [])].map((o) => o.textContent);
    await h.open();
    expect(old()).toEqual([]);
    (h.api().deals as unknown as { archive(id: string): void }).archive("a");
    await wait(() => expect(old()).toEqual(["With archived (1)", "Without archived"]));
    expect(h.figures()[1]?.slice(0, 2)).toEqual(["Total value", "150.5"]);
    h.choose("Archived", "Without archived");
    expect(h.figures()[1]?.slice(0, 2)).toEqual(["Total value", "50.5"]);
    // One made from it starts that way, and stays that way.
    await h.press("Make your own from this");
    expect(h.select("Archived").selectedOptions[0]?.textContent).toBe("Without archived");
    h.name("Open");
    await h.press("Save");
    await h.says("Saved.");
    expect(h.kept()[0]).toMatchObject({ title: "Open", without: true });
    h.choose("Report", "Overview");
    expect(h.figures()[1]?.slice(0, 2)).toEqual(["Total value", "150.5"]);
  });

  it("keep what somebody was making while the window is closed", async () => {
    const { p, h } = await alone();
    await h.open();
    await h.make("Half done");
    h.dialog().close();
    // The pretend browser loses track of what has the focus when that is gone.
    p.el("#name").focus();
    await h.open();
    await h.says("You were making this report. It is as you left it.");
    expect((h.dialog().querySelector('input[aria-label="Name"]') as HTMLInputElement).value).toBe("Half done");
    expect(h.dialog().querySelectorAll(".parts li")).toHaveLength(2);
  });

  it("keep nothing of one that nothing was put in", async () => {
    const { p, h } = await alone();
    await h.open();
    await h.press("New report");
    await h.title("New report");
    h.dialog().close();
    p.el("#name").focus();
    await h.open();
    await h.title("Reports");
    expect(h.text()).not.toContain("You were making this report");
  });

  it("go light or dark with the app while the window is open", async () => {
    const { p, h } = await alone();
    await h.open();
    const host = p.el("[data-mini-reports-window]") as unknown as HTMLElement, root = p.win.document.documentElement;
    const was = host.style.colorScheme;
    root.classList.remove("light", "dark"); root.classList.add(was === "dark" ? "light" : "dark");
    await wait(() => expect(host.style.colorScheme).toBe(was === "dark" ? "light" : "dark"));
  });

  it("leave out one that is damaged, and the parts of one about what the app no longer keeps", async () => {
    const { h } = await alone([...THREE, ["rp:x", "broken"], ["rp:y", { title: "Old", span: "all", parts: [{ table: "gone", look: "figure" }, { table: "deals", look: "figure" }] }]]);
    await h.open();
    await wait(() => expect([...(h.select("Report")?.options ?? [])].map((o) => o.textContent)).toEqual(["Overview", "Old"]));
    h.choose("Report", "Old");
    expect(h.figures()).toEqual([["Deals", "3"]]);
  });

  it("save their numbers as a spreadsheet", async () => {
    const { p, h } = await alone();
    await h.open();
    await h.press("Save the numbers");
    await h.says("The numbers are in your downloads, as a spreadsheet.");
    const text = (await p.saved[0]?.text())?.replace("\ufeff", "") ?? "";
    expect(text).toMatch(/^Deals: Overview\r\n"?All time\. /);
    expect(text).toContain("Deals,3\r\nTotal value,150.5");
    expect(text).toContain("Deals by stage\r\nStage,Deals\r\nNew,1\r\nWon,2\r\n");
  });

  it("print on white, with the app out of the way, and leave the page as it was", async () => {
    const { p, h } = await alone();
    await h.open();
    let paper = "";
    (p.win as unknown as { print(): void }).print = () => {
      p.win.dispatchEvent(new p.win.Event("beforeprint"));
      paper = p.el("[data-mini-report]")?.textContent ?? "";
      expect(p.el("main").getAttribute("data-mini-print-off")).not.toBeNull();
      p.win.dispatchEvent(new p.win.Event("afterprint"));
    };
    await h.press("Print or save as PDF");
    await wait(() => expect(paper).toContain("Deals: Overview"));
    expect(paper).toContain("150.5");
    expect(paper).not.toContain("Show the numbers");
    await wait(() => expect(p.el("[data-mini-report]")).toBeNull());
    expect(p.el("main").getAttribute("data-mini-print-off")).toBeNull();
  });

  it("keep their keys to themselves", async () => {
    const { p, h } = await alone();
    await h.open();
    const before = h.api().keys;
    h.dialog().querySelector("select")?.dispatchEvent(new p.win.KeyboardEvent("keydown", { key: "n", bubbles: true, composed: true }) as never);
    expect(h.api().keys).toBe(before);
  });
});

describe("reports a team shares", () => {
  const team = async (role = "member") => {
    const o = office(draft());
    const says = (p: Person, text: string) => wait(() => expect(p.bar()).toContain(text));
    const sam = o.person("Sam");
    await says(sam, "Only you");
    sam.press("Share"); await says(sam, "Share this app"); sam.press("Share with Sales"); await says(sam, "Shared with Sales");
    for (const name of ["Acme", "Birch"]) sam.add(name);
    const kim = o.person("Kim", role);
    await says(kim, "Sam shares"); kim.press("Open the shared records"); await wait(() => expect(kim.list()).toContain("Birch"));
    return { o, sam, kim, s: hand(sam), k: hand(kim) };
  };

  it("are seen by everyone as soon as one is saved, and changed by either", async () => {
    const { o, s, k } = await team();
    await s.open();
    await s.make("Week");
    expect(s.select("Who sees it").selectedOptions[0]?.textContent).toBe("Everyone in Sales");
    await k.open();
    await s.press("Save");
    await s.says("Saved. Everyone in Sales sees it.");
    expect(s.kept()).toEqual([]);
    expect(o.text()).toContain('"title":"Week"');
    await wait(() => expect([...(k.select("Report")?.options ?? [])].map((x) => x.textContent)).toEqual(["Overview", "Week (Sam)"]));
    k.choose("Report", "Week (Sam)");
    await k.says("Everyone in Sales sees this report. Sam made it.");
    await k.press("Change");
    k.name("This week");
    await k.press("Save");
    await wait(() => expect([...(s.select("Report")?.options ?? [])].map((x) => x.textContent)).toContain("This week"));
  });

  it("can be kept to oneself, and shared later", async () => {
    const { o, s, k } = await team();
    await s.open();
    await k.open();
    await s.make("Mine");
    s.choose("Who sees it", "Only me");
    await s.press("Save");
    await s.says("Only you see this report.");
    expect(o.text()).not.toContain('"title":"Mine"');
    await s.press("Change");
    s.choose("Who sees it", "Everyone in Sales");
    await s.press("Save");
    await s.says("Everyone in Sales sees this report.");
    expect(s.kept()).toEqual([]);
    await wait(() => expect([...(k.select("Report")?.options ?? [])].map((x) => x.textContent)).toEqual(["Overview", "Mine (Sam)"]));
  });

  it("are for looking to someone who may only look, who can still make their own", async () => {
    const { o, s, k } = await team("viewer");
    await s.open();
    await s.make("Week");
    await s.press("Save");
    await k.open();
    await wait(() => expect(k.select("Report")).toBeTruthy());
    k.choose("Report", "Week (Sam)");
    expect(k.find("Change")).toBeUndefined();
    await k.press("Make your own from this");
    await k.title("New report");
    expect([...k.select("Who sees it").options].map((x) => x.textContent)).toEqual(["Only me"]);
    k.name("Kim's own");
    await k.press("Save");
    await wait(() => expect(k.kept().map((r) => r.title)).toEqual(["Kim's own"]));
    expect(o.text()).not.toContain("Kim's own");
  });
});
