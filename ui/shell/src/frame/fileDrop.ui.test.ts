// @vitest-environment happy-dom
// Take a file along (labs.filedrag; state/fileCarry.ts, frame/FileDrop.tsx): only Files may start it, only panes of the same place
// are offered it, and only the pane the person drops it on is told the path. The real bridge, layout and panes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Context } from "@mini/types";

const host = vi.hoisted(() => ({ handlers: [] as unknown[], asked: [] as string[] }));
vi.mock("./CorePage", () => ({ CorePage: () => null }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null }));
vi.mock("../api/client", async (real) => ({ ...(await real<typeof import("../api/client")>()), req: async (_m: string, path: string) => { host.asked.push(path); return { handlers: host.handlers }; } }));

import { markReady, registerFrame, type FrameCtx } from "./bridge";
import { Panes } from "./Panes";
import { appMenu, finishAppMenu } from "../state/appMenu";
import { endFileCarry, fileCarry, fileTakers, wireFileCarry } from "../state/fileCarry";
import { labFileDrag } from "../state/labSignals";
import { apps, contexts, focusedId, layout, toasts, winW } from "../state/store";

const F = "dev.mini.files", N = "dev.mini.notes", A = "dev.mini.agent", E = "dev.mini.editor", HOST = "http://127.0.0.1:7410";
const HOME: Context = { workspace: "local:home" }, WORK: Context = { workspace: "local:work" };
const BUDGET = { path: "Reports/Budget.xlsx", name: "Budget.xlsx", kind: "file" }, PHOTO = { path: "Trip/sea.jpg", name: "sea.jpg", kind: "picture" }, MAKE = { path: "Makefile", name: "Makefile", kind: "file" };
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane"] }], entry: {}, actions: [] } });
const root = document.createElement("div");
document.body.append(root);

interface Frame { ctx: FrameCtx; got: Record<string, unknown>[]; say(m: Record<string, unknown>): void }
const regs: { unregister(): void }[] = [];
/** A frame as the shell sees it: `say` is a message from its window. */
function frame(itemId: string, appId: string, context: Context = HOME, answer: unknown = { ok: true }): Frame {
  const got: Record<string, unknown>[] = [];
  const say = (m: Record<string, unknown>) => { window.dispatchEvent(Object.assign(new Event("message"), { data: { mini: 1, ...m }, source: win, origin: "null" })); };
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); if (m.type === "command" && m.name === "files.take") queueMicrotask(() => say({ type: "commandResult", re: m.id, output: answer })); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, context, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return { ctx: r.ctx, got, say };
}
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const areas = () => [...root.querySelectorAll<HTMLElement>("[data-file-drop]")].map((a) => [a.dataset.for, a.textContent]);
const area = (id: string) => { const a = root.querySelector<HTMLElement>(`[data-for="${id}"]`); if (!a) throw new Error(`no area over ${id}`); return a; };
// Preact names a drag listener after the event only where the element has it as a property, which happy-dom does not.
const fire = (el: Element, type: "DragOver" | "Drop") => { const e = new Event(`on${type.toLowerCase()}` in el ? type.toLowerCase() : type, { bubbles: true, cancelable: true }); Object.assign(e, { clientX: 900, clientY: 300, relatedTarget: null, dataTransfer: { dropEffect: "none" } }); act(() => { el.dispatchEvent(e); }); return e as Event & { dataTransfer: { dropEffect: string } }; };
const taken = (f: Frame) => f.got.filter((m) => m.type === "command" && m.name === "files.take").map((m) => m.args);
const panes = (...items: [string, string][]) => { layout.value = { mode: items.length as 1 | 2 | 3, items: items.map(([id, appId]) => ({ id, appId, viewId: "main", slot: "pane" })) }; act(() => render(h(Panes, {}), root)); };

beforeEach(() => {
  wireFileCarry();
  host.handlers = []; host.asked = [];
  apps.value = [app(F, "Files"), app(N, "Notes"), app(A, "Agent"), app(E, "Editor")] as never;
  contexts.value = { local: [{ id: "local:home", name: "Home" }, { id: "local:work", name: "Work" }], accounts: [], active: HOME } as never;
  winW.value = 1600; focusedId.value = "f"; toasts.value = [];
  labFileDrag.value = true;
});
afterEach(() => { act(() => { endFileCarry(); render(null, root); }); finishAppMenu(null); for (const r of regs.splice(0)) r.unregister(); fileTakers.value = new Map(); labFileDrag.value = false; });

describe("a file dragged out of Files", () => {
  it("has an area over the pane that takes it, says what will happen, and gives the paths to that pane alone on the drop", async () => {
    const files = frame("f", F), note = frame("n", N), chat = frame("a", A);
    panes(["f", F], ["n", N], ["a", A]);
    note.say({ type: "files.into", into: "note" });
    chat.say({ type: "files.into", into: "message", accept: ["file"] });
    expect(areas()).toEqual([]);
    act(() => files.say({ type: "files.carry", files: [BUDGET] }));
    expect(areas()).toEqual([["n", "Add to this note"], ["a", "Attach to your message"]]);
    expect(taken(note)).toEqual([]);
    const over = fire(area("n"), "DragOver");
    expect([over.defaultPrevented, over.dataTransfer.dropEffect, area("n").classList.contains("hot")]).toEqual([true, "copy", true]);
    const before = layout.value;
    fire(area("n"), "Drop");
    expect(areas()).toEqual([]);
    await settle();
    expect(taken(note)).toEqual([{ files: [BUDGET] }]);
    expect(taken(chat)).toEqual([]);
    expect(JSON.stringify(chat.got)).not.toContain("Budget");
    expect(layout.value).toBe(before);
    expect(toasts.value).toEqual([]);
  });
  it("draws none over a pane that does not take all of it, and shows at most three sheets", () => {
    const files = frame("f", F), note = frame("n", N), chat = frame("a", A);
    panes(["f", F], ["n", N], ["a", A]);
    note.say({ type: "files.into", into: "note" });
    chat.say({ type: "files.into", into: "message", accept: ["file"] });
    act(() => files.say({ type: "files.carry", files: [BUDGET, PHOTO, MAKE, { path: "a.txt", name: "a.txt", kind: "file" }] }));
    expect(areas()).toEqual([["n", "Add to this note"]]);
    expect(area("n").querySelectorAll(".file-drop-sheets i")).toHaveLength(3);
    act(() => files.say({ type: "files.carry", files: [{ path: "Trip", name: "Trip", kind: "folder" }] }));
    expect(areas()).toEqual([]);
  });
  it("shows the app's own words when it cannot take it", async () => {
    const files = frame("f", F), note = frame("n", N, HOME, { ok: false, reason: "Other people read this note, so your file was not added to it." });
    panes(["f", F], ["n", N]);
    note.say({ type: "files.into", into: "note" });
    act(() => files.say({ type: "files.carry", files: [BUDGET] }));
    fire(area("n"), "Drop");
    await settle();
    expect(toasts.value.at(-1)?.text).toBe("Other people read this note, so your file was not added to it.");
  });
  it.each(["blur", "dragend", "pointermove", "Escape", "files"])("goes back where it was on %s, and nothing is given", async (how) => {
    const files = frame("f", F), note = frame("n", N);
    panes(["f", F], ["n", N]);
    note.say({ type: "files.into", into: "note" });
    act(() => files.say({ type: "files.carry", files: [BUDGET] }));
    expect(areas()).toHaveLength(1);
    act(() => { if (how === "files") files.say({ type: "files.carry", files: null }); else window.dispatchEvent(how === "Escape" ? new KeyboardEvent("keydown", { key: "Escape" }) : new Event(how)); });
    await settle();
    expect(fileCarry.value).toBeNull();
    expect(areas()).toEqual([]);
    expect(taken(note)).toEqual([]);
  });
});

describe("what is refused", () => {
  it("any app but Files cannot start it or ask, whatever it says about itself", async () => {
    const other = frame("a", A), note = frame("n", N);
    panes(["a", A], ["n", N]);
    note.say({ type: "files.into", into: "note" });
    act(() => { other.say({ type: "files.carry", files: [BUDGET], appId: F }); other.say({ type: "files.offer", id: "r1", files: [BUDGET], at: { x: 1, y: 1 }, appId: F }); });
    await settle();
    expect(fileCarry.value).toBeNull();
    expect(areas()).toEqual([]);
    expect(appMenu.value).toBeNull();
    expect(host.asked).toEqual([]);
    expect(other.got.filter((m) => m.type === "files.offer.result")).toEqual([{ mini: 1, type: "files.offer.result", re: "r1", any: false }]);
  });
  it("a pane that works in another workspace or project is never offered it", async () => {
    const files = frame("f", F), other = frame("n", N, WORK), project = frame("a", A, { ...HOME, project: "p1" });
    host.handlers = [{ id: "x", appId: N, kind: "view", view: "main" }];
    panes(["f", F], ["n", N], ["a", A]);
    other.say({ type: "files.into", into: "note" });
    project.say({ type: "files.into", into: "message" });
    act(() => files.say({ type: "files.carry", files: [BUDGET] }));
    await settle();
    expect(areas()).toEqual([]);
  });
  it("with the switch off nothing starts, nothing is asked and nothing is said", async () => {
    labFileDrag.value = false;
    const files = frame("f", F), note = frame("n", N);
    panes(["f", F], ["n", N]);
    note.say({ type: "files.into", into: "note" });
    act(() => { files.say({ type: "files.carry", files: [BUDGET] }); files.say({ type: "files.offer", id: "r1", files: [BUDGET], at: { x: 1, y: 1 } }); });
    await settle();
    expect([fileCarry.value, areas(), appMenu.value, host.asked]).toEqual([null, [], null, []]);
    expect([...files.got, ...note.got].filter((m) => m.type === "command")).toEqual([]);
  });
  it("a pane that stopped taking files, or whose page was loaded anew, while one is on its way", async () => {
    const files = frame("f", F), note = frame("n", N);
    panes(["f", F], ["n", N]);
    note.say({ type: "files.into", into: "note" });
    act(() => files.say({ type: "files.carry", files: [BUDGET] }));
    expect(areas()).toHaveLength(1);
    act(() => note.say({ type: "hello" }));
    expect(areas()).toEqual([]);
    expect(taken(note)).toEqual([]);
  });
});

describe("an app that opens this kind of file", () => {
  it("opens it in the pane that is there, by the path of the workspace, and never for several", async () => {
    host.handlers = [{ id: `${E}/view:main`, appId: E, kind: "view", view: "main" }];
    const files = frame("f", F); frame("e", E);
    panes(["f", F], ["e", E]);
    act(() => files.say({ type: "files.carry", files: [MAKE] }));
    await settle();
    expect(areas()).toEqual([["e", "Open here"]]);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's literal placeholder
    expect(decodeURIComponent(host.asked[0] ?? "")).toContain("intent=open.file&from=dev.mini.files&context=current&path=${workspace}/Makefile&mime=text/plain");
    fire(area("e"), "Drop");
    await settle();
    expect(layout.value.items).toHaveLength(2);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's literal placeholder
    expect(layout.value.items[1]).toMatchObject({ id: "e", params: { intent: "open.file", data: { path: "${workspace}/Makefile", mime: "text/plain" } } });
    act(() => files.say({ type: "files.carry", files: [MAKE, BUDGET] }));
    await settle();
    expect(areas()).toEqual([]);
  });
});

describe("without a mouse", () => {
  it("tells Files yes or no, and lists the panes in Mini's own menu, each with the words of its area", async () => {
    host.handlers = [{ id: `${E}/view:main`, appId: E, kind: "view", view: "main" }];
    const files = frame("f", F), note = frame("n", N); frame("e", E);
    panes(["f", F], ["n", N], ["e", E]);
    note.say({ type: "files.into", into: "note" });
    act(() => files.say({ type: "files.offer", id: "r1", files: [BUDGET] }));
    await settle();
    expect(appMenu.value).toBeNull();
    act(() => files.say({ type: "files.offer", id: "r2", files: [BUDGET], at: { x: 10, y: 20 } }));
    await settle();
    expect(files.got.filter((m) => m.type === "files.offer.result")).toEqual([{ mini: 1, type: "files.offer.result", re: "r1", any: true }, { mini: 1, type: "files.offer.result", re: "r2", any: true }]);
    expect(appMenu.value?.items.map((i) => i.label)).toEqual(["Add to this note · Notes", "Open here · Editor"]);
    act(() => finishAppMenu("n"));
    await settle();
    expect(taken(note)).toEqual([{ files: [BUDGET] }]);
  });
  it("puts it back when the menu is closed", async () => {
    const files = frame("f", F), note = frame("n", N);
    panes(["f", F], ["n", N]);
    note.say({ type: "files.into", into: "note" });
    act(() => files.say({ type: "files.offer", id: "r1", files: [BUDGET], at: { x: 1, y: 1 } }));
    await settle();
    act(() => finishAppMenu(null));
    await settle();
    expect(taken(note)).toEqual([]);
  });
  it("Files and Notes hear the switch, and Files hears again when a pane starts or stops taking files", () => {
    const files = frame("f", F), note = frame("n", N), chat = frame("a", A);
    const heard = (f: Frame) => f.got.filter((m) => m.type === "command" && m.name === "labs.filedrag").map((m) => (m.args as { on: boolean }).on);
    panes(["f", F], ["n", N], ["a", A]);
    const before = heard(files).length;
    note.say({ type: "files.into", into: "note" });
    expect(heard(files)).toHaveLength(before + 1);
    labFileDrag.value = false;
    expect(heard(files).at(-1)).toBe(false);
    expect(heard(note)).toEqual([true, false]);
    expect(heard(chat)).toEqual([]);
  });
});
