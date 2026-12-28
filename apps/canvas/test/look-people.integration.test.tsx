// @vitest-environment happy-dom
// Who can be asked for a look on a workspace's own board, with real people on one Portal: Gus is a guest and Vic may only view, so
// neither is offered, because neither could answer. Both still see how the look stands, with nothing to press that would be refused.
// Runs only with MINI_E2E_BINARY (tools/e2e/two-people.ts).
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const CANVAS = "dev.mini.canvas", BOARD = "dev.mini.teamboard";
Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? 800 : 0; } });
Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? 600 : 0; } });
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The Canvas as one person: its own copy of the modules, on that person's real `mini`. */
async function page(m: Mini, params: Record<string, unknown> = {}) {
  vi.resetModules();
  const seen = new Proxy(m, { get: (t, k) => (k === "view" ? { ...t.view, params } : Reflect.get(t, k)) });
  vi.doMock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: seen }));
  const before = new Set(document.body.children), [{ render, h }, { App }] = await Promise.all([import("preact"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  const canvas = await until("the board", () => root.querySelector<HTMLCanvasElement>("canvas:not([hidden])"));
  const named = (b: HTMLElement, name: string) => b.textContent?.trim() === name || b.getAttribute("aria-label")?.startsWith(name);
  const inside = (scope: ParentNode, name: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => named(b, name) && !b.disabled);
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
  const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
  const shut = () => { for (const x of document.querySelectorAll('[role="menu"],[role="dialog"]')) x.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); };
  return {
    root, before, text: () => root.textContent ?? "", shut, dialogs,
    mark: () => root.querySelector<HTMLButtonElement>(".state-mark"),
    says: () => root.querySelector(".state-mark > span")?.textContent ?? "",
    toast: () => root.querySelector(".mini-toast")?.textContent ?? "",
    press: async (name: string, scope: () => ParentNode | null | undefined = () => root) => { (await until(name, () => { const s = scope(); return s && inside(s, name); })).click(); await wait(30); },
    /** The card of the frame's mark. The three pages share one document, so `mine` is what only this person's card says. */
    async card(mine: string) { const has = () => dialogs().find((d) => d.getAttribute("aria-label")?.startsWith("Who looked at") && d.textContent?.includes(mine)); if (!has()) (await until("the mark", () => root.querySelector<HTMLButtonElement>(".state-mark"))).click(); return until("the card", has); },
    /** The frame's own menu, then a row of where it stands. */
    async stand(label: string) {
      const row = async (words: string) => (await until(`the row ${words}`, () => rows().find((b) => b.textContent?.includes(words)))).click();
      canvas.dispatchEvent(new MouseEvent("contextmenu", { clientX: 340, clientY: 290, bubbles: true, cancelable: true }));
      await wait(80);
      if (!rows().some((b) => b.textContent?.includes("Where this frame stands"))) rows().find((b) => b.textContent?.includes("More…"))?.click();
      await row("Where this frame stands"); await wait(30); await row(label);
    },
    leave() { shut(); render(null, root); root.remove(); },
  };
}


it.skipIf(!process.env.MINI_E2E_BINARY)("asks only those who can answer, and a guest and a viewer see how it stands", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Gus", role: "guest" }, { name: "Vic", role: "viewer" }], apps: [CANVAS] });
  const pages: { leave(): void }[] = [];
  try {
    const [a, g, v] = [await t.of("Asha").mini(CANVAS), await t.of("Gus").mini(CANVAS), await t.of("Vic").mini(CANVAS)];
    const shapes = await a.collab.room("canvas");
    await shapes.update("seed:1", { kind: "frame", text: "Checkout", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 400, h: 300, rot: 0, fill: "none", stroke: "neutral" });
    const pa = await page(a); pages.push(pa);
    await wait(2500); await pa.stand("Ask for a look");
    const list = await until("the people", () => pa.dialogs().find((d) => d.textContent?.includes("Who should look") && d.textContent.includes("Ben")));
    expect(list.textContent).not.toMatch(/Gus|Vic/);
    list.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click();
    await wait(50);
    [...list.querySelectorAll("button")].find((x) => x.textContent?.startsWith("Ask"))?.click();
    await until("asked", () => /Ben|looked/.test(pa.says())).catch((e: Error) => { throw new Error(`${e.message}: ${pa.says()} / ${list.textContent}`); });
    pa.leave(); pages.length = 0;
    for (const m of [g, v]) {
      const p = await page(m); pages.push(p);
      await until("the mark", () => /Ben|looked/.test(p.says()));
      const card = await p.card("Asked by Asha");
      expect(card.textContent).not.toMatch(/Looks good|Needs changes…|Mark as agreed|Ask again/);
      p.leave(); pages.length = 0;
    }
  } finally { for (const p of pages.splice(0)) p.leave(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 90_000);
