// What every list of a window's texts has to be (say.ts), for the tests of Records, Reports, the team line and "Yours".
import { expect } from "vitest";
import { type SaidList, textsOf } from "../src/core/app/say";
import { WORD_LANGUAGES } from "../src/core/app/words";

const holes = (text: string) => [...new Set(text.match(/\{\d\}/g) ?? [])].sort().join("");

/** Every text of the list is there in every language, with the same gaps. */
export function expectWhole(list: SaidList): void {
  expect(new Set(list.english).size).toBe(list.english.length);
  expect(Object.keys(list.said).sort()).toEqual([...WORD_LANGUAGES].sort());
  for (const [code, said] of Object.entries(list.said)) {
    const own = textsOf(said);
    expect([code, own.length]).toEqual([code, list.english.length]);
    expect([code, ...own.filter((w, i) => !w.trim() || holes(w) !== holes(list.english[i] ?? ""))]).toEqual([code]);
  }
}

/** The texts a source says (`say("…")`, also either side of a `? :` inside the call) that the list lacks, and those the list has for nothing. */
export function spoken(source: string, list: SaidList, call = "say"): { missing: string[]; unused: string[] } {
  const all = new Set<string>();
  for (const m of source.matchAll(new RegExp(`\\b${call}\\(`, "g"))) {
    // The first argument: up to the comma or bracket that ends it.
    let deep = 0, i = (m.index ?? 0) + m[0].length;
    for (; i < source.length; i++) {
      const c = source[i];
      if (c === '"') {
        const text = /^"(?:[^"\\]|\\.)*"/.exec(source.slice(i))?.[0] ?? '""';
        // A text that is only compared with is not said.
        if (!/[=!]==\s*$/.test(source.slice(0, i))) all.add(JSON.parse(text) as string);
        i += text.length - 1;
      } else if (c === "(" || c === "[" || c === "{") deep++;
      else if ((c === ")" || c === "]" || c === "}") && deep-- === 0) break;
      else if (c === "," && deep === 0) break;
    }
  }
  const have = new Set(list.english);
  return { missing: [...all].filter((t) => !have.has(t)), unused: list.english.filter((t) => !all.has(t)) };
}
