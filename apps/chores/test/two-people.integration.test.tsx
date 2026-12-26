// @vitest-environment happy-dom
// Two people and one who may only look, with a real Portal and a real Mini each: what one does to a shared chore, and what the
// other pages then say. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import type { Mini } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { SharedValue } from "../src/shared";

const APP = "dev.mini.chores";

/** Chores' own page, on this person's `mini`. Every page has its own copy of the app. */
async function openChores(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }] = await Promise.all([import("../src/App"), import("preact")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(name) && !b.disabled);
  const press = async (name: string) => { (await until(`the button ${name}`, () => button(name))).click(); };
  await press("Studio");
  return { root, button, press, says: (words: string) => until(words, () => root.textContent?.includes(words)), close: () => { render(null, root); root.remove(); } };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a shared chore, its turns and a thank you", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openChores(mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");
    await vic.says("Nothing is shared yet.");

    await asha.press("Add shared chore");
    const name = await until("the name field", () => document.querySelector<HTMLInputElement>('[role="dialog"] input'));
    name.value = "Take out the bins";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    await until("the form to add it", () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); return !document.querySelector('[role="dialog"]'); });
    for (const p of [ben, vic]) await p.says("Take out the bins");
    expect(vic.button("Mark Take out the bins done")).toBeUndefined();

    // Both take turns; whoever joined first is next, until they pass it on.
    await asha.press("Take out the bins");
    await asha.press("Take turns");
    await ben.press("Take out the bins");
    await ben.says("Asha");
    await ben.press("Take turns");
    await vic.says("Asha's turn");
    await asha.press("Pass it on");
    (await until("Ben in the menu", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === "Ben"))).click();
    await ben.says("Your turn, passed on by Asha");
    await vic.says("Ben's turn");

    // What is to come follows from the same list for everyone, the one who may only look too.
    await vic.press("More");
    (await until("the way to the weeks to come", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === "Who does what"))).click();
    const ahead = await until("the weeks to come", () => document.querySelector<HTMLElement>('[role="dialog"] .ch-ahead')?.textContent);
    expect(ahead).toContain("Take out the binsBen today");
    [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] .btn')].find((b) => b.textContent === "Close")?.click();

    // Ben does it: the turn is Asha's again, and Asha says thank you.
    await ben.press("Mark Take out the bins done");
    await vic.says("last done today by Ben");
    await vic.says("Asha's turn");
    await asha.press("Say thanks to Ben");
    await ben.says("Asha said thank you");

    // What got done is there for everyone to look back on.
    await vic.press("More");
    (await until("the way to what got done", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === "What got done"))).click();
    expect(await until("what got done", () => document.querySelector<HTMLElement>('[role="dialog"] .ch-lately')?.textContent)).toContain("TodayTake out the binsBen · Thanks from Asha");
    [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] .btn')].find((b) => b.textContent === "Close")?.click();

    // It is Asha's turn; she asks for a hand, and Ben does it this time.
    await asha.press("Ask for a hand");
    (await until("the button to ask", () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Ask"))).click();
    for (const p of [ben, vic]) await p.says("Asha asks for a hand");
    expect(vic.button("I’ll do it")).toBeUndefined();
    await ben.press("I’ll do it");
    await asha.says("Ben does it for you");
    await vic.says("Ben does it for Asha");
    await ben.press("I can’t after all");
    await asha.press("Never mind");
    await vic.says("Asha's turn");

    // Asha goes away: the turn is Ben's for everyone, and hers again once she is back.
    asha.button("Close")?.click();
    await asha.press("More");
    (await until("the way to say it", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("Say when you are away")))).click();
    (await until("the days to save", () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Save"))).click();
    await asha.says("You are away until");
    for (const p of [ben, vic]) await p.says(p === ben ? "Your turn" : "Ben's turn");
    await asha.press("I’m back");
    await vic.says("Asha's turn");

    // What Mini on Asha's computer keeps of the list is enough for her morning reminder, which runs without the page.
    const [{ readCopies }, { entryProblem, waitingFor }] = await Promise.all([import("@mini/sdk/teamCopy"), import("../src/shared")]);
    const day = new Date().toISOString().slice(0, 10), [y, ...md] = day.split("-"), later = [Number(y) + 1, ...md].join("-");
    await until("her turn in Asha's copy", async () => {
      const [c] = await readCopies<SharedValue>({ cap: asha.mini.cap } as unknown as WorkerCtx, "chores", entryProblem, day);
      return c?.me === t.of("Asha").id && waitingFor(c.entries, c.me, later) === 1;
    });

    // And for an answer about it: the worker finds the same copy by the workspace it is asked in.
    expect(await t.of("Asha").action("chores.team.v1", {})).toMatchObject({ place: "Studio", count: 1, chores: [{ name: "Take out the bins", lastDoneBy: ["Ben"], turn: "You", takeTurns: ["You", "Ben"] }] });

    // Ben pauses it for everyone, and Asha turns it on again: it is her turn, as it was.
    await ben.press("More for Take out the bins");
    (await until("the way to pause it", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("Pause for everyone")))).click();
    for (const p of [asha, vic]) await p.says("Paused (1)");
    expect(vic.root.textContent).not.toContain("Asha's turn");
    await asha.press("Paused (1)"); await asha.press("Take out the bins"); await asha.says("Paused by Ben");
    await asha.press("Turn on again");
    await vic.says("Asha's turn");
    await asha.press("Close");

    // A chore with parts: each ticks one on their own computer, and with the last it is done by both.
    await asha.press("Add chore");
    const fill = async (label: string, value: string) => {
      const el = await until(label, () => [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input, [role="dialog"] textarea')].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label)));
      el.value = value; el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await fill("What needs doing", "Clean the kitchen");
    [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.includes("More details"))?.click();
    await fill("Parts, one on each line", "Counters\nFloor");
    await until("the form to add it", () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); return !document.querySelector('[role="dialog"] form'); });
    const part = (p: typeof ben, name: string) => until(`the part ${name}`, () => [...(p.root.ownerDocument.querySelectorAll<HTMLInputElement>(".ch-parts input"))].find((i) => p.root.contains(i) && i.closest("label")?.textContent?.startsWith(name)));
    await asha.press("Clean the kitchen"); await ben.press("Clean the kitchen");
    // Ben says that he begins, and everyone sees it.
    await ben.press("I’m on it");
    for (const p of [asha, vic]) await p.says("Ben is on it");
    expect(vic.button("I’m on it")).toBeUndefined();
    (await part(asha, "Counters")).click();
    await vic.says("1 of 2 parts done");
    await until("Asha's tick on Ben's page", async () => (await part(ben, "Counters")).checked);
    (await part(ben, "Floor")).click();
    await vic.says("last done today by Ben and Asha");

    // Ben has it open and did it today: he leaves a note, and everyone reads it.
    await ben.press("Leave a note");
    const words = await until("the box for the note", () => document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea'));
    words.value = "The mop is worn out"; words.dispatchEvent(new Event("input", { bubbles: true }));
    (await until("the button to leave it", () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Leave note"))).click();
    await asha.says("The mop is worn out");
    await vic.says("Note from Ben");

    const room = await vic.mini.collab.room("chores", { presenceMs: 0 });
    const id = (who: string) => t.of(who).id;
    const kinds = room.entries().map((e) => [e.id.split(":")[0], e.by]).sort();
    expect(kinds).toEqual([["c", id("Asha")], ["d", id("Ben")], ["h", id("Asha")], ["t", id("Asha")], ["t", id("Ben")],
      ["c", id("Asha")], ["p", id("Asha")], ["p", id("Ben")], ["d", id("Ben")], ["n", id("Ben")], ["o", id("Ben")]].sort());
    room.close();
    for (const p of [asha, ben, vic]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a correction or an Undo never takes away what somebody else said or did", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP] });
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openChores(mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), pages = [asha, ben];
    const inDialog = async (name: string) => { (await until(name, () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].filter((b) => b.textContent?.trim().startsWith(name) && !b.disabled).at(-1))).click(); };
    const item = async (name: string) => { (await until(name, () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.includes(name)))).click(); };
    const fill = async (label: string, value: string) => {
      const el = await until(label, () => [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input, [role="dialog"] textarea')].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label)));
      el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 50));
    };
    const quiet = () => until("no dialog", () => !document.querySelector('[role="dialog"]'));
    const add = async (p: typeof ben, name: string) => { await p.press("Add"); await fill("What needs doing", name); await inDialog("Add chore"); await quiet(); await p.says(name); };

    // Both did it, Asha leaves a note for next time, and then Ben puts his own entry right.
    await add(asha, "Take out the bins"); await ben.press("Mark Take out the bins done"); await asha.says("last done today by Ben");
    for (const p of pages) await p.press("Take out the bins");
    await asha.press("I did it too"); await ben.says("Asha");
    await asha.press("Leave a note"); const words = await until("the box for the note", () => document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea'));
    words.value = "The lid is loose"; words.dispatchEvent(new Event("input", { bubbles: true })); await inDialog("Leave note"); await ben.says("The lid is loose");
    await ben.press("Change "); await fill("Note (optional)", "New bags"); await inDialog("Save changes"); await quiet(); await asha.says("New bags");
    for (const p of pages) await p.says("The lid is loose");
    // He takes his entry off and thinks better of it: the note still is for next time.
    await ben.press("Change "); await inDialog("Remove"); await until("the bins not done", () => !asha.root.textContent?.includes("New bags")); await ben.says("Entry removed"); await ben.press("Undo"); await asha.says("New bags");
    for (const p of pages) { await p.says("The lid is loose"); await p.press("Close"); }

    // Asha does what Ben has just added: his Undo leaves it with her.
    await add(ben, "Water the plants"); await asha.press("Mark Water the plants done"); await until("that Asha did it", () => /last done today by Asha(?! and)/.test(ben.root.textContent ?? "")); await ben.press("Undo");
    await ben.says("Someone else has used it since, so it stays on the list."); await asha.says("Water the plants");

    // Ben has no connection and says where the bins are. Meanwhile Asha says which bags: both stay, also when Ben takes his part back.
    const edit = async (p: typeof ben, label: string, value: string) => { await p.press("More for Take out the bins"); await item("Edit"); await fill(label, value); await inDialog("Save changes"); await quiet(); };
    await t.of("Ben").offline(); await ben.says("You are offline.");
    await edit(ben, "Place or group", "Yard"); await edit(asha, "Notes", "Blue bags");
    await t.of("Ben").online(); await until("Ben to be back", () => !ben.root.textContent?.includes("You are offline."));
    const room = await asha.mini.collab.room<SharedValue>("chores", { presenceMs: 0 }), bins = () => room.entries().find((e) => e.id.startsWith("c:") && e.value.name === "Take out the bins")?.value;
    await until("what both said", () => { const v = bins(); return v && "place" in v && v.place === "Yard" && "notes" in v && v.notes === "Blue bags"; });
    await ben.press("Undo"); await until("Asha's part alone", () => { const v = bins(); return v && !("place" in v && v.place) && "notes" in v && v.notes === "Blue bags"; });
    room.close();
    for (const p of pages) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);
