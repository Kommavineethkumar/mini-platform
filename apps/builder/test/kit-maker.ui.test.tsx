// @vitest-environment happy-dom
// Labs, Board kits: the maker in the start sheet, by hand and in words, and what it asks of Canvas.
import { checkKit, type BoardKit, type MadeObject } from "@mini/boardkit";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostModel } from "../src/core/app/model";
import { draftOf } from "../src/core/blueprints";
import { boardKitsOn, canvasShelf, type KitShelf } from "../src/core/kitShelf";
import { newKit, withObject } from "../src/core/kitMake";
import type { KitTeam, TeamKit } from "../src/core/kitTeam";
import { forgetDraft, KitMaker } from "../src/ui/KitMaker";
import { StartNew } from "../src/ui/StartNew";

const kettle: MadeObject = { name: "kettle", for: "water that is heated", face: "sky", shapes: [["box", 58, 34, 66, 50, "tom", 14], ["circle", 90, 50, 8, "cream"]] };
let root: HTMLElement | undefined;
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } forgetDraft(); vi.restoreAllMocks(); });
const all = (s: string) => [...document.body.querySelectorAll<HTMLElement>(s)];
const text = () => document.body.textContent ?? "";
const button = (label: string) => all("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label) as HTMLButtonElement | undefined;
const press = async (label: string) => { expect(button(label), label).toBeDefined(); await act(async () => { button(label)?.click(); await new Promise((r) => setTimeout(r, 0)); }); };
const field = (label: string) => { const l = all("label").find((x) => x.textContent === label) as HTMLLabelElement | undefined; return (l ? document.getElementById(l.htmlFor) : document.querySelector(`[aria-label="${label}"]`)) as HTMLInputElement; };
const type = async (label: string, v: string) => act(async () => { const i = field(label); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
const choose = async (label: string, v: string) => act(async () => { const i = document.querySelector(`select[aria-label="${label}"]`) as HTMLSelectElement; i.value = v; i.dispatchEvent(new Event("change", { bubbles: true })); });
const picture = () => decodeURIComponent((document.querySelector("[data-testid=kit-preview] img") as HTMLImageElement).src);
const shelfOf = (kits: BoardKit[] = [], using?: string) => {
  const s = { kits: [...kits], using };
  return { s, list: vi.fn(async () => ({ kits: s.kits, ...(s.using ? { using: s.using } : {}) })), save: vi.fn(async (k: BoardKit, use: boolean) => { s.kits = [...s.kits.filter((x) => x.id !== k.id), k]; if (use) s.using = k.id; }), inUse: vi.fn(async () => !!s.using), use: vi.fn(async (id: string | null) => { s.using = id ?? undefined; }), remove: vi.fn(async (id: string) => { s.kits = s.kits.filter((k) => k.id !== id); }) } satisfies KitShelf & { s: unknown };
};
const modelSays = (...answers: unknown[]) => { let n = 0; return { catalog: async () => ({ access: "ready" }), complete: async function* () { yield { type: "text", text: JSON.stringify(answers[Math.min(n++, answers.length - 1)]) }; } } as unknown as HostModel; };
const send = async (t: string) => act(async () => { const i = document.querySelector("input[type=file]") as HTMLInputElement; Object.defineProperty(i, "files", { value: [new File([t], "k.json")], configurable: true }); i.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 5)); });
const tab = async (name: string) => act(async () => { all("[role=tab]").find((b) => b.textContent === name)?.click(); });
const mount = async (props: Parameters<typeof KitMaker>[0]) => { root = document.createElement("div"); document.body.append(root); await act(async () => { render(h(KitMaker, props), root as HTMLElement); await new Promise((r) => setTimeout(r, 0)); }); };

describe("the start sheet", () => {
  const open = async (boardKits?: { shelf: KitShelf | null; off?: boolean }) => { root = document.createElement("div"); document.body.append(root); await act(async () => { render(h(StartNew, { draft: draftOf("focus"), onCreate: async () => true, onClose: () => {}, ...(boardKits ? { boardKits } : {}) }), root as HTMLElement); }); };
  it("still offers it with the switch off while boards are drawn with a kit, so that it can be stopped", async () => {
    const kit = { ...newKit("Bakery"), id: "b" }, shelf = shelfOf([kit], "b");
    await open({ shelf, off: true }); await act(async () => {});
    await act(async () => { all(".kind").find((b) => b.textContent?.startsWith("Board kit"))?.click(); });
    await vi.waitFor(() => expect(button("Stop using Bakery")).toBeDefined());
    await press("Stop using Bakery"); expect(shelf.use).toHaveBeenCalledWith(null);
    render(null, root as HTMLElement); await open({ shelf, off: true }); await act(async () => {});
    expect(text()).not.toContain("Board kit");
  });
  it("offers a board kit only with the switch on", async () => {
    await open();
    expect(text()).not.toContain("Board kit");
    expect([boardKitsOn(null), boardKitsOn({}), boardKitsOn({ labsBoardKits: true })]).toEqual([false, false, true]);
  });
  it("opens the maker, and keeps the kit when the sheet is closed and opened again", async () => {
    await open({ shelf: null });
    await act(async () => { all(".kind").find((b) => b.textContent?.startsWith("Board kit"))?.click(); });
    await vi.waitFor(() => expect(document.querySelector("[data-testid=kit-maker]")).not.toBeNull());
    expect(button("Use on my boards")).toBeUndefined();
    expect(text()).toContain("Open Builder inside Mini to use the kit on your boards.");
    await type("Kit name", "Bakery");
    await press("Back");
    await act(async () => { all(".kind").find((b) => b.textContent?.startsWith("Board kit"))?.click(); });
    await vi.waitFor(() => expect(field("Kit name")?.value).toBe("Bakery"));
  });
});

describe("making a kit", () => {
  it("shows a color set and a word on the board at once, and gives the kit to Canvas", async () => {
    const shelf = shelfOf();
    await mount({ shelf });
    const before = picture();
    await press("Harbor");
    await type("Where things are kept", "Pantry");
    expect(picture()).not.toBe(before);
    expect(picture()).toContain("Pantry");
    await press("Use on my boards");
    expect(shelf.save).toHaveBeenCalledWith(expect.objectContaining({ words: { store: "Pantry" }, colors: expect.objectContaining({ blue: "#1d6fb8" }) }), true);
    expect(text()).toContain("New boards use this kit now.");
  });
  it("says when a color is too dark, and does not keep it", async () => {
    const shelf = shelfOf();
    await mount({ shelf });
    await act(async () => { const i = document.querySelector(".km-colors input") as HTMLInputElement; i.value = "#101010"; i.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(text()).toContain("too dark");
    await press("Keep");
    expect(shelf.save).not.toHaveBeenCalled();
  });
  it("draws an object from words, lists it and takes it away", async () => {
    await mount({ shelf: shelfOf(), model: modelSays({ ...kettle, face: "plaid" }, kettle) });
    await act(async () => { all("[role=tab]").find((b) => b.textContent === "Objects")?.click(); });
    await type("Describe an object", "a kettle");
    await press("Draw it");
    await vi.waitFor(() => expect(text()).toContain("water that is heated"));
    expect(picture()).toContain("Kettle");
    await press("Remove kettle");
    expect(text()).not.toContain("water that is heated");
  });
  it("keeps what was changed while the model was drawing", async () => {
    let answer = (): void => {};
    const wait = new Promise<void>((r) => { answer = r; });
    const model = { catalog: async () => ({ access: "ready" }), complete: async function* () { await wait; yield { type: "text", text: JSON.stringify(kettle) }; } } as unknown as HostModel;
    await mount({ shelf: shelfOf(), model });
    await act(async () => { all("[role=tab]").find((b) => b.textContent === "Objects")?.click(); });
    await type("Describe an object", "a kettle");
    await press("Draw it");
    await type("Kit name", "Tea house");
    await act(async () => { answer(); await new Promise((r) => setTimeout(r, 5)); });
    expect(text()).toContain("water that is heated");
    expect(field("Kit name").value).toBe("Tea house");
  });
  it("makes a scene by hand: cards, kinds, objects and links", async () => {
    const shelf = shelfOf();
    await mount({ shelf });
    await act(async () => { all("[role=tab]").find((b) => b.textContent === "Scenes")?.click(); });
    await press("Empty scene");
    await type("Scene name", "Wedding");
    await press("Keep");
    expect(text()).toContain('The scene "Wedding" still needs what it is for, a goal and a title on each card.');
    expect(shelf.save).not.toHaveBeenCalled();
    await type("Use for", "Planning a wedding");
    await type("Goal", "Everyone has a good day");
    await type("Title of card 1", "The day");
    await press("Add a card");
    await choose("Kind of card 2", "limit");
    await choose("Object on card 2", "sign");
    await type("Title of card 2", "Budget for all");
    expect(picture()).toContain(">Budget<");
    await choose("Object on Budget for all", "coins");
    await choose("Link The day to", "card-2");
    expect(button("Remove the link from The day to Budget for all")).toBeDefined();
    await press("Keep");
    const kept = shelf.save.mock.calls[0][0];
    expect("kit" in checkKit(kept)).toBe(true);
    expect(kept.scenes?.[0]).toMatchObject({ name: "Wedding", use: "Planning a wedding", board: { picture: { parts: [{ id: "start" }, { kind: "limit", object: { is: "coins" } }], links: [["start", "card-2"]] } } });
  });
  it("lays out a scene from words, for work that has nothing to do with software", async () => {
    const scene = { name: "Garden", use: "Planting a garden", board: { goal: "Vegetables by summer", picture: { parts: [{ id: "bed", kind: "part", title: "Beds", object: { is: "boxes" } }, { id: "seed", kind: "store", title: "Seeds", object: { is: "tray" } }], links: [["seed", "bed"]] } } };
    await mount({ shelf: shelfOf(), model: modelSays(scene) });
    await act(async () => { all("[role=tab]").find((b) => b.textContent === "Scenes")?.click(); });
    await type("Describe a scene", "plant a garden");
    await press("Lay it out");
    await vi.waitFor(() => expect(field("Scene name")?.value).toBe("Garden"));
    expect(picture()).toContain("Vegetables by summer");
  });
  it("says in plain words when there is no model, and when Canvas can't be reached", async () => {
    await mount({ shelf: { ...shelfOf(), list: async () => { throw new Error("no_such_action"); } } });
    expect(text()).toContain("Your kits could not be opened.");
    await act(async () => { all("[role=tab]").find((b) => b.textContent === "Objects")?.click(); });
    await type("Describe an object", "a kettle");
    await press("Draw it");
    expect(text()).toContain("This needs Mini's AI model.");
  });
});

describe("my kits", () => {
  it("lists them, uses one, stops using it, edits it, and deletes only after a second press", async () => {
    const kit = withObject({ ...newKit("Data team"), id: "data" }, kettle), shelf = shelfOf([kit], "data");
    await mount({ shelf });
    expect(text()).toContain("In use on new boards · 1 object");
    await press("Stop using Data team");
    expect(shelf.use).toHaveBeenCalledWith(null);
    await press("Use Data team");
    expect(shelf.use).toHaveBeenLastCalledWith("data");
    await press("Delete Data team");
    expect(shelf.remove).not.toHaveBeenCalled();
    await press("Edit Data team");
    expect(field("Kit name").value).toBe("Data team");
    await press("All my kits");
    expect(button("Delete Data team for good")).toBeUndefined();
    // A double press lands on another button than the first one did.
    const first = button("Delete Data team");
    await press("Delete Data team");
    expect(first?.isConnected).toBe(false);
    expect(document.activeElement?.textContent).toBe("Cancel");
    await press("Cancel");
    await press("Delete Data team");
    await press("Delete Data team for good");
    expect(shelf.remove).toHaveBeenCalledTimes(1); expect(shelf.remove).toHaveBeenCalledWith("data");
  });
  it("opens a kit from a file, and turns away a file that is not one", async () => {
    await mount({ shelf: shelfOf([{ ...newKit(), id: "a" }]) });
    await send("{}");
    expect(text()).toContain("This file is not a board kit.");
    await send(JSON.stringify({ kind: "boardkit", kit: { ...newKit("From Sam"), id: "sam" } }));
    expect(field("Kit name").value).toBe("From Sam");
  });
  it("says why when Canvas does not take a kit", async () => {
    await mount({ shelf: canvasShelf(async (action) => (action === "canvas.kit.list.v1" ? { kits: [], using: null } : { saved: false, problems: ["There are 20 kits. Remove one first."] })) });
    await vi.waitFor(() => expect(button("Keep")).toBeDefined());
    await press("Keep");
    expect(text()).toContain("Canvas did not keep this kit. There are 20 kits. Remove one first.");
    expect(text()).not.toContain("Kept with your kits.");
  });
  it("calls Canvas's actions, and leaves out a kit that can't be drawn", async () => {
    const kit = { ...newKit(), id: "ok" }, call = vi.fn(async (action: string) => (action === "canvas.kit.list.v1" ? { kits: [kit, { id: "bad" }], using: null } : { saved: true })), shelf = canvasShelf(call);
    expect(await shelf.list()).toEqual({ kits: [kit], broken: [{ id: "bad" }] });
    await shelf.save(kit, true); await shelf.use(null); await shelf.remove("ok");
    expect(call.mock.calls.slice(1)).toEqual([["canvas.kit.save.v1", { kit, use: true }], ["canvas.kit.use.v1", { id: null }], ["canvas.kit.remove.v1", { id: "ok" }]]);
  });
});

describe("what is not kept yet", () => {
  it("is never thrown away without asking", async () => {
    const shelf = shelfOf([{ ...newKit("Old"), id: "old" }]);
    await mount({ shelf });
    await press("New kit"); await press("All my kits"); // nothing in it yet, so nothing to ask
    expect(text()).not.toContain("not kept");
    await press("New kit"); await type("Kit name", "Bakery"); await press("All my kits");
    expect(text()).toContain('"Bakery" has changes that are not kept.');
    await press("Cancel"); expect(field("Kit name").value).toBe("Bakery");
    await press("All my kits"); await press("Keep them");
    await vi.waitFor(() => expect(button("Edit Bakery")).toBeDefined());
    await press("Edit Bakery"); await type("Kit name", "Cafe"); await press("All my kits"); await press("Leave them out");
    expect(button("Edit Bakery")).toBeDefined(); expect(button("Edit Cafe")).toBeUndefined();
  });
  it("is asked about before a file takes its place", async () => {
    await mount({ shelf: null });
    await type("Kit name", "Bakery");
    await send(JSON.stringify({ kind: "boardkit", kit: { ...newKit("From Sam"), id: "sam" } }));
    expect(field("Kit name").value).toBe("Bakery"); expect(button("Keep them")).toBeUndefined();
    await press("Leave them out"); expect(field("Kit name").value).toBe("From Sam");
  });
  it("asks which stays when a file has the id of another kit here", async () => {
    const mine = { ...newKit("Mine"), id: "k" }, shelf = shelfOf([mine]), file = JSON.stringify({ kind: "boardkit", kit: { ...mine, name: "Theirs" } });
    await mount({ shelf });
    await send(file); expect(text()).toContain('You have "Mine" already, and this one is different.');
    await press("Keep both"); await press("Keep");
    expect(shelf.s.kits.map((k) => k.name).sort()).toEqual(["Mine", "Theirs"]);
    await press("All my kits"); await send(file); await press("Replace mine"); await press("Keep");
    expect(shelf.s.kits.find((k) => k.id === "k")?.name).toBe("Theirs");
  });
});

describe("limits and slips", () => {
  it("keeps a half-written description when the person looks at another part", async () => {
    await mount({ shelf: shelfOf() });
    await tab("Objects"); await type("Describe an object", "a kettle"); await tab("Look"); await tab("Objects");
    expect(field("Describe an object").value).toBe("a kettle");
  });
  it("does not offer to draw one object more than a kit holds", async () => {
    const full: BoardKit = { ...newKit("Full"), id: "full", objects: Array.from({ length: 24 }, (_, i) => ({ ...kettle, name: `kettle-${"abcdefghijklmnopqrstuvwxyz"[i]}` })) };
    await mount({ shelf: shelfOf([full]) }); await press("Edit Full"); await tab("Objects");
    expect(text()).toContain("A kit holds 24 objects of its own."); expect(button("Draw it")).toBeUndefined();
  });
  it("warns that shapes would hardly show on a colour, and still keeps it", async () => {
    const shelf = shelfOf(); await mount({ shelf });
    await act(async () => { const i = document.querySelector('[aria-label^="Colour for Outside"]') as HTMLInputElement; i.value = "#ff5230"; i.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(text()).toContain("Red shapes would hardly show on your colour for Outside.");
    await press("Keep"); expect(shelf.save).toHaveBeenCalled();
  });
  it("lists a kit that this version can't read, so that it can be taken away", async () => {
    const shelf = { ...shelfOf(), list: vi.fn(async () => ({ kits: [], broken: [{ id: "later", name: "From later" }] })) };
    await mount({ shelf }); expect(text()).toContain("can't read it");
    await press("Delete From later"); await press("Delete From later for good"); expect(shelf.remove).toHaveBeenCalledWith("later");
  });
});

describe("a team's kits", () => {
  const theirs: TeamKit = { key: "tea~u2", kit: { ...newKit("Tea room"), id: "tea" }, by: "Sam", mine: false };
  const teamOf = (kits: TeamKit[], may = true) => { const s = { kits, tell: () => {} }; return { s, name: "Garden", canWrite: () => may, list: () => s.kits, share: vi.fn(async (kit: BoardKit) => { s.kits = [...s.kits, { key: `${kit.id}~me`, kit, by: "You", mine: true }]; s.tell(); }), takeBack: vi.fn(async (key: string) => { s.kits = s.kits.filter((k) => k.key !== key); s.tell(); }), onChange: (f: () => void) => { s.tell = f; return () => {}; }, close: vi.fn() } satisfies KitTeam & { s: unknown }; };
  it("are listed with who shared them, and can be used, copied and taken back", async () => {
    const shelf = shelfOf(), team = teamOf([theirs]); await mount({ shelf, team: async () => team });
    expect(text()).toContain("From your team in Garden"); expect(text()).toContain("Shared by Sam");
    await press("Use Tea room from Sam"); expect(shelf.save).toHaveBeenCalledWith(theirs.kit, true);
    await press("Copy Tea room from Sam"); expect(field("Kit name").value).toBe("Tea room 2");
    await press("Share with Garden");
    expect(team.share.mock.calls[0][0].id).not.toBe("tea"); expect(text()).toContain("Shared with Garden. Everyone there");
    await press("All my kits"); await press("Leave them out");
    await press("Take back Tea room 2, shared by you"); expect(team.takeBack).not.toHaveBeenCalled();
    await press("Take back Tea room 2, shared by you for good"); expect(text()).not.toContain("Shared by you");
  });
  it("can only be used and copied by someone who may not change them, and are absent in a person's own copy", async () => {
    await mount({ shelf: shelfOf([{ ...newKit("Mine"), id: "m" }]), team: async () => teamOf([theirs], false) });
    expect(button("Use Tea room from Sam")).toBeDefined(); expect(button("Take back Tea room from Sam")).toBeUndefined();
    await press("Edit Mine"); expect(button("Share with Garden")).toBeUndefined();
    render(null, root as HTMLElement); forgetDraft();
    for (const team of [async () => null, async () => { throw new Error("offline"); }]) { await mount({ shelf: shelfOf([{ ...newKit("Mine"), id: "m" }]), team }); expect(text()).toContain("Mine"); expect(text()).not.toContain("From your team"); render(null, root as HTMLElement); root?.remove(); }
  });
});
