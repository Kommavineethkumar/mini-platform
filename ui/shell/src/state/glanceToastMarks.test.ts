// Glance-safe (Labs): a toast hides its words only when it is marked private (or names an app), so every toast that carries a pane
// or page title, a document name, or the name of someone a pane went to must carry the mark. This reads the call sites.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8").split("\n");

describe("toasts that carry titles and names are marked private", () => {
  it.each(["./paperRoomsStore.ts", "../frame/PassingPaper.tsx", "./cairnStore.ts"])("%s", (rel) => {
    const bare = read(rel).filter((l) => /\btoast\(/.test(l) && l.includes("${") && !l.includes("private: true"));
    expect(bare).toEqual([]);
  });
});
