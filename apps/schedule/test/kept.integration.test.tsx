// @vitest-environment happy-dom
// Time kept free of meetings with nothing pretended: a real Portal, a real Mini for each person, and the app's own page as Asha and Ben,
// who may both change it, and as Vic, who may only view. Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { KeptValue } from "../src/kept";

const APP = "dev.mini.schedule";
const need = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`Missing ${what}`); return v; };

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha and Ben agree on time without meetings, one of two who save at once is told, and Vic only sees it", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  const pages: { end: () => void }[] = [];
  const show = async (mini: unknown) => {
    vi.resetModules();
    vi.doMock("@mini/sdk", async (load) => ({ ...await load<object>(), mini }));
    const { render, h } = await import("preact");
    const { App } = await import("../src/App");
    const root = document.body.appendChild(document.createElement("div"));
    render(h(App, {}), root);
    pages.push({ end: () => { render(null, root); root.remove(); } });
    await until("the page", () => [...root.querySelectorAll('[role="tab"]')].some((b) => b.textContent === "Agenda"));
    return root;
  };
  const dialogs = () => [...document.querySelectorAll<HTMLElement>('.mini-dialog[role="dialog"]')];
  const find = (text: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => b.getAttribute("aria-label")?.startsWith(text) || b.textContent?.trim().startsWith(text));
  const press = async (text: string, within?: ParentNode) => (await until(`“${text}”`, () => find(text, within))).click();
  /** Each page draws its dialog in the one document: the newest is the one of the page that was pressed last. */
  const opens = async (root: ParentNode, row: string) => {
    const had = dialogs();
    await until("the row", async () => { if (!find(row)) { (await until("More", () => find("More", root))).click(); await new Promise((r) => setTimeout(r, 50)); } return find(row); });
    await press(row);
    return until("the dialog", () => dialogs().find((d) => !had.includes(d)));
  };
  const closed = () => until("the dialogs to close", () => dialogs().length === 0);
  const bands = (root: ParentNode) => [...root.querySelectorAll(".kept-band")].map((b) => b.textContent).sort().join("|");
  try {
    const [asha, ben, vic] = ["Asha", "Ben", "Vic"].map((n) => t.of(n)) as [ReturnType<typeof t.of>, ReturnType<typeof t.of>, ReturnType<typeof t.of>];
    const [ma, mb, mv] = [await asha.mini(APP), await ben.mini(APP), await vic.mini(APP)];
    const a = await show(ma), b = await show(mb);
    const forBen = await mb.collab.room<KeptValue>("schedule-kept");

    // Both have the form open and save in the same moment: the Portal lets one in, and the other hears who it was.
    const da = await opens(a, "Keep a time free of meetings");
    const db = await opens(b, "Keep a time free of meetings");
    await press("Monday", da);
    await press("Friday", db);
    await new Promise((r) => setTimeout(r, 20));
    const [sa, sb] = [need(find("Save for everyone", da), "Asha's button"), need(find("Save for everyone", db), "Ben's button")];
    sa.click(); sb.click();
    const left = await until("one of them to be told", () => (dialogs().length === 1 && dialogs()[0]?.textContent?.includes("changed the times kept free a moment ago") ? dialogs()[0] : null));
    expect(left.textContent).toContain(`${left === db ? "Asha" : "Ben"} changed the times kept free a moment ago`);
    expect(forBen.entries()).toHaveLength(1);
    // What was chosen is still there, and the next press adds it beside the other one.
    await press("Save for everyone", left);
    await closed();
    await until("both times, for both", () => bands(a) === "No meetings|No meetings" && bands(b) === "No meetings|No meetings");
    expect(need(forBen.entries()[0], "the entry").value.times.map((x) => x.days).sort()).toEqual([[1], [5]]);

    // Ben changes what Asha agreed on.
    const list = await opens(b, "Time without meetings");
    await press("Change Every Monday", list);
    const words = await until("the words", () => { const l = [...list.querySelectorAll("label")].find((x) => x.textContent?.startsWith("A few words")); return l && list.querySelector<HTMLInputElement>(`[id="${l.getAttribute("for") ?? ""}"]`); });
    words.value = "Time to think";
    words.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    await press("Save for everyone", list);
    await closed();
    await until("Asha's week to have the words", () => bands(a) === "No meetings|No meetingsTime to think");

    // The day as other apps read it, from the copy on Asha's own device. The words stay in the app.
    const told = await until("the list action to have it", async () => { const out = await asha.action("schedule.events.list.v1", {}); return out.keptFree?.length === 2 ? out : null; });
    expect(JSON.stringify(told)).not.toContain("Time to think");
    expect(told.keptFree[0].start).toMatch(/T09:00$/);

    // Vic sees it and has nothing to press, and the Portal takes nothing from him.
    const v = await show(mv);
    await until("Vic's week", () => bands(v) === "No meetings|No meetingsTime to think");
    const dv = await opens(v, "Time without meetings");
    expect(dv.textContent).toContain("Your role can see this, but not change it.");
    expect(find("Delete", dv)).toBeUndefined();
    expect(find("Add a time", dv)).toBeUndefined();
    const forVic = await mv.collab.room<KeptValue>("schedule-kept");
    expect(forVic.readOnly).toBe(true);
    await expect(forVic.update("team", { times: [], name: "Vic" })).rejects.toThrow();
    await press("Done", dv);
    await closed();

    // Asha deletes one, and it goes for everyone.
    const last = await opens(a, "Time without meetings");
    await press("Delete Every Friday", last);
    await until("one left, for all", () => [a, b, v].every((r) => bands(r) === "No meetingsTime to think"));
  } finally {
    for (const p of pages) p.end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 90_000);
