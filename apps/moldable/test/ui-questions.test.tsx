// @vitest-environment happy-dom
// A question on a shared page: Sam's screen here, and Kim's rooms beside it over the same portals.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRole } from "@mini/types";
import { newPage, newSnippet } from "../src/core/notebook";
import { questionSource, readQuestion, withAnswer, type Answer } from "../src/core/questions";
import { Session } from "../src/core/session";
import { partKey } from "../src/core/teamPages";
import { savePage } from "../src/pages";
import type { TeamAccess } from "../src/services";
import { openTeamBook, type TeamBook } from "../src/teamBook";
import { openTeamPins, type TeamPins } from "../src/teamPins";
import { openTeamValue } from "../src/teamValue";
import { openTeamViews } from "../src/teamViews";
import { Notebook } from "../src/ui/Notebook";
import { makeProps } from "./surface-fixtures";
import { device, miniItems, portal, teamScope } from "./teamNet";
import { click, menuItem, mount, must, settle } from "./ui-helpers";

const BUDGET = questionSource({ ask: "Budget for May", name: "budget", kind: "number", choices: [] });
let pages: ReturnType<typeof portal>, net: ReturnType<typeof portal>, kim: TeamBook, hers: TeamPins, current: ReturnType<typeof mount> | undefined, id = "", items: ReturnType<typeof miniItems>;
beforeEach(async () => {
  pages = portal(); net = portal(); items = miniItems();
  kim = await openTeamBook(device(teamScope("member", "Kim"), pages));
  hers = await openTeamPins(device(teamScope("member", "Kim"), net));
  id = await kim.share({ title: "Plan", snippets: [newSnippet("text", BUDGET), newSnippet("script", "budget * 2")] });
});
afterEach(async () => { current?.unmount(); current = undefined; hers.close(); await kim.close(); });

async function open(role: CollabRole = "member") {
  const dev = device(teamScope(role, "Sam"), pages), pinDev = device(teamScope(role, "Sam"), net);
  const team: TeamAccess = {
    where: () => ({ key: dev.scope().key, name: dev.scope().label.workspace }), onWhere: (f) => dev.onScope(f), items,
    open: () => openTeamBook(dev, { did: items.did }), openViews: () => openTeamViews(dev), openPins: () => openTeamPins(pinDev), openValue: (key) => openTeamValue(pinDev, key), session: () => new Session(),
  };
  const t = makeProps({ team });
  await savePage(t.store, { ...newPage("Diary"), snippets: [newSnippet("script", "1")] });
  current = mount(<Notebook {...t.props} />);
  await settle();
  await click(current.byText('[role="option"]', "Plan"));
  await settle();
  return { ...current, store: t.store };
}
const button = (want: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === want);
const press = async (want: string, from?: ParentNode) => { await click(must(button(want, from), want)); await settle(); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const type = async (el: Element | null | undefined, value: string) => { const f = must(el as HTMLInputElement | null, "a field"); await act(async () => { f.value = value; f.dispatchEvent(new Event(f.tagName === "SELECT" ? "change" : "input", { bubbles: true })); }); };
const ask = (i = 0) => must(must(current).qa(".sf-ask")[i], "a question");
const field = (i = 0) => ask(i).querySelector<HTMLInputElement>("input, select");
const result = () => must(current).q(".sf-result")?.textContent;
const part = (i = 0) => must(must(kim.page(id)).snippets[i], "a snippet");
const kimAnswers = async (a: Answer | undefined) => { const s = part(); const said = await kim.answer(id, s.id, withAnswer(s.source, a), s.source); await settle(); return said; };
const kept = () => readQuestion(part().source)?.answer;

const change = async () => { await click(must(must(current).qa(".sf-snip")[0]).querySelector<HTMLElement>('button[aria-label="More"]')); await settle(); await click(menuItem("Change the question…")); await settle(); };
const pick = async (want: string) => { await click(must([...must(dialog()).querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === want))); await settle(); };

describe("a question on a shared page", () => {
  it("is asked in a dialog that sends nothing before the press, and refuses a name that means something here", async () => {
    const ui = await open();
    await click(ui.byText("button", "Add snippet")); await click(menuItem("Question for the team")); await settle();
    const was = pages.entries.size, d = must(dialog());
    expect(button("Add the question", d)?.disabled).toBe(true);
    const [words, name] = d.querySelectorAll<HTMLInputElement>("input");
    await type(words, "Which size?");
    expect(name?.value).toBe("whichSize");
    for (const [bad, why] of [["budget", "Another question here is called “budget” too."], ["constructor", "Scripts cannot use “constructor” as a name."], ["table", "Scripts already have something called “table”."]] as const) {
      await type(name, bad);
      expect(d.textContent).toContain(why);
      expect(button("Add the question", d)?.disabled).toBe(true);
    }
    await type(name, "size");
    await click(must([...d.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "One of a few"))); await settle();
    expect(button("Add the question", d)?.disabled).toBe(true);
    await type(d.querySelector("textarea"), "Small\nLarge\nSmall\n");
    expect(pages.entries.size).toBe(was);
    await press("Add the question", d);
    expect(dialog()).toBeNull();
    expect(part(2)).toMatchObject({ kind: "text", source: "```moldscript question\nask: Which size?\nname: size\nkind: choice\nchoice: Small\nchoice: Large\n```" });
    expect(document.activeElement).toBe(ui.qa(".sf-snip")[2]);
    expect(ask(1).textContent).toContain("Scripts read the answer as size.");
  });

  it("keeps the dialog and its words when the team does not take it", async () => {
    const ui = await open();
    await click(ui.byText("button", "Add snippet")); await click(menuItem("Question for the team")); await settle();
    await type(dialog()?.querySelector("input"), "Is it ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    await press("Add the question");
    expect(dialog()?.textContent).toContain("Something here looks like a secret, so it was not added.");
    await type(dialog()?.querySelector("input"), "Seats");
    pages.refuse(true);
    await press("Add the question");
    expect(dialog()?.textContent).toContain("Not saved.");
    expect(dialog()?.querySelector("input")?.value).toBe("Seats");
    pages.refuse(false);
  });

  it("is answered by anyone who may write, and each run uses the answer there is", async () => {
    const ui = await open();
    expect(ask().textContent).toBe("Budget for MayScripts read the answer as budget.");
    await press("Run", must(ui.qa(".sf-snip")[1]));
    expect(result()).toContain("“Budget for May” has no answer yet, so this ran without it.");
    expect(button("Save the answer")).toBeUndefined();
    await type(field(), "lots"); await press("Save the answer");
    expect(ask().textContent).toContain("This question asks for a number, like 1200 or 3.5.");
    expect(field()?.value).toBe("lots");
    expect(kept()).toBeUndefined();
    await type(field(), "1,200"); await press("Save the answer");
    expect(kept()).toBe(1200);
    expect(field()?.value).toBe("1200");
    expect(ask().textContent).toContain("Last changed by you, ");
    expect(kim.last(id, part().id)).toMatchObject({ by: "Sam", waiting: false });
    expect(items.did).toHaveBeenCalledWith("answered a question", { key: id, title: "Plan" });
    expect(JSON.stringify(items.did.mock.calls)).not.toMatch(/1200|Budget/);
    await press("Run page");
    expect(result()).toContain("2400");
    expect(button("Pin this result…")).toBeTruthy();
    // Kim changes it: said, and nothing runs by itself.
    await kimAnswers(1500);
    expect(field()?.value).toBe("1500");
    expect(ask().textContent).toContain("Last changed by Kim, ");
    expect(result()).toContain("Made with an older answer: “Budget for May” was 1,200 when this ran, and it is 1,500 now.");
    expect(result()).toContain("2400");
    expect(button("Pin this result…")).toBeUndefined();
    await press("Run page");
    expect(result()).toContain("3000");
    expect(result()).not.toContain("older answer");
  });

  it("keeps what a person types while a teammate answers, and tells the second of two", async () => {
    await open();
    await type(field(), "900");
    await kimAnswers(1500);
    expect(field()?.value).toBe("900");
    expect(ask().textContent).toContain("Kim changed the answer while you were writing. It is 1,500 now.");
    // Also while another page is looked at.
    await click(must(current).byText('[role="option"]', "Diary")); await settle();
    await click(must(current).byText('[role="option"]', "Plan")); await settle();
    expect(field()?.value).toBe("900");
    expect(ask().textContent).toContain("It is 1,500 now.");
    await press("Save the answer");
    expect(kept()).toBe(900);
    // At the very same moment: the room takes one, and the other person keeps their words in the field.
    const sam = must(current), s = part();
    await type(field(), "700");
    const both = kim.answer(id, s.id, withAnswer(s.source, 800), s.source);
    await click(button("Save the answer")); await both; await settle();
    expect(kept()).toBe(800);
    expect(field()?.value).toBe("700");
    expect(sam.q(".sf-ask")?.textContent).toMatch(/Kim (answered this first, so your answer, “700”, was not kept|changed the answer while you were writing)/);
  });

  it("is taken back with Undo, unless a teammate answered since", async () => {
    const ui = await open();
    await kimAnswers(10);
    await type(field(), "20"); await press("Save the answer");
    await press("Undo");
    expect(kept()).toBe(10);
    await type(field(), ""); await press("Save the answer");
    expect(kept()).toBeUndefined();
    await kimAnswers(30);
    await press("Undo");
    expect(kept()).toBe(30);
    expect(ui.host.textContent).toContain("Kim changed this snippet again, so nothing was put back.");
  });

  it("says that an answer waits, and gives it back in words when a teammate was first", async () => {
    const ui = await open();
    pages.offline("sam"); await settle();
    await type(field(), "20"); await press("Save the answer");
    expect(ui.host.textContent).toContain("Your answer is kept on this device. Your team gets it when you are online again.");
    expect(ask().textContent).toContain("Last changed by you, waiting for a connection.");
    expect(items.did).not.toHaveBeenCalled();
    await kimAnswers(30);
    pages.online("sam"); await settle();
    expect(kept()).toBe(30);
    expect(field()?.value).toBe("30");
    expect(must(ui.qa(".sf-snip")[0]).textContent).toContain("Kim answered this first, so your answer, “20”, was not kept.");
    expect(ui.store.data.size).toBeGreaterThan(0);
    expect([...ui.store.data.keys()].filter((k) => k.startsWith("page:"))).toHaveLength(1);
  });

  it("is only read by a person who may only look, whose own runs use it all the same", async () => {
    await kimAnswers(1500);
    const ui = await open("viewer");
    expect(field()).toBeNull();
    expect(ask().textContent).toMatch(/^Budget for May1,500Last changed by Kim, .*Scripts read the answer as budget\.$/);
    expect(ui.byText("button", "Add snippet")).toBeUndefined();
    await press("Run page");
    expect(result()).toContain("3000");
  });

  it("says what is wrong with what came from elsewhere, and gives scripts nothing of it", async () => {
    const at = must(pages.live()[partKey(id, part().id)]);
    const plant = async (over: Record<string, unknown>) => { await act(async () => { pages.plant(partKey(id, part().id), { ...at, ...over }); }); await settle(); };
    await open();
    await plant({ source: `${BUDGET.replace("```moldscript question", "```moldscript question\nanswer: lots")}` });
    expect(ask().textContent).toContain("“lots” is not a number, so it does not count as an answer.");
    await plant({ source: BUDGET.replace("name: budget", "name: __proto__"), who: { id: "usr_kim", name: "Kim" } });
    expect(ask().textContent).toContain("Scripts do not get this answer. Scripts cannot use “__proto__” as a name.");
    // The name in it counts only for the person who wrote it, by the room's word.
    await plant({ source: withAnswer(BUDGET, 1), who: { id: "usr_kim", name: "Kim" } });
    expect(ask().textContent).toContain("Last changed by Someone");
    await plant({ source: withAnswer(BUDGET, 1), who: { id: "usr_mallory", name: "You" } });
    expect(ask().textContent).toContain("Last changed by A teammate");
    const s = part(1);
    kim.write(id, s.id, "const budget = 1"); await kim.flush(); await settle();
    expect(ask().textContent).toContain("A script here makes its own “budget”.");
  });

  it("goes along in a person's own copy, which answers for itself", async () => {
    await kimAnswers(1500);
    const ui = await open();
    await click(ui.q('.sf-toolbar button[aria-label="More"]')); await click(menuItem("Keep my own copy")); await settle();
    expect(ui.host.textContent).not.toContain("Shared by");
    expect(field()?.value).toBe("1500");
    expect(ask().textContent).toBe("Budget for MayScripts read the answer as budget.");
    await type(field(), "7"); await press("Save the answer");
    await press("Run page");
    expect(result()).toContain("14");
    expect(kept()).toBe(1500);
  });

  it("is changed in the same dialog, which says what that does to the answer and to scripts, and undone", async () => {
    await kimAnswers(1500);
    const ui = await open(), was = part().source;
    await change();
    const d = must(dialog()), inputs = () => [...d.querySelectorAll<HTMLInputElement>("input")];
    expect(d.textContent).toContain("Change the question");
    expect(inputs().map((x) => x.value)).toEqual(["Budget for May", "budget"]);
    expect(button("Save the question", d)?.disabled).toBe(true);
    // Its own name is no other question's, and the name does not follow the words any more.
    await type(inputs()[0], "Budget for June");
    expect(inputs()[1]?.value).toBe("budget");
    expect(d.textContent).not.toMatch(/Saving (takes|does)/);
    await type(inputs()[1], "june");
    expect(d.textContent).toContain("1 snippet on this page reads the answer as budget. Saving does not change it, so write june there afterwards.");
    await pick("One of a few"); await type(d.querySelector("textarea"), "Low\nHigh");
    expect(d.textContent).toContain("The answer there now, 1,500, does not fit this question any more. Saving takes it off.");
    expect(part().source).toBe(was);
    await press("Save the question", d);
    expect(dialog()).toBeNull();
    expect(part().source).toBe("```moldscript question\nask: Budget for June\nname: june\nkind: choice\nchoice: Low\nchoice: High\n```");
    expect(must(kim.page(id)).snippets[1]?.source).toBe("budget * 2");
    expect(ui.q(".sf-snip")?.contains(document.activeElement)).toBe(true);
    expect(items.did).toHaveBeenCalledWith("changed a question", { key: id, title: "Plan" });
    expect(kim.last(id, part().id)).toMatchObject({ by: "Sam" });
    expect(ui.host.textContent).toContain("Changed the question.");
    await press("Undo");
    expect(part().source).toBe(was);
  });

  it("keeps an answer that still fits, and lines it does not know", async () => {
    const at = must(pages.live()[partKey(id, part().id)]);
    pages.plant(partKey(id, part().id), { ...at, source: withAnswer(BUDGET.replace("kind: number", "kind: number\nunit: EUR"), 5) });
    await open(); await change();
    await pick("A short text");
    expect(dialog()?.textContent).not.toContain("Saving takes it off");
    await press("Save the question");
    expect(part().source).toContain("kind: text\nunit: EUR\nanswer: 5\n```");
    expect(kept()).toBe("5");
  });

  it("tells the second of two who changed it, who keeps their words and may save them over what is there now", async () => {
    await open(); await change();
    await type(dialog()?.querySelector("input"), "Budget for June");
    await kimAnswers(1500);
    await press("Save the question");
    expect(readQuestion(part().source)).toMatchObject({ ask: "Budget for May", answer: 1500 });
    expect(dialog()?.textContent).toContain("Kim changed or answered this question first, so your change was not saved. It is now “Budget for May”, a number, called “budget” in scripts, and the answer is 1,500.");
    expect(dialog()?.querySelector("input")?.value).toBe("Budget for June");
    // Kim changes it as well: what Sam did not touch follows, so that saving does not take it away.
    const s = part();
    expect(await kim.change(id, s.id, s.source.replace("kind: number", "kind: text").replace("May", "April"), s.source)).toBeNull(); await settle();
    await press("Save the question");
    expect(dialog()?.textContent).toContain("It is now “Budget for April”, a short text");
    await press("Save the question");
    expect(dialog()).toBeNull();
    expect(readQuestion(part().source)).toMatchObject({ ask: "Budget for June", kind: "text", answer: "1500" });
  });

  it("lets one of two through at the same moment", async () => {
    await open(); await change();
    await type(dialog()?.querySelector("input"), "Sam’s words");
    const s = part(), hers = kim.change(id, s.id, s.source.replace("Budget for May", "Kim’s words"), s.source);
    await click(button("Save the question"));
    expect(await hers).toBeNull(); await settle();
    expect(readQuestion(part().source)?.ask).toBe("Kim’s words");
    expect(dialog()?.textContent).toContain("Kim changed or answered this question first");
    expect(dialog()?.querySelector("input")?.value).toBe("Sam’s words");
  });

  it("says so when it was deleted while the dialog was open, or the team does not take it", async () => {
    await open(); await change();
    await type(dialog()?.querySelector("input"), "Budget for June");
    pages.refuse(true); await press("Save the question");
    expect(dialog()?.textContent).toContain("Not saved.");
    pages.refuse(false);
    kim.removePart(id, part().id); await settle();
    await press("Save the question");
    expect(dialog()?.textContent).toContain("This question was deleted meanwhile, so your change was not saved.");
    expect(dialog()?.querySelector("input")?.value).toBe("Budget for June");
    expect(must(kim.page(id)).snippets).toHaveLength(1);
    await type(dialog()?.querySelector("input"), "Is it ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    await press("Save the question");
    expect(dialog()?.textContent).toContain("Something here looks like a secret, so it was not saved.");
  });

  it("waits for a connection, and gives the words back when a teammate was first", async () => {
    const ui = await open();
    pages.offline("sam"); await settle();
    await change(); await type(dialog()?.querySelector("input"), "Budget for June");
    expect(dialog()?.textContent).toContain("You are offline.");
    await press("Save the question");
    expect(ui.host.textContent).toContain("Your change is kept on this device. Your team gets it when you are online again.");
    await kimAnswers(30);
    pages.online("sam"); await settle();
    expect(readQuestion(part().source)).toMatchObject({ ask: "Budget for May", answer: 30 });
    expect(must(ui.qa(".sf-snip")[0]).textContent).toContain("Kim changed or answered this question first, so your change was not saved. You had written “Budget for June”, a number, called “budget” in scripts.");
    expect([...ui.store.data.keys()].filter((k) => k.startsWith("page:"))).toHaveLength(1);
  });

  it("says so when a teammate deleted it while the change waited for a connection", async () => {
    const ui = await open();
    pages.offline("sam"); await settle();
    await change(); await type(dialog()?.querySelector("input"), "Budget for June"); await press("Save the question");
    kim.removePart(id, part().id); await settle();
    pages.online("sam"); await settle();
    expect(must(kim.page(id)).snippets).toHaveLength(1);
    expect(ui.host.textContent).toContain("This question was deleted meanwhile, so your change was not saved. You had written “Budget for June”, a number, called “budget” in scripts.");
  });

  it("is not changed by a person who may only look, and is in one's own copy", async () => {
    let ui = await open("viewer");
    expect(must(ui.qa(".sf-snip")[0]).querySelector('button[aria-label="More"]')).toBeNull();
    ui.unmount();
    ui = await open();
    await click(ui.q('.sf-toolbar button[aria-label="More"]')); await click(menuItem("Keep my own copy")); await settle();
    await change();
    expect(dialog()?.textContent).not.toContain("Everyone in");
    await type(dialog()?.querySelector("input"), "My budget"); await press("Save the question");
    expect(dialog()).toBeNull();
    expect(ask().textContent).toContain("My budget");
    expect(readQuestion(part().source)?.ask).toBe("Budget for May");
  });

  it("marks a pin and a told run that were made with an older answer", async () => {
    await kimAnswers(10);
    const ui = await open();
    await press("Run page");
    await press("Share how it ran…"); await press("Share how it ran", must(dialog()));
    await press("Pin this result…");
    expect(dialog()?.textContent).toContain("Which answers on the page it was made with, to say when they change");
    await press("Pin the result");
    expect(ui.q(".sf-pins")?.textContent).not.toContain("older");
    expect(ui.q(".sf-ran")?.textContent).not.toContain("older");
    await kimAnswers(20);
    expect(ui.q(".sf-pins")?.textContent).toContain("made with an older answer");
    expect(ui.q(".sf-ran")?.textContent).toContain("for an older version");
    await kimAnswers(10);
    expect(ui.q(".sf-pins")?.textContent).not.toContain("older");
  });

  it("is deleted and put back whole, and has no copy beside it", async () => {
    await kimAnswers(10);
    const ui = await open();
    await click(must(ui.qa(".sf-snip")[0]).querySelector<HTMLElement>('button[aria-label="More"]')); await settle();
    expect(menuItem("Duplicate")).toBeUndefined();
    await click(menuItem("Delete question")); await settle();
    expect(must(kim.page(id)).snippets).toHaveLength(1);
    await press("Undo");
    expect(kept()).toBe(10);
  });
});

it("nothing of it is offered on a page of the person's own", async () => {
  const t = makeProps({});
  await savePage(t.store, newPage("Diary"));
  current = mount(<Notebook {...t.props} />);
  await settle();
  await click(current.byText("button", "Add snippet")); await settle();
  expect(menuItem("Script")).toBeTruthy();
  expect(menuItem("Question")).toBeUndefined();
  vi.restoreAllMocks();
});
