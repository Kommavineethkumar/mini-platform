// Finding words inside the messages a team shared.
import { expect, it } from "vitest";
import { flat, hitIn, readThrough, wordsIn } from "../src/core/team/search";
import type { SharedChat, SharedCopy } from "../src/core/team/shared";

const copy = (...texts: string[]): SharedCopy => ({ turns: texts.map((text, i) => ({ who: i % 2 ? "agent" : "person", text })) }) as SharedCopy;
const chat = (id: string) => ({ id, copy: id }) as SharedChat;

it("finds the first message that holds every word, and cuts it round the first one", () => {
  const long = `${"Before that there was nothing. ".repeat(9)}The **invoice** goes out on the 3rd, with the format support asked for.${" And then more.".repeat(20)}`;
  const hit = hitIn(copy("Which format?", long, "The invoice, in that format"), wordsIn("Format INVOICE"));
  expect(hit).toMatchObject({ at: 1, word: "invoice" });
  expect(hit?.before).toMatch(/^…there was nothing\. The $/);
  expect(hit?.after).toMatch(/^ goes out on the 3rd, with the format .*…$/);
  expect(hitIn(copy("Which format?", "The invoice"), wordsIn("format invoice"))).toBeUndefined();
});

it("reads answers without the signs that lay them out", () => {
  expect(flat("## Dates\n\n- **Tuesday** is [free](https://x.example/a)\n1. `npm run it`\n> said")).toBe("Dates Tuesday is free npm run it said");
  expect(flat("Owners:\n\n| Part | Owner |\n| --- | :-: |\n| Page | Asha |\n\n```sh\nnpm run it\n```")).toBe("Owners: Part, Owner Page, Asha npm run it");
  expect(hitIn(copy("a", "Is **Tues**day it?"), wordsIn("tuesday"))).toMatchObject({ at: 1, before: "Is ", word: "Tuesday", after: " it?" });
  expect(hitIn(copy("keep snake_case and 2 * 3"), wordsIn("snake_case"))?.word).toBe("snake_case");
});

it("waits for two letters, and copes with letters that change their length", () => {
  expect(wordsIn(" a ")).toEqual([]);
  expect(wordsIn("Ab ab  c")).toEqual(["ab", "c"]);
  expect(hitIn(copy("İstanbul in May"), wordsIn("may"))).toEqual({ at: 0, before: "", word: "", after: "İstanbul in May" });
});

it("reads on when one copy can't be read, and stops when told to", async () => {
  const seen: string[] = [], stop = new AbortController();
  await readThrough(["a", "b", "c", "d", "e", "f"].map(chat), async (c) => { if (c.id === "b") throw new Error("no"); return copy(c.id); }, stop.signal, (c, got) => { seen.push(`${c.id}${got ? "" : "!"}`); });
  expect(seen.sort()).toEqual(["a", "b!", "c", "d", "e", "f"]);
  const late: string[] = [];
  await readThrough(["a", "b", "c", "d", "e", "f"].map(chat), async (c) => { stop.abort(); return copy(c.id); }, stop.signal, (c) => { late.push(c.id); });
  expect(late).toEqual([]);
});
