import { expect, it } from "vitest";
import { tailStart, wordsOf } from "../src/core/words";

const tail = (text: string, max: number) => { const w = wordsOf(text); return w.slice(tailStart(w, max)).join("").trim(); };

it("keeps the newest words in sight, whole", () => {
  expect(wordsOf(" Book a  table ").join("")).toBe("Book a table ");
  expect(tail("Book a table for two on Friday", 13)).toBe("two on Friday");
  expect(tail("Donaudampfschifffahrtsgesellschaft", 10)).toBe("Donaudampfschifffahrtsgesellschaft");
  expect([wordsOf(""), tailStart([], 10)]).toEqual([[], 0]);
});
it("does so for languages that write without spaces, and puts none between their words", () => {
  const chinese = "今天天气很好，我们去公园散步，然后回家吃饭", thai = "วันนี้อากาศดีเราไปเดินเล่นที่สวนสาธารณะกัน";
  for (const text of [chinese, thai]) {
    expect(wordsOf(text).join("").trim()).toBe(text);
    const end = tail(text, 16);
    expect(end.length).toBeGreaterThan(0); expect(end.length).toBeLessThan(text.length); expect(text.endsWith(end)).toBe(true);
  }
  // A letter there is about twice as wide.
  expect(tail(chinese, 16).length).toBeLessThanOrEqual(8);
  // The words that are there keep their place as more come.
  const more = wordsOf(`${chinese}。明天见`);
  expect(more.slice(0, 6)).toEqual(wordsOf(chinese).slice(0, 6));
  expect(wordsOf("打开 Mini 设置").join("")).toBe("打开 Mini 设置 ");
});
