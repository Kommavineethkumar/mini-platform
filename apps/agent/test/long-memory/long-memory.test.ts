import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { halves, look, tally, type Found, type Question } from "./score";

// Needs the benchmark's own data, which is too large to keep here: LONGMEM=<file> pnpm vitest run test/long-memory
it.skipIf(!process.env.LONGMEM)("finds the earlier chats that hold the answer (LongMemEval)", async () => {
  const { tuning, heldBack } = halves(JSON.parse(readFileSync(process.env.LONGMEM ?? "", "utf8")) as Question[]);
  for (const [name, set] of [["tuning", tuning], ["held back", heldBack]] as const) {
    const found: Found[] = [];
    let nothing = 0;
    for (const [i, q] of set.entries()) {
      found.push(await look(q));
      // The benchmark never minds a wrong chat, so a search that brings back everything would look best. Hence the other
      // side: the same question over another question's chats, where most often "nothing" is the right answer.
      if (!(await look({ ...set[(i + 7) % set.length], question: q.question })).ids.length) nothing++;
    }
    const five = tally(found, 5);
    console.log(`${name}: ${found.length} questions, a right chat first ${tally(found, 1).any}%, among five ${five.any}%, every right chat among five ${five.all}%; nothing found in unrelated chats ${Math.round((100 * nothing) / set.length)}%`);
    expect(five.any).toBeGreaterThan(88);
    expect(nothing / set.length).toBeGreaterThan(0.3);
  }
}, 600_000);
