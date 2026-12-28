// A team updates one by one: Tables of today and the one from before, side by side in the same tables of a team, with a real Portal
// and a real Mini for each: docs/dev/TESTING.md, "Old and new Minis together".
import { beforeAll, expect, it, vi } from "vitest";
import type { Desk as DeskNow } from "../src/desk";
import type * as Api from "../src/api";
import { after, inDialog, inMenu, pageOf, usePages } from "../../../tools/e2e/page-of";
import { hasOlder, team, until, type Version } from "../../../tools/e2e/two-people";

const TABLES = "dev.mini.tables";
usePages();
beforeAll(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
});

/** Tables on somebody's page, with what a person does in one. */
async function tablesOf(who: Awaited<ReturnType<Awaited<ReturnType<typeof team>>["join"]>>) {
  const mini = await who.mini(TABLES), p = await pageOf(who.version, "tables", mini), { workspaceNow, placeOf } = await who.module<typeof Api>("apps/tables/src/api.ts");
  const grid = () => p.el.querySelector<HTMLElement>('[role="grid"]'), field = () => p.el.querySelector<HTMLTextAreaElement>("textarea");
  const rows = () => [...p.el.querySelectorAll(".tb-row[data-v]")].map((r) => [...r.querySelectorAll(".tb-cell")].map((c) => [...c.childNodes].filter((n) => !(n as HTMLElement).classList?.contains("tb-peer")).map((n) => n.textContent).join("")).join("|"));
  const key = (k: string, on: Element | null = grid(), more: KeyboardEventInit = {}) => p.act(async () => { on?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); await new Promise((r) => setTimeout(r, 20)); });
  return {
    ...p, mini, rows,
    make: (t: Parameters<DeskNow["make"]>[0]) => (placeOf(workspaceNow()).desk as DeskNow).make(t),
    showing: (want: string[]) => p.sees(`the rows ${want.join(" / ")}`, () => rows().join("\n") === want.join("\n")),
    /** Goes to a cell from the first one, and writes in it. */
    write: async (down: number, right: number, words: string) => {
      const on = () => { const id = grid()?.getAttribute("aria-activedescendant"), at = [...p.el.querySelectorAll("[role=gridcell]")].find((c) => c.id === id); return at ? [Number(at.closest("[data-row]")?.getAttribute("data-row")), Number(at.getAttribute("data-col"))] : [-1, -1]; };
      // A dialog that just closed gives the keyboard back to its button a moment later.
      await p.sees("the first cell", async () => { grid()?.focus(); await key("Home", grid(), { ctrlKey: true }); return on().join() === "0,0"; });
      for (let i = 1; i <= down; i++) { await key("ArrowDown"); await p.sees(`row ${i}`, () => on()[0] === i); }
      for (let i = 1; i <= right; i++) { await key("ArrowRight"); await p.sees(`column ${i}`, () => on()[1] === i); }
      await key("Enter");
      const el = await p.sees("the cell's field", field);
      await p.act(async () => { el.value = words; el.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 40)); });
      await key("Enter", el);
    },
  };
}

it.skipIf(!hasOlder).each<[Version, Version]>([["older", "newer"], ["newer", "older"]])("Asha's Mini is %s and Ben's is %s: a table that one takes off and brings back has what the other wrote meanwhile", async (asha, ben) => {
  const t = await team({ people: [{ name: "Asha", mini: asha, role: "admin" }, { name: "Ben", mini: ben, role: "admin" }], apps: [TABLES] });
  after(() => t.end());
  const a = await tablesOf(t.of("Asha")), b = await tablesOf(t.of("Ben")), now = asha === "newer" ? a : b, was = asha === "newer" ? b : a, away = asha === "newer" ? "Ben" : "Asha";
  await a.make({ name: "Trip costs", columns: ["What", "Who", "Cost"], rows: [["Train", "", "120"], ["Tent", "", "80"]] });
  await a.press("More"); await inMenu("Share with"); await inDialog("Share");
  await a.showing(["Train||120", "Tent||80"]);
  await b.press("Trip costs");
  await a.write(1, 1, "Asha"); await b.write(1, 2, "95"); // In turn: both pages stand in one document here, with one keyboard.
  for (const p of [a, b]) await p.showing(["Train||120", "Tent|Asha|95"]);
  // Whoever has the older one writes with no connection, and the other takes the table off.
  await t.of(away).offline();
  await was.sees("being offline", () => /offline/i.test(was.el.textContent ?? ""));
  await was.write(0, 1, "From the train");
  await now.press("More"); await inMenu("Take it off"); await inDialog("Take it off");
  await now.press("Recently deleted"); await inDialog("Bring back");
  await until("nothing left to bring back", () => document.querySelector("[role=dialog]")?.textContent?.includes("Nothing was deleted"));
  await inDialog("Close");
  await now.press("Trip costs");
  await now.showing(["Train||120", "Tent|Asha|95"]);
  await t.of(away).online();
  for (const p of [now, was]) await p.showing(["Train|From the train|120", "Tent|Asha|95"]);
  expect(was.rows()).toEqual(now.rows());
}, 180_000);
