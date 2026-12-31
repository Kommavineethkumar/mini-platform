// @vitest-environment happy-dom
// Two people and one who may only look, with a real Portal and a real Mini each, in one of the team's tables. Skipped without
// MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.tables";

/** Tables' own page, on this person's `mini`. Every page has its own copy of the app. */
async function openTables(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }, { Desk }, { workspaceNow, placeOf }] = await Promise.all([import("../src/App"), import("preact"), import("../src/desk"), import("../src/api")]);
  const root = document.body.appendChild(document.createElement("div"));
  render(h(App, {}), root);
  const grid = () => root.querySelector<HTMLElement>('[role="grid"]');
  const rows = () => [...root.querySelectorAll(".tb-row[data-v]")].map((r) => [...r.querySelectorAll(".tb-cell")].map((c) => [...c.childNodes].filter((n) => !(n as HTMLElement).classList?.contains("tb-peer")).map((n) => n.textContent).join("")).join("|"));
  const control = (name: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(name));
  const press = async (name: string) => { (await until(`the control ${name}`, () => control(name))).click(); };
  const key = async (k: string, on: Element | null = grid(), more: KeyboardEventInit = {}) => { on?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); await new Promise((r) => setTimeout(r, 40)); };
  const field = () => root.querySelector<HTMLTextAreaElement>("textarea");
  /** Goes to a cell from the first one, and writes in it. */
  const write = async (down: number, right: number, text: string, done = true) => {
    grid()?.focus(); await key("Home", grid(), { ctrlKey: true });
    for (let i = 0; i < down; i++) await key("ArrowDown");
    for (let i = 0; i < right; i++) await key("ArrowRight");
    await key("Enter");
    const el = await until("the cell's field", field);
    el.value = text; el.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    if (done) await key("Enter", el);
  };
  const showing = (want: string[]) => until(`the rows ${want.join(" / ")}; there are ${rows().join(" / ")}`, () => rows().join("\n") === want.join("\n"));
  return { mini, root, rows, control, press, key, field, write, showing, desk: placeOf(workspaceNow()).desk as InstanceType<typeof Desk>, says: (words: string) => until(words, () => root.textContent?.includes(words)), close: () => { render(null, root); root.remove(); } };
}
const inDialog = async (name: string) => { (await until(`${name} in the dialog`, () => [...document.querySelectorAll<HTMLElement>("[role=dialog] button, [role=alertdialog] button")].find((b) => b.textContent === name))).click(); };
const inMenu = async (name: string) => { (await until(`${name} in the menu`, () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.includes(name)))).click(); };

it.skipIf(!process.env.MINI_E2E_BINARY)("one table, two people in it and one who looks", async () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const open = async (who: string) => openTables(await t.of(who).mini(APP));
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");

    // Asha has a table of her own, and gives the team a copy of it.
    await asha.desk.make({ name: "Trip costs", columns: ["What", "Who", "Cost"], rows: [["Train", "", "120"], ["Tent", "", "80"], ["Food", "", ""]] });
    await asha.press("More"); await inMenu("Share with"); await inDialog("Share");
    await asha.showing(["Train||120", "Tent||80", "Food||"]);
    for (const p of [ben, vic]) { await p.press("Trip costs"); await p.showing(["Train||120", "Tent||80", "Food||"]); }
    await ben.says("Asha shared this with");
    await vic.says("You can look at this table but not change it.");
    expect(vic.control("Add a row")).toBeUndefined();

    // Both write in the same row in the same moment, in other cells: both stay.
    await Promise.all([asha.write(1, 1, "Asha"), ben.write(1, 2, "95")]);
    for (const p of [asha, ben, vic]) await p.showing(["Train||120", "Tent|Asha|95", "Food||"]);

    // Ben sees where Asha is while she types, and what she writes last does not go over what he wrote first.
    await asha.write(2, 0, "Food and drinks", false);
    await until("Asha's name on the cell", () => ben.root.querySelector(".tb-peer")?.textContent?.startsWith("Asha"));
    // The pages share one document here, so the keyboard going to Ben's page would end Asha's typing: his words go by his room.
    const list = await ben.mini.collab.room("tables", { presenceMs: 0 }), hers = await ben.mini.collab.room<Record<string, string>>(`table-${list.entries()[0]?.id.slice(2)}`, { presenceMs: 0 });
    const food = await until("the row", () => hers.entries().find((e) => e.value.c0 === "Food"));
    await hers.update(food.id, { ...food.value, c0: "Groceries" }, { base: food.value });
    list.close(); hers.close();
    await vic.showing(["Train||120", "Tent|Asha|95", "Groceries||"]);
    await asha.key("Enter", asha.field());
    await asha.says("Ben changed this cell while you were typing."); await asha.says("“Food and drinks”");
    await asha.press("Use mine");
    for (const p of [ben, vic]) await p.showing(["Train||120", "Tent|Asha|95", "Food and drinks||"]);

    // A row for everyone, and gone again by Ben's own Undo.
    await ben.press("Add a row");
    await vic.showing(["Train||120", "Tent|Asha|95", "Food and drinks||", "||"]);
    await ben.press("More"); await inMenu("Undo");
    await vic.showing(["Train||120", "Tent|Asha|95", "Food and drinks||"]);

    // Asha removes a row. Ben, who had no part in it, finds it in the list and brings it back for all three.
    asha.root.querySelectorAll(".tb-row")[1]?.querySelector(".tb-cell")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await inMenu("Remove row");
    for (const p of [ben, vic]) await p.showing(["Train||120", "Food and drinks||"]);
    await ben.press("More"); await inMenu("Recently deleted");
    await until("who removed it", () => document.querySelector("[role=dialog]")?.textContent?.includes("Deleted by Asha"));
    await inDialog("Bring back");
    for (const p of [asha, ben, vic]) await p.showing(["Train||120", "Tent|Asha|95", "Food and drinks||"]);
    await until("nothing left to bring back", () => document.querySelector("[role=dialog]")?.textContent?.includes("Nothing was deleted"));
    await inDialog("Close");

    // After very many rows put in at one spot there is no key left there. Ben puts one in while Asha writes in the row beside it.
    const again = await vic.mini.collab.room("tables", { presenceMs: 0 }), room = `table-${again.entries()[0]?.id.slice(2)}`, full = await ben.mini.collab.room<Record<string, string>>(room, { presenceMs: 0 });
    const [first, second] = ["Train", "Tent"].map((name) => full.entries().find((e) => e.value.c0 === name)), low = first?.value.o ?? "", long = `${low}${"0".repeat(198 - low.length)}11`;
    if (!second) throw new Error("no row");
    await full.update(second.id, { ...second.value, o: long }, { base: second.value });
    await until("the long key at Ben's", () => ben.desk && full.entries().some((e) => e.value.o === long));
    await new Promise((r) => setTimeout(r, 300));
    ben.root.querySelectorAll(".tb-row")[0]?.querySelector(".tb-cell")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await Promise.all([inMenu("Duplicate row"), full.update(second.id, { ...second.value, o: long, c2: "99" }, { base: { ...second.value, o: long } })]);
    for (const p of [asha, ben, vic]) await p.showing(["Train||120", "Train||120", "Tent|Asha|99", "Food and drinks||"]);
    expect(full.entries().every((e) => e.value.o.length < 61)).toBe(true);
    await ben.press("More"); await inMenu("Undo");
    for (const p of [asha, ben, vic]) await p.showing(["Train||120", "Tent|Asha|99", "Food and drinks||"]);
    again.close(); full.close();

    // Ben did not share it, so he cannot take it off. Asha does.
    await ben.press("More");
    await until("Ben's menu", () => document.querySelector("[role=menuitem]"));
    expect([...document.querySelectorAll("[role=menuitem]")].some((m) => m.textContent?.includes("Take it off"))).toBe(false);
    await ben.press("More");
    await until("no menu", () => !document.querySelector("[role=menuitem]"));
    // Ben, who did not share it, gives it a better name, and the others have it.
    await ben.press("More"); await inMenu("Rename");
    const name = await until("the name's field", () => document.querySelector<HTMLInputElement>("[role=dialog] input"));
    name.value = "Trip costs in May"; name.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    await inDialog("Rename");
    for (const p of [asha, vic]) await p.says("Trip costs in May");
    await asha.press("More"); await inMenu("Take it off"); await inDialog("Take it off");
    for (const p of [ben, vic]) await p.says("Somebody may have taken it off.");
    const left = await vic.mini.collab.room("tables", { presenceMs: 0 });
    expect(left.entries()).toEqual([]);
    left.close();
    for (const p of [asha, ben, vic]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); vi.restoreAllMocks(); await t.end(); }
}, 90_000);
