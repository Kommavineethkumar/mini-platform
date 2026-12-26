// "Plan our dinners" has no word in common with "I am allergic to peanuts": the note has to come along all the same, and only then.
import { describe, expect, it } from "vitest";
import { DEFAULT_MEMORY_CONFIG, MemoryEngine, type MemoryContext } from "../src/core/memory";
import { aboutFood, FOOD_NOTES } from "../src/core/memory/foods";
import { MemoryKv } from "../src/core/store";

const CTX: MemoryContext = { workspace: "w1", chatId: "c1" };
async function engine(...texts: string[]): Promise<MemoryEngine> {
  let t = 1_700_000_000_000;
  const e = new MemoryEngine({ kv: new MemoryKv(), person: new MemoryKv(), config: DEFAULT_MEMORY_CONFIG, now: () => (t += 60_000) });
  for (const text of texts) expect((await e.save({ text, type: "fact" }, CTX, { author: "person" })).status, text).toBe("saved");
  return e;
}
const shown = async (e: MemoryEngine, ask: string): Promise<string[]> => (await e.select(ask, CTX, { limit: 8 })).hits.map((h) => h.item.text);

describe("what someone cannot eat", () => {
  it("comes first with a message about food, whatever words it has", async () => {
    const e = await engine("I am allergic to peanuts", "Mira does not eat fish", "The dinner plates are in the hall", "The staging server is called Orion");
    for (const ask of ["Plan our dinners for the week", "What can I cook tonight?", "Put a week of meals together", "Find a restaurant for Friday"]) expect((await shown(e, ask)).slice(0, 2), ask).toEqual(["Mira does not eat fish", "I am allergic to peanuts"]);
    expect(await shown(e, "Plan our dinners for the week")).toEqual(["Mira does not eat fish", "I am allergic to peanuts", "The dinner plates are in the hall"]);
  });
  it("stays out of everything else", async () => {
    const e = await engine("I am allergic to peanuts", "The staging server is called Orion");
    expect(await shown(e, "Restart the staging server")).toEqual(["The staging server is called Orion"]);
    for (const other of ["Plan the week", "Threat model", "great, thanks", "Create a disk image", "Open the theatre page"]) expect(aboutFood(other), other).toBe(false);
  });
  it("is never pushed out by dislikes", async () => {
    const e = await engine("Ravi is allergic to eggs", ...["olives", "long emails", "loud music", "coriander", "Mondays", "raisins"].map((x) => `Ravi dislikes ${x}`));
    const all = await shown(e, "plan lunch");
    expect(all[0]).toBe("Ravi is allergic to eggs");
    expect(all).toHaveLength(FOOD_NOTES);
  });
  it("is gone when the person forgets it", async () => {
    const e = await engine("I am allergic to peanuts");
    await e.forget("I am allergic to peanuts", CTX);
    expect(await shown(e, "plan lunch")).toEqual([]);
  });
});
