// A team updates one by one: the Canvas of today and the one from before, side by side on one board of a team, with a real Portal and a
// real Mini for each: docs/dev/TESTING.md, "Old and new Minis together".
import { beforeAll, expect, it } from "vitest";
import { after, inMenu, pageOf, usePages } from "../../../tools/e2e/page-of";
import { hasOlder, team, until, type Version } from "../../../tools/e2e/two-people";

const CANVAS = "dev.mini.canvas";
usePages();
beforeAll(() => {
  for (const [size, much] of [["clientWidth", 800], ["clientHeight", 600]] as const) Object.defineProperty(HTMLElement.prototype, size, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? much : 0; } });
  HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

it.skipIf(!hasOlder).each<Version>(["newer", "older"])("a record on a board, with a Portal that is %s: a teammate from before moves the card and copies it, and it is still that record", async (portal) => {
  const t = await team({ people: ["Asha", { name: "Ben", mini: "older" }], apps: [CANVAS], portal });
  after(() => t.end());
  const room = await (await t.of("Asha").mini(CANVAS)).collab.room("canvas"), thing = { kind: "record", app: "dev.mini.sales", key: "record:leads:r1", from: "Sales", title: "Acme" };
  after(() => room.close());
  const box = { x: 0, y: 0, w: 280, h: 136, rot: 0, fill: "neutral", stroke: "neutral", text: "Acme" };
  await room.update("seed:1", { ...box, kind: "rect", parent: { id: "root", pos: "V" }, thing });
  await room.update("seed:2", { ...box, kind: "sticky", parent: { id: "root", pos: "W" }, x: 400, fill: "accent", stroke: "accent", text: "Call them" });
  const ben = await pageOf("older", "canvas", await t.of("Ben").mini(CANVAS)), shapes = () => room.entries().map((e) => ({ id: e.id, ...(e.value as { thing?: unknown; text?: string; x: number; parent: { pos: string } }) }));
  const canvas = await ben.sees("the board", () => ben.el.querySelector<HTMLCanvasElement>("canvas:not([hidden])"));
  /** Opens the menu of the card, and presses the row with these words. */
  const press = async (label: string) => {
    await ben.sees(`the row ${label}`, async () => {
      await ben.act(async () => { canvas.dispatchEvent(new MouseEvent("contextmenu", { clientX: 90, clientY: 90, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 60)); });
      return [...document.querySelectorAll('[role="menuitem"]')].some((b) => b.textContent?.includes(label));
    });
    await inMenu(label);
  };
  await press("Bring to front");
  const moved = await until("the card in front", () => shapes().find((s) => s.id === "seed:1" && s.parent.pos > "W"));
  expect(moved.thing).toEqual(thing);
  await press("Duplicate");
  await until("its copy", () => shapes().filter((s) => s.text === "Acme").length === 2);
  expect(shapes().find((s) => s.id === "seed:1")?.thing).toEqual(thing);
  expect(shapes().find((s) => s.text === "Acme" && s.id !== "seed:1")).toBeTruthy();
}, 120_000);
