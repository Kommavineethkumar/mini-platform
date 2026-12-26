// @vitest-environment happy-dom
// Templates a team shares (labs, with "Your own templates"): people in one workspace, each with their own templates on their own
// device, one sharing, the others starting from it, renaming, removing and copying. notes: the SDK's real room.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import type { Stage } from "./note-people";

const stage = vi.hoisted((): Stage & { kvs: Map<unknown, Map<string, unknown>> } => ({ settings: {}, toast: vi.fn(), toastError: vi.fn(), board: null, kvs: new Map() }));
vi.mock("../src/api", () => ({ api: { list: async () => [], trash: async () => [], search: async () => [], revisions: async () => [] }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => {
  /** Everyone has storage of their own. */
  const own = () => { const m = stage.kvs.get(stage.collab) ?? new Map<string, unknown>(); stage.kvs.set(stage.collab, m); return m; };
  return {
    ...(await actual<typeof import("@mini/sdk")>()),
    mini: {
      context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return stage.collab; }, get messages() { return stage.messages; }, get shared() { return stage.shared; }, get settings() { return stage.settings; },
      request: async () => ({}), view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
      kv: {
        get: async (k: string) => own().get(k), list: async (p = "") => [...own().keys()].filter((k) => k.startsWith(p)), set: async (k: string, v: unknown) => { own().set(k, v); }, delete: async (k: string) => { own().delete(k); },
        getPrefix: async (p: string) => [...own()].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })),
      },
      cap: async () => ({ actions: [] }), invoke: async () => ({ status: "ok", output: {} }),
      ui: { setTitle: vi.fn(), toast: stage.toast, toastError: stage.toastError, openView: vi.fn() },
    },
  };
});
import { OFFLINE, TEAM_ROOM, problemWith, type SharedValue } from "../src/templates/team";
import { Person, Team, tick } from "./note-people";

const CALL = "# Call with {Client}\n\nClient: {Client}\nMood: {Mood}\n";
let team: Team;
beforeEach(() => { stage.settings = { labsTemplates: true }; stage.kvs.clear(); team = new Team(stage, { [TEAM_ROOM]: problemWith }, { n_a: "Launch plan\n\nBread" }); });
afterEach(() => { team.end(); vi.clearAllMocks(); });

const shared = () => [...team.beside(TEAM_ROOM).entries.values()].map((e) => e.value as SharedValue);
const give = (name: string, text = CALL, by = "Asha", id = `${name.toLowerCase().replace(/\W/g, "")}00000000`.slice(0, 12)) => team.beside(TEAM_ROOM).set(id, { v: 1, name, text, by: { id: `usr_${by.toLowerCase()}`, name: by }, at: 5 }, `usr_${by.toLowerCase()}`);
const own = (p: Person) => { stage.collab = (p as unknown as { collab: Stage["collab"] }).collab; return [...(stage.kvs.get(stage.collab)?.entries() ?? [])].filter(([k]) => k.startsWith("template:")).map(([, v]) => v as { name: string; text: string }); };
/** A template on this person's device, before Notes opens. */
const keep = (p: Person, name: string, text = CALL) => { stage.collab = (p as unknown as { collab: Stage["collab"] }).collab; stage.kvs.set(stage.collab, new Map([[`template:${name}`, { id: name, name, text, createdAt: 1, updatedAt: 1, used: [] }]])); };
const sheet = () => { const s = document.querySelector<HTMLElement>(".mini-sheet"); if (!s) throw new Error("no sheet"); return s; };
const section = (name: string) => { const s = sheet().querySelector<HTMLElement>(`section[aria-label="${name}"]`); if (!s) throw new Error(`no ${name}`); return s; };
const names = (name: string) => [...section(name).querySelectorAll(".tpl-name b")].map((b) => b.textContent);
const said = () => section("Your team's").querySelector(".tpl-did span")?.textContent ?? "";
const labels = (name: string) => [...section(name).querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
const newNote = async (p: Person) => { await p.do(() => (p.find("New note") ?? p.find("New"))?.click()); if (!p.host.querySelector("textarea.body")) await p.do(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", metaKey: true })); }); await tick(60); };
const menu = async (p: Person) => { await p.press("More templates"); return [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((m) => m.textContent); };
const choose = (p: Person, words: string) => p.do(() => { const m = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.startsWith(words)); if (!m) throw new Error(`no ${words}`); m.click(); });
const manage = async (p: Person) => { await menu(p); await choose(p, "Manage your templates"); };
const press = (p: Person, words: string) => p.press(words, sheet());
const type = (p: Person, el: HTMLInputElement, words: string) => p.do(() => { el.focus(); el.value = words; el.dispatchEvent(new Event("input", { bubbles: true })); });

describe("sharing a template with the team", () => {
  it("one person shares, the other finds it under Your team's with who shared it, and starts from it with its blanks", async () => {
    const asha = new Person(team, "Asha"), priya = new Person(team, "Priya");
    keep(asha, "Our call");
    await asha.open(); await priya.open();
    await newNote(asha); await manage(asha);
    expect(names("Yours")).toEqual(["Our call"]); expect(section("Your team's").textContent).toContain("None yet.");
    await press(asha, "Share Our call with everyone in Design");
    expect(shared()).toEqual([{ v: 1, name: "Our call", text: CALL, by: { id: "usr_asha", name: "Asha" }, at: expect.any(Number) }]);
    expect(said()).toBe("Everyone in Design can use “Our call” now.");
    expect(document.activeElement?.textContent).toBe("Undo");
    expect(own(asha)).toHaveLength(1);
    // The same one twice is refused in words.
    await press(asha, "Share Our call with everyone in Design");
    expect(sheet().textContent).toContain("Your team has this template already."); expect(shared()).toHaveLength(1);
    await press(asha, "Close");

    await newNote(priya);
    expect(await menu(priya)).toEqual(["Our call, by\u00a0Asha", "Meeting notes", "To-do list", "Daily journal", "New recipe", "New notebook", "Manage your templates…"]);
    expect(document.querySelector('[role="menu"] [role="group"]')?.getAttribute("aria-label")).toBe("Your team's");
    await choose(priya, "Our call"); await tick(120);
    expect(priya.text.value).toBe(CALL);
    expect(priya.text.value.slice(priya.text.selectionStart, priya.text.selectionEnd)).toBe("{Client}");
    await tick(150);
    expect(priya.host.querySelector(".fill-words")?.textContent).toContain("2 left to fill in");
    // The room of the notes never holds the template itself.
    expect(JSON.stringify([...team.net.portal ? Object.values(team.net.portal.entries) : []])).not.toContain("Our call");
  });

  it("Undo takes it back from the team and leaves mine", async () => {
    const asha = new Person(team, "Asha"); keep(asha, "Our call");
    await asha.open(); await newNote(asha); await manage(asha);
    await press(asha, "Share Our call with everyone in Design"); await press(asha, "Undo");
    expect(shared()).toEqual([]); expect(names("Yours")).toEqual(["Our call"]);
  });

  it("Undo leaves it when a teammate gave it another name meanwhile", async () => {
    const asha = new Person(team, "Asha"); keep(asha, "Our call");
    await asha.open(); await newNote(asha); await manage(asha);
    await press(asha, "Share Our call with everyone in Design");
    const b = team.beside(TEAM_ROOM), row = [...b.entries.values()][0];
    await act(async () => { b.tell([b.set(row?.id ?? "", { ...(row?.value as SharedValue), name: "First call" }, "usr_ben")]); });
    await press(asha, "Undo");
    expect(shared().map((t) => t.name)).toEqual(["First call"]); expect(sheet().textContent).toContain("Somebody gave it another name since");
  });

  it("can be chosen when making one: it goes to the team and not to the device", async () => {
    const asha = new Person(team, "Asha"); await asha.open();
    await asha.press("More"); await choose(asha, "Make a template");
    expect((asha.find("Save template", sheet()))).toBeDefined();
    await asha.do(() => { const c = [...sheet().querySelectorAll<HTMLElement>('button,[role="radio"],input')].find((x) => x.textContent === "Your team"); if (!c) throw new Error("no choice"); c.click(); });
    await press(asha, "Share template");
    expect(shared().map((t) => t.by.name)).toEqual(["Asha"]); expect(own(asha)).toEqual([]);
    expect(stage.toast).toHaveBeenCalledWith(expect.stringMatching(/^Everyone in Design can use “.+” now$/));
  });

  it("a template too long for a room, and a refused write, are said and leave nothing behind", async () => {
    const asha = new Person(team, "Asha"); keep(asha, "Long", `# {A}\n${"字".repeat(30_000)}`); stage.kvs.get(stage.collab)?.set("template:s", { id: "s", name: "Short", text: CALL, createdAt: 1, updatedAt: 1, used: [] });
    await asha.open(); await newNote(asha); await manage(asha);
    await press(asha, "Share Long with everyone in Design");
    expect(sheet().textContent).toContain("too long to share"); expect(shared()).toEqual([]);
    asha.room(TEAM_ROOM).refuse = Object.assign(new Error("no"), { collabCode: "collab_forbidden" });
    await press(asha, "Share Short with everyone in Design");
    expect(sheet().textContent).toContain("You can use the team's templates here, but not change them.");
    expect(shared()).toEqual([]); expect(asha.room(TEAM_ROOM).unsent()).toEqual([]); expect(names("Your team's")).toEqual([]);
  });

  it("with many of both the menu stays within ten rows and keeps some of each; More… shows the rest", async () => {
    for (const n of ["A", "B", "C", "D"]) give(`Team ${n}`, CALL, "Ben", `team${n.toLowerCase()}0000`);
    const asha = new Person(team, "Asha"); keep(asha, "Mine 1");
    for (const n of [2, 3, 4, 5, 6]) stage.kvs.get(stage.collab)?.set(`template:${n}`, { id: `${n}`, name: `Mine ${n}`, text: CALL, createdAt: 1, updatedAt: 1, used: [] });
    await asha.open(); await newNote(asha);
    expect(await menu(asha)).toEqual(["Mine 1", "Mine 2", "Mine 3", "Team A, by\u00a0Ben", "Team B, by\u00a0Ben", "Meeting notes", "To-do list", "Daily journal", "More…", "Manage your templates…"]);
    await choose(asha, "More…");
    expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent).filter((x) => /^(Mine|Team)/.test(x ?? ""))).toHaveLength(10);
    expect(document.activeElement?.textContent).toBe("Mine 4");
  });
});

describe("looking after the team's templates", () => {
  it("whoever may edit renames and removes one for everyone, each with Undo, and the note made from it stays", async () => {
    give("Handover"); give("Retro", "# Retro {Theme}\n");
    const asha = new Person(team, "Asha"), priya = new Person(team, "Priya");
    await asha.open(); await priya.open();
    await newNote(priya); await manage(priya);
    expect(names("Your team's")).toEqual(["Handover", "Retro"]);
    await press(priya, "Rename Handover");
    const field = () => section("Your team's").querySelector("input") as HTMLInputElement;
    expect(document.activeElement).toBe(field());
    await type(priya, field(), "retro");
    expect(sheet().textContent).toContain("Your team has a template with this name."); expect((priya.find("Rename", sheet()) as HTMLButtonElement).disabled).toBe(true);
    // Escape puts the name away, not the sheet.
    await priya.key(field(), "Escape"); expect(names("Your team's")).toEqual(["Handover", "Retro"]);
    await press(priya, "Rename Handover"); await type(priya, field(), "Handing over"); await priya.key(field(), "Enter");
    expect(shared().map((t) => [t.name, t.by.name])).toContainEqual(["Handing over", "Asha"]);
    expect(said()).toBe("“Handover” is now “Handing over” for everyone.");
    await press(priya, "Undo"); expect(names("Your team's")).toEqual(["Handover", "Retro"]);
    await press(priya, "Remove Retro for everyone");
    expect(shared().map((t) => t.name)).toEqual(["Handover"]); expect(document.activeElement?.textContent).toBe("Undo");
    expect(team.net.text("n_a")).toBe("Launch plan\n\nBread");
    await press(priya, "Undo");
    expect(shared().find((t) => t.name === "Retro")).toMatchObject({ text: "# Retro {Theme}\n", by: { name: "Asha" } });
  });

  it("Undo of a new name gives way to a teammate's newer one, and a template removed meanwhile is said to be gone", async () => {
    const at = give("Handover"); const asha = new Person(team, "Asha"); await asha.open(); await newNote(asha); await manage(asha);
    await press(asha, "Rename Handover"); await type(asha, section("Your team's").querySelector("input") as HTMLInputElement, "Handing over"); await press(asha, "Rename");
    const theirs = async (name: string) => act(async () => { const b = team.beside(TEAM_ROOM); b.tell([b.set(at.id, { ...(at.value as object), name }, "usr_ben")]); });
    await theirs("Pass it on"); await press(asha, "Undo");
    expect(shared()[0]?.name).toBe("Pass it on"); expect(sheet().textContent).toContain("Somebody gave it another name since");
  });

  it("Copy makes one of my own, which can be edited, and changes nothing for the team", async () => {
    give("Handover"); const priya = new Person(team, "Priya"); await priya.open(); await newNote(priya); await manage(priya);
    const before = shared();
    await press(priya, "Copy Handover to your own templates");
    expect(names("Yours")).toEqual(["Handover"]); expect(own(priya)).toEqual([expect.objectContaining({ name: "Handover", text: CALL })]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Edit Handover");
    expect(shared()).toEqual(before);
  });
});

describe("who may do what", () => {
  it("a viewer uses them in their own copy of the notes and may copy one, but is offered no change", async () => {
    give("Handover"); const kim = new Person(team, "Kim", "viewer"); keep(kim, "Mine");
    await kim.start(); await tick(80);
    // The team's notes are view only: nothing is offered, or read.
    expect(kim.asked).not.toContain(TEAM_ROOM);
    await kim.do(() => { const b = [...kim.host.querySelectorAll<HTMLElement>("button")].find((x) => x.getAttribute("aria-label")?.startsWith("Team workspace Design")); if (!b) throw new Error("no place"); b.click(); });
    await kim.do(() => { const b = [...document.querySelectorAll<HTMLElement>("button")].find((x) => x.textContent?.startsWith("Switch to my personal copy")); if (!b) throw new Error("no copy"); b.click(); }); await tick(80);
    await newNote(kim); await manage(kim);
    expect(labels("Your team's")).toEqual(["Copy Handover to your own templates"]); expect(labels("Yours")).toEqual(["Edit Mine", "Delete Mine"]);
    expect(section("Your team's").textContent).toContain("You can't change them, but you can take a copy.");
    await press(kim, "Close"); await menu(kim); await choose(kim, "Handover"); await tick(120);
    expect(kim.text.value).toBe(CALL);
    expect(shared()).toHaveLength(1);
  });

  it("offline it shows what is known, can be used and copied, and says when it can be changed", async () => {
    give("Handover"); const asha = new Person(team, "Asha"); keep(asha, "Mine"); await asha.open(); await newNote(asha); await manage(asha);
    await act(async () => asha.room(TEAM_ROOM).setStatus("offline"));
    expect(names("Your team's")).toEqual(["Handover"]); expect(section("Your team's").textContent).toContain("You are offline.");
    for (const b of ["Rename Handover", "Remove Handover for everyone", "Share Mine with everyone in Design"]) expect((asha.find(b, sheet()) as HTMLButtonElement).disabled).toBe(true);
    expect(asha.find("Share Mine with everyone in Design", sheet())?.title).toBe(OFFLINE);
    await press(asha, "Copy Handover to your own templates"); expect(names("Yours")).toEqual(["Handover", "Mine"]);
  });

  it("when access changes to view only the sheet keeps only what still works", async () => {
    give("Handover"); const asha = new Person(team, "Asha"); keep(asha, "Mine"); await asha.open(); await newNote(asha); await manage(asha);
    await act(async () => { asha.room(TEAM_ROOM).readOnly = true; asha.room(TEAM_ROOM).emit("access"); });
    expect(labels("Your team's")).toEqual(["Copy Handover to your own templates"]); expect(labels("Yours")).toEqual(["Edit Mine", "Delete Mine"]);
  });

  it("with the switch off nothing is opened or read", async () => {
    stage.settings = {}; give("Handover"); const asha = new Person(team, "Asha"); await asha.open(); await newNote(asha);
    expect(asha.asked).not.toContain(TEAM_ROOM); expect(asha.host.querySelector(".tpl-line")).toBeNull();
  });
});

it("works on the room Mini really has: shared, renamed, removed and put back, beside notes that never list it", async () => {
  team.end(); team = new Team(stage, {}, { n_a: "Launch plan\n\nBread" });
  const asha = new Person(team, "Asha"); keep(asha, "Our call");
  await asha.open(); await newNote(asha); await manage(asha);
  const there = () => Object.values(team.net.portal.entries).filter((e) => !e.tomb && e.value?.v === 1).map((e) => e.value.name);
  await press(asha, "Share Our call with everyone in Design"); await tick(60);
  expect(there()).toEqual(["Our call"]); expect(names("Your team's")).toEqual(["Our call"]);
  await press(asha, "Rename Our call"); await type(asha, section("Your team's").querySelector("input") as HTMLInputElement, "Client call"); await press(asha, "Rename"); await tick(60);
  expect(there()).toEqual(["Client call"]);
  await press(asha, "Remove Client call for everyone"); await tick(60);
  expect(there()).toEqual([]); expect(names("Your team's")).toEqual([]);
  await press(asha, "Undo"); await tick(60);
  expect(there()).toEqual(["Client call"]); expect(names("Your team's")).toEqual(["Client call"]);
  expect([...asha.host.querySelectorAll(".item .title")].map((t) => t.textContent)).toEqual(["Launch plan"]);
});

it("Undo of a removed one as the connection goes keeps nothing here that later takes away what a teammate put back", async () => {
  team.end(); team = new Team(stage, {}, { n_a: "Launch plan\n\nBread" });
  const asha = new Person(team, "Asha"), theirs = { v: 1, name: "Handover", text: CALL, by: { id: "usr_asha", name: "Asha" }, at: 5 };
  team.net.portal.set("handover0000", theirs);
  await asha.open(); await newNote(asha); await manage(asha);
  await press(asha, "Remove Handover for everyone"); await tick(60);
  expect(team.net.portal.entries.handover0000?.tomb).toBe(true);
  const devices = team.net.devices();
  for (const d of devices) d.offline();
  await press(asha, "Undo"); await tick(60);
  expect(sheet().textContent).toContain(OFFLINE);
  team.net.portal.set("handover0000", { ...theirs, name: "Handing over" });
  await act(async () => { for (const d of devices) d.back(); }); await tick(100);
  expect(team.net.portal.entries.handover0000).toMatchObject({ value: { name: "Handing over" }, by: "usr_other" });
});
