// @vitest-environment happy-dom
// "Suggest a change" in a team's note (labs): people with the same note open, one suggesting other words, another deciding.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { showWords } from "./showWords";
import type { Stage } from "./note-people";

const stage = vi.hoisted((): Stage => ({ settings: {}, toast: vi.fn(), toastError: vi.fn(), board: null }));
vi.mock("../src/api", () => ({ api: { list: async () => [], trash: async () => [], search: async () => [], revisions: async () => [] }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return stage.collab; }, get messages() { return stage.messages; }, get shared() { return stage.shared; }, get settings() { return stage.settings; },
    request: async () => ({}), kv: { get: async () => undefined, list: async () => [], set: async () => {}, delete: async () => {} },
    view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    cap: async () => ({ actions: stage.board ? [{ id: "teamboard.project.people.v1" }] : [] }), invoke: async () => ({ status: "ok", output: { people: stage.board ?? [] } }),
    ui: { setTitle: vi.fn(), toast: stage.toast, toastError: stage.toastError, openView: vi.fn() },
  },
}));
import { createCollabRoom } from "@mini/sdk";
import type { Note } from "../src/core";
import { COMMENTS_ROOM, ONLY_SUGGESTED, problemWith, type StateValue, type ThreadValue } from "../src/comments/model";
import { Person, Team, tick } from "./note-people";
import { noteScope } from "./shared-portal";

const PLAN = "Launch plan\n\nWe leave on Friday at nine.\n\n- bread and cheese\n- the red balloon";
let team: Team;
beforeEach(() => {
  stage.settings = { labsNoteComments: true }; stage.board = null;
  team = new Team(stage, { [COMMENTS_ROOM]: problemWith }, { n_a: PLAN, n_b: "Other note" });
});
afterEach(() => { team.end(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

const panel = (p: Person) => p.host.querySelector<HTMLElement>(".note-comments");
const count = (p: Person) => p.host.querySelector(".nc-count")?.textContent ?? null;
const field = (p: Person, label: string) => { const l = [...(panel(p)?.querySelectorAll("label") ?? [])].find((x) => x.textContent === label), el = l && document.getElementById(l.htmlFor); if (!el) throw new Error(`no field ${label}`); return el as HTMLTextAreaElement; };
const type = (p: Person, el: HTMLTextAreaElement, words: string) => p.do(() => { el.focus(); el.value = words; el.dispatchEvent(new Event("input", { bubbles: true })); });
const card = (p: Person) => { const c = panel(p)?.querySelector<HTMLElement>(".nc-thread[data-on]"); if (!c) throw new Error("no open card"); return c; };
const buttons = (p: Person) => [...card(p).querySelectorAll("button:not(.nc-head)")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
const states = () => [...team.beside(COMMENTS_ROOM).entries.values()].flatMap((e) => ((e.value as StateValue).t === "state" ? [e.value as StateValue] : []));
/** What was typed in the note is saved, and what teammates sent has come. */
const settled = () => tick(450), typed = () => tick(900);

/** Choose words, press "Suggest a change" beside them, write the new wording and send it. */
async function suggest(who: Person, words: string, wording: string, why = "") {
  await who.select(words); await tick(260);
  await who.press("Suggest a change", document.querySelector(".nc-bubble") ?? undefined);
  await type(who, field(who, "New wording"), wording);
  if (why) await type(who, field(who, "Why (optional)"), why);
  await who.press("Send suggestion");
}
/** Open the one suggestion there is. */
async function look(who: Person) { if (!panel(who)) await who.press("1 suggestion"); if (!panel(who)?.querySelector(".nc-thread[data-on]")) await who.do(() => panel(who)?.querySelector<HTMLElement>(".nc-head")?.click()); }
async function two(role: "member" | "viewer" = "member") {
  const asha = new Person(team, "Asha"), priya = new Person(team, "Priya", role);
  await asha.open(); await priya.open();
  return { asha, priya };
}

describe("suggesting a change", () => {
  it("starts with the chosen words, and everyone sees what differs, by whom and why; the note is as it was", async () => {
    const { asha, priya } = await two();
    await asha.select("on Friday at nine"); await tick(260);
    await asha.press("Suggest a change", document.querySelector(".nc-bubble") ?? undefined);
    expect(document.activeElement).toBe(field(asha, "New wording"));
    expect(field(asha, "New wording").value).toBe("on Friday at nine");
    expect((asha.find("Send suggestion") as HTMLButtonElement).disabled).toBe(true);
    await type(asha, field(asha, "New wording"), "on Monday at nine");
    await type(asha, field(asha, "Why (optional)"), "Friday is a holiday");
    await asha.key(field(asha, "Why (optional)"), "Enter", { ctrlKey: true });
    expect(team.net.text("n_a")).toBe(PLAN);
    expect(count(priya)).toBe("1 suggestion");
    await look(priya);
    expect([...card(priya).querySelectorAll("del")].map((x) => x.textContent)).toEqual(["Friday"]);
    expect([...card(priya).querySelectorAll("ins")].map((x) => x.textContent)).toEqual(["Monday"]);
    expect(card(priya).querySelector(".nc-head .sr-only")?.textContent).toBe("Replace “on Friday at nine” with “on Monday at nine”.");
    expect(card(priya).textContent).toContain("Asha"); expect(card(priya).textContent).toContain("Friday is a holiday");
    expect(buttons(priya)).toEqual(["Reply", "Decline", "Accept"]);
  });

  it("one person suggests, the other accepts: the words are in everyone's note, once, and can be undone", async () => {
    const { asha, priya } = await two();
    await suggest(asha, "the red balloon", "the blue kite");
    await look(priya); await priya.press("Accept");
    await settled();
    expect(document.activeElement?.textContent).toBe("Comments");
    const after = PLAN.replace("the red balloon", "the blue kite");
    expect([team.net.text("n_a"), priya.text.value, asha.text.value]).toEqual([after, after, after]);
    expect(states()).toEqual([expect.objectContaining({ resolved: true, how: "accepted", by: { id: "usr_priya", name: "Priya" } })]);
    expect([count(asha), count(priya)]).toEqual([null, null]);
    expect(panel(asha)?.textContent).toContain("Accepted by Priya");
    expect(panel(asha)?.textContent).not.toContain("On text that was removed");
    await look(asha);
    // It is in the note: there is nothing to open again until the old words are back.
    expect(asha.find("Reopen")).toBeUndefined();
    // Asha writes elsewhere, and Priya's Undo takes back her own edit alone.
    await act(async () => team.net.teammate("n_a", (t) => t.replace("nine", "ten"))); await settled();
    await priya.do(() => priya.text.focus());
    await priya.key(priya.text, "z", { ctrlKey: true }); await typed();
    expect(team.net.text("n_a")).toBe(PLAN.replace("nine", "ten"));
    await settled();
    expect(asha.find("Reopen")).toBeDefined();
  });

  it("goes into the note as it is when it is accepted, with what others wrote meanwhile", async () => {
    const { asha, priya } = await two();
    await suggest(asha, "bread and cheese\n- the red balloon", "plums\n- a kite\n- tea");
    await look(priya);
    await priya.do(() => { priya.text.focus(); priya.text.value = `Read me\n${priya.text.value}`; priya.text.dispatchEvent(new Event("input", { bubbles: true })); });
    team.net.teammate("n_a", (t) => t.replace("at nine", "at ten"));
    await priya.press("Accept"); await settled();
    const want = "Read me\nLaunch plan\n\nWe leave on Friday at ten.\n\n- plums\n- a kite\n- tea";
    expect([team.net.text("n_a"), priya.text.value, asha.text.value]).toEqual([want, want, want]);
  });

  it("two people press Accept at the same moment: it goes in once, and one is told who was first", async () => {
    const ben = new Person(team, "Ben");
    const { asha, priya } = await two();
    await ben.open();
    // New words that hold the old ones would show a second time.
    await suggest(ben, "cheese", "cheese and plums");
    await look(asha); await look(priya);
    await asha.do(() => { asha.find("Accept")?.click(); priya.find("Accept")?.click(); });
    await settled();
    const after = PLAN.replace("cheese", "cheese and plums");
    expect([team.net.text("n_a"), asha.text.value, priya.text.value, ben.text.value]).toEqual([after, after, after, after]);
    expect(states()).toHaveLength(1);
    expect(states()[0]).toMatchObject({ how: "accepted", by: { name: "Asha" } });
    expect(stage.toastError).toHaveBeenCalledTimes(1);
    expect(stage.toastError).toHaveBeenCalledWith("Asha accepted this already.");
    expect(ben.told).toHaveLength(1);
  });

  it("words that changed since are said to have changed, and it stays open", async () => {
    const { asha, priya } = await two();
    await suggest(asha, "the red balloon", "the blue kite");
    await look(priya);
    // Priya types in them and presses at once, before the pause at which the panel looks again.
    await priya.do(() => { priya.text.value = priya.text.value.replace("red balloon", "red paper balloon"); priya.text.dispatchEvent(new Event("input", { bubbles: true })); priya.find("Accept")?.click(); });
    await typed();
    expect(stage.toastError).toHaveBeenCalledWith("These words have changed in the note, so this can't be accepted as it is.");
    await settled();
    expect(team.net.text("n_a")).toBe(PLAN.replace("red balloon", "red paper balloon"));
    expect(states()).toEqual([]);
    expect(count(asha)).toBe("1 suggestion");
    expect(buttons(priya)).toEqual(["Reply", "Decline"]);
    expect(card(priya).textContent).toContain("so this can't be accepted as it is.");
  });

  it("words that change while the decision is on its way: nothing goes in, nobody is told, and it is open again", async () => {
    const { asha, priya } = await two();
    await suggest(asha, "the red balloon", "the blue kite");
    await look(priya);
    const off = priya.room(COMMENTS_ROOM).subscribe("change", () => { off(); priya.text.value = PLAN.replace("red balloon", "red paper balloon"); priya.text.dispatchEvent(new Event("input", { bubbles: true })); });
    await priya.press("Accept"); await typed();
    expect(team.net.text("n_a")).toBe(PLAN.replace("red balloon", "red paper balloon"));
    expect(states()).toEqual([expect.objectContaining({ resolved: false })]);
    expect(count(asha)).toBe("1 suggestion");
    expect(asha.told).toEqual([]);
    expect(document.activeElement).toBe(card(priya).querySelector(".nc-head"));
  });

  it("taking the words out is a suggestion too, and is shown as one", async () => {
    const { asha, priya } = await two();
    await suggest(asha, "bread and cheese", "");
    await look(priya);
    expect(card(priya).querySelector(".nc-head .sr-only")?.textContent).toBe("Remove “bread and cheese”.");
    expect(card(priya).querySelector("ins")).toBeNull();
    await priya.press("Accept"); await settled();
    expect(team.net.text("n_a")).toBe(PLAN.replace("- bread and cheese\n", ""));
  });

  it("in Preview it is accepted as well", async () => {
    const { asha, priya } = await two();
    await suggest(asha, "Friday", "Monday");
    await look(priya); await priya.press("Preview");
    await priya.press("Accept"); await settled();
    expect(team.net.text("n_a")).toBe(PLAN.replace("Friday", "Monday"));
  });
});

describe("declining", () => {
  it("closes it with a reply, says who, and Reopen puts it back so it can be accepted", async () => {
    const { asha, priya } = await two();
    await suggest(asha, "the red balloon", "the blue kite");
    await look(priya);
    await priya.write("Your reply", "We have it already");
    await priya.press("Reply and decline");
    expect(team.net.text("n_a")).toBe(PLAN);
    expect(count(asha)).toBeNull();
    expect(panel(asha)?.textContent).toContain("Declined by Priya"); expect(panel(asha)?.textContent).toContain("We have it already");
    await asha.press("Reopen");
    expect(count(priya)).toBe("1 suggestion");
    await look(priya); await priya.press("Accept"); await settled();
    expect(team.net.text("n_a")).toBe(PLAN.replace("the red balloon", "the blue kite"));
  });

  it("whoever suggested it is told of each decision once, also when Notes is closed; nobody of their own", async () => {
    const asha = new Person(team, "Asha"), priya = new Person(team, "Priya");
    await asha.open(); await suggest(asha, "the red balloon", "the blue kite");
    await asha.do(() => { (asha.host.querySelector(".nc-head") as HTMLElement).focus(); });
    await priya.open(); await look(priya);
    await priya.write("Your reply", "We have it already, @"); await priya.write("Your reply", "", "Asha", " sorry");
    await priya.press("Reply and decline");
    expect(asha.told).toEqual(["comments on the note “Launch plan”"]);
    expect(team.inbox.bodies()[0]?.split("\n")[0]).toBe("On “the red balloon”: @{user:usr_asha} your suggestion was declined.");
    await priya.press("Resolved 1", panel(priya) ?? undefined); await look(priya);
    await priya.press("Reopen"); await priya.press("Accept"); await settled();
    expect(team.inbox.bodies().map((b) => b.split("\n")[0])).toEqual([expect.any(String), "On “the red balloon”: @{user:usr_asha} your suggestion was accepted."]);
    // Asha decides on one of her own.
    await suggest(asha, "Friday", "Monday"); await asha.press("Decline");
    expect(team.inbox.bodies()).toHaveLength(2);
  });
});

describe("the card, once somebody decided", () => {
  const listed = (p: Person) => [...(panel(p)?.querySelectorAll(".nc-list .nc-head") ?? [])].map((h) => h.querySelector(".nc-more")?.textContent ?? "");
  const lists = (p: Person) => [...(panel(p)?.querySelectorAll<HTMLElement>(".nc-body button") ?? [])].filter((b) => /^(Open|Resolved) \d+$/.test(b.textContent ?? "")).map((b) => `${b.textContent}${b.getAttribute("aria-pressed") === "true" || b.getAttribute("aria-checked") === "true" || b.getAttribute("aria-selected") === "true" ? " (shown)" : ""}`);

  it("whoever decides stays with the open ones, and the closed cards say how each ended", async () => {
    const { asha, priya } = await two();
    team.beside(COMMENTS_ROOM).clock = Date.now();
    await suggest(asha, "the red balloon", "the blue kite"); await suggest(asha, "Friday", "Monday"); await suggest(asha, "bread and cheese", "plums");
    await priya.press("3 suggestions");
    const first = async () => priya.do(() => panel(priya)?.querySelector<HTMLElement>(".nc-list .nc-head")?.click());
    await first(); await priya.press("Decline"); await settled();
    expect(lists(priya)).toEqual(["Open 2 (shown)", "Resolved 1"]);
    await first(); await priya.press("Accept"); await settled();
    expect(lists(priya)).toEqual(["Open 1 (shown)", "Resolved 2"]);
    await priya.press("Resolved 2", panel(priya) ?? undefined);
    expect(listed(priya)).toEqual(["Declined", "Accepted"]);
    await first();
    expect(card(priya).textContent).toContain("Declined by you, just now");
    // To the others it has a name.
    await asha.press("Resolved 2", panel(asha) ?? undefined); await asha.do(() => panel(asha)?.querySelector<HTMLElement>(".nc-list .nc-head")?.click());
    expect(card(asha).textContent).toContain("Declined by Priya, just now");
  });

  it("Reply, Decline and Accept are on one row, and typing changes neither their words nor their place", async () => {
    const { asha, priya } = await two();
    await suggest(asha, "the red balloon", "the blue kite");
    await look(priya);
    const row = () => [...card(priya).querySelectorAll(".nc-acts")].map((r) => [...r.querySelectorAll("button")].map((b) => b.textContent));
    const was = row();
    expect(was).toEqual([["Reply", "Decline", "Accept"]]);
    await priya.write("Your reply", "Lovely");
    expect(row()).toEqual(was);
    // What a press does then is said in its name.
    expect(buttons(priya)).toEqual(["Reply", "Reply and decline", "Reply and accept"]);
    expect(card(priya).querySelector("textarea")?.placeholder).toContain("say why with Accept or Decline");
  });
});

describe("who may do what", () => {
  it("a viewer sees it and is offered neither to suggest nor to decide", async () => {
    const { asha, priya } = await two("viewer");
    await suggest(asha, "the red balloon", "the blue kite", "It is lost");
    await look(priya);
    expect(card(priya).textContent).toContain("It is lost");
    expect(buttons(priya)).toEqual([]);
    await showWords(priya.host);
    await priya.select("bread and cheese"); await tick(260);
    expect(document.querySelector(".nc-bubble")).toBeNull();
  });

  it("its writer can change the reason, or take it away, and the suggestion stays as it is", async () => {
    const { asha, priya } = await two();
    await suggest(asha, "the red balloon", "the blue kite", "It is lots");
    await look(priya);
    expect(priya.find("Edit your reason")).toBeUndefined();
    await asha.press("Edit your reason");
    await asha.write("Your reason", "It is lost"); await asha.press("Save");
    expect(card(priya).textContent).toContain("It is lost");
    await asha.press("Edit your reason");
    await asha.write("Your reason", ""); await asha.press("Save");
    expect(card(priya).textContent).not.toContain("It is lost");
    expect(card(priya).textContent).not.toContain(ONLY_SUGGESTED);
    await priya.press("Accept"); await settled();
    expect(team.net.text("n_a")).toBe(PLAN.replace("the red balloon", "the blue kite"));
  });

  it("offline nothing is decided: the words stay out of the note", async () => {
    const { asha, priya } = await two();
    await suggest(asha, "the red balloon", "the blue kite");
    await look(priya);
    await act(async () => priya.room(COMMENTS_ROOM).setStatus("offline"));
    await priya.press("Accept"); await priya.press("Decline"); await settled();
    expect(stage.toastError).toHaveBeenCalledWith("You are offline. Accept or decline this when you are back.");
    expect(priya.text.value).toBe(PLAN); expect(states()).toEqual([]);
  });

  it("a comment turns into a suggestion about the same words, and words that are there twice alike are not taken", async () => {
    const { asha } = await two();
    await asha.select("the red balloon");
    await asha.key(asha.text, "N", { code: "KeyN", altKey: true, shiftKey: true });
    await asha.press("Suggest a change", panel(asha) ?? undefined);
    expect(field(asha, "New wording").value).toBe("the red balloon");
    // Its words go meanwhile: it cannot be sent, and what was written stays.
    await type(asha, field(asha, "New wording"), "the blue kite");
    await act(async () => team.net.teammate("n_a", (t) => t.replace("red balloon", "drum"))); await settled();
    expect((asha.find("Send suggestion") as HTMLButtonElement).disabled).toBe(true);
    expect(panel(asha)?.textContent).toContain("Choose them again");
    await asha.select("the drum"); await tick(260);
    await asha.press("Suggest a change", document.querySelector(".nc-bubble") ?? undefined);
    expect(field(asha, "New wording").value).toBe("the blue kite");
    await asha.press("Send suggestion");
    expect([...team.beside(COMMENTS_ROOM).entries.values()].map((e) => (e.value as ThreadValue).suggest)).toEqual(["the blue kite"]);
  });

  it("its words are marked apart from those of a comment", async () => {
    const painted = new Map<string, Range[]>();
    vi.stubGlobal("Highlight", class { ranges: Range[]; constructor(...r: Range[]) { this.ranges = r; } });
    vi.stubGlobal("CSS", { ...globalThis.CSS, escape: (s: string) => s, highlights: { set: (k: string, h: { ranges: Range[] }) => painted.set(k, h.ranges), delete: (k: string) => painted.delete(k) } });
    const asha = new Person(team, "Asha");
    await asha.open(); await suggest(asha, "the red balloon", "the blue kite");
    await asha.press("Close comments");
    expect(painted.get("note-suggest")?.map(String)).toEqual(["the red balloon"]);
    expect(painted.get("note-comment")).toBeUndefined();
    expect(asha.host.querySelectorAll(".find-layer")).toHaveLength(1);
  });
});

it("a note taken from the team while it is accepted keeps what was decided out", async () => {
  const { asha, priya } = await two();
  await suggest(asha, "the red balloon", "the blue kite");
  await look(priya);
  const sam = team.net.device(noteScope("member", "Sam")), room = await createCollabRoom<Note>(sam.host, "notes", { presenceMs: 0 });
  team.ends.push(() => room.close());
  await act(async () => { await room.remove("n_a"); }); await tick(400);
  expect(panel(priya)).toBeNull();
  expect(states()).toEqual([]);
});
