// @vitest-environment happy-dom
// Two people and one who may only look, with a real Portal and a real Mini each: what one puts on the shared list, the
// shared week or among the shared dishes, and what the other pages then say. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { TeamAnswer } from "../src/teamGlance";

const APP = "dev.mini.cookbook";

/** Cookbook's own page, on this person's `mini`. Every page has its own copy of the app. */
async function openCookbook(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }] = await Promise.all([import("../src/App"), import("preact")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  const control = (name: string) => [...root.querySelectorAll<HTMLElement>("button, input")].find((b) => (b.getAttribute("aria-label") ?? (b as HTMLInputElement).labels?.[0]?.textContent ?? b.textContent ?? "").trim().startsWith(name) && !(b as HTMLButtonElement).disabled);
  const press = async (name: string) => { (await until(`the control ${name}`, () => control(name))).click(); };
  const add = async (words: string) => {
    const field = (await until("the field", () => control("Add something to buy"))) as HTMLInputElement;
    field.value = words;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    // The page keeps what was typed in its state before the form is sent.
    await new Promise((r) => setTimeout(r, 50));
    field.form?.requestSubmit();
  };
  return { root, control, press, add, says: (words: string) => until(words, () => root.textContent?.includes(words)), close: () => { render(null, root); root.remove(); } };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("one shopping list, two people in the shop", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); const page = await openCookbook(mini); await page.press("Shopping"); await page.press("Studio"); return { mini, ...page }; };
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");
    await vic.says("Nothing is on it yet.");

    await asha.add("2 onions");
    await ben.says("Onions");
    await ben.add("3 onions");
    for (const p of [asha, ben, vic]) await p.says("Onions5");
    await ben.add("milk");
    await asha.says("Milk");
    expect(vic.control("Add something to buy")).toBeUndefined();

    // "I go shopping today", says Ben. The others see it, and Vic can only look.
    await ben.press("More");
    (await until("the way to say it", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Say when you go shopping")))).click();
    (await until("the way to save it", () => [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((e) => e.textContent === "Save"))).click();
    await ben.says("You go shopping today");
    await asha.says("Ben goes shopping today"); await vic.says("Ben goes shopping today");
    await ben.press("I’m back");
    await until("nobody goes", () => ![asha, ben, vic].some((p) => p.root.textContent?.includes("shopping today")));

    // Ben says so: the milk is Ben's to get. Asha sees it, and Vic is offered nothing.
    await ben.press("What Milk is for, and changes"); await ben.press("I’ll get it");
    await ben.says("You get it"); await asha.says("Ben gets it"); await vic.says("Ben gets it");
    await vic.press("What Milk is for, and changes");
    expect(vic.control("I’ll get it instead")).toBeUndefined();

    // Each ticks something else in the same moment: both count, and each sees who got what.
    await Promise.all([asha.press("Onion"), ben.press("Milk")]);
    await vic.says("Asha got it");
    await vic.says("Ben got it");
    await ben.says("You got it");
    await asha.says("Nothing to buy");

    await asha.press("Clear ticked");
    await vic.says("Nothing is on it yet.");
    expect(vic.control("Buy something again")).toBeUndefined();

    // What was bought is offered again: Ben puts the milk back, and it is no longer offered to Asha.
    await ben.press("Buy something again");
    const row = (name: string) => until(name, () => [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] li input')].find((i) => i.closest("li")?.textContent?.startsWith(name)));
    await row("Onion"); (await row("Milk")).click();
    (await until("the way to add it", () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Add 1 thing"))).click();
    await asha.says("Milk"); await vic.says("Milk");
    const room = await vic.mini.collab.room("shopping", { presenceMs: 0 });
    expect(room.entries().map((e) => e.id.split(":")[0]).sort()).toEqual(["b", "b", "l"]);
    room.close();
    for (const p of [asha, ben, vic]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("one week of dinners, and who cooks", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    await t.of("Asha").action("cookbook.dish.add.v1", { name: "Dal", serves: 4, ingredients: ["200 g lentils", "2 onions"], steps: ["Cook the lentils."], notes: "Mum's way" });
    const open = async (who: string) => { const mini = await t.of(who).mini(APP), page = await openCookbook(mini); await page.press("This week"); await page.press("Studio"); return { mini, ...page }; };
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");
    await vic.says("You can look at this week but not change it.");

    await asha.press("Plan something for today");
    (await until("the dish", () => [...document.querySelectorAll<HTMLElement>("[role=option]")].find((e) => e.textContent?.includes("Dal")))).click();
    (await until("the way to add it", () => [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((e) => e.textContent === "Add to plan"))).click();
    await ben.press("I’ll cook Dal");
    await asha.says("Ben cooks"); await vic.says("Ben cooks"); await ben.says("You cook");
    expect(vic.control("I’ll cook")).toBeUndefined();
    await asha.press("I’m in for Dal");
    await ben.says("Asha is in"); await vic.says("Asha is in"); await asha.says("You are in");
    expect(vic.control("I’m in")).toBeUndefined(); expect(ben.control("I’m in")).toBeUndefined();

    // Ben has the whole dish without having it among his own, and none of what Asha wrote for herself.
    await ben.press("Dal");
    await ben.says("Cook the lentils."); await ben.says("200 g lentils");
    expect(ben.root.textContent).not.toContain("Mum");
    await ben.press("The shared week");

    // Asha takes it off and thinks better of it: Ben still cooks.
    await asha.press("More for Dal");
    (await until("the way off", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Take off the plan")))).click();
    await until("Ben's page without it", () => !ben.control("More for Dal"));
    await asha.says("Took Dal off today.");
    await asha.press("Undo");
    await until("Ben's page with it again", () => ben.control("More for Dal"));
    expect(ben.root.querySelector(".meal-cooks")?.textContent).toContain("You cook"); await ben.says("Asha is in");

    // Ben says when it is ready, and nobody has to ask him.
    await ben.press("More for Dal");
    (await until("the way to say when", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Say when it is ready")))).click();
    (await until("half past seven", () => [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((e) => e.textContent?.startsWith("7:30")))).click();
    await until("the time in the field", () => document.querySelector<HTMLInputElement>("[role=dialog] input")?.value === "19:30");
    [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((e) => e.textContent === "Save")?.click();
    await asha.says("Ben cooks, ready about 7:30"); await vic.says("Ben cooks, ready about 7:30"); await until("the time dialog to close", () => !document.querySelector("[role=dialog]"));

    // Asha brings guests, so more come than it is for. Ben makes enough with one press, and a viewer is not asked to.
    await asha.press("More for Dal");
    (await until("the way to bring guests", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Bring guests")))).click();
    const guests = await until("how many guests", () => document.querySelector<HTMLInputElement>("[role=dialog] input"));
    guests.value = "4"; guests.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await until("the number in the field", () => guests.value === "4");
    [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((e) => e.textContent === "Save")?.click();
    await ben.says("6 people are in, and it is for 4"); await vic.says("6 people are in, and it is for 4");
    expect(vic.control("Make Dal for 6")).toBeUndefined(); expect(asha.control("Make Dal for 6")).toBeUndefined();
    await ben.press("Make Dal for 6");
    await until("Asha's page with enough", () => !asha.root.textContent?.includes("and it is for")); expect(asha.root.textContent).toContain("for 6");

    // Asha brings something, and everyone reads what.
    await asha.press("More for Dal");
    (await until("the way to bring something", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Bring something")))).click();
    (await until("a salad to press", () => [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((e) => e.textContent === "Salad"))).click();
    await until("salad written down", () => document.querySelector<HTMLInputElement>("[role=dialog] input")?.value === "salad");
    [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((e) => e.textContent === "Save")?.click();
    await ben.says("Asha brings salad"); await vic.says("Asha brings salad"); await asha.says("You bring salad");
    await until("the dialog to close", () => !document.querySelector("[role=dialog]"));

    // Ben says what is left, and Asha has some of it.
    await ben.press("More for Dal");
    (await until("the way to say what is left", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Say what is left over")))).click();
    (await until("the way to save it", () => [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((e) => e.textContent === "Save"))).click();
    await vic.says("Dal from today: 1 portion left over"); await asha.says("1 portion left over");
    await asha.press("I’ll have some Dal"); await asha.says("you have what was left"); await until("Vic's page without it", () => !vic.root.textContent?.includes("left over"));

    // Asha says thanks, and Ben, who cooked, reads it.
    await asha.press("More for Dal");
    (await until("the way to say thanks", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Say thanks")))).click();
    await ben.says("Asha says thanks"); await vic.says("Asha says thanks"); await asha.says("You say thanks");

    // Asha says what they do not eat, and everyone who looks at that dinner reads it.
    await asha.press("More");
    (await until("what people do not eat", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("What people do not eat")))).click();
    const field = await until("where to write it", () => document.querySelector<HTMLInputElement>("[role=dialog] input"));
    field.value = "onions, dairy"; field.dispatchEvent(new Event("input", { bubbles: true }));
    await until("the page to have read it", () => ![...document.querySelectorAll("[role=dialog] button")].some((e) => e.textContent === "Dairy"));
    [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((e) => e.textContent === "Save")?.click();
    await ben.says("Asha does not eat onions"); await vic.says("Asha does not eat onions"); await asha.says("You do not eat onions");

    // What it needs goes on the shared list, once, and the mark on the dinner shows everywhere.
    await ben.press("Add this week to shopping");
    (await until("the way to add it", () => [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((e) => e.textContent === "Add 1 dish" && !e.disabled))).click();
    await asha.says("Added to shopping"); await vic.says("Added to shopping");
    await asha.press("Shopping"); await asha.says("Lentils"); await asha.says("Onion");
    await until("Ben's own word on it", () => ben.control("Show list"));
    await ben.press("Undo");
    await until("the list empty again", () => !asha.root.textContent?.includes("Lentils"));

    // Ben plans it again for next week, with its dish. Who cooks is asked again.
    await ben.press("More");
    (await until("the way to plan it again", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Plan these again")))).click();
    (await until("the way to plan one", () => [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((e) => e.textContent === "Plan 1 dinner" && !e.disabled))).click();
    await until("next week at Ben's", () => ben.control("I’ll cook Dal"));
    await vic.press("Seven days later"); await until("the dinner at Vic's", () => vic.control("More for Dal")); expect(vic.root.textContent).not.toContain("Ben cooks");
    await vic.press("Dal"); await vic.says("Cook the lentils.");
    for (const p of [asha, ben, vic]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("one cookbook, and who would like what", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    await t.of("Asha").action("cookbook.dish.add.v1", { name: "Dal", serves: 4, ingredients: ["200 g lentils"], steps: ["Cook the lentils."], notes: "Mum's way" });
    await t.of("Asha").action("cookbook.dish.add.v1", { name: "Soup", serves: 2 });
    const open = async (who: string) => { const mini = await t.of(who).mini(APP), page = await openCookbook(mini); await page.press("Studio"); return { mini, ...page }; };
    const inDialog = async (name: string) => { (await until(name, () => [...document.querySelectorAll<HTMLElement>("[role=dialog] :is(button, input)")].find((e) => ((e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").startsWith(name) && !(e as HTMLButtonElement).disabled))).click(); };
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");
    await vic.says("Nothing is in it yet.");

    await asha.press("Share your dishes"); await inDialog("Dal"); await inDialog("Share 1 dish");
    await ben.says("From Asha"); await vic.says("From Asha"); await asha.says("From you");
    expect(ben.root.textContent).not.toContain("Soup");

    // Both would like it, in the same moment, and everyone sees both.
    await Promise.all([ben.press("I’d like Dal"), asha.press("I’d like Dal")]);
    await until("both names", () => /(Asha and Ben|Ben and Asha) would like this/.test(vic.root.textContent ?? ""));
    expect(vic.control("I’d like Dal")).toBeUndefined();

    // Ben plans it from the shared dishes: the wishes are met everywhere, and it is on the shared week with its steps.
    await ben.press("Dal"); await ben.says("Cook the lentils."); expect(ben.root.textContent).not.toContain("Mum");
    await ben.press("Plan"); await inDialog("Add to plan");
    for (const p of [asha, vic]) await p.says("Planned for today");
    await asha.press("This week"); await asha.press("Dal"); await asha.says("Cook the lentils."); await asha.press("The shared week"); await asha.press("Dishes");

    // Where Cookbook is not open the same is told from the copy each has.
    const told = await until("what Asha is told", async () => { const a = (await t.of("Asha").action("cookbook.team.v1", {})) as TeamAnswer; return a.dinners.length > 0 && a; });
    expect(told).toMatchObject({ place: "Studio", dinners: [{ name: "Dal", when: "today", cooks: [] }], dishes: [{ name: "Dal", sharedBy: "You", ingredients: ["lentils"], wouldLikeIt: [], planned: "today" }], toBuy: [] });

    // Asha takes it off and thinks better of it. Meanwhile Ben's open page says that it is gone.
    await asha.press("More for Dal");
    (await until("the way off", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Take off the shared dishes")))).click();
    await ben.says("This is not among the shared dishes any more");
    await asha.says("Took Dal off the shared dishes.");
    await asha.press("Undo");
    await ben.says("Cook the lentils."); await vic.says("Planned for today");

    // Asha shares another one, and Ben fills the week with it: today has something already, so it goes on tomorrow.
    await asha.press("Share your dishes"); await inDialog("Soup"); await inDialog("Share 1 dish"); await vic.says("Soup");
    await ben.press("The shared dishes"); await ben.says("Soup"); await ben.press("This week"); await ben.press("More");
    (await until("the way to fill it", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Fill the empty days")))).click();
    await inDialog("Plan 1 dinner");
    await vic.says("Planned for tomorrow"); await asha.press("This week"); await until("both dinners at Asha's", () => asha.control("More for Soup") && asha.control("More for Dal"));
    for (const p of [asha, ben, vic]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a change or an Undo never takes away what somebody else did in the same moment", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP] });
  try {
    await t.of("Asha").action("cookbook.dish.add.v1", { name: "Dal", serves: 4, ingredients: ["200 g lentils"], steps: ["Cook the lentils."] });
    const open = async (who: string) => { const mini = await t.of(who).mini(APP), page = await openCookbook(mini); return { mini, ...page }; };
    const asha = await open("Asha"), ben = await open("Ben"), pages = [asha, ben];
    const inDialog = async (name: string) => { (await until(name, () => [...document.querySelectorAll<HTMLElement>("[role=dialog] :is(button, [role=option])")].find((e) => e.textContent?.startsWith(name) && !(e as HTMLButtonElement).disabled))).click(); };
    const item = async (name: string) => { (await until(name, () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes(name)))).click(); };
    const fill = async (label: string, value: string) => { const f = await until(label, () => [...document.querySelectorAll<HTMLInputElement>("[role=dialog] input")].find((i) => i.labels?.[0]?.textContent === label)); f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 50)); };
    const quiet = () => until("no dialog", () => !document.querySelector("[role=dialog]"));

    const week = async (p: typeof ben) => { await p.press("This week"); await until("the shared week", () => { const there = p.control("Plan something for today"); if (!there) p.control("Studio")?.click(); return there; }); };
    for (const p of pages) { await p.press("Shopping"); await p.press("Studio"); }
    await asha.add("leeks, limes"); await ben.says("Limes");
    for (const p of pages) await week(p);
    await asha.press("Plan something for today"); await inDialog("Dal"); await inDialog("Add to plan"); await quiet();
    await asha.press("Plan something for today"); await inDialog("Eating out"); await quiet(); await until("both at Ben's", () => ben.control("More for Dal") && ben.control("More for Eating out"));

    // Ben has no connection: he takes the leeks and the dal off, and the other one off and back on.
    await t.of("Ben").offline(); await ben.says("You are offline.");
    await ben.press("More for Dal"); await item("Take off the plan"); await until("Ben's week without the dal", () => !ben.control("More for Dal"));
    await ben.press("More for Eating out"); await item("Take off the plan"); await until("Ben's week without the other", () => !ben.control("More for Eating out"));
    // The dal's message stands there, with its own Undo, until this one has come.
    await ben.says("Took Eating out off today."); await ben.press("Undo"); await until("Ben's week with it again", () => ben.control("More for Eating out"));
    await ben.press("Shopping"); await ben.press("What Leeks is for, and changes"); await ben.press("Remove"); await until("Ben's list without them", () => !ben.control("Leeks"));
    // Meanwhile Asha makes the dal for six, and says how many leeks.
    await asha.press("More for Dal"); await item("Change servings"); await fill("For how many", "6"); await inDialog("Save"); await quiet(); await asha.says("for 6");
    await asha.press("Shopping"); await asha.press("What Leeks is for, and changes"); await asha.press("Change"); await fill("Amount", "3"); await inDialog("Save"); await quiet(); await asha.says("Leeks3");
    // Back online, Ben has it all as Asha left it.
    await t.of("Ben").online(); await ben.says("Leeks3"); await asha.says("Leeks3"); await until("Ben to be back", () => !ben.root.textContent?.includes("You are offline."));

    // Both tick the limes at once: one of them got them, and both pages say who.
    await Promise.all(pages.map((p) => p.press("Limes")));
    await until("who got them", () => { const [a, b] = pages.map((p) => /(You|Asha|Ben) got it/.exec(p.root.textContent ?? "")?.[1]); return (a === "You" && b === "Asha") || (a === "Ben" && b === "You"); });
    // Asha gets a thing that Ben has just added: his Undo leaves it with her.
    await ben.add("eggs"); await asha.press("Eggs"); await until("the eggs with Asha", () => /EggsAsha got it/.test(ben.root.textContent ?? "")); await ben.press("Undo");
    await ben.says("It was changed again since, so it was left as it is."); await asha.says("Eggs");

    for (const p of pages) await week(p);
    await ben.says("for 6"); await ben.press("Dal"); await ben.says("Cook the lentils."); await ben.press("The shared week");
    for (const p of pages) await until("the other one", () => p.control("More for Eating out"));

    // Asha cooks. Ben takes it off, Asha plans something else in the meantime, and Undo still brings back that she cooks.
    await asha.press("I’ll cook Dal"); await ben.says("Asha cooks");
    await ben.press("More for Dal"); await item("Take off the plan"); await until("Asha's week without it", () => !asha.control("More for Dal"));
    await asha.press("Plan something for tomorrow"); await inDialog("Leftovers"); await quiet(); await until("the leftovers at Ben's", () => ben.control("More for Leftovers"));
    await ben.press("Undo"); await asha.says("You cook"); await ben.says("Asha cooks");

    // Ben takes it off again, and Asha puts it back herself and moves it: Ben's Undo leaves it where she has it.
    const room = await asha.mini.collab.room<Record<string, unknown>>("dinners", { presenceMs: 0 }), dinner = await until("the dinner", () => room.entries().find((e) => e.id.startsWith("d:") && e.value.name === "Dal"));
    await ben.press("More for Dal"); await item("Take off the plan"); await until("Asha's room without it", () => !room.get(dinner.id));
    const tomorrow = room.entries().find((e) => e.value.name === "Leftovers")?.value.date; await room.update(dinner.id, { ...dinner.value, date: tomorrow }); await until("it at Ben's", () => ben.control("More for Dal"));
    await ben.press("Undo"); await ben.says("It was changed again since, so it was left as it is.");
    expect(room.get(dinner.id)?.value.date).toBe(tomorrow);
    room.close(); for (const p of pages) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 90_000);
