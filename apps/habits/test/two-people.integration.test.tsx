// @vitest-environment happy-dom
// Two people who keep a habit together and one who may only look, with a real Portal and a real Mini each: what Asha does in
// Habits, and what Ben's and Vic's pages then say. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { Actions } from "../src/worker";

const APP = "dev.mini.habits";

/** Habits's own page, on this person's `mini`. Every page has its own copy of the app. */
async function openHabits(mini: Mini) {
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
    confirm: async (name: string) => { const d = await until("the dialog", () => document.querySelector("[role=dialog]")); await press(name, d); await until("the dialog closed", () => !document.querySelector("[role=dialog]")); },
    says: (words: string) => until(`“${words}”`, () => root.textContent?.includes(words)).catch((e) => { throw new Error(`${(e as Error).message}\n${root.textContent}`); }),
    close: () => { render(null, root); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("keep a habit together in a team workspace, and cheer", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const act = <K extends keyof Actions & string>(who: string, action: K, input: Actions[K]["input"]) => t.of(who).action(action, input) as Promise<Actions[K]["output"]>;
    for (const name of ["Read", "Something private"]) await act("Asha", "habits.add.v1", { name });
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openHabits(mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");
    await asha.says("Something private");
    const room = await vic.mini.collab.room("together", { presenceMs: 0 });

    // Nothing is shared by opening Habits, or by the menu: only after the dialog.
    await asha.press("More for Read"); await asha.menu("Keep it together");
    await until("the dialog", () => document.querySelector("[role=dialog]")?.textContent?.includes("Keep Read together?"));
    expect(room.entries()).toEqual([]);
    await asha.confirm("Keep it together");
    await ben.says("Every day · Asha keeps it");
    await vic.says("Every day · Asha keeps it");
    expect(vic.button("Keep Read too")).toBeUndefined();

    // Ben keeps it too: a habit of his own, and each reads the other's name.
    await ben.press("Keep Read too"); await ben.confirm("Keep it too");
    await ben.says("with Asha"); await asha.says("with Ben"); await vic.says("Asha and Ben keep it");
    expect((await act("Ben", "habits.list.v1", {})).habits.map((h) => h.name)).toEqual(["Read"]);

    // Asha ticks it outside the page, as the launcher would. Ben cheers, and Asha reads it.
    await act("Asha", "habits.tick.v1", { name: "Read" });
    await ben.press("Read, ");
    await ben.says("Asha did it today");
    await ben.press("Cheer Asha on");
    await asha.says("Ben cheered you on");
    expect(ben.root.textContent).toContain("Done once between you in the last 7 days");
    // Ben did it on the two days before, on another computer of his: three days in a row between them, written down once and read by all.
    const days = (await act("Ben", "habits.list.v1", {})).habits[0]?.recent.map((d) => d.date) ?? [], shared = room.entries().find((e) => e.id.startsWith("h:"))?.id.slice(2) ?? "";
    const theirs = await ben.mini.collab.room("together", { presenceMs: 0 }), other = `m:${shared}:t2:${t.of("Ben").id}`;
    await theirs.update(other, { name: "Ben", since: days[0], done: days.slice(-3, -1) });
    await ben.says("3 days in a row"); await until("the run in the room", () => JSON.stringify(room.get(`r:${shared}`)?.value) === JSON.stringify({ from: days.at(-3), to: days.at(-1) }));
    await theirs.remove(other); await until("no word of a run", () => !ben.root.textContent?.includes("in a row"));

    // Asha says how it went, and Ben reads it beside her name.
    await asha.press("Read, "); await asha.press("Say how it went");
    const line = await until("the field for a line", () => document.querySelector<HTMLInputElement>("[role=dialog] input"));
    line.value = "Two chapters"; line.dispatchEvent(new Event("input", { bubbles: true })); await until("the line typed", () => line.value === "Two chapters"); await asha.confirm("Save");
    await ben.says("Two chapters"); await asha.says("You wrote about today"); await asha.press("Back");

    // Asha sets a goal for the week. Vic sees no button for it, and Ben's tick reaches it for both of them.
    await asha.press("Read, "); await asha.press("More", asha.root); await asha.menu("Set a goal for the week");
    const field = await until("the field", () => document.querySelector<HTMLInputElement>("[role=dialog] input"));
    field.value = "2"; field.dispatchEvent(new Event("input", { bubbles: true }));
    await until("the number typed", () => field.value === "2"); await asha.confirm("Save goal");
    await ben.says("1 of 2 this week, between you");
    await act("Ben", "habits.tick.v1", { name: "Read" });
    await asha.says("Read: you reached 2 this week, between you."); await ben.says("You reached 2 this week, between you");
    expect(room.get("g:" + room.entries().find((e) => e.id.startsWith("h:"))?.id.slice(2))?.value).toEqual({ times: 2 });

    // Ben sets a last day. Asha sees it, and what the two of them did by then is added up from what each computer counts.
    await ben.press("More", ben.root); await ben.menu("Set a last day"); await ben.confirm("Save last day");
    await asha.says("30 days left. Done 2 times between you so far."); await ben.says("Done 2 times between you so far.");
    await asha.press("More", asha.root); await asha.menu("Change last day"); await asha.confirm("Remove last day"); await until("no last day for Ben", () => !ben.root.textContent?.includes("days left"));

    // Ben suggests a time to read together, Asha is in, and Vic sees nothing to press. Called off, it is gone for everyone.
    await ben.press("Suggest a time"); await ben.confirm("Suggest it");
    await asha.says("Ben suggested it."); await asha.press("Count me in"); await ben.says("You suggested it, and Asha is in."); await asha.says("Ben suggested it, and you are in.");
    expect(vic.root.textContent).not.toContain("Count me in");
    await ben.press("Change the time"); await ben.confirm("Call it off"); await until("no time for Asha", () => !asha.root.textContent?.includes("suggested it"));

    // Asha changes how often it is. Ben reads it, and his follows when he says so; Vic is asked nothing.
    await asha.press("Edit"); await until("the ways", () => document.querySelectorAll<HTMLInputElement>("input[name=often]").length === 3).then(() => document.querySelectorAll<HTMLInputElement>("input[name=often]")[2]?.click()); await asha.confirm("Save changes");
    await ben.says("Asha now keeps it 3 times a week."); expect(vic.root.textContent).not.toContain("Change mine too"); expect((await act("Ben", "habits.list.v1", {})).habits[0]?.every).toBe("day");
    await ben.press("Change mine too"); await until("Ben's as Asha's", async () => { const h = (await act("Ben", "habits.list.v1", {})).habits[0]; return h?.every === "week" && h.times === 3; }); await until("nothing to ask", () => !ben.root.textContent?.includes("Asha now keeps it"));

    // Ben says he is away: his habit rests, Asha reads when he is back, and it ends when he says so.
    await ben.press("More", ben.root); await ben.menu("Say you are away"); await ben.confirm("Say I am away");
    await asha.says("Ben is away, back on"); await ben.says("You are away, back on"); expect((await act("Ben", "habits.list.v1", {})).habits[0]?.status).toBe("paused");
    await ben.press("I am back"); await until("Ben back for Asha", () => !asha.root.textContent?.includes("is away")); await until("Ben's habit on", async () => (await act("Ben", "habits.list.v1", {})).habits[0]?.status === "active");
    await asha.press("Back");

    // What is in the room: who wrote each entry, and not a word of the other habit.
    const id = (who: string) => t.of(who).id;
    expect(room.entries().map((e) => [e.id.slice(0, 1), e.by]).sort()).toEqual([["c", id("Ben")], ["g", id("Asha")], ["h", id("Asha")], ["m", id("Asha")], ["m", id("Ben")], ["n", id("Asha")]].sort());
    expect(JSON.stringify(room.entries())).not.toContain("private");

    // Closed, nothing is written; opened again, it is put right.
    asha.close();
    await act("Asha", "habits.tick.v1", { name: "Read", done: false });
    const again = await openHabits(asha.mini);
    await until("Asha's tick gone for Ben", () => !ben.root.textContent?.includes("Asha did it"));

    // Asha deletes hers: Ben keeps his, and when he leaves as well the room is empty.
    await again.press("More for Read"); await again.menu("Delete");
    await ben.says("Nobody else keeps it yet");
    await ben.press("More", ben.root); await ben.menu("Stop keeping it together");
    await until("an empty room", () => room.entries().length === 0);
    await until("nothing left for Vic", () => !vic.root.textContent?.includes("Together in"));
    expect((await act("Ben", "habits.list.v1", {})).habits.map((h) => h.name)).toEqual(["Read"]);

    // Ben's next one starts in some days. Asha joins before it does, and hers starts on the same day.
    const later = new Date(); later.setDate(later.getDate() + 5);
    const from = `${later.getFullYear()}-${String(later.getMonth() + 1).padStart(2, "0")}-${String(later.getDate()).padStart(2, "0")}`;
    await act("Ben", "habits.add.v1", { name: "Walk", from }); await ben.press("Back"); await ben.says("Walk"); await ben.press("More for Walk"); await ben.menu("Keep it together"); await ben.confirm("Keep it together");
    await again.says("Ben starts on"); await vic.says("Ben starts on"); await again.press("Keep Walk too"); await again.confirm("Keep it too");
    await until("Asha's on that day too", async () => { const walk = (await act("Asha", "habits.list.v1", {})).habits.find((h) => h.name === "Walk"); return walk?.status === "later" && walk.from === from; });
    await ben.press("Walk, "); await ben.says("You start together in 5 days");
    room.close();
    for (const p of [again, ben, vic]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);
