// @vitest-environment happy-dom
// Two people who fill a deck together and one who may only look, and then three in a live round, with a real Portal and a real Mini each: what each does in
// Flashcards, and what the others then have. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import type { Mini } from "@mini/sdk";
import type { PhonePad } from "@mini/types/phonePad";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { Actions } from "../src/worker";

const APP = "dev.mini.flashcards";

/** Flashcards's own page, on this person's `mini`. Every page has its own copy of the app. */
async function openCards(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }] = await Promise.all([import("../src/App"), import("preact")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  const nameOf = (b: Element) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
  const button = (name: string, scope: ParentNode = root) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => nameOf(b) === name) ?? [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => nameOf(b).startsWith(name));
  // A menu and a dialog are drawn on the document, and only one page has one open at a time here.
  const press = async (name: string, scope?: ParentNode) => (await until(`the button ${name}`, () => button(name, scope))).click();
  return {
    root, button, press, menu: (name: string) => press(name, document.body),
    confirm: async (name: string) => { const d = await until("the dialog", () => document.querySelector("[role=dialog]")); await press(name, d); await until("the dialog closed", () => !document.querySelector("[role=dialog]")).catch(() => { throw new Error(`It stays open: ${document.querySelector("[role=dialog]")?.textContent}`); }); },
    says: (words: string) => until(`“${words}”`, () => root.textContent?.replaceAll(" · , ", " · ").includes(words)).catch((e) => { throw new Error(`${(e as Error).message}\n${root.textContent}`); }),
    close: () => { render(null, root); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("fill a deck together in a team workspace, each with reviews of their own", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const act = <K extends keyof Actions & string>(who: string, action: K, input: Actions[K]["input"]) => t.of(who).action(action, input) as Promise<Actions[K]["output"]>;
    const cards = async (who: string) => (await act(who, "flashcards.deck.get.v1", { deck: "Spanish" })).cards;
    const has = (who: string, words: string[]) => until(`${who} to have ${words}`, async () => JSON.stringify((await cards(who)).map((c) => c.front).sort()) === JSON.stringify([...words].sort()));
    const pairs = (words: string[]) => words.map((w) => ({ front: w, back: `${w} back` }));
    // More than one write's worth of cards, so the parts are tried too.
    const many = Array.from({ length: 260 }, (_, i) => `w${i}`), rest = many.slice(200);
    await act("Asha", "flashcards.cards.add.v1", { deck: "Spanish", cards: pairs(many.slice(0, 200)) });
    await act("Asha", "flashcards.cards.add.v1", { deck: "Spanish", cards: pairs(rest) });
    await act("Asha", "flashcards.cards.add.v1", { deck: "Private", cards: pairs(["secret"]) });
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openCards(mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");
    const list = await vic.mini.collab.room<{ name: string; cards: number }>("decks", { presenceMs: 0 });

    await asha.press("Spanish"); await asha.press("More"); await asha.menu("Share with ");
    await until("the dialog", () => document.querySelector("[role=dialog]")?.textContent?.includes("Share Spanish with"));
    expect(list.entries()).toEqual([]);
    await asha.confirm("Share deck");
    for (const p of [ben, vic]) { await p.says("260 cards"); await p.says("Shared by Asha"); }
    const id = list.entries()[0]?.id.slice(2) ?? "";
    const room = await vic.mini.collab.room(`deck-${id}`, { presenceMs: 0 });

    await ben.press("Add Spanish to my decks"); await vic.press("Add Spanish to my decks");
    await has("Ben", many); await has("Vic", many);
    expect((await cards("Ben")).map((c) => c.front)).toEqual(many);
    await vic.says("You can look there, so what you change stays in your copy.");

    // Ben learns a card and adds another. Asha has the new one, and her own reviews.
    const w0 = (await cards("Ben")).find((c) => c.front === "w0")?.id ?? "";
    await ben.mini.call("flashcards.review.answer.v1", { deck: (await act("Ben", "flashcards.deck.get.v1", { deck: "Spanish" })).deck.id, card: w0, answer: "easy", reps: 0 });
    await act("Ben", "flashcards.cards.add.v1", { deck: "Spanish", cards: pairs(["tres"]) });
    await has("Asha", [...many, "tres"]); await has("Vic", [...many, "tres"]);
    expect((await cards("Asha")).find((c) => c.front === "w0")?.plan.k).toBe("new");

    // Asha changes the card Ben has learned: his says the new thing, and he still knows it.
    const hers = (await cards("Asha")).find((c) => c.front === "w0")?.id ?? "";
    await act("Asha", "flashcards.cards.update.v1", { deck: "Spanish", card: hers, front: "w0, too" });
    await has("Ben", [...many.slice(1), "w0, too", "tres"]);
    expect((await cards("Ben")).find((c) => c.front === "w0, too")?.plan.k).not.toBe("new");
    // Each is told what the others did, and not what they did themselves.
    await ben.says("Asha changed 1 card since you last looked."); await vic.says("added 1 card and changed 1 since you last looked."); await asha.says("Ben added 1 card since you last looked.");

    // Asha sets a day: Ben and Vic see what it takes each of them, and Ben takes it.
    await asha.press("More"); await asha.menu("Set a day to know it by"); await asha.confirm("Set the day");
    await ben.says("260 cards left to begin: that takes 33 a day."); await vic.says("261 cards left to begin: that takes 33 a day.");
    await ben.press("Learn 33 a day"); await ben.says("260 cards left to begin, 33 a day."); expect((await act("Ben", "flashcards.deck.get.v1", { deck: "Spanish" })).deck.ready).toBeGreaterThanOrEqual(32);
    expect((await act("Asha", "flashcards.deck.get.v1", { deck: "Spanish" })).deck.team).not.toHaveProperty("by");
    // Two say one right after the other that they know it: both are named, and Vic, who may only look, has nothing to say it with.
    for (const p of [asha, ben]) { await p.press("More for this day"); await p.menu("I know it"); }
    await until("both named on Vic's page", () => /(Asha and Ben|Ben and Asha) know it\./.test(vic.root.textContent ?? "")); await asha.says("You and Ben know it."); expect(vic.button("More for this day")).toBeUndefined();

    // Asha leaves a way to remember it: Ben and Vic have it with the answer, and Vic can only read it.
    await asha.press("More for w0, too"); await asha.menu("A way to remember it");
    const field = await until("the field", () => document.querySelector<HTMLTextAreaElement>("[role=dialog] textarea"));
    field.value = "Think of a well."; field.dispatchEvent(new Event("input", { bubbles: true })); await asha.confirm("Save");
    const ways = await vic.mini.collab.room<{ text: string; who: string }>(`ways-${id}`, { presenceMs: 0 });
    await until("the way in the room", () => ways.entries().some((e) => e.value.text === "Think of a well."));
    await vic.press("Review "); await vic.press("Show answer"); await vic.says("Think of a well. Asha"); expect(vic.button("Add yours")).toBeUndefined();
    await vic.press("Stop reviewing");

    // Both change it while neither page is open: one of the two stands, for everyone.
    asha.close(); ben.close();
    await act("Asha", "flashcards.cards.update.v1", { deck: "Spanish", card: hers, front: "from Asha" });
    await act("Ben", "flashcards.cards.update.v1", { deck: "Spanish", card: w0, front: "from Ben" });
    const a2 = await openCards(asha.mini);
    await until("Asha's words", () => room.entries().some((e) => JSON.stringify(e.value).includes("from Asha")));
    const b2 = await openCards(ben.mini);
    await has("Ben", [...many.slice(1), "from Asha", "tres"]); await has("Vic", [...many.slice(1), "from Asha", "tres"]);
    // Ben's words are not gone: the card has them among what it said before.
    const was = await vic.mini.collab.room<{ was: { by: string; front: string }[]; gone?: true }>(`was-${id}`, { presenceMs: 0 });
    await until("Ben's words", () => was.entries().some((e) => e.value.was[0]?.front === "from Ben" && e.value.was[0].by === "Asha"));

    // Ben takes a card out by mistake and is gone. Asha sees who it was, and it is back for everyone, Ben's reviews of it too.
    await act("Ben", "flashcards.cards.delete.v1", { deck: "Spanish", cards: [w0] });
    await has("Asha", [...many.slice(1), "tres"]); await has("Vic", [...many.slice(1), "tres"]);
    await until("what was taken out", () => was.entries().some((e) => e.value.gone && e.value.was[0]?.by === "Ben"));
    await a2.press("Spanish"); await a2.press("More"); await a2.menu("Cards taken out");
    await until("the card and who took it out", () => document.querySelector("[role=dialog]")?.textContent?.includes("Ben took it out today."));
    await a2.confirm("Put back: from Asha");
    await has("Ben", [...many.slice(1), "from Asha", "tres"]); await has("Vic", [...many.slice(1), "from Asha", "tres"]);
    await a2.press("All decks");

    // Asha knows only the front of a card. Ben writes its back, and it is a card for everyone; Vic only sees that one is asked for.
    const write = async (field: () => HTMLTextAreaElement | null | undefined, value: string) => { const f = await until("the field", field); f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); };
    await vic.press("All decks"); await vic.press("Spanish");
    await a2.press("Spanish"); await a2.press("Add cards"); await write(() => a2.root.querySelectorAll("textarea")[0], "cuatro"); await a2.press("Ask "); await a2.says("is asked.");
    await b2.press("Spanish"); await b2.says("Asha asks for the answer to a card."); await vic.says("Asha asks for the answer to a card."); expect(vic.button("Answer it")).toBeUndefined();
    await b2.press("Answer it"); await write(() => document.querySelector<HTMLTextAreaElement>("[role=dialog] textarea"), "four"); await b2.confirm("Add card");
    for (const who of ["Asha", "Ben", "Vic"]) await until(`the answer at ${who}`, async () => (await cards(who)).some((c) => c.front === "cuatro" && c.back === "four"));
    await until("nothing asked for", () => !ways.entries().some((e) => e.id.startsWith("n:")));
    await a2.press("Go back"); await a2.press("All decks"); await b2.press("All decks");

    // What is in the rooms: the words of this deck, and nothing of the other one or of anyone's reviews.
    expect(JSON.stringify([...room.entries(), ...list.entries(), ...was.entries()].map((e) => e.value))).not.toMatch(/secret|Private|plan|paused|reps/);

    // Asha stops sharing: the rooms are empty, and everyone keeps the cards.
    await a2.press("Spanish"); await a2.press("More"); await a2.menu("Stop sharing"); await a2.confirm("Stop sharing");
    await until("empty rooms", () => room.entries().length === 0 && list.entries().length === 0 && ways.entries().length === 0 && was.entries().length === 0);
    await b2.says("Spanish is no longer shared with"); await vic.says("Spanish is no longer shared with");
    for (const who of ["Asha", "Ben", "Vic"]) expect(await cards(who), who).toHaveLength(262);
    room.close(); list.close(); ways.close(); was.close();
    for (const p of [a2, b2, vic]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 90_000);

/** This person's phone: what the page puts on it, and a press there. */
function phoneOf(mini: Mini) {
  let pad: PhonePad | null = null, hear: (id: string) => void = () => {};
  vi.spyOn(mini.phone, "show").mockImplementation((p) => { pad = p; });
  vi.spyOn(mini.phone, "onPress").mockImplementation((fn) => { hear = fn; return () => {}; });
  return { pad: () => pad, press: (label: string) => { const b = pad?.buttons?.find((x) => x.label === label); if (!b) throw new Error(`No ${label} on the phone: ${JSON.stringify(pad)}`); hear(b.id); } };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("answer the same cards in a live round, and see how many had each, not who", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cy"], apps: [APP] });
  try {
    const words = ["uno", "dos", "tres", "cuatro", "cinco"], cards = words.map((w) => ({ front: w, back: `${w} back` }));
    await t.of("Asha").action("flashcards.cards.add.v1", { deck: "Spanish", cards });
    const open = async (who: string) => { const mini = await t.of(who).mini(APP), phone = phoneOf(mini); return { mini, phone, ...(await openCards(mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), cy = await open("Cy"), all = [asha, ben, cy];
    await asha.press("Spanish"); await asha.press("More"); await asha.menu("Share with "); await asha.confirm("Share deck"); await asha.says("Shared with");
    const known = async () => ((await t.of("Asha").action("flashcards.deck.get.v1", { deck: "Spanish" })) as Actions["flashcards.deck.get.v1"]["output"]).cards.map((c) => [c.front, c.plan]);
    const before = await known();
    // A time for it, set by one and called off by another.
    await asha.press("More"); await asha.menu("Answer cards together"); await asha.press("Set a time for a live round"); await asha.confirm("Set the time");
    for (const p of all) await p.says("Live round tomorrow at 10:00");
    await asha.says("set by Asha."); await cy.press("More for the live round of Spanish"); await cy.menu("Call it off");
    await until("no time on Asha's page", () => !asha.root.textContent?.includes("Live round tomorrow"));
    await asha.press("More"); await asha.menu("Answer cards together"); await asha.press("Start a live round"); await asha.says("Only you are here so far.");
    for (const p of [ben, cy]) { await p.says("Live round. Started by Asha."); await p.press("Join the live round of Spanish"); await p.says("Asha starts the round."); }
    await asha.says("Ben"); await asha.says("Cy"); await asha.press("Start");
    const asked = (p: typeof asha) => p.root.querySelector(".stage")?.textContent ?? "", choices = (p: typeof asha) => [...p.root.querySelectorAll<HTMLButtonElement>(".choices button")];
    for (let n = 1; n <= words.length; n++) {
      for (const p of all) await p.says(`${n} of 5`);
      expect(new Set(all.map(asked)).size).toBe(1);
      const right = choices(asha).findIndex((b) => b.textContent?.endsWith(`${asked(asha)} back`));
      // Cy never knows, the others always do.
      choices(asha)[right]?.click(); choices(cy)[(right + 1) % 4]?.click();
      await ben.says("2 of 3 have chosen."); expect(ben.root.querySelector("[data-right]")).toBeNull();
      // Ben answers from the phone, which has the same card, and nothing to go on with: Asha leads.
      expect([ben.phone.pad()?.line, ben.phone.pad()?.buttons?.length]).toEqual([asked(ben), 4]);
      ben.phone.press(`${asked(ben)} back`);
      await ben.says("You had it. 2 of 3 had it."); await cy.says("Not this time. 2 of 3 had it.");
      if (n % 2) asha.phone.press(n < words.length ? "Next card" : "Finish"); else await asha.press("Next card");
    }
    await ben.says("You had 5 of 5"); await cy.says("You had 0 of 5"); await cy.says("uno back");
    await until("nothing on anybody's phone", () => all.every((p) => p.phone.pad() === null));
    for (const p of all) await p.press("Done");
    const list = await ben.mini.collab.room("decks", { presenceMs: 0 }), deck = await until("the deck in the list", () => list.entries().find((e) => e.id.startsWith("d:"))?.id.slice(2));
    const room = await ben.mini.collab.room(`round-${deck}`, { presenceMs: 0 });
    await until("nothing left of the round", () => room.status === "live" && room.entries().length === 0 && list.entries().length === 1);
    // One for each person's own time: Asha answers, then Cy, then Ben, and nobody is there with another.
    await asha.press("More"); await asha.menu("Answer cards together"); await asha.press("Start a round for any time"); await asha.confirm("Start the round");
    const take = async (p: typeof asha, knows: boolean) => {
      for (let n = 1; n <= words.length; n++) {
        await p.says(`${n} of 5`);
        const front = asked(p).replace("Spanish", ""), right = choices(p).findIndex((b) => b.textContent?.endsWith(`${front} back`));
        choices(p)[knows ? right : (right + 1) % 4]?.click();
        await p.says(knows ? "You had it." : "Not this time."); await p.press(n < words.length ? "Next card" : "Finish");
      }
    };
    await take(asha, true); await asha.says("You had 5 of 5"); await asha.press("Done");
    for (const p of [cy, ben]) { await p.says("Started by Asha."); await p.press("Answer 5 cards: Spanish"); await take(p, p === ben); }
    await cy.says("3 people have answered so far."); await cy.says("2 of 3 had it."); await ben.says("You had 5 of 5"); await ben.press("Done"); await cy.press("Done");
    await until("nothing left to answer for Ben", () => !ben.root.textContent?.includes("in your own time"));
    list.close(); room.close();
    // It was no review: Asha's cards are as they were.
    expect(await known()).toEqual(before);
    for (const p of all) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 90_000);
