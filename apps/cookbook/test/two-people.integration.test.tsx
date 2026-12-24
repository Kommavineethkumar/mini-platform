// @vitest-environment happy-dom
// Two people and one who may only look, with a real Portal and a real Mini each: what one puts on the shared list or ticks, and
// what the other pages then say. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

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
  await press("Shopping");
  await press("Shared");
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
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openCookbook(mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");
    await vic.says("Nothing is on it yet.");

    await asha.add("2 onions");
    await ben.says("Onions");
    await ben.add("3 onions");
    for (const p of [asha, ben, vic]) await p.says("Onions5");
    await ben.add("milk");
    await asha.says("Milk");
    expect(vic.control("Add something to buy")).toBeUndefined();

    // Each ticks something else in the same moment: both count, and each sees who got what.
    await Promise.all([asha.press("Onion"), ben.press("Milk")]);
    await vic.says("Asha got it");
    await vic.says("Ben got it");
    await ben.says("You got it");
    await asha.says("Nothing to buy");

    await asha.press("Clear ticked");
    await vic.says("Nothing is on it yet.");
    const room = await vic.mini.collab.room("shopping", { presenceMs: 0 });
    expect(room.entries()).toEqual([]);
    room.close();
    for (const p of [asha, ben, vic]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);
