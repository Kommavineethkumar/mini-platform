// @vitest-environment happy-dom
// "Ask people to read this" (labs) in the real view: two and three people with the same team's notes, each on a device of
// their own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import type { Stage } from "./note-people";

const stage = vi.hoisted((): Stage => ({ settings: {}, toast: vi.fn(), toastError: vi.fn(), board: null }));
const kv = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../src/api", () => ({ api: { list: async () => [], trash: async () => [], search: async () => [], revisions: async () => [] }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return stage.collab; }, get messages() { return stage.messages; }, get shared() { return stage.shared; }, get settings() { return stage.settings; },
    request: async () => ({}), kv: { get: async (k: string) => kv.get(k), list: async () => [], set: async (k: string, v: unknown) => { kv.set(k, v); }, delete: async () => {} },
    view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    cap: async () => ({ actions: stage.board ? [{ id: "teamboard.project.people.v1" }] : [] }), invoke: async () => ({ status: "ok", output: { people: stage.board ?? [] } }),
    ui: { setTitle: vi.fn(), toast: stage.toast, toastError: stage.toastError, openView: vi.fn() },
  },
}));
import { parseItemLink } from "@mini/types/itemLink";
import { READS_ROOM, problemWith } from "../src/reads/model";
import { dayOf } from "../src/todos/model";
import { Person as Base, Team, tick } from "./note-people";

const PLAN = "Launch plan\n\nWe leave on Friday at nine.\n\n- bread and cheese\n- the red balloon";
const SWITCH = "labsNoteReads";
let team: Team;
beforeEach(() => {
  kv.clear();
  stage.settings = { [SWITCH]: true }; stage.board = [{ id: "usr_asha", name: "Asha" }, { id: "usr_priya", name: "Priya" }, { id: "usr_ben", name: "Ben" }];
  team = new Team(stage, { [READS_ROOM]: problemWith }, { n_a: PLAN, n_b: "Other note" });
});
afterEach(() => { team.end(); vi.clearAllMocks(); });

/** What a dialog, a sheet or a menu shows is of whoever opened it last: they stand outside a person's own page. */
class Person extends Base {
  get line() { return this.host.querySelector(".reads-line .reads-words")?.textContent ?? null; }
  get count() { return this.host.querySelector(".reads-count")?.textContent ?? null; }
  mark(title: string) { return this.rowOf(title).querySelector(".asked")?.getAttribute("aria-label") ?? null; }
  async menu(row: string) { await this.press("More", this.host.querySelector(".editor .editor-actions") ?? undefined); await this.do(() => { const b = menuRows().find((x) => label(x) === row); if (!b) throw new Error(`no row ${row}`); b.click(); }); await tick(40); }
  tick(name: string) { return this.do(() => { const b = [...document.querySelectorAll<HTMLElement>(".mini-sheet .mini-check")].find((x) => x.textContent?.startsWith(name))?.querySelector("input"); if (!b) throw new Error(`no choice ${name}`); b.click(); }); }
  day(day: string) { return this.do(() => { const el = document.querySelector<HTMLInputElement>('.mini-sheet input[type="date"]'); if (!el) throw new Error("no day"); el.value = day; el.dispatchEvent(new Event("input", { bubbles: true })); }); }
  async ask(...names: string[]) { await this.menu("Ask people to read this…"); for (const n of names) await this.tick(n); await this.press(names.length > 1 && !names[0]?.startsWith("Everyone") ? `Ask ${names.length} people` : names[0]?.startsWith("Everyone") ? sheetButton(/^Ask \d+ people$/) : "Ask", document); }
  who() { return this.press(this.count ?? ""); }
}
const label = (b: HTMLElement) => b.querySelector(".t")?.firstChild?.textContent;
const menuRows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')];
const sheetButton = (what: RegExp) => [...document.querySelectorAll(".mini-sheet button")].find((b) => what.test(b.textContent ?? ""))?.textContent ?? "";
const names = () => [...document.querySelectorAll(".reads-list li")].map((li) => [li.querySelector(".reads-name")?.textContent, li.querySelector(".reads-state")?.textContent?.replace(/,.*/, "")]);
const entries = () => [...team.beside(READS_ROOM).entries.keys()].map((k) => k[0]).sort().join("");
const people = async (...who: [string, ("member" | "viewer")?][]) => { const all = who.map(([n, role]) => new Person(team, n, role)); for (const p of all) await p.open(); return all as [Person, Person, Person]; };

describe("asking people to read a note", () => {
  it("one asks two: each sees a mark and one quiet line, answers for themselves, and the asker sees who has and who has not", async () => {
    const [asha, priya, ben] = await people(["Asha"], ["Priya"], ["Ben"]);
    await asha.ask("Priya", "Ben");
    expect(team.net.text("n_a")).toBe(PLAN);
    expect(asha.line).toBeNull();
    expect(asha.count).toBe("0 of 2 have read it");
    for (const p of [priya, ben]) {
      expect(p.mark("Launch plan")).toBe("Asha asked you to read this");
      expect(p.mark("Other note")).toBeNull();
      expect(p.line).toBe("Asha asked you to read this");
    }
    await priya.press("I've read it");
    expect(priya.line).toBeNull();
    expect(priya.mark("Launch plan")).toBeNull();
    expect(document.activeElement).toBe(priya.text);
    expect(ben.line).not.toBeNull();
    expect(asha.count).toBe("1 of 2 have read it");
    await asha.who();
    expect(names()).toEqual([["Ben", "Not yet"], ["Priya", "Read it"]]);
    await asha.press("Done", document);
    await ben.press("I've read it");
    expect(asha.count).toBe("All 2 have read it");
    // One entry for the request and one for each answer.
    expect(entries()).toBe("arr");
  });

  it("two answering at the same moment both count", async () => {
    const [asha, priya, ben] = await people(["Asha"], ["Priya"], ["Ben"]);
    await asha.ask("Everyone in Design");
    await priya.do(() => { priya.find("I've read it")?.click(); ben.find("I've read it")?.click(); });
    expect(asha.count).toBe("All 2 have read it");
  });

  it("tells each person once, with a link that opens the note at the request", async () => {
    const [asha] = await people(["Asha"]);
    await asha.menu("Ask people to read this…");
    await asha.tick("Priya");
    await asha.day(dayOf(new Date(Date.now() + 20 * 86_400_000)));
    await asha.press("Ask", document);
    const priya = new Person(team, "Priya"), ben = new Person(team, "Ben"), body = team.inbox.bodies()[0] ?? "";
    expect(priya.told).toEqual(["a request to read the note “Launch plan”"]);
    expect(ben.told).toEqual([]);
    expect(body.split("\n")[0]).toMatch(/^Please read “Launch plan” by .*\d.*: @\{user:usr_priya\}$/);
    const link = parseItemLink(body.split("\n")[1]);
    expect(link?.key).toBe("n_a#read");
    await priya.open("Other note");
    await priya.follow(link?.key ?? "");
    expect(priya.text.value).toBe(PLAN);
    expect(priya.line).toMatch(/^Asha asked you to read this by /);
  });

  it("says who was not told when the message fails, keeps the request, and Try again tells them once", async () => {
    const [asha, priya] = await people(["Asha"], ["Priya"]);
    team.inbox.refuse({ status: 403, code: "policy" });
    await asha.ask("Priya");
    expect(asha.missed).toBe("Your request is saved, but Priya was not told about it.");
    expect(priya.line).toBe("Asha asked you to read this");
    await asha.press("Try again");
    await tick();
    expect(asha.missed).toBeNull();
    expect(priya.told).toHaveLength(1);
  });

  it("asking again adds people and tells only those asked now", async () => {
    const [asha, priya, ben] = await people(["Asha"], ["Priya"], ["Ben"]);
    await asha.ask("Priya");
    await asha.ask("Ben");
    expect(asha.count).toBe("0 of 2 have read it");
    expect([priya.told.length, ben.told.length]).toEqual([1, 1]);
    expect(entries()).toBe("a");
    await asha.ask("Priya");
    expect([priya.told.length, ben.told.length]).toEqual([2, 1]);
    // Another day alone tells nobody.
    await asha.menu("Ask people to read this…");
    await asha.day(dayOf(new Date()));
    await asha.press("Save the day", document);
    expect(ben.line).toBe("Asha asked you to read this today");
    expect(team.inbox.messages).toHaveLength(3);
  });

  it("the asker takes it back, and it goes from everybody", async () => {
    const [asha, priya] = await people(["Asha"], ["Priya"]);
    await asha.ask("Priya");
    await priya.who();
    expect(priya.find("Take it back", document)).toBeUndefined();
    await priya.press("Done", document);
    await asha.who();
    await asha.press("Take it back", document);
    await asha.press("Take it back", document);
    expect([asha.count, priya.count, priya.line, priya.mark("Launch plan")]).toEqual([null, null, null, null]);
    expect(entries()).toBe("");
    expect(document.querySelector(".mini-dialog")).toBeNull();
  });

  it("two people may ask about one note, and one answer is for both", async () => {
    const [asha, priya, ben] = await people(["Asha"], ["Priya"], ["Ben"]);
    await asha.ask("Priya"); await ben.ask("Priya");
    expect(priya.line).toBe("Asha and Ben asked you to read this");
    await priya.press("I've read it");
    expect([asha.count, ben.count]).toEqual(["Priya has read it", "Priya has read it"]);
  });
});

describe("when the text changes after somebody read it", () => {
  it("a small change leaves it read; a real one says an earlier version was read, and asks nobody again", async () => {
    const [asha, priya] = await people(["Asha"], ["Priya"]);
    await asha.ask("Priya");
    await priya.press("I've read it");
    await act(async () => team.net.teammate("n_a", (t) => t.replace("- bread", "- [x] bread").replace("nine.", "nine!")));
    await tick(400);
    expect(asha.count).toBe("Priya has read it");
    await act(async () => team.net.teammate("n_a", (t) => `${t}\n\nEveryone brings a warm blanket and a lamp.`));
    await tick(400);
    expect(asha.count).toBe("Priya read an earlier version");
    expect([priya.line, priya.mark("Launch plan")]).toEqual([null, null]);
    expect(team.inbox.messages).toHaveLength(1);
    await priya.who();
    expect(names()).toEqual([["You", "Read an earlier version"]]);
    await priya.press("Read it again", document);
    expect(asha.count).toBe("Priya has read it");
  });
  it("the asker can ask those people again", async () => {
    const [asha, priya] = await people(["Asha"], ["Priya"]);
    await asha.ask("Priya");
    await priya.press("I've read it");
    await asha.menu("Ask people to read this…");
    expect(document.querySelector(".mini-sheet .mini-check input:disabled")).not.toBeNull();
    await asha.press("Cancel", document);
    await act(async () => team.net.teammate("n_a", (t) => `${t}\n\nEveryone brings a warm blanket and a lamp.`));
    await tick(400);
    await asha.ask("Priya");
    expect(priya.line).toBe("Asha asked you to read this");
    expect(priya.told).toHaveLength(2);
  });
});

describe("who may do what", () => {
  it("a viewer is told plainly that they cannot answer here, can put the line away, and is not offered to ask", async () => {
    const [asha, priya] = await people(["Asha"], ["Priya", "viewer"]);
    await asha.ask("Priya");
    expect(priya.line).toBe("Asha asked you to read this");
    expect(priya.host.querySelector(".reads-line")?.textContent).toContain("You can view here, not write, so Notes can't record that you've read it. Tell Asha yourself.");
    expect(priya.find("I've read it")).toBeUndefined();
    await priya.press("More", priya.host.querySelector(".editor .editor-actions") ?? undefined);
    expect(menuRows().map(label)).not.toContain("Ask people to read this…");
    await priya.press("Hide");
    expect([priya.line, priya.mark("Launch plan")]).toEqual([null, null]);
    expect(priya.count).toBe("Priya has not read it yet");
    expect(entries()).toBe("a");
  });
  it("a refused answer is not shown as given, says so, and can be sent again", async () => {
    const [asha, priya] = await people(["Asha"], ["Priya"]);
    await asha.ask("Priya");
    priya.room(READS_ROOM).refuse = new Error("no");
    await priya.press("I've read it");
    expect(priya.line).toBe("Asha asked you to read this");
    expect(asha.count).toBe("Priya has not read it yet");
    expect(priya.host.querySelector(".reads-unshared")?.textContent).toContain("Your answer could not be shared");
    priya.room(READS_ROOM).refuse = null;
    await priya.press("Try again");
    expect(asha.count).toBe("Priya has read it");
    expect(priya.host.querySelector(".reads-unshared")).toBeNull();
  });
  it("a refused request tells nobody and leaves the sheet open", async () => {
    const [asha, priya] = await people(["Asha"], ["Priya"]);
    asha.room(READS_ROOM).refuse = new Error("no");
    await asha.ask("Priya");
    expect(document.querySelector(".mini-sheet")).not.toBeNull();
    expect(stage.toastError).toHaveBeenCalled();
    expect([priya.line, team.inbox.messages.length]).toEqual([null, 0]);
    asha.room(READS_ROOM).refuse = null;
    await asha.press("Ask", document);
    expect(priya.line).toBe("Asha asked you to read this");
    expect(asha.host.querySelector(".reads-unshared")).toBeNull();
    expect(priya.told).toHaveLength(1);
  });
  it("offline: asked and answered here at once, and shared when back", async () => {
    const [asha, priya] = await people(["Asha"], ["Priya"]);
    await asha.do(() => asha.room(READS_ROOM).setStatus("offline"));
    await asha.ask("Priya");
    expect(asha.count).toBe("Priya has not read it yet");
    expect([priya.line, team.inbox.messages.length]).toEqual([null, 0]);
    await asha.do(() => asha.room(READS_ROOM).setStatus("live"));
    expect(priya.line).toBe("Asha asked you to read this");
    expect(priya.told).toHaveLength(1);
  });
  it("does not let a person answer for another", async () => {
    const [asha] = await people(["Asha"], ["Priya"]);
    await asha.ask("Priya");
    const mine = [...team.beside(READS_ROOM).entries.values()][0];
    await act(async () => { const shared = team.beside(READS_ROOM); const { readKey, sketchOf } = await import("../src/reads/model"); shared.tell([shared.set(readKey("n_a", "usr_priya"), { t: "read", v: 1, note: "n_a", text: sketchOf(PLAN), by: { id: "usr_priya", name: "Priya" }, at: 5 }, "usr_ben")]); });
    expect(mine?.by).toBe("usr_asha");
    expect(asha.count).toBe("Priya has not read it yet");
  });
});

describe("the ways in", () => {
  it("without Board only the people met here are offered, and it says so", async () => {
    stage.board = null;
    const [asha] = await people(["Asha"]);
    await asha.menu("Ask people to read this…");
    expect(document.querySelector(".mini-sheet")?.textContent).toContain("Nobody to ask yet");
    expect((asha.find("Ask", document) as HTMLButtonElement).disabled).toBe(true);
  });
  it("a day that is over is refused in words", async () => {
    const [asha] = await people(["Asha"]);
    await asha.menu("Ask people to read this…");
    await asha.tick("Priya");
    await asha.day("2020-01-01");
    expect(document.querySelector(".mini-sheet")?.textContent).toContain("Choose today or a later day.");
    expect((asha.find("Ask", document) as HTMLButtonElement).disabled).toBe(true);
  });
  it("the More menu stays within ten rows with every lab on", async () => {
    stage.settings = { [SWITCH]: true, labsNoteComments: true, labsFindInNote: true, labsFollowUp: true, labsTemplates: true, labsConnections: true, labsNoteTables: true };
    const net = team.net; net.portal.set("n_a", { ...(net.portal.entries.n_a?.value as object), text: `${PLAN}\n- [ ] one\n\n## Two\n\n| a | b |\n| - | - |\n| 1 | 2 |` });
    const [asha] = await people(["Asha"]);
    await asha.press("More", asha.host.querySelector(".editor .editor-actions") ?? undefined);
    const shown = menuRows().map(label);
    expect(shown).toContain("Ask people to read this…");
    expect(shown.length).toBeLessThanOrEqual(10);
    await asha.do(() => menuRows().find((b) => label(b) === "More…")?.click());
    expect(menuRows().map(label)).toEqual(expect.arrayContaining(["Write a follow-up…", "Export as web page"]));
  });
  it("with the switch off nothing is opened, marked, offered or said; a notice says which switch", async () => {
    const [asha] = await people(["Asha"]);
    await asha.ask("Priya");
    stage.settings = {};
    const priya = new Person(team, "Priya");
    await priya.open();
    expect(priya.asked).not.toContain(READS_ROOM);
    expect([priya.line, priya.count, priya.mark("Launch plan")]).toEqual([null, null, null]);
    await priya.press("More", priya.host.querySelector(".editor .editor-actions") ?? undefined);
    expect(menuRows().map(label)).not.toContain("Ask people to read this…");
    await priya.follow("n_a#read");
    expect(stage.toast).toHaveBeenCalledWith("Turn on “Ask people to read this” in Settings › Advanced › Labs to answer here.");
  });
  it("a notice of a request that was taken back says so", async () => {
    const [priya] = await people(["Priya"]);
    await priya.follow("n_a#read");
    expect(stage.toast).toHaveBeenCalledWith("That request was taken back.");
  });
});
