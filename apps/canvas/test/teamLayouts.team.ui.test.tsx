// @vitest-environment happy-dom
// Layouts a team shares, in the real Canvas over teamNet.ts's relay: this person has the app open, and Asha works through rooms of her own.
// Saving one from a frame, finding and placing one, naming and removing them with Undo, and who may not, cannot, or is alone.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabRole, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(), commands: [] as ((c: { name: string; args?: unknown }) => void)[] }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get context() { return { workspace: "ws_1" }; }, settings: {}, view: { params: {} }, handle, duplicate: real.makeDuplicate(handle),
      on: (name: string, fn: (c: { name: string; args?: unknown }) => void) => { if (name === "command") mocks.commands.push(fn); return () => { mocks.commands = mocks.commands.filter((f) => f !== fn); }; },
      ui: { setTitle: () => {}, toast: (...a: unknown[]) => mocks.toast(...a) }, activeInterval: () => () => {},
    },
  };
});
import { App } from "../src/App";
import { commands } from "../src/commands";
import type { BoxShape, Shape, ShapeId } from "../src/model";
import { LAYOUTS_FULL, LAYOUTS_OFFLINE, LAYOUTS_ROOM, LAYOUT_NOTHING, MAX_LAYOUTS, type LayoutEntry } from "../src/teamLayouts";
import { useTeamLayouts, type LayoutsStore } from "../src/useTeamLayouts";
import { createCollabRoom } from "../../../sdk/js/src/collab";
import { fakeCollabHost, fakePortal } from "../../../sdk/js/test/harness";
import { closeMenus, menuRows, moreRow, rowLabel } from "./fixtures/boardMenus";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const ASHA = { id: "usr_asha", name: "Asha" }, SAVE = "Save as a team layout…", PICK = "Start from a layout…";
const FRAME = "s1:1" as ShapeId, NOTE = "s1:2" as ShapeId, PIC = "s1:3" as ShapeId;
const shape = (o: Partial<BoxShape>): BoxShape => ({ kind: "frame", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 300, h: 200, rot: 0, fill: "neutral", stroke: "neutral", ...o });
const SEED: [ShapeId, Shape][] = [
  [FRAME, shape({ text: "Our retro" })], [NOTE, shape({ kind: "sticky", parent: { id: FRAME, pos: "a" }, x: 20, y: 20, w: 100, h: 100, text: "Priya was late" })],
  [PIC, shape({ kind: "rect", parent: { id: "root", pos: "b" }, x: 400, w: 100, h: 100, picture: { src: "data:," } })],
];
const saved = (title: string, at = 5): LayoutEntry => ({ v: 1, title, by: ASHA, at, top: ["c:1"], shapes: [["c:1", shape({ text: title })], ["c:2", shape({ kind: "sticky", parent: { id: "c:1", pos: "a" }, x: 20, y: 20, w: 100, h: 100 })]] });

const el = document.createElement("div");
document.body.append(el);
let net: ReturnType<typeof relay>;
const tick = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const seedBoard = async () => {
  const room = await fakeCollab(teamScope("member", ASHA), net).collab.room<Shape, never>("canvas");
  await room.batch(SEED.map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
  room.close();
};
const hers = () => fakeCollab(teamScope("member", ASHA), net).collab.room<LayoutEntry, never>(LAYOUTS_ROOM);
const herLayouts = async (...titles: string[]) => {
  const room = await hers();
  for (const [i, t] of titles.entries()) await room.update(`layout.hers${String(i).padStart(3, "0")}`, saved(t, i));
  room.close();
};
const mount = async (scope: CollabScope | CollabRole = "member") => {
  const device = fakeCollab(typeof scope === "string" ? teamScope(scope) : scope, net);
  mocks.collab = device.collab; mocks.kv = device.kv;
  await act(async () => { render(<App />, el); });
  await tick(100);
  return device;
};
const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
const label = () => canvas().getAttribute("aria-label") ?? "";
const press = async (b: Element | null | undefined, what = "that") => { if (!b) throw new Error(`no ${what}`); await act(async () => { (b as HTMLElement).click(); }); await tick(80); };
const rightClick = async (x: number, y: number) => { await act(async () => { canvas().dispatchEvent(new MouseEvent("contextmenu", { clientX: x + 40, clientY: y + 40, bubbles: true, cancelable: true, button: 2 })); }); await tick(); };
const rows = (menu: string) => menuRows(menu).map(rowLabel);
const row = (menu: string, l: string) => menuRows(menu).find((b) => rowLabel(b) === l);
const askToSave = async (words = SAVE) => { await rightClick(200, 180); await press(row("Selected shapes", "More…"), "More…"); await press(row("Selected shapes", words), words); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (words: string) => [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === words);
const type = async (f: HTMLInputElement | null | undefined, text: string) => { if (!f) throw new Error("no field"); await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (f: Element | null | undefined, k: string) => { await act(async () => { f?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await tick(80); };
const picks = () => [...document.querySelectorAll<HTMLElement>(".layout-pick")];
const names = () => picks().map((b) => b.querySelector(".layout-name")?.textContent);
const openPicker = async () => { await press(await moreRow(PICK, el), PICK); };
const kept = () => [...net.room(LAYOUTS_ROOM).entries].filter(([, e]) => !e.tomb).map(([, e]) => e.value as LayoutEntry);
const told = () => mocks.toast.mock.calls.map((c) => c[0]);

beforeEach(() => { net = relay(); mocks.toast.mockReset(); mocks.commands = []; });
afterEach(async () => { await closeMenus(); await act(async () => { render(null, el); }); });

it("saves a frame under its name, its sticky notes empty, and a teammate has it at once", async () => {
  await seedBoard();
  const list = await hers();
  await mount();
  const before = net.log.length;
  await askToSave();
  expect(dialog()?.textContent).toContain("Everyone in Design can start from it on any board.");
  expect(dialog()?.textContent).toContain("Sticky notes are saved empty.");
  expect(dialog()?.querySelector<HTMLInputElement>("input.inp")?.value).toBe("Our retro");
  await type(dialog()?.querySelector("input.inp"), "Friday retro");
  await press(button("Save layout"), "Save layout");
  expect(dialog()).toBeNull();
  expect(told()).toEqual(["Saved “Friday retro”. Find it under Start from a layout."]);
  const [mine] = list.entries();
  expect(mine?.value).toMatchObject({ title: "Friday retro", by: { id: "usr_me", name: "Me" } });
  expect(mine?.value.shapes.map(([, s]) => s.text)).toEqual(["Our retro", undefined]);
  expect(net.log.length).toBe(before); // the board is as it was
  list.close();
});

it("keeps the words on sticky notes when asked to", async () => {
  await seedBoard();
  await mount();
  await askToSave();
  await press(dialog()?.querySelector('input[type="checkbox"]'), "the checkbox");
  expect(dialog()?.textContent).not.toContain("saved empty");
  await press(button("Save layout"), "Save layout");
  expect(JSON.stringify(kept())).toContain("Priya was late");
});

it("puts a teammate's layout on the board as plain shapes in one undo step, with ids of its own", async () => {
  await seedBoard();
  await herLayouts("Sprint review");
  await mount();
  await openPicker();
  expect(dialog()?.querySelectorAll(".gallery-card").length).toBeGreaterThan(4);
  expect(names()).toEqual(["Sprint review"]);
  expect(picks()[0]?.textContent).toMatch(/Asha · /);
  expect(picks()[0]?.querySelectorAll(".starter-sketch rect")).toHaveLength(2);
  await press(picks()[0]);
  expect(dialog()).toBeNull();
  expect(label()).toBe("Canvas with 5 shapes, 1 selected");
  const added = [...net.entries].filter(([id]) => !SEED.some(([s]) => s === id));
  expect(added.map(([, e]) => (e.value as Shape).kind).sort()).toEqual(["frame", "sticky"]);
  expect(added.some(([id]) => id.startsWith("c:"))).toBe(false);
  await press(el.querySelector('.bar button[aria-label="Undo"]'), "Undo");
  expect(label()).toContain("3 shapes");
  expect(kept()).toHaveLength(1);
});

it("finds them by name in the same search as the built-in ones", async () => {
  await seedBoard();
  await herLayouts("Sprint review", "Zebra crossing");
  await mount();
  await openPicker();
  await type(dialog()?.querySelector("input"), "zebra");
  expect(names()).toEqual(["Zebra crossing"]);
  expect(dialog()?.querySelectorAll(".gallery-card")).toHaveLength(0);
  expect(dialog()?.textContent).not.toContain("No layout has these words");
  await press([...(dialog()?.querySelectorAll(".gallery-views button") ?? [])].find((b) => b.textContent === "Your team’s layouts"), "the group");
  expect(names()).toEqual(["Zebra crossing"]);
  expect(dialog()?.querySelector(".gallery-look")).toBeNull();
});

it("offers them on an empty board once there are some, and shows a new one without a reload", async () => {
  await mount();
  const offer = () => [...el.querySelectorAll<HTMLButtonElement>(".first-run button")].find((b) => b.textContent === "Your team’s layouts…");
  expect(offer()).toBeUndefined();
  await herLayouts("Kickoff");
  await tick(80);
  await press(offer(), "the offer");
  expect(names()).toEqual(["Kickoff"]);
  await herLayouts("Kickoff", "Design crit");
  await tick(80);
  expect(names()).toEqual(["Design crit", "Kickoff"]);
});

it("renames one for everyone, and Escape leaves its name and the dialog", async () => {
  await seedBoard();
  await herLayouts("Kickoff");
  await mount();
  await openPicker();
  const rename = async () => { await press(dialog()?.querySelector('[aria-label="More for Kickoff"]'), "More"); await press(row("More for Kickoff", "Rename"), "Rename"); return dialog()?.querySelector<HTMLInputElement>(".layout-rename"); };
  let f = await rename();
  await type(f, "Nope");
  await key(f, "Escape");
  expect(names()).toEqual(["Kickoff"]);
  f = await rename();
  await type(f, "Project kickoff");
  await key(f, "Enter");
  expect(names()).toEqual(["Project kickoff"]);
  expect(kept()[0]).toMatchObject({ title: "Project kickoff", by: ASHA });
});

it("removes one for everyone and leaves boards alone; Undo brings it back as it was", async () => {
  await seedBoard();
  await herLayouts("Kickoff", "Retro");
  await mount();
  await openPicker();
  const before = net.log.length, was = kept();
  await press(dialog()?.querySelector('[aria-label="More for Kickoff"]'), "More");
  await press(row("More for Kickoff", "Remove for everyone"), "Remove");
  expect(names()).toEqual(["Retro"]);
  expect(kept().map((l) => l.title)).toEqual(["Retro"]);
  expect(mocks.toast).toHaveBeenLastCalledWith("Removed “Kickoff” for everyone", "Undo");
  expect(net.log.length).toBe(before);
  await act(async () => { for (const c of [...mocks.commands]) c({ name: "toast.action", args: { action: "Undo" } }); });
  await tick(80);
  expect(names()).toEqual(["Kickoff", "Retro"]);
  expect(kept()).toEqual(expect.arrayContaining(was));
});

it("says why when nothing can be kept, when there are as many as fit, and when offline; nothing is written", async () => {
  await seedBoard();
  await mount();
  await rightClick(450, 50);
  await press(row("Selected shapes", "More…"), "More…");
  await press(row("Selected shapes", SAVE), SAVE);
  expect(dialog()).toBeNull();
  expect(told()).toEqual([LAYOUT_NOTHING]);
  await herLayouts(...Array.from({ length: MAX_LAYOUTS }, (_, i) => `Layout ${i}`));
  await askToSave();
  await press(button("Save layout"), "Save layout");
  expect(told()).toContain(LAYOUTS_FULL);
  expect(button("Save layout")).toBeTruthy();
  await act(async () => { net.room(LAYOUTS_ROOM).status("offline"); });
  await press(button("Save layout"), "Save layout");
  expect(told()).toContain(LAYOUTS_OFFLINE);
  expect(kept()).toHaveLength(MAX_LAYOUTS);
  await press(button("Cancel"), "Cancel");
  // What was read is still there to start from; a few, then all of them.
  await openPicker();
  expect(picks()).toHaveLength(6);
  await press(button(`Show all ${MAX_LAYOUTS}`), "Show all");
  expect(picks()).toHaveLength(MAX_LAYOUTS);
});

it("offers a viewer nothing: no row, no command, no picker", async () => {
  await seedBoard();
  await herLayouts("Kickoff");
  await mount("viewer");
  await rightClick(200, 180);
  expect(rows("Selected shapes")).not.toContain("More…");
  expect(rows("Selected shapes")).not.toContain(SAVE);
  expect(commands.list().some((c) => c.id === "layout.save")).toBe(false);
  await closeMenus();
  expect(await moreRow(PICK, el)).toBeNull();
});

it("keeps them on this device for somebody on their own, without a word about a team", async () => {
  await mount(personalCollabScope("ws_1", { workspace: "My space" }));
  await press(el.querySelector('[data-starter="retro"]'), "Look back");
  await askToSaveAlone();
  expect(dialog()?.textContent).toContain("Only you see it.");
  await type(dialog()?.querySelector("input.inp"), "My week");
  await press(button("Save layout"), "Save layout");
  await openPicker();
  expect(dialog()?.textContent).toContain("Your layouts");
  expect(dialog()?.querySelector(".layouts")?.textContent).not.toMatch(/team/i);
  expect(names()).toEqual(["My week"]);
  expect(net.room(LAYOUTS_ROOM).entries.size).toBe(0);
});
/** With the whole of a starter picked, from the command menu, which does the same. */
const askToSaveAlone = async () => {
  const c = commands.list().find((x) => x.id === "layout.save");
  expect(c?.label).toBe("Save as a layout…");
  await act(async () => { c?.run({} as never); });
  await tick(80);
};

it("Undo as the connection goes keeps nothing here that later takes away the layout a teammate put back", async () => {
  const portal = fakePortal(), h = fakeCollabHost(teamScope("member"), { request: portal.request }), id = "layout.hers000", told = vi.fn();
  portal.set(id, saved("Kickoff"));
  const collab = { scope: () => teamScope("member"), onScope: () => () => {}, room: (name: string, o: object) => createCollabRoom(h.host, name, o) } as unknown as Parameters<typeof useTeamLayouts>[0]["collab"];
  let store: LayoutsStore | undefined;
  const Probe = () => { store = useTeamLayouts({ collab, wanted: true, tell: told }); return null; };
  await act(async () => { render(<Probe />, el); });
  await tick();
  const undo = await store?.remove(id);
  expect(portal.entries[id]?.tomb).toBe(true);
  portal.up = false;
  await undo?.();
  expect(told).toHaveBeenLastCalledWith(LAYOUTS_OFFLINE);
  portal.up = true;
  portal.set(id, saved("Kickoff, short"));
  // The next look at the room sends what still waited here.
  await act(async () => { render(null, el); });
  await act(async () => { render(<Probe />, el); });
  await tick();
  expect(portal.entries[id]).toMatchObject({ value: { title: "Kickoff, short" }, by: "usr_other" });
});
