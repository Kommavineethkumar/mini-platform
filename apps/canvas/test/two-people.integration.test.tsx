// @vitest-environment happy-dom
// A sticky that becomes a task, with three real people: one Portal, a Mini host for each, and the Canvas's own page as each of
// them. Runs only with MINI_E2E_BINARY (tools/e2e/two-people.ts); it needs `pnpm build` first.
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const CANVAS = "dev.mini.canvas", BOARD = "dev.mini.teamboard";
Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? 800 : 0; } });
Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? 600 : 0; } });
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;

/** The Canvas as one person: its own copy of the modules, on that person's real `mini`. */
async function page(m: Mini) {
  vi.resetModules();
  const opened: unknown[] = [];
  const ui = new Proxy(m.ui, { get: (t, k) => (k === "openView" ? (o: unknown) => { opened.push(o); } : Reflect.get(t, k)) });
  const seen = new Proxy(m, { get: (t, k) => (k === "ui" ? ui : Reflect.get(t, k)) });
  vi.doMock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: seen }));
  const [{ render, h }, { App }] = await Promise.all([import("preact"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  const canvas = await until("the board", () => root.querySelector<HTMLCanvasElement>("canvas:not([hidden])"));
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] button[role="menuitem"]')];
  return {
    opened,
    marks: () => [...root.querySelectorAll<HTMLButtonElement>(".task-mark")],
    words: () => [...root.querySelectorAll(".task-mark")].map((x) => x.textContent),
    /** Opens the menu of the shape at this point of the board, and presses the row with these words once it is there. */
    async press(label: string, x: number, y: number) {
      const row = await until(`the row ${label}`, async () => {
        canvas.dispatchEvent(new MouseEvent("contextmenu", { clientX: x + 40, clientY: y + 40, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 60));
        const found = rows().find((b) => b.textContent?.includes(label));
        if (!found) for (const menu of document.querySelectorAll('[role="menu"]')) menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return found;
      });
      row.click();
    },
    leave() { render(null, root); root.remove(); },
  };
}
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
const button = (name: string, scope: HTMLElement) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);

it.skipIf(!process.env.MINI_E2E_BINARY)("two people make a task from one sticky at the same moment: there is one, and everyone sees it move to Done", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [CANVAS, BOARD], project: "Launch" });
  const pages: { leave(): void }[] = [];
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = [await asha.mini(CANVAS), await ben.mini(CANVAS), await vic.mini(CANVAS)];
    const shapes = await a.collab.room("canvas"), sticky = (x: number, text: string) => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", text });
    await shapes.update("seed:1", sticky(0, "Vendor access"));
    const pa = await page(a); pages.push(pa);
    const pb = await page(b); pages.push(pb);
    const pv = await page(v); pages.push(pv);

    await pa.press("Make a task", 50, 50);
    const da = await until("Asha's dialog", () => dialogs()[0]);
    // The people of the project, from the Portal; Ben is the one to have it.
    const who = await until("Ben in the list", () => { const s = da.querySelector("select"); return s && [...s.options].some((o) => o.value === ben.id) ? s : null; });
    who.value = ben.id; who.dispatchEvent(new Event("change", { bubbles: true }));
    await pb.press("Make a task", 50, 50);
    const db = await until("Ben's dialog", () => dialogs().find((d) => d !== da));
    const both = [await until("Create for Asha", () => button("Create task", da)), await until("Create for Ben", () => button("Create task", db))];
    for (const x of both) x.click();

    for (const [who, p] of [["Asha", pa], ["Ben", pb], ["Vic", pv]] as const) await until(`the mark for ${who}`, () => p.words()[0]?.endsWith("To do"));
    await new Promise((r) => setTimeout(r, 1500));
    const board = async () => (await a.portal.request<{ tasks: { id: string; title: string }[] }>(asha.account, "GET", `projects/${t.project}/board`)).tasks;
    const made = await board();
    expect(made.map((x) => x.title)).toEqual(["Vendor access"]);

    // Ben finishes it on the Board. The others see it when they come back to the canvas; a viewer can open it.
    await b.portal.request(ben.account, "PATCH", `tasks/${made[0]?.id}`, { column: "done" });
    await new Promise((r) => setTimeout(r, 3100));
    window.dispatchEvent(new Event("focus"));
    for (const p of [pa, pv]) await until("Done", () => p.words()[0] === "Done");
    pv.marks()[0]?.click();
    expect(pv.opened).toEqual([{ app: BOARD, view: "main", params: { task: made[0]?.id } }]);
    await pv.press("Open its task", 50, 50);
    expect(pv.opened).toHaveLength(2);
    shapes.close();
  } finally { for (const p of pages.splice(0)) p.leave(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 120_000);
