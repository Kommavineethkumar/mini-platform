// @vitest-environment happy-dom
// Two people and one who may only look, with a real Portal and a real Mini each, and one reading list. Skipped without
// MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.articles", URL = "https://river.example/floods?utm_source=mail";

/** Articles' own page, on this person's `mini`. Every page has its own copy of the app. */
async function openArticles(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }] = await Promise.all([import("../src/ui/App"), import("preact")]);
  const root = document.body.appendChild(document.createElement("div"));
  render(h(App, {}), root);
  const control = (name: string) => [...root.querySelectorAll<HTMLElement>("button, [role=tab]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(name));
  const press = async (name: string) => { (await until(`the control ${name}`, () => control(name))).click(); };
  const says = (words: string) => until(words, () => root.textContent?.includes(words)).catch((e: Error) => { throw new Error(`${e.message}; there is ${root.textContent}`); });
  return { mini, root, control, press, says, close: () => { render(null, root); root.remove(); } };
}
const over = async (sel: string, name: string) => { (await until(name, () => [...document.querySelectorAll<HTMLElement>(sel)].find((b) => b.textContent?.startsWith(name)))).click(); };

it.skipIf(!process.env.MINI_E2E_BINARY)("one reading list, two people on it and one who looks", async () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(500);
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    // Asha and Ben each keep the page themselves, so that nothing is fetched; Vic has nothing at all.
    const open = async (who: string, keeps: boolean) => {
      const mini = await t.of(who).mini(APP);
      if (keeps) await mini.call("articles.saved.put.v1", { url: URL, title: "How rivers move", site: "River Notes", blocks: [{ t: "p", spans: [{ text: `The river, as ${who} kept it.` }] }] });
      return openArticles(mini);
    };
    const asha = await open("Asha", true), ben = await open("Ben", true), vic = await open("Vic", false);

    await asha.press("Saved"); await asha.press("How rivers move"); await asha.says("as Asha kept it");
    await asha.press("More for this article"); await over("[role=menuitem]", "Share with");
    const why = await until("the line on why", () => document.querySelector<HTMLTextAreaElement>("[role=dialog] textarea"));
    why.value = "The part on floods is ours"; why.dispatchEvent(new Event("input", { bubbles: true }));
    await over("[role=dialog] button", "Share");
    await asha.says("You shared this with");

    // Ben finds it, and it opens his own copy.
    await ben.press("Saved"); await ben.press("Shared with"); await ben.says("from Asha");
    await ben.says("The part on floods is ours");
    await ben.press("How rivers move"); await ben.says("as Ben kept it"); await ben.says("Asha shared this with");
    expect(ben.root.textContent).not.toContain("as Asha kept it");
    await ben.press("I've read this");
    await asha.says("Read by Ben");

    // Vic starts with an empty Articles, sees the list and what Ben said, and can change nothing.
    await vic.press("Shared with"); await vic.says("Read by Ben");
    await vic.press("More for How rivers move");
    expect((await until("the menu", () => { const m = [...document.querySelectorAll("[role=menuitem]")].map((x) => x.textContent); return m.length ? m : null; })).join("|")).toBe("Open page|Copy link");
    const room = await vic.mini.collab.room("reading");
    expect(room.entries().map((e) => e.id.slice(0, 2)).sort()).toEqual(["a:", "r:"]);
    expect(JSON.stringify(room.entries())).not.toContain("kept it");
    expect(JSON.stringify(room.entries())).not.toContain("utm_source");
    await expect(room.batch([{ op: "del", id: room.entries()[0]?.id ?? "" }])).rejects.toThrow();
    room.close();
    (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    // Asha takes it off, and it is gone for everyone.
    await asha.press("Back"); await asha.press("Shared with");
    await asha.press("More for How rivers move"); await over("[role=menuitem]", "Take off the list");
    await asha.says("Nothing to read together yet"); await vic.says("Nothing to read together yet");
    for (const p of [asha, ben, vic]) p.close();
  } finally { await t.end(); }
}, 180_000);
