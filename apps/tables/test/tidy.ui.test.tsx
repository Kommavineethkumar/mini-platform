// @vitest-environment happy-dom
// "Tidy up" as a person meets it: what it finds, one fix that Undo takes back whole, what is left as it is, a workbook that cannot
// lose a row, and the one line beside an answer.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestGrid } from "./book";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", () => ({ get mini() { return fx.host.mini; } }));
vi.mock("../src/parts", async (load) => ({ ...(await load<typeof import("../src/parts")>()), Grid: TestGrid }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
const CSV = "Date,Category,Amount\n2026-04-01,Travel,10\n2026-04-02,Travel,20\n2026-04-03,TRAVEL,30\n2026-04-04,Travell,40\n2026-04-05,Food,5\n2026-04-06,Travel,7\n2026-04-07,Food,\"1,200\"\n2026-04-05,Food,5\n";
let root: HTMLDivElement;
const wait = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const button = (words: string) => all("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === words || b.querySelector(".t")?.textContent?.trim() === words);
/** Presses a button once it can be pressed: after a change the table is looked through again first. */
const press = async (words: string) => { for (let i = 0; i < 60 && (button(words) as HTMLButtonElement | undefined)?.disabled; i++) await wait(); const b = button(words); if (!b) throw new Error(`no button "${words}" among: ${all("button").map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`); await act(async () => { b.click(); }); await wait(200); };
const titles = () => all(".mini-disc-title").map((e) => e.textContent);
const look = async (title: string) => { await act(async () => { all(".mini-disc-head").find((h) => h.textContent?.includes(title))?.click(); }); await wait(); };
const column = (c: number) => all("input[data-cell]").filter((e) => e.dataset.cell?.endsWith(`:${c}`)).map((e) => (e as HTMLInputElement).value);
const start = async (path: string) => { host.params = { path }; await act(async () => { render(<App />, root); }); for (let i = 0; i < 60 && everyPlace()[0]?.desk.front?.status !== "ready"; i++) await wait(); await wait(80); };
const tidy = async () => { await press("More"); await press("Tidy up…"); };
const ask = async (words: string) => { const box = document.querySelector<HTMLInputElement>(".tb-ask input"); await act(async () => { if (box) box.value = words; box?.dispatchEvent(new Event("input", { bubbles: true })); }); await act(async () => { box?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); box?.form?.requestSubmit(); }); await wait(80); };

beforeEach(() => { host.reset(); forgetPlaces(); host.put("a.csv", CSV); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { act(() => render(null, root)); for (const p of everyPlace()) p.desk.flush(); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); await wait(1); });

describe("tidy up", () => {
  it("lists what it found, and one press changes it, says so, and is taken back whole", async () => {
    await start("a.csv"); await tidy();
    expect(titles()).toEqual(["1 row is there twice", "“Travel” is written 3 ways", "1 number is written differently"]);
    await look("Travel");
    expect(all(".tb-tidy-parts input").map((i) => (i as HTMLInputElement).checked)).toEqual([true, false]);
    expect(all(".btn.primary").filter((b) => b.closest(".mini-sheet")).map((b) => b.textContent)).toEqual(["Fix 1 cell"]);
    await act(async () => { all(".tb-tidy-parts input")[1].click(); });
    await press("Fix 2 cells");
    expect(column(1)).toEqual(["Travel", "Travel", "Travel", "Travel", "Food", "Travel", "Food", "Food"]);
    expect([document.querySelector(".tidy-said")?.textContent, document.querySelector(".save-n")?.textContent, titles()]).toEqual(["Changed 2 cells in Category.Undo", "2 changes", ["1 row is there twice", "1 number is written differently"]]);
    await press("Undo");
    expect([column(1)[3], titles().length, document.querySelector(".tidy-said")?.textContent, button("Save")]).toEqual(["Travell", 3, "", undefined]);
  });

  it("takes out rows that are there twice, and the file is saved with every other byte as it was", async () => {
    await start("a.csv"); await tidy();
    expect(all(".tb-tidy-parts li").map((l) => l.textContent)).toEqual(["2026-04-05 · Food · 5Row 5 stays, row 8 goesShow"]);
    await press("Remove 1 row"); await look("number"); await press("Fix 1 cell"); await press("Save");
    expect(host.text("a.csv")).toBe(CSV.replace('"1,200"', "1200").replace(/2026-04-05,Food,5\n$/, ""));
  });

  it("does not bring up again what was left as it is, until asked to", async () => {
    await start("a.csv"); await tidy();
    for (let i = 0; i < 3; i++) await press("Leave as it is");
    expect(document.querySelector(".mini-sheet")?.textContent).toContain("Nothing else to tidy up3 things were left as they are.");
    await press("Close"); await tidy();
    expect(titles()).toEqual([]);
    await press("Look at them again");
    expect([titles().length, column(1)]).toEqual([3, ["Travel", "Travel", "TRAVEL", "Travell", "Food", "Travel", "Food", "Food"]]);
  });

  it("says so when there is nothing to do", async () => {
    host.put("b.csv", "Shop,Cost\nAldi,2\nSpar,3\n");
    await start("b.csv"); await tidy();
    expect(document.querySelector(".mini-sheet")?.textContent).toContain("This table is tidy");
  });

  it("is not offered for a file that cannot be changed", async () => {
    host.put("c.csv", CSV, { readonly: true });
    await start("c.csv"); await press("More");
    expect([!!button("Save a copy…"), !!button("Tidy up…")]).toEqual([true, false]);
  });

  it("says in a sentence why a workbook cannot lose a row, and changes nothing", async () => {
    const bytes = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../ui/tables/test/fixtures/messy.xlsx")));
    host.files.set("m.xlsx", { bytes, mtime: 5 });
    await start("m.xlsx");
    const { desk } = everyPlace()[0], table = desk.front?.table;
    if (table) Object.assign(table, { refuses: async () => "A formula in this workbook uses what you are taking out." });
    await tidy(); await press("Remove 1 row");
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("A formula in this workbook uses what you are taking out.");
    await press("Cancel");
    expect([titles()[0], desk.view()?.shown.rows, button("Save")]).toEqual(["1 row is there twice", 12, undefined]);
  });
});

describe("the line beside an answer", () => {
  it("names two groups that are most likely one, opens them, and goes once they are one or are meant", async () => {
    await start("a.csv"); await ask("amount for each category");
    expect(document.querySelector(".tidy-line")?.textContent).toBe("“Travell” is counted apart from “Travel”. Tidy up…");
    await act(async () => { document.querySelector<HTMLElement>(".tidy-line button")?.click(); }); await wait(200);
    expect(document.querySelector('.mini-disc-head[aria-expanded="true"]')?.textContent).toContain("“Travel” is written 3 ways");
    await press("Leave as it is");
    expect(document.querySelector(".tidy-line")).toBeNull();
  });

  it("is not there when the answer is right", async () => {
    await start("a.csv"); await ask("amount for each month");
    expect(document.querySelector(".tb-answer")).toBeTruthy();
    expect(document.querySelector(".tidy-line")).toBeNull();
  });

  it("says first that figures were left out which can be read", async () => {
    host.put("d.csv", `Kind,Cost\n${"Travel,10\nFood,20\n".repeat(10)}Travell,₹30/-\n`);
    await start("d.csv"); await ask("cost for each kind");
    expect(document.querySelector(".tidy-line")?.textContent).toBe("1 cell in Cost could be read as a number. Tidy up…");
  });
});
