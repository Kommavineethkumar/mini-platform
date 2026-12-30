// @vitest-environment happy-dom
// "Give a to-do to a teammate" (labs): a name after "@" in a to-do of a team's note is offered, shown, told once when the note
// is saved, and leads the one who is named back to it. The note keeps plain Markdown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Stage } from "./note-people";
import { act } from "preact/test-utils";

const stage = vi.hoisted((): Stage => ({ settings: {}, toast: vi.fn(), toastError: vi.fn(), board: null }));
vi.mock("../src/api", () => ({ api: { list: async () => [], trash: async () => [], search: async () => [], revisions: async () => [] }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return stage.collab; }, get messages() { return stage.messages; }, get shared() { return stage.shared; }, get settings() { return stage.settings; },
    request: async () => ({}), kv: { get: async (k: string) => stage.kv?.get(k), list: async (p = "") => [...(stage.kv?.keys() ?? [])].filter((k) => k.startsWith(p)), set: async (k: string, v: unknown) => { stage.kv?.set(k, v); }, delete: async (k: string) => { stage.kv?.delete(k); } },
    view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    cap: async () => ({ actions: stage.board ? [{ id: "teamboard.project.people.v1" }] : [] }), invoke: async () => ({ status: "ok", output: { people: stage.board ?? [] } }),
    ui: { setTitle: vi.fn(), toast: stage.toast, toastError: stage.toastError, openView: vi.fn() },
  },
}));
import { parseItemLink } from "@mini/types/itemLink";
import { shortHash } from "@mini/types/itemDiscussion";
import { KEEP_MS } from "../src/who/given";
import { markOf } from "../src/who/model";
import { leave } from "./focus";
import { Person, Team, tick } from "./note-people";
import { noteScope } from "./shared-portal";
import { showWords } from "./showWords";

const PLAN = "Launch plan\n\n- [ ] Send the deck\n- [ ] Book the room @Asha\n- [ ] Order lunch @Asha\n- [x] Print badges @Asha";
let team: Team;
const stagePeople = [{ id: "usr_asha", name: "Asha" }, { id: "usr_priya", name: "Priya" }, { id: "usr_ben", name: "Ben" }];
beforeEach(() => {
  stage.kv = new Map(); stage.settings = { labsTodoWho: true }; stage.board = stagePeople;
  team = new Team(stage, {}, { n_a: PLAN, n_b: "Other note" });
});
afterEach(() => { team.end(); vi.clearAllMocks(); });

const saved = () => tick(900);
const inText = () => String(team.net.portal.entries.n_a?.value.text);
/** Type at the end of the line that reads `line`, a letter at a time where it matters: the whole of `words` arrives as typing does. */
async function type(who: Person, line: string, words: string, inputType = "insertText") {
  await who.do(() => {
    const ta = who.text, at = ta.value.indexOf(line) + line.length;
    ta.focus();
    ta.value = ta.value.slice(0, at) + words + ta.value.slice(at);
    ta.setSelectionRange(at + words.length, at + words.length);
    ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data: words }));
  });
}
const away = (who: Person) => who.do(() => { who.text.blur(); leave(who.text); });
const rows = () => [...document.querySelectorAll('[role="option"]')].map((r) => r.querySelector(".t")?.textContent);
/** The line the caret is on. */
const line = (who: Person) => who.text.value.slice(0, who.text.selectionStart).split("\n").at(-1);
/** A link is followed: the note is saved, opened and then scrolled, each a moment after the other. */
const until = async (what: () => void) => { for (let i = 0; i < 60; i++) { try { what(); return; } catch { await tick(50); } } what(); };
const yours = (who: Person) => who.host.querySelector(".who-line");

describe("giving a to-do", () => {
  it("@ offers the team; the one who is picked is told once, when the note is saved, with a link to the to-do", async () => {
    const asha = new Person(team, "Asha"), priya = new Person(team, "Priya");
    await asha.open();
    await type(asha, "Send the deck", " @");
    expect(document.querySelector('[role="listbox"]')?.getAttribute("aria-label")).toBe("Who does it");
    // The one who writes is last: Enter gives it to a teammate.
    expect(rows()).toEqual(["Ben", "Priya", "Asha"]);
    await type(asha, "Send the deck @", "p");
    expect(rows()).toEqual(["Priya"]);
    await asha.key(asha.text, "Enter");
    expect(asha.text.value).toBe(PLAN.replace("Send the deck", "Send the deck @Priya "));
    expect(rows()).toEqual([]);
    await saved();
    expect(team.inbox.bodies()).toEqual([]);
    await away(asha); await saved();
    expect(inText()).toContain("- [ ] Send the deck @Priya \n");
    expect(priya.told).toEqual(["a to-do in the note “Launch plan”"]);
    const [body = "", ...more] = team.inbox.bodies();
    expect(more).toEqual([]);
    expect(body.split("\n")[0]).toBe("Send the deck @{user:usr_priya}");
    // Written on after that, nobody is told again.
    await type(asha, "Send the deck @Priya", " by Friday"); await away(asha); await saved();
    expect(team.inbox.bodies()).toHaveLength(1);

    await priya.open("Other note");
    await priya.follow(parseItemLink(body.split("\n")[1])?.key ?? "");
    await until(() => expect(line(priya)?.trimEnd()).toBe("- [ ] Send the deck @Priya by Friday"));
    expect(yours(priya)?.textContent).toContain("1 to-do here is yours");
  }, 20_000);

  it("tells nobody of one's own, of words pasted, or of a name taken out again", async () => {
    const asha = new Person(team, "Asha");
    await asha.open();
    await type(asha, "Send the deck", " @Asha"); await away(asha);
    await type(asha, "Order lunch @Asha", "\n- [ ] Pasted @Ben", "insertFromPaste"); await away(asha);
    await type(asha, "Print badges @Asha", "\n- [ ] Typed @Priya");
    await asha.do(() => { const ta = asha.text; ta.value = ta.value.replace(" @Priya", ""); ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" })); });
    await away(asha); await saved();
    expect(inText()).toContain("- [ ] Typed");
    expect(team.inbox.bodies()).toEqual([]);
  });

  it("in a new note, tells once the note is saved for the first time", async () => {
    const asha = new Person(team, "Asha"), priya = new Person(team, "Priya");
    await asha.open();
    await asha.press("New note");
    await asha.do(() => { asha.text.focus(); });
    await type(asha, "", "Trip\n- [ ] ");
    await type(asha, "- [ ] ", "Tickets @Priya");
    await saved(); await away(asha); await saved();
    expect(priya.told).toEqual(["a to-do in the note “Trip”"]);
  });

  it("a refused message leaves the to-do and says who was not told; Try again tells them once", async () => {
    const asha = new Person(team, "Asha"), priya = new Person(team, "Priya");
    await asha.open();
    team.inbox.refuse({ status: 403, code: "policy" });
    await type(asha, "Send the deck", " @Priya"); await away(asha); await saved();
    expect(priya.told).toEqual([]);
    expect(asha.missed).toContain("Your to-do is saved, but Priya was not told about it.");
    await asha.press("Try again"); await tick(50);
    expect(priya.told).toHaveLength(1);
    expect(asha.missed).toBeNull();
  });

  it("one that Notes was closed on is told at the next start, unless its line is gone", async () => {
    const at = `todo-given:${shortHash(`${noteScope("member", "Asha").key} usr_asha`)}:`, old = Date.now() - KEEP_MS - 1;
    const keep = (text: string, when = Date.now()) => { const key = at + shortHash(`n_a|usr_priya|${markOf(text)}`); stage.kv?.set(key, { v: 1, at: when, note: "n_a", text, who: { id: "usr_priya", name: "Priya" } }); return key; };
    team.end();
    team = new Team(stage, {}, { n_a: `${PLAN.replace("Send the deck", "Send the deck @Priya")}\n- [ ] Late @Priya` });
    keep("Send the deck @Priya");
    const gone = [keep("Gone @Priya"), keep("Late @Priya", old), `${at}bad`];
    stage.kv?.set(`${at}bad`, { v: 1, text: 3 });
    const asha = new Person(team, "Asha"), priya = new Person(team, "Priya");
    await asha.start(); await tick(100);
    expect(priya.told).toHaveLength(1);
    for (const key of gone) expect(stage.kv?.has(key), key).toBe(false);
  });
});

describe("what is shown", () => {
  it("says how many are the reader's own, leads to each, and has a face by a name in Preview", async () => {
    const asha = new Person(team, "Asha");
    await asha.open();
    expect(yours(asha)?.querySelector(".who-words")?.textContent).toBe("2 to-dos here are yours");
    await asha.press("Show each"); expect(line(asha)).toBe("- [ ] Book the room @Asha");
    await asha.press("Show each"); expect(line(asha)).toBe("- [ ] Order lunch @Asha");
    await asha.press("Show each"); expect(line(asha)).toBe("- [ ] Book the room @Asha");
    await asha.press("Preview");
    expect([...asha.host.querySelectorAll(".md-task .who-chip.me")].map((c) => c.lastChild?.textContent)).toEqual(["@Asha", "@Asha", "@Asha"]);
    // A short note does not scroll, so the to-do is marked there for a moment.
    const marked = () => [...asha.host.querySelectorAll("[data-who-shown] .md-task-text")].map((t) => t.lastElementChild?.previousSibling?.textContent);
    await asha.press("Show each"); await tick(30); expect(marked()).toEqual(["Order lunch "]);
    await asha.press("Show each"); await tick(30); expect(marked()).toEqual(["Book the room "]);
    await tick(1700); expect(marked()).toEqual([]);
  });

  it("the line about one's own to-dos does not push the text down under the one who writes it", async () => {
    team.end(); team = new Team(stage, {}, { n_a: "Launch plan\n\n- [ ] Send the deck" });
    const asha = new Person(team, "Asha");
    await asha.open();
    await type(asha, "Send the deck", " @Asha"); await saved();
    expect(yours(asha)).toBeNull();
    await away(asha); expect(yours(asha)).toBeNull();
    await tick(700); expect(yours(asha)?.textContent).toContain("1 to-do here is yours");
    await type(asha, "Send the deck @Asha", "\n- [ ] Order lunch @Asha"); await saved();
    expect(yours(asha)?.textContent).toContain("2 to-dos here are yours");
  });

  it("a viewer sees whose they are and is offered nothing to give", async () => {
    team.end(); team = new Team(stage, {}, { n_a: `${PLAN}\n- [ ] Look @Ben` });
    const kim = new Person(team, "Ben", "viewer");
    await kim.open();
    expect(yours(kim)?.textContent).toContain("1 to-do here is yours");
    await showWords(kim.host);
    expect(kim.text.readOnly || kim.text.disabled).toBe(true);
    await type(kim, "Send the deck", " @");
    expect(rows()).toEqual([]);
    expect(team.inbox.bodies()).toEqual([]);
  });

  it("a viewer's newer Show mark stays for its own full moment", async () => {
    team.end(); team = new Team(stage, {}, { n_a: `${PLAN}\n- [ ] Look @Ben` });
    const ben = new Person(team, "Ben", "viewer");
    await ben.open();
    expect(yours(ben)?.textContent).toContain("1 to-do here is yours");
    await ben.press("Preview");
    const show = ben.find("Show");
    if (!show) throw new Error("Missing Show in the viewer's preview");
    const mark = () => ben.host.querySelector("[data-who-shown]");
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(async () => { show.click(); await vi.advanceTimersByTimeAsync(1); });
      const first = mark();
      expect(first).not.toBeNull();
      expect(first?.textContent).toContain("Look");
      await advance(800);
      await act(async () => { show.click(); await vi.advanceTimersByTimeAsync(1); });
      expect(mark()).toBe(first);
      await advance(800);
      expect(mark()).toBe(first);
      await advance(800);
      expect(mark()).toBeNull();
      expect(team.inbox.bodies()).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it("off: nothing is shown, offered or told, and a link still leads to the to-do", async () => {
    stage.settings = {};
    const asha = new Person(team, "Asha");
    await asha.open();
    expect(yours(asha)).toBeNull();
    await type(asha, "Send the deck", " @"); expect(rows()).toEqual([]);
    await type(asha, "Send the deck @", "Priya"); await away(asha); await saved();
    expect(team.inbox.bodies()).toEqual([]);
    await asha.follow(`n_a#w.${markOf("Order lunch")}`);
    await until(() => expect(line(asha)).toBe("- [ ] Order lunch @Asha"));
    await asha.follow("n_b#w.nothing");
    await until(() => expect(stage.toast).toHaveBeenCalledWith("That to-do is done, changed or taken out."));
  });
});
